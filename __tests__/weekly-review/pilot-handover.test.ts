import {expect,it} from 'vitest'
import {signedExample} from '../../tests/weekly-review/intake-fixture'
import proofs from '../../tests/weekly-review/fixtures/origin-examples.json'
import {checkIntake,readCapture} from '@/lib/integrations/weekly-review/intake'
import {sampleProfile} from '@/lib/integrations/weekly-review/sandbox-mapping'
import {checkOrigin} from '@/lib/integrations/weekly-review/provenance'
import {pilotAcceptance,type PilotEntry} from '@/lib/integrations/weekly-review/pilot-governance'
import {pilotReport} from '@/lib/integrations/weekly-review/pilot'
import {controlNames} from '@/lib/integrations/weekly-review/sandbox-playback'
import {canReview,pilotHandover,reviewState,validFindings} from '@/lib/integrations/weekly-review/pilot-handover'

const now=Date.UTC(2026,11,20)
const recordedAt=new Date(now).toISOString()
const clean=Array(6).fill('clear')
const entry:PilotEntry={version:1,authored:false,authorActive:true,current:true,source:'fixture',contractRevision:7,
  actions:Array(6).fill('request'),recordedAt}
const checked={...entry,review:{recordedAt,active:true,findings:clean}}
const returned:PilotEntry={...entry,review:{recordedAt,active:true,findings:['missing','mismatch','clear','escalate','clear','clear']}}

async function scenario(){
  const raw=signedExample()
  const contract=await checkIntake(raw.contract,sampleProfile,now)
  const capture=await readCapture(JSON.stringify(raw.capture,null,2),contract,sampleProfile,now)
  const origin=await checkOrigin(JSON.stringify(proofs.default7),contract,capture,now)
  const binding={packet:'private-binding',acceptedAt:new Date(now-1000).toISOString(),validUntil:new Date(now+10000).toISOString(),
    reviewVersion:2,validationVersion:1,runVersion:2}
  const exchange={status:'matched',passed:true,connections:2,submissions:2,reads:4} as const
  const local=pilotReport({binding,activity:{pending:0,reconcile:0,drafts:0,blocked:0},externalSpend:0,vendorConnected:false,
    liveRelease:'blocked',humanSignoff:'pending'},
    {status:'matched',passed:true,controls:8,extraHolds:3,actions:4,recovery:8,connections:3},now,
    {catalogue:{passed:true,issues:[]},local:exchange,replay:exchange,controls:{passed:true,
      checks:Object.fromEntries(controlNames.map(key=>[key,true])) as Record<typeof controlNames[number],boolean>}})
  return {local,files:{contract,capture,origin}}
}

it('keeps handover distinct from approval and redacts account, reviewer and file identifiers',async()=>{
  const {local,files}=await scenario()
  const result=pilotHandover(local,files,{},[checked],now)!
  expect(result).toMatchObject({status:'prepared',next:'handover',independent:'checked',exceptions:[],outstanding:[],
    languages:{en:'pending','zh-HK':'pending'},pilot:'hold',acceptance:'held',liveRelease:'blocked',
    humanSignoff:'pending',vendorContractVerified:false,sandboxVerified:false,externalSpend:0})
  expect(result.decisions.every(row=>row.decision==='pending')).toBe(true)
  expect(result.pending).toHaveLength(6)
  expect(JSON.stringify(result)).not.toMatch(/authored|authorActive|reviewer_id|actor_id|accountId|packet|private-binding|signature|digest|sha256|capture-1|ticket/i)
  expect(pilotHandover(local,files,{},[checked],now+10000)).toBeNull()
  expect(pilotHandover(null,files,{},[checked],now)).toBeNull()
})

it('reports open exceptions until a fresh independent review of the correction',async()=>{
  const {local,files}=await scenario()
  const run=(history:PilotEntry[])=>pilotHandover(local,files,{},history,now)!
  expect(run([]).next).toBe('save')
  expect(run([entry]).next).toBe('independent')
  expect(run([returned])).toMatchObject({status:'blocked',next:'correct'})
  expect(run([returned]).exceptions.map(item=>item.gate)).toEqual(['vendorContract','sandboxAccess','allowance'])
  const revised={...entry,version:2}
  expect(run([revised,returned]).exceptions).toHaveLength(3)
  expect(run([revised,returned]).next).toBe('independent')
  expect(run([{...checked,version:2},returned])).toMatchObject({status:'prepared',exceptions:[],reviews:[
    {version:2,state:'checked'},{version:1,state:'returned'}]})
  expect(run([{...checked,authorActive:false}]).next).toBe('replace')
  expect(run([{...checked,current:false}]).status).toBe('blocked')
  expect(run([{...checked,review:{...checked.review,active:false}}]).status).toBe('blocked')
  expect(pilotHandover(local,{...files,origin:undefined},{},[checked],now)?.next).toBe('evidence')
  expect(pilotHandover(local,files,{operations:'correct'},[checked],now)?.next).toBe('save')
})

it('permits only a distinct reviewer on the current matching entry and requires every finding',async()=>{
  const {local,files}=await scenario()
  const assessment=pilotAcceptance(local,files,{},[entry],now)!
  expect(canReview(entry,assessment)).toBe(true)
  for(const item of [checked,returned,{...entry,authored:true},{...entry,current:false},
    {...entry,authorActive:false},{...entry,contractRevision:9}]) expect(canReview(item,assessment)).toBe(false)
  expect(reviewState({...checked,review:{...checked.review,findings:[]}})).toBe('returned')
  expect(validFindings(entry,[])).toBe(false)
  expect(validFindings(entry,Array(6).fill(''))).toBe(false)
  expect(validFindings({...entry,actions:Array(6).fill('correct')},clean)).toBe(false)
  expect(validFindings(entry,clean)).toBe(true)
})
