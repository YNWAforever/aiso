import {expect,it,vi} from 'vitest'
import {createHash} from 'node:crypto'
import {signedExample} from '../../tests/weekly-review/intake-fixture'
import proofs from '../../tests/weekly-review/fixtures/origin-examples.json'
import {sampleProfile} from '@/lib/integrations/weekly-review/sandbox-mapping'
import {readDelivery,intakePlan} from '@/lib/integrations/weekly-review/delivery-set'
import catalogue from '../../tests/weekly-review/fixtures/independent-catalogue.json'
import {pairComparison} from '@/lib/integrations/weekly-review/handover-freshness'

const now=Date.UTC(2026,11,20)
const {contract,capture}=signedExample()
const file=(text:string)=>new File([text],'unrelated name.json')
const discovery=file(contract),messages=file(JSON.stringify(capture,null,2)),origin=file(JSON.stringify(proofs.default7))
const read=(files:File[])=>readDelivery(files,sampleProfile,()=>now)

it('checks an optional flat catalogue against all four boundaries and binds the exact selection',async()=>{
  const original=JSON.stringify(catalogue)
  const binding={packet:'local-review',acceptedAt:new Date(now-1).toISOString(),validUntil:new Date(now+10000).toISOString(),
    reviewVersion:1,runVersion:1,validationVersion:1}
  const packets=[]
  for(const selection of [[origin,file(original),discovery,messages],[messages,discovery,file(original)],
    [file(original+' '),messages,discovery],[messages,discovery]]){
    const result=await read(selection)
    if(result.status!=='matched') throw Error(result.status)
    const plan=intakePlan(result.files,now)
    expect(plan.catalogue).toEqual(selection.length===2?{status:'absent',boundaries:[]}:
      {status:'matched',boundaries:['submitInput','submitOutput','readInput','readOutput']})
    expect(plan.vendorContractVerified).toBe(false)
    expect(JSON.stringify(plan)).not.toMatch(/sample_start|capture-1|digest|signature|sha256|ticket/i)
    packets.push(await pairComparison(binding,result.files,now))
    if(selection.length>2){
      expect(intakePlan(result.files,Date.UTC(2030,0,1)).catalogue.status).toBe('stale')
      const other=await read([discovery,file(JSON.stringify(capture))])
      if(other.status!=='matched') throw Error('missing pair')
      const changed={...result.files,capture:other.files.capture}
      expect(intakePlan(changed,now).catalogue.status).toBe('stale')
      expect(await pairComparison(binding,changed,now)).toBeUndefined()
    }
  }
  expect(packets.every(Boolean)).toBe(true)
  expect(packets[0]).toBe(packets[1])
  expect(new Set(packets).size).toBe(3)
})
it('refuses catalogue drift and extra files with only controlled diagnostics',async()=>{
  const good=file(JSON.stringify(catalogue))
  const change=structuredClone(catalogue)
  const submit=change.tools.find(tool=>tool.name===sampleProfile.aliases.tools.submit)!
  submit.outputSchema.additionalProperties=true
  const failed=await read([discovery,messages,origin,file(JSON.stringify(change))])
  expect(failed).toMatchObject({status:'catalogue',issues:['submitOutput'],
    findings:[{field:'root',boundary:'submitOutput',rule:'closed'}]})
  expect(failed).not.toHaveProperty('files')
  expect(JSON.stringify(failed)).not.toMatch(/sample_|digest|ticket|capture-1|sha256|signature/i)
  expect(await read([good,good,messages,discovery])).toEqual({status:'duplicate'})
  expect(await read([good,good,messages,discovery,origin])).toEqual({status:'count'})
  expect(await read([messages,discovery,file(JSON.stringify({...catalogue,maxUnits:1}))])).toMatchObject({status:'catalogue',issues:['allowance']})
})

it('classifies by content, rechecks all eight controls and reports only the next offline step',async()=>{
  for(const selection of [[origin,messages,discovery],[messages,discovery,origin],[discovery,origin,messages]]){
    const result=await read(selection)
    if(result.status!=='matched') throw Error(result.status)
    const plan=intakePlan(result.files,now)
    expect(plan).toMatchObject({next:'example',checks:8,source:'fixture',revision:7,owner:'integration',
      pilot:'hold',vendorContractVerified:false,humanSignoff:'pending',externalSpend:0})
    expect(JSON.stringify(plan)).not.toMatch(/digest|ticket|name.json|capture-1|sha256|signature|sample_start/i)
    expect(intakePlan(result.files,Date.parse(plan.reviewUntil!)).next).not.toBe('example')
    expect(intakePlan({...result.files,candidate:result.files.contract},now).next).toBe('revision')
  }
})
it('accepts a structurally matching sanitised pair solely for unverified review',async()=>{
  const text=contract.replace('"fixture"','"sanitised"')
  const pair=[file(text),file(JSON.stringify({...capture,source:'sanitised',
    contractSha256:createHash('sha256').update(text).digest('hex')}))]
  const result=await read(pair.reverse())
  if(result.status!=='matched') throw Error(result.status)
  expect(intakePlan(result.files,now)).toMatchObject({next:'vendor',source:'sanitised',checks:8,pilot:'hold'})
  expect(await read([...pair,origin])).toEqual({status:'origin'})
  const example=await read([messages,discovery])
  if(example.status!=='matched') throw Error(example.status)
  expect(intakePlan(example.files,now).next).toBe('origin')
})
it('does not retain a partial set for duplicates, mixed revisions, bad receipts or malformed input',async()=>{
  for(const [files,status] of [
    [[discovery],'count'],[[messages,messages],'duplicate'],[[discovery,origin],'missing'],
    [[discovery,messages,file('{"format":"other"}')],'format'],
    [[file('\uFEFF'+contract),messages],'format'],
    [[file(contract.replace('"revision": 7','"revision": 7,"revision": 7')),messages],'format'],
    [[file(contract+' '),messages],'capture'],[[file(signedExample(false,8).contract),messages],'capture'],
    [[discovery,messages,file(JSON.stringify(proofs.default8))],'origin'],
    [[discovery,file(JSON.stringify({...capture,frames:[]}))],'capture'],
    [[file(contract.replace('sample_start','unexpected')),messages],'contract'],
  ] as const) expect(await read([...files])).toEqual({status})
})
it('checks size before reading and fails closed if the contract expires during validation',async()=>{
  const huge=file('x'.repeat(96*1024+1))
  const readBytes=vi.spyOn(huge,'arrayBuffer')
  expect(await read([huge,discovery])).toEqual({status:'size'})
  expect(readBytes).not.toHaveBeenCalled()
  const clock=vi.fn().mockReturnValueOnce(now).mockReturnValue(Date.UTC(2030,0,1))
  expect(await readDelivery([messages,discovery],sampleProfile,clock)).toEqual({status:'expired'})
})
