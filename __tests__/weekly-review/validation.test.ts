import {expect,it} from 'vitest'
import {freezeRank,rankingAccuracy} from '@/lib/integrations/weekly-review/accuracy'
import {rankRecommendations} from '@/lib/integrations/weekly-review/planning'
import {methodAccuracy} from '@/lib/integrations/weekly-review/outlook'
import {compareSchedules,previewBookings,proposeAllocation,transferOptions} from '@/lib/integrations/weekly-review/optimizer'
import type {Monitor,RecordedForecast} from '@/lib/integrations/weekly-review/types'

const baseline={present:2,classified:3,available:3,included:3,unknown:0}
const action='REVIEW_UNMENTIONED_ANSWERS' as const
const policy={profile:'evidence' as const,version:2}
const outcome=(id:string,present:number,week='2026-11-30')=>({
  id,action,baseline,firstWeek:week,latest:{...baseline,present},rank:null,
})

it('compares the actual prior vote weight on the same two starts, independent of subsequent feedback',()=>{
  const feedback=new Map([['b',{net:1,votes:1,mine:null,version:1}]])
  const items=['a','b'].map((id,i)=>({id,stage:'todo' as const,date:'2026-11-30',overdue:false,escalated:false,
    action,counts:{...baseline,present:2+i}}))
  const ranking=rankRecommendations(items,[],feedback,'evidence')
  const rank=freezeRank(ranking,'a',policy,'standard')!
  expect(rank.peers[0]).toMatchObject({trialOrder:-1,reversedByVotes:false})
  feedback.clear()
  const leading={...outcome('a',3),rank}
  expect(rankingAccuracy([leading,outcome('b',1)],'evidence',2).trial)
    .toMatchObject({matched:1,trialCorrect:1,priorCorrect:0,gained:1,lost:0})
  expect(rankingAccuracy([{...leading,latest:baseline},outcome('b',3)],'evidence',2).trial)
    .toMatchObject({matched:1,trialCorrect:0,priorCorrect:1,gained:0,lost:1})
  expect(rankingAccuracy([leading,outcome('b',1)],'evidence',4).trial.matched).toBe(0)
})

it('keeps ties, incomplete pairs, legacy evidence, other weeks and shared items out of the trial denominator',()=>{
  const peers=['b','c','d','e'].map((id,i)=>({id,position:i+2,reversedByVotes:false,trialOrder:1}))
  const rank={position:1,score:0,policy,priority:3,peers}
  const first={...outcome('a',3),rank}
  const read=(row:typeof first)=>rankingAccuracy([row,outcome('b',1),outcome('c',1),outcome('d',1,'2026-12-07')],'evidence',2).trial
  expect(read(first)).toMatchObject({matched:1,overlap:1,otherWeek:1,pending:1,priorCorrect:1,trialCorrect:1})
  expect(read({...first,rank:{...rank,peers:peers.map(p=>({...p,trialOrder:0}))}})).toMatchObject({matched:0,tied:3})
  expect(rankingAccuracy([{...first,rank:{...rank,peers:[{id:'b',position:2,reversedByVotes:false}]}},
    outcome('b',1)],'evidence',2).trial).toMatchObject({matched:0,missing:1})
})

it('scores a single global set of disjoint periods before comparing saved forecasts by method',()=>{
  const f=(date:number,method:RecordedForecast['method'],actual:number|null,standard:number|null):RecordedForecast=>({
    startsOn:'2026-12-'+String(date).padStart(2,'0'),predicted:2,actual,method,standard,radius:1,samples:4,
  })
  const history=[f(1,'mean',0,2),f(2,'recent',10,10),f(8,'recent',4,1),f(15,'recent',2,null),f(22,'weighted',null,1)]
  const rows=methodAccuracy(history)
  expect(rows).toMatchObject([
    {method:'mean',completed:1,mae:2,bias:2,exact:0,over:1,under:0,improved:0},
    {method:'recent',completed:2,mae:1,bias:-1,exact:1,over:0,under:1,paired:1,improved:1},
  ])
  expect(methodAccuracy(history.reverse())).toEqual(rows)
  expect(methodAccuracy([])).toEqual([])
})

const data={active:true,manager:true,canManage:true,asOf:'2026-12-07T00:30Z',scheduleUntil:'2026-12-08T02:00Z',
  items:['first','second'].map(id=>({id,stage:'todo',ownerId:'owner',due:'2026-12-09',revision:1,version:2})),
  assignees:['owner','a','b','c'].map((id,i)=>({id,open:i===0?6:i-1,limit:id==='c'?2:4,capacityVersion:0,overdue:0,dueSoon:0})),
  ranking:[],schedule:['a','owner'].map(ownerId=>({ownerId,start:'2026-12-07T01:00Z'})),
} as unknown as Monitor

it('keeps the earliest plan inside permission expiry and reports the smallest post-review buffer',()=>{
  const hours={start:1,end:3,weekends:false,earliest:true}
  expect(previewBookings(data,hours).slots.map(s=>s.start)).toEqual(['2026-12-07T01:30Z','2026-12-07T02:00Z'])
  const rows=compareSchedules(data,hours)
  expect(rows.find(r=>r.strategy==='earliest')).toMatchObject({placed:2,blocks:1,tight:0,minimum:1410})
  expect(rows[2]).toMatchObject({strategy:'spread',placed:2,tight:1,minimum:30})
  expect(compareSchedules({...data,scheduleUntil:'2026-12-07T01:55Z'},hours)[0]).toMatchObject({placed:0,minimum:null})
})

it('uses earlier eligible recipients across the whole team and reserves each slot exactly once',()=>{
  const hours={start:1,end:3,weekends:false}
  expect(transferOptions(data,hours)[0].ownerId).toBe('a')
  const early={...hours,earliest:true}
  expect(transferOptions(data,early).map(r=>r.ownerId)).toEqual(['b','a'])
  expect(proposeAllocation(data,early)).toMatchObject([{ownerId:'b',start:'2026-12-07T01:00Z'},
    {ownerId:'a',start:'2026-12-07T01:30Z'}])
  expect(proposeAllocation({...data,manager:false},early)).toEqual([])
})
