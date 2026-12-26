import {expect,it,vi} from 'vitest'
import { withDecisionOutcomes } from '@/lib/integrations/weekly-review/ranking-outcomes'
import { recalibration,correctionResults } from '@/lib/integrations/weekly-review/outlook'
import { adviseTransfers } from '@/lib/integrations/weekly-review/optimizer'
import { compatibilitySample } from '@/lib/integrations/weekly-review/compatibility'
import { inspectConformance } from '@/lib/integrations/weekly-review/conformance'
import type {Monitor,RecordedForecast} from '@/lib/integrations/weekly-review/types'

const baseline={present:1,classified:2,included:2,available:2,unknown:0}
const observation=(version:number)=>({
  rank:{policy:{profile:'reduced' as const,version},position:1,priority:3,score:0,peers:[]},
  baseline,action:'REVIEW_UNMENTIONED_ANSWERS' as const,latest:{...baseline,present:2},
  firstWeek:'2026-11-02',weeks:{'2026-11-09':{...baseline,present:2}},
})
const entry={profile:'reduced' as const,version:3,kind:'keep' as const,previous:null,recordedAt:null,manager:null,reviewAt:null}

it('separates starts by exact policy version and uses the latest later week to confirm an initial gain',()=>{
  const rows:Parameters<typeof withDecisionOutcomes>[1]=[observation(1),observation(2),{...observation(2),latest:null},
    {...observation(3),weeks:{'2026-11-16':baseline,'2026-11-09':{...baseline,present:2}}},
    {...observation(3),weeks:{}},{...observation(3),action:'REVIEW_CITATION_EVIDENCE' as const},observation(4)]
  const [saved]=withDecisionOutcomes([entry],rows)
  expect(saved.outcomes).toMatchObject({trial:{started:2,higher:1,retained:1,pending:1},
    decision:{started:3,higher:2,retained:0,reversed:1,unconfirmed:1,insufficient:1}})
  expect(saved.outcomes?.actions).toHaveLength(2)
  expect(saved.outcomes?.actions[0]).toMatchObject({trial:{started:0},decision:{insufficient:1}})
  expect(withDecisionOutcomes([{...entry,kind:'manual'}],rows)[0].outcomes).toBeUndefined()
  expect(withDecisionOutcomes([{...entry,kind:'restore'}],[])[0].outcomes?.trial.started).toBe(0)
  expect(entry).not.toHaveProperty('outcomes')
})

const week=(day:number,actual:number|null):RecordedForecast=>({
  startsOn:'2026-11-'+String(day).padStart(2,'0'),method:'mean',predicted:3,actual,samples:3,radius:2,standard:4,
})
const forecast={startsOn:'2026-11-23',method:'mean' as const,predicted:4,standard:4,samples:4,radius:1}
it('moves by only one claim after two directional misses under the same method',()=>{
  const recent=[week(8,8),week(15,4)]
  expect(recalibration(forecast,recent)).toEqual({...forecast,predicted:5,basePrediction:4,samples:2,radius:null})
  expect(recalibration(forecast,[week(8,2),week(15,0)])?.predicted).toBe(3)
  expect(recalibration({...forecast,predicted:0},[week(8,2),week(15,0)])).toBeNull()
  expect(recalibration({...forecast,method:'recent'},recent)).toBeNull()
  expect(recalibration(forecast,[...recent,week(23,null)])).toBeNull()
  expect(recalibration(forecast,[week(8,4),week(15,3)])).toBeNull()
  expect(recalibration(forecast,[week(8,4),week(15,null)])).toBeNull()
  expect(recalibration(forecast,[week(8,4),week(10,7)])).toBeNull()
  expect(recalibration(forecast,[week(1,4),week(15,7)])).toBeNull()
})

it('uses original predictions to avoid compounding and scores corrected estimates only at completion',()=>{
  const history=[{...week(8,4),basePrediction:4},{...week(15,4),basePrediction:2}]
  expect(recalibration(forecast,history)).toBeNull()
  expect(correctionResults([...history,week(1,3),{...week(22,null),basePrediction:4}]))
    .toEqual({total:3,better:1,worse:1,pending:1})
})

function transfers(){
  return {active:true,manager:true,canManage:true,asOf:'2026-12-07T00:30Z',scheduleUntil:'2026-12-08T02:00Z',
    items:[{id:'first',stage:'todo',ownerId:'owner',due:'2026-12-09',revision:1,version:2}],
    assignees:['owner','a'].map((id,i)=>({id,open:i===0?6:0,limit:4,capacityVersion:0,overdue:0,dueSoon:0})),
    ranking:[],schedule:[],allocationResults:{owners:[],strategies:['spread','compact','earliest'].map(strategy=>({
      strategy,onTime:strategy==='compact'?5:4,overdue:0,reassigned:strategy==='compact'?0:1,late:0,
    }))}} as unknown as Monitor
}
const hours={start:1,end:3,weekends:false}
it('uses history only for tied feasible plans with enough resolved transfers in each strategy',()=>{
  const data=transfers()
  const before=JSON.stringify(data)
  expect(adviseTransfers(data,hours)).toMatchObject({basis:'history',best:{strategy:'compact',urgent:1}})
  expect(JSON.stringify(data)).toBe(before)
  data.allocationResults!.strategies[0].onTime=3
  expect(adviseTransfers(data,hours)).toMatchObject({basis:'even',best:{strategy:'spread'}})
  expect(adviseTransfers({...data,manager:false},hours)).toBeNull()
  data.assignees[1].limit=0
  expect(adviseTransfers(data,hours)).toBeNull()
})

it('places a useful deadline buffer above past results',()=>{
  const data=transfers()
  data.schedule=[{ownerId:'a',start:'2026-12-07T01:00Z'},{ownerId:'a',start:'2026-12-08T01:30Z'}] as Monitor['schedule']
  expect(adviseTransfers(data,hours)?.best.minimum).toBeGreaterThan(60)
})

const binding={packet:'private-packet',acceptedAt:'2026-12-01T00:00:00Z',validUntil:'2026-12-02T00:00:00Z',
  reviewVersion:2,runVersion:2,validationVersion:1}
const now=Date.parse(binding.acceptedAt)
const json=JSON.stringify(compatibilitySample(binding))

it('detects each controlled mutation for a conforming copy, without network access or leaking references',()=>{
  const network=vi.spyOn(globalThis,'fetch').mockRejectedValue(Error('offline'))
  try {
    const sample=JSON.parse(json.replaceAll('sample-run-1','private-receipt'))
    sample.actions.cases.reverse()
    sample.recovery.tests.reverse()
    const result=inspectConformance(JSON.stringify(sample),binding,now)
    expect(result.proof).toMatchObject({passed:true,vendorConnected:false,externalSpend:0,liveVerified:false,liveRelease:'blocked'})
    expect(result.proof?.checks).toEqual({allowance:true,handshake:true,catalogue:true,responseId:true,
      resubmit:true,receipt:true,scope:true,budget:true})
    expect(JSON.stringify(result)).not.toMatch(/private-packet|private-receipt|example-1|http/i)
    expect(network).not.toHaveBeenCalled()
    expect(JSON.stringify(compatibilitySample(binding))).toBe(json)
  } finally {network.mockRestore()}
})

it('withholds conformance results on stale, invalid, oversized and reused evidence',()=>{
  expect(inspectConformance(json,binding,Date.parse(binding.validUntil)).proof).toBeNull()
  expect(inspectConformance(json,{...binding,validationVersion:2},now).proof).toBeNull()
  for (const text of ['{',null,json.replaceAll('sample-run-1','example-1'),json.replace('"maxUnits":0','"maxUnits":1')]) {
    expect(inspectConformance(text,binding,now).proof).toBeNull()
  }
})
