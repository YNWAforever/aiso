import {expect,it,vi} from 'vitest'
import {signedExample} from '../../tests/weekly-review/intake-fixture'
import proofs from '../../tests/weekly-review/fixtures/origin-examples.json'
import {checkIntake,readCapture} from '@/lib/integrations/weekly-review/intake'
import {sampleProfile} from '@/lib/integrations/weekly-review/sandbox-mapping'
import {checkOrigin,originReview,compareRevision} from '@/lib/integrations/weekly-review/provenance'
import {pilotAcceptance,criteria,type PilotEntry} from '@/lib/integrations/weekly-review/pilot-governance'
import {pilotReport} from '@/lib/integrations/weekly-review/pilot'
import {controlNames} from '@/lib/integrations/weekly-review/sandbox-playback'

const now=Date.UTC(2026,11,20)
const profile=sampleProfile
const json=JSON.stringify
const raw=signedExample()
const text=json(raw.capture,null,2)
const proof=proofs.default7
const load=async()=>{
  const contract=await checkIntake(raw.contract,profile,now)
  const capture=await readCapture(text,contract,profile,now)
  const origin=await checkOrigin(json(proof),contract,capture,now)
  return {contract,capture,origin}
}
it('verifies the pinned detached signature on both exact files and expires it on recheck',async()=>{
  const {contract,capture,origin}=await load()
  expect(origin.status).toBe('example')
  expect(originReview(contract,capture,origin,Date.parse(proof.validUntil)).status).toBe('window')
  const modified=await readCapture(text+' ',contract,profile,now)
  expect(modified.status).toBe('matched')
  expect(originReview(contract,modified,origin,now).status).toBe('pair')
  expect((await checkOrigin(json(proof),contract,modified,now)).status).toBe('pair')
  expect((await checkOrigin(json(proofs.edited7),contract,capture,now)).status).toBe('pair')
  expect((await checkOrigin(json(proofs.default8),contract,capture,now)).status).toBe('pair')
})
it('rejects unknown issuers, substituted keys, forged dates, duplicate fields and modified signatures',async()=>{
  const {contract,capture}=await load()
  for(const input of [null,'界'.repeat(1400),'[]',json(proof).replace('"revision":','"revision":7,"revision":'),
    ...[{source:'sanitised'},{issuer:'vendor'},{key:'test'},{approved:true},{signature:'00'.repeat(64)},
      {issuedAt:'2031-01-01T00:00:00.000Z'},{issuedAt:'2026-01-07T01:12:34.000Z'},
      {validUntil:'2026-11-01T00:00:00.000Z'},{signature:'bad'}].map(patch=>json({...proof,...patch}))]){
    const result=await checkOrigin(input,contract,capture,now)
    expect(result.status).not.toBe('example')
    expect(json(result)).not.toMatch(/issuer|sha256|vendor|signature/i)
  }
  const unavailable=vi.spyOn(crypto.subtle,'verify').mockRejectedValueOnce(Error('unsupported'))
  try {expect((await checkOrigin(json(proof),contract,capture,now)).status).toBe('unavailable')}
  finally {unavailable.mockRestore()}
})
it('distinguishes exact duplicates, reused revisions, schema drift, rollbacks, source changes and successors',async()=>{
  const {contract}=await load()
  const change=async(patch:object)=>compareRevision(contract,await checkIntake(json({...JSON.parse(raw.contract),...patch}),profile,now),now)
  expect(compareRevision(contract,contract,now).status).toBe('same')
  expect((await change({})).status).toBe('conflict')
  expect((await change({revision:6})).status).toBe('rollback')
  expect((await change({revision:8,issuedAt:'2026-01-01T00:00:00.000Z'})).status).toBe('backdated')
  expect((await change({revision:8,source:'sanitised'})).status).toBe('source')
  const drift=JSON.parse(raw.contract)
  drift.pages[1].response.result.tools[0].inputSchema.additionalProperties=true
  expect(await change(drift)).toMatchObject({status:'rejected',reason:'schema',findings:[{rule:'closed'}]})
  const newer=await checkIntake(signedExample(false,8).contract,profile,now)
  expect(compareRevision(contract,newer,now)).toMatchObject({status:'newer',from:7,to:8,pagesChanged:false})
  expect(compareRevision(contract,newer,Date.parse(proof.validUntil)).status).toBe('expired')
})

it('allows an offline exercise only with a current saved register and no unresolved corrections or escalations',async()=>{
  const files=await load()
  const binding={packet:'private',acceptedAt:new Date(now-10000).toISOString(),validUntil:new Date(now+100000).toISOString(),
    reviewVersion:2,validationVersion:1,runVersion:2}
  const exchange={status:'matched',passed:true,connections:2,submissions:2,reads:4} as const
  const local=pilotReport({binding,activity:{pending:0,reconcile:0,drafts:0,blocked:0},externalSpend:0,vendorConnected:false,
    liveRelease:'blocked',humanSignoff:'pending'},
    {status:'matched',passed:true,controls:8,extraHolds:3,actions:4,recovery:8,connections:3},now,
    {catalogue:{passed:true,issues:[]},local:exchange,replay:exchange,controls:{passed:true,
      checks:Object.fromEntries(controlNames.map(key=>[key,true])) as Record<typeof controlNames[number],boolean>}})
  const entry:PilotEntry={version:2,source:'fixture',current:true,pair:'matched',actions:Array(6).fill('request'),
    recordedAt:new Date(now).toISOString(),contractRevision:7}
  const result=pilotAcceptance(local,files,{},[entry],now)!
  expect(result).toMatchObject({exercise:'complete',acceptance:'held',pilot:'hold',vendorConnected:false,
    outstanding:[],languages:{en:'pending','zh-HK':'pending'},vendorContractVerified:false,humanSignoff:'pending'})
  expect(criteria.every(key=>result.checks[key])).toBe(true)
  expect(result.pending).toHaveLength(6)
  expect(json(result)).not.toMatch(/sha256|digest|signature|private|sample_start|capture-1|ticket/i)
  expect(pilotAcceptance(local,files,{},[],now)?.outstanding).toEqual(['saved'])
  expect(pilotAcceptance(local,files,{allowance:'correct'},[entry],now)?.outstanding).toEqual(['saved','followUps'])
  expect(pilotAcceptance(local,files,{},[{...entry,current:false}],now)?.checks.saved).toBe(false)
  expect(pilotAcceptance(local,files,{},[{...entry,contractRevision:9}],now)?.checks.revision).toBe(false)
  expect(pilotAcceptance(local,{...files,origin:undefined},{},[entry],now)?.checks.origin).toBe(false)
  expect(pilotAcceptance(local,{...files,candidate:files.contract},{},[entry],now)?.checks.revision).toBe(false)
  expect(pilotAcceptance(local,files,{},[entry],now+100000)).toBeNull()
})
