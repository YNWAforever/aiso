import { expect, it } from 'vitest'
import { prioritiseRecovery, recommendRecovery } from '@/lib/integrations/weekly-review/recovery-advice'
import { forecastConfidence, forecastReliability } from '@/lib/integrations/weekly-review/outlook'
import { transferAdvice, transferOptions } from '@/lib/integrations/weekly-review/optimizer'
import { rankingAccuracy } from '@/lib/integrations/weekly-review/accuracy'
import type { CustomerRow, Monitor, RecordedForecast } from '@/lib/integrations/weekly-review/types'

const customer = (fields:Partial<CustomerRow>) => ({
  clientId:'one',name:'A',revision:2,state:'active',health:'clear',watch:null,
  overdue:0,blocked:0,exceptions:0,escalations:0,unmeasured:0,awaiting:0,dueSoon:0,
  followup:null,recovery:null,history:[],durability:[],...fields,
} as CustomerRow)

it('prefers active recurring signals, handles quiet weeks and ignores disconnected customers',()=>{
  const warning=customer({blocked:1,exceptions:2,health:'attention',history:[
    {week:'2026-11-23',health:'quiet',overdue:0,exceptions:0,blocked:1,unmeasured:0,escalations:0,open:0},
    {week:'2026-11-30',health:'watch',overdue:0,exceptions:1,blocked:0,unmeasured:0,escalations:0,open:0},
  ]})
  expect(recommendRecovery(warning)).toMatchObject({step:'exceptions',recurring:1,observations:1,count:2})
  expect(recommendRecovery({...warning,state:'expired'})).toBeNull()
  expect(recommendRecovery({...warning,revision:null})).toBeNull()
  expect(recommendRecovery(customer({}))).toBeNull()
  expect(recommendRecovery(customer({watch:'due'}))?.step).toBe('checkpoint')
  expect(recommendRecovery(customer({watch:'gap'}))?.step).toBe('evidence')
  expect(recommendRecovery(customer({state:'expiring'}))?.step).toBe('access')
  expect(recommendRecovery(customer({followup:{owner:null,hours:null,version:0,mine:false},
    durability:[{days:7,state:'pending',opens:'',closes:''}]}))?.step).toBe('owner')
  expect(prioritiseRecovery([customer({watch:'due'}),warning,customer({clientId:'two',watch:'returned',overdue:1})])
    .map(item=>item.advice.step)).toEqual(['overdue','exceptions','checkpoint'])
})

const forecast=(date:number,predicted:number,actual:number|null,standard:number|null,radius:number|null):RecordedForecast=>({
  startsOn:'2026-12-'+String(date).padStart(2,'0'),predicted,actual,method:'weighted',samples:4,standard,radius,
})

it('samples full disjoint windows first, preserving zero actuals and excluding legacy baselines and missing ranges',()=>{
  const rows=[forecast(1,4,0,null,2),forecast(3,10,0,0,2),forecast(8,4,6,2,2),forecast(15,3,8,7,null),
    forecast(22,6,null,5,2)]
  const result=forecastReliability(rows)
  expect(result).toMatchObject({completed:3,overlap:1,paired:2,forecastError:3.5,baselineError:2.5,improved:1,
    worse:1,covered:1,ranged:2,lower:1,higher:0,dates:['2026-12-01','2026-12-08','2026-12-15']})
  expect(forecastReliability(rows.reverse())).toEqual(result)
  expect(forecastReliability([forecast(1,0,null,0,0)])).toMatchObject({completed:0,paired:0,mae:null,baselineError:null})
})

it('assesses only ranged periods for the proposed method and surfaces upper misses separately',()=>{
  const choice=forecast(22,4,null,5,2)
  const rows=[forecast(1,3,7,4,1),forecast(2,4,4,4,1),{...forecast(8,3,3,4,1),method:'mean' as const},
    forecast(15,5,5,5,1),choice]
  expect(forecastConfidence(choice,rows)).toMatchObject({state:'exceeded',covered:1,ranged:2,above:1,below:0,upper:6})
  expect(forecastConfidence(choice,rows).interval?.lower).toBeCloseTo(0.09453,4)
  expect(forecastConfidence(choice,[]).state).toBe('unverified')
  expect(forecastConfidence({...choice,radius:null},rows)).toMatchObject({state:'noRange',upper:null})
  expect(forecastConfidence(choice,[rows[1]]).state).toBe('limited')
})

it('offers distinct feasible owners for one job while respecting capacity and occupied time',()=>{
  const data={active:true,manager:true,canManage:true,asOf:'2026-12-07T00:30Z',scheduleUntil:'2026-12-08T00:00Z',
    items:[{id:'work',stage:'todo',ownerId:'current',due:'2026-12-07',revision:1,version:2}],
    assignees:['current','a','b','c','d','e'].map(id=>({id,open:id==='current'?5:0,limit:id==='b'?0:4,
      capacityVersion:0,overdue:0,dueSoon:0})),ranking:[],
    schedule:[{ownerId:'a',start:'2026-12-07T01:00Z'}],
  } as unknown as Monitor
  const options=transferOptions(data,{start:1,end:2,weekends:false})
  expect(options.map(row=>row.ownerId)).toEqual(['a','c','d'])
  expect(options[0].start).toBe('2026-12-07T01:30Z')
  expect(options.every(row=>row.workId==='work')).toBe(true)
  expect(transferAdvice(data,options[0])).toMatchObject({remaining:3,warning:'available',completed:0})
  expect(transferOptions({...data,manager:false},{start:1,end:2,weekends:false})).toEqual([])
})

it('separates different activations of the same profile and never borrows losses for a restored policy',()=>{
  const baseline={present:2,classified:3,available:3,included:3,unknown:0}
  const items=Array.from({length:5},(_,i)=>[true,false].map(leading=>({
    id:i+(leading?'a':'b'),action:'REVIEW_UNMENTIONED_ANSWERS' as const,baseline,
    firstWeek:i<2?'2026-11-30':'2026-12-07',latest:{...baseline,present:leading?1:3},
    weeks:{'2026-12-14':{...baseline,present:leading?1:3}},
    rank:leading?{position:1,priority:3,score:0.1,policy:{profile:'reduced' as const,version:1},
      peers:[{id:i+'b',position:2,baselineTied:false,reversedByVotes:true}]}:null,
  }))).flat()
  const original=rankingAccuracy(items,'reduced',1)
  expect(original.optimisation.suggestion).toBe('evidence')
  const restored=rankingAccuracy(items,'reduced',3)
  expect(restored.optimisation).toMatchObject({suggestion:null,losses:0})
  expect(restored.scores).toMatchObject([{version:1,started:5,matched:5,correct:0,baseline:5,lost:5}])
})
