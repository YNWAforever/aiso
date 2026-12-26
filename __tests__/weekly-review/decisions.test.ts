import { expect, it } from 'vitest'
import { prioritiseRecovery, recommendRecovery } from '@/lib/integrations/weekly-review/recovery-advice'
import { forecastReliability } from '@/lib/integrations/weekly-review/outlook'
import { rankingAccuracy } from '@/lib/integrations/weekly-review/accuracy'
import type { CustomerRow, RecordedForecast } from '@/lib/integrations/weekly-review/types'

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
