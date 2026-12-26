import { expect, it } from 'vitest'
import { assessOrder, type Candidate } from '@/lib/integrations/weekly-review/planning'
import { adaptiveOutlook, claimOutlook, utilisation, validateForecast } from '@/lib/integrations/weekly-review/outlook'
import { rankingAccuracy } from '@/lib/integrations/weekly-review/accuracy'
import type { Monitor } from '@/lib/integrations/weekly-review/types'

const counts = { available:4,included:4,classified:4,unknown:0,present:2 }
const base: Candidate = { id:'a',action:'REVIEW_UNMENTIONED_ANSWERS',date:'2026-12-21',counts,escalated:false,overdue:false,stage:'todo' }

it('recomputes positions without votes and with one result omitted without crossing an urgency band',()=>{
  const candidates: Candidate[] = [base,{ ...base,id:'b',action:'REVIEW_CITATION_EVIDENCE' },{...base,id:'c',overdue:true}]
  const history = [{action:base.action,completed:3,higher:0,lower:3,unchanged:0,pending:0,insufficient:0}]
  const ranks=assessOrder(candidates,history,new Map())
  expect(ranks.map(r=>r.id)).toEqual(['c','b','a'])
  expect(ranks[2].reliability).toEqual({withoutVotes:3,best:2,worst:3,historyChecks:1})
  const voted=assessOrder(candidates,[],new Map([['b',{mine:'raise',net:1,votes:1,version:1}]]))
  expect(voted[1].reliability).toMatchObject({withoutVotes:3,best:2,worst:3,historyChecks:0})
  expect(history[0].lower).toBe(3)
})

it('validates votes only against a frozen decisive baseline on disjoint same-week pairs',()=>{
  const point=(id:string,present:number,peer?:string,baselineTied?:boolean)=>({
    id,action:base.action,baseline:counts,latest:{...counts,present},firstWeek:'2026-12-07',
    rank:peer ? {position:1,priority:3,score:0.1,peers:[{id:peer,position:2,reversedByVotes:true,baselineTied}]} : null,
  })
  const stats=rankingAccuracy([
    point('a',4,'b',false),point('b',0,'c',false),point('c',4),
    point('d',1,'e',false),point('e',3),point('f',3,'g',true),point('g',0),
    point('h',3,'i'),point('i',0),point('j',4,'k',false),{...point('k',0),firstWeek:'2026-12-14'},
  ])
  expect(stats.validation).toEqual({matched:2,ranked:1,baseline:1,gained:1,lost:1,neutral:1,legacy:1,differentWeek:1,overlap:1})
  expect(stats.gains).toMatchObject({net:0,changed:2,rate:0,retested:{waiting:2},
    weeks:[{week:'2026-12-07',matched:2,gained:1,lost:1}]})
  expect(rankingAccuracy([]).gains.rate).toBeNull()
  const late=(present:number)=>({'2026-12-14':{...counts,present}})
  const reversal=rankingAccuracy([{...point('a',4,'b',false),weeks:late(0)},{...point('b',0),weeks:late(3)}])
  expect(reversal.gains).toMatchObject({rate:1,net:1,retested:{gained:0,lost:1}})
})

it('suggests a smaller weight only for repeated harm under the active profile with later corroboration',()=>{
  const observations=Array.from({length:5},(_,n)=>[true,false].map(first=>({
    id:n+(first?'a':'b'),action:base.action,baseline:counts,latest:{...counts,present:first?0:4},
    firstWeek:n<3?'2026-12-07':'2026-12-14',weeks:{'2026-12-21':{...counts,present:first?0:4}},
    rank:first?{position:1,priority:3,score:0.1,peers:[{id:n+'b',position:2,reversedByVotes:true,baselineTied:false}]}:null,
  }))).flat()
  expect(rankingAccuracy(observations).optimisation).toMatchObject({losses:5,weeks:2,laterLosses:5,suggestion:'reduced'})
  expect(rankingAccuracy(observations,'reduced').optimisation.suggestion).toBeNull()
  expect(rankingAccuracy(observations.slice(0,8)).optimisation.suggestion).toBeNull()
  expect(rankingAccuracy(observations.map(row=>({...row,weeks:{}}))).optimisation.suggestion).toBeNull()
  expect(rankingAccuracy(observations.map(row=>({...row,firstWeek:'2026-12-07'}))).optimisation.suggestion).toBeNull()
})

it('compares only the last later week in common without rewriting first outcomes',()=>{
  const a = {id:'a',action:base.action,baseline:counts,latest:{...counts,present:3},firstWeek:'2026-12-07',
    weeks:{'2026-12-14':{...counts,present:4},'2026-12-21':{...counts,present:0}},
    rank:{position:1,score:1,priority:3,peers:[{id:'b',position:2,reversedByVotes:false}]}}
  const b = {...a,id:'b',latest:{...counts,present:0},rank:null}
  expect(rankingAccuracy([a,{...b,weeks:{}}]).later.waiting).toBe(1)
  expect(rankingAccuracy([a,{...b,weeks:{'2026-12-14':counts}}]).later.consistent).toBe(1)
  expect(rankingAccuracy([a,b]).later.tied).toBe(1)
  expect(rankingAccuracy([a,{...b,weeks:{'2026-12-21':{...counts,present:4}}}]))
    .toMatchObject({correct:1,later:{changed:1}})
  expect(rankingAccuracy([a,{...b,weeks:{'2026-12-21':{...counts,present:null}}}]).later.inconclusive).toBe(1)
})

const week = (week:string,claims:number,coverage:'none'|'partial'|'full'='full') => ({
  week,claims,coverage,timed:claims,timely:Math.max(0,claims-1),minutes:null,
})

it('validates daily forecast origins without looking ahead and keeps the last-week benchmark separate',()=>{
  const days=Array.from({length:28},(_,i)=>({
    date:new Date(Date.UTC(2026,11,1+i)).toISOString().slice(0,10),claims:i%7 ? 0 : [2,4,6,0][i/7],
  }))
  const first=validateForecast(days.slice(0,21))!
  expect(first).toMatchObject({mae:3,baselineMae:2,bias:-3,wape:0.5,under:1,
    windows:[{start:'2026-12-15',end:'2026-12-21',predicted:3,baseline:4,actual:6}]})
  const all=validateForecast([...days].reverse())!
  expect(all.windows).toHaveLength(8)
  expect(all.windows[0]).toEqual(first.windows[0])
  expect(all.windows[7]).toMatchObject({predicted:4,baseline:6,actual:0})
  expect(validateForecast(days.slice(0,20))).toBeNull()
  expect(validateForecast(days.filter((_,i)=>i!==12))).toBeNull()
  expect(validateForecast(days.map(row=>({...row,claims:0})))).toMatchObject({wape:null,mae:0,bias:0})
})
it('adapts only when there is a sustained error improvement and never uses a partial week',()=>{
  const days=Array.from({length:28},(_,i)=>({
    date:new Date(Date.UTC(2026,11,1+i)).toISOString().slice(0,10),claims:Math.floor(i/7),
  }))
  const trend=[week('2026-12-07',7),week('2026-12-14',14),week('2026-12-21',21),week('2026-12-28',100,'partial')]
  expect(adaptiveOutlook({trend,validation:validateForecast(days)})).toMatchObject({method:'recent',estimate:21,standard:14})
  expect(adaptiveOutlook({trend,validation:validateForecast(days.slice(0,23))})).toMatchObject({method:'mean',estimate:14})
  expect(adaptiveOutlook({trend,validation:validateForecast(days.map(d=>({...d,claims:0})))} )?.method).toBe('mean')
  expect(adaptiveOutlook({trend:trend.slice(-2),validation:null})).toBeNull()
})

it('excludes partial and pre-grant weeks, retains observed zeroes and holds out the latest complete week',()=>{
  const rows=[week('2026-12-07',0),week('2026-12-14',3),week('2026-12-21',5)]
  expect(claimOutlook([rows[0],week('2026-12-28',20,'partial')])).toBeNull()
  expect(claimOutlook([...rows,week('2026-12-28',20,'partial')].reverse())).toEqual({
    weeks:3,estimate:3,low:0,high:5,timed:8,late:2,backtest:{estimate:2,observed:5},
  })
  expect(claimOutlook([rows[0],week('2026-12-14',0),week('2026-11-30',0,'none')]))
    .toMatchObject({estimate:0,timed:0,backtest:null})
})

it('counts whole future owner slots, with previews, opaque reservations, duplicate and outside-hour entries separated',()=>{
  const manager = {canManage:true,manager:true,asOf:'2026-12-11T01:00:00Z',scheduleUntil:'2026-12-14T01:45:00Z',
    assignees:[{id:'a',name:'A'},{id:'b',name:'B'}],items:[{id:'w',ownerId:'a',owner:'A',mine:true}],
    schedule:['2026-12-11T01:30Z','2026-12-11T01:30Z','2026-12-11T02:30Z','2026-12-12T01:30Z']
      .map(start=>({ownerId:'a',name:'A',start,workId:null,elapsed:false})),
  } as Monitor
  const preview=[{workId:'w',version:2,expectedRevision:1,start:'2026-12-14T01:00Z'}]
  const hours={start:1,end:2,weekends:false}
  const team=utilisation(manager,hours,preview)
  expect(team).toMatchObject([{id:'a',available:2,reserved:1,suggested:1,free:0},{id:'b',reserved:0,free:2}])
  expect(team[0].days).toHaveLength(7)
  const own=utilisation({...manager,manager:false},{...hours,weekends:true},preview)
  expect(own).toMatchObject([{id:'a',available:6,reserved:2,suggested:1,free:3}])
  expect(utilisation({...manager,canManage:false},hours,preview)).toEqual([])
  expect(utilisation({...manager,scheduleUntil:manager.asOf},hours,preview)).toEqual([])
})
