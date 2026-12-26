import { expect, it } from 'vitest'
import { assessOrder, type Candidate } from '@/lib/integrations/weekly-review/planning'
import { claimOutlook, utilisation } from '@/lib/integrations/weekly-review/outlook'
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
