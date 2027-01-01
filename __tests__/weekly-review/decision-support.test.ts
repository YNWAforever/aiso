import {describe,expect,it,vi} from 'vitest'
import {rankingAccuracy,trialAdvice} from '@/lib/integrations/weekly-review/accuracy'
import {forecastDrift} from '@/lib/integrations/weekly-review/outlook'
import {compareCompatibility,compatibilitySample} from '@/lib/integrations/weekly-review/compatibility'
import {onboardingBytes} from '@/lib/integrations/weekly-review/onboarding'
import type {RecordedForecast} from '@/lib/integrations/weekly-review/types'

it('requires distinct weeks and a decisive interval even when the trial has more gains',()=>{
  expect(trialAdvice({gained:5,lost:0}).state).toBe('limited')
  expect(trialAdvice({gained:5,lost:0,weeks:1}).state).toBe('limited')
  expect(trialAdvice({gained:4,lost:0,weeks:2}).state).toBe('limited')
  expect(trialAdvice({gained:5,lost:2,weeks:2}).state).toBe('uncertain')
  expect(trialAdvice({gained:5,lost:0,weeks:2}).state).toBe('keep')
  expect(trialAdvice({gained:0,lost:5,weeks:2}).state).toBe('restore')
})

it('counts weeks only for changed pairs with comparable results',()=>{
  const baseline={present:1,classified:2,included:2,available:2,unknown:0}
  const items=Array.from({length:6},(_,i)=>[true,false].map(first=>({
    id:i+(first?'a':'b'),baseline,latest:{...baseline,present:first?2:0},
    action:'REVIEW_UNMENTIONED_ANSWERS' as const,firstWeek:i<3?'2026-11-02':i<5?'2026-11-09':'2026-11-16',
    rank:first ? {position:1,priority:3,score:0,policy:{profile:'reduced' as const,version:1},
      peers:[{id:i+'b',position:2,trialOrder:i===5?1:-1,reversedByVotes:false}]} : null,
  }))).flat()
  const {trial}=rankingAccuracy(items,'reduced',1)
  expect(trial).toMatchObject({weeks:2,matched:6,gained:5,lost:0})
  expect(trialAdvice(trial).state).toBe('keep')
})

const week=(days:number,error:number):RecordedForecast=>({
  startsOn:new Date(Date.UTC(2026,11,31-days)).toISOString().slice(0,10),predicted:4+error,actual:4,
  method:'mean',standard:3,samples:4,radius:2,
})
const tomorrow='2027-01-01'
it('compares adjacent complete weeks, ignores overlap and does not score unfinished forecasts',()=>{
  const history=[week(28,0),week(27,90),week(21,0),week(14,-2),week(7,-4),{...week(1,9),actual:null}]
  const drift=forecastDrift(history.reverse(),tomorrow)
  expect(drift).toMatchObject({state:'worse',direction:'under',mixed:false,delta:3,
    previous:{mae:0,bias:0},recent:{mae:3,bias:-3}})
  expect(drift.periods).toHaveLength(4)
  expect(forecastDrift([week(28,4),week(21,-4),week(14,1),{...week(7,1),method:'recent'}],tomorrow))
    .toMatchObject({state:'better',direction:'over',mixed:true,delta:-3})
  expect(forecastDrift([week(28,0),week(21,0),week(14,1),week(7,0)],tomorrow))
    .toMatchObject({state:'steady',direction:'none',delta:0.5})
})

it('breaks comparison at a gap or stale week, retaining a recent directional warning',()=>{
  expect(forecastDrift([week(35,1),week(28,2),week(14,2),week(7,1)],tomorrow))
    .toMatchObject({state:'limited',delta:null,direction:'over',previous:{completed:0}})
  expect(forecastDrift([week(35,1),week(28,1),week(21,1),week(14,1)],tomorrow))
    .toMatchObject({state:'limited',direction:'none',periods:[]})
  expect(forecastDrift([],tomorrow).delta).toBeNull()
})

describe('offline compatibility comparison',()=>{
  const binding={packet:'private-binding',runVersion:2,reviewVersion:1,validationVersion:1,
    acceptedAt:'2026-12-01T00:00:00Z',validUntil:'2026-12-02T00:00:00Z'}
  const now=Date.parse(binding.acceptedAt)
  const source=JSON.stringify(compatibilitySample(binding))
  const compare=(text:string)=>compareCompatibility(text,binding,now)

  it('permits different request IDs, case order and unique receipts without contacting a provider',()=>{
    const fetch=vi.spyOn(globalThis,'fetch').mockRejectedValue(Error('offline'))
    try {
      const sample=JSON.parse(source.replaceAll('sample-run-1','changed-receipt'))
      sample.actions.cases.reverse()
      sample.recovery.tests.reverse()
      const hello=sample.session.connections[0].hello
      hello.request.id=hello.response.id=999
      const report=compare(JSON.stringify(sample))
      expect(report).toMatchObject({status:'compatible',passed:true,liveRelease:'blocked',vendorConnected:false,
        externalSpend:0,liveVerified:false,counts:{actions:4,recovery:8,connections:3}})
      expect(JSON.stringify(report)).not.toMatch(/private-binding|changed-receipt|example-1/)
      expect(fetch).not.toHaveBeenCalled()
    } finally {fetch.mockRestore()}
  })

  it('detects receipt reuse across otherwise valid suites without echoing values',()=>{
    const result=compare(source.replaceAll('sample-run-1','example-1'))
    expect(result).toMatchObject({passed:false,status:'mismatch',checks:{distinct:false,actions:true,reconnect:true,recovery:true}})
    expect(JSON.stringify(result)).not.toContain('example-1')
  })

  it('rejects stale or different evidence, extra settings and oversized inputs',()=>{
    expect(compareCompatibility(source,binding,Date.parse(binding.validUntil)).status).toBe('evidence')
    expect(compareCompatibility(source,{...binding,validationVersion:2},now).status).toBe('evidence')
    expect(compareCompatibility(source,{...binding,packet:'other'},now).status).toBe('evidence')
    expect(compare(JSON.stringify({...JSON.parse(source),endpoint:'private'})).status).toBe('format')
    expect(compare(source.replace('"externalSpend":0','"externalSpend":2')).status).toBe('format')
    expect(compare('界'.repeat(Math.ceil(onboardingBytes/3))).status).toBe('size')
    expect(compare('{').status).toBe('format')
  })

  it('reports contract, action, reconnect and recovery drift independently',()=>{
    const candidate=JSON.parse(source)
    candidate.contract.tools[0].inputSchema.additionalProperties=true
    candidate.actions.cases[0].transcript.exchanges[1].response.id=73
    candidate.session.connections[1].catalogue.response.result.nextCursor='unapproved'
    candidate.recovery.tests.pop()
    expect(compare(JSON.stringify(candidate))).toMatchObject({status:'mismatch',
      checks:{contract:false,actions:false,reconnect:false,recovery:false,distinct:false}})
    expect(compare(source).passed).toBe(true)
  })
})
