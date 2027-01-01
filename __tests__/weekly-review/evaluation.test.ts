import { expect, it } from 'vitest'
import { confidenceRange, freezeRank, rankingAccuracy } from '@/lib/integrations/weekly-review/accuracy'
import { rankRecommendations, type Candidate } from '@/lib/integrations/weekly-review/planning'
import { planSlots } from '@/lib/integrations/weekly-review/optimizer'

const counts = { present:2, classified:4, unknown:0, included:4, available:4 }
const item: Candidate = { id:'a', action:'REVIEW_UNMENTIONED_ANSWERS', stage:'todo', counts,
  date:'2026-12-14', overdue:false, escalated:false }
const ranking = rankRecommendations([item,{ ...item,id:'b',counts:{...counts,present:3} },{ ...item,id:'c',overdue:true },
  { ...item,id:'d',stage:'in_progress' },{ ...item,id:'e',stage:'accepted' }],[])
const observed = (id:string,present:number | null) => ({
  id, action:item.action, baseline:counts, latest:present === null ? null : { ...counts,present },
  rank:freezeRank(ranking,id),
})

it('reports a bounded Wilson interval and does not reuse work in its sample', () => {
  expect(confidenceRange(0,0)).toBeNull()
  expect(confidenceRange(1,1)?.lower).toBeCloseTo(0.20655,4)
  expect(confidenceRange(5,10)?.upper).toBeCloseTo(0.76341,4)
  expect(confidenceRange(0,10)?.upper).toBeLessThan(0.5)
  expect(confidenceRange(10,10)?.lower).toBeGreaterThan(0.5)
  const first = observed('a',4)
  first.rank!.peers.push({id:'c',position:4,reversedByVotes:false})
  const stats = rankingAccuracy([first,observed('b',0),observed('c',1)])
  expect(stats).toMatchObject({correct:2,confidence:{sample:1,wins:1,signal:'uncertain'}})
  expect(rankingAccuracy([first]).confidence).toMatchObject({sample:0,range:null,signal:'none'})
})

it('records only comparable pending peers, with no retroactive prediction for older work or drafts', () => {
  expect(ranking.map(r=>r.id)).toEqual(['c','a','d','e','b'])
  expect(freezeRank(ranking,'a')).toMatchObject({ position:2,peers:[{id:'b',position:5,reversedByVotes:false}] })
  expect(freezeRank(ranking,'d')).toBeNull()
  expect(freezeRank(ranking,'e')).toBeNull()
  expect(freezeRank(ranking,'not-shown')).toBeNull()
  expect(rankingAccuracy([observed('d',3)])).toMatchObject({ tracked:0,correct:0 })
  expect(rankingAccuracy([observed('a',3),observed('b',0),observed('c',4)])).toMatchObject({
    correct:1,reversed:0,tracked:3,bands:[{measured:1,improved:1},{measured:2,improved:1}],
  })
})

it('excludes arbitrary ID tie-breaks and measures feedback only if it reversed an evidence ordering', () => {
  const peer = { ...item,id:'b' }
  expect(freezeRank(rankRecommendations([item,peer],[]),'a')?.peers).toEqual([])
  const order = rankRecommendations([item,{ ...peer,counts:{ ...counts,present:3 } }],[],
    new Map([['b',{ version:1,votes:1,mine:'raise',net:1 }]]))
  const b = { ...observed('b',4),rank:freezeRank(order,'b') }
  const a = { ...observed('a',0),rank:null }
  expect(rankingAccuracy([a,b])).toMatchObject({votesHelped:1,votesHurt:0,correct:1})
  expect(rankingAccuracy([{ ...observed('a',4),rank:null },{ ...observed('b',0),rank:b.rank }]))
    .toMatchObject({votesHelped:0,votesHurt:1,reversed:1})
})

it('counts pairs once, excludes ties, absent peers and missing measurements, and reports inversions', () => {
  const a = observed('a',1)
  expect(rankingAccuracy([observed('b',4),a])).toMatchObject({ correct:0,reversed:1 })
  expect(rankingAccuracy([a,observed('b',0)])).toMatchObject({ tied:1,correct:0,reversed:0 })
  expect(rankingAccuracy([a,observed('b',null)])).toMatchObject({ awaiting:1,pending:1 })
  expect(rankingAccuracy([a])).toMatchObject({ pending:0,tied:0,reversed:0 })
  expect(rankingAccuracy([a,{ ...observed('b',4),action:'REVIEW_CITATION_EVIDENCE' }]))
    .toMatchObject({ insufficient:1,inconclusive:1,correct:0 })
})

const work = { ownerId:'one', mine:true, stage:'todo' as const, id:'a', attention:null,
  scheduledAt:null,due:'2026-12-09' }
const input = { asOf:'2026-12-07T00:45Z',scheduleUntil:'2026-12-20T00:00Z',manager:true,canManage:true,
  ranking:[{id:'b'},{id:'a'}], items:[work,{...work,id:'b'},{...work,id:'c',due:'2026-12-07'}],
  schedule:[{ ownerId:'one',start:'2026-12-07T01:00:00Z' }] }
const hours = { start:1,end:2,weekends:false }

it('respects deadlines before rank, spreads bookings, and leaves occupied work untouched', () => {
  const planned = planSlots(input,hours)
  expect(planned.map(row => [row.id,row.start])).toEqual([
    ['c','2026-12-07T01:30Z'],['b','2026-12-08T01:00Z'],['a','2026-12-09T01:00Z'],
  ])
  expect(planSlots({ ...input,items:[...input.items].reverse() },hours)).toEqual(planned)
  expect(input.schedule).toHaveLength(1)
  expect(planSlots({ ...input,items:[{ ...work,scheduledAt:'2026-12-07T01:00Z' }] },hours)).toEqual([])
})

it('packs adjacent reviews and fills a gap without sacrificing an earlier deadline', () => {
  const compact = planSlots(input,{...hours,end:4,compact:true})
  expect(compact.map(s=>s.start)).toEqual(['2026-12-07T01:30Z','2026-12-07T02:00Z','2026-12-07T02:30Z'])
  const gap = { ...input, items:[work], schedule:[{ownerId:'one',start:'2026-12-08T01:00Z'},
    {ownerId:'one',start:'2026-12-08T02:00Z'}] }
  expect(planSlots(gap,{...hours,end:3,compact:true})[0].start).toBe('2026-12-08T01:30Z')
})

it('offers only editable work and prevents an overrun, duplicate bookings and suggestions for unavailable owners', () => {
  const only = { ...input, manager:false, scheduleUntil:'2026-12-07T02:00Z' }
  expect(planSlots(only,hours).map(s => s.reason)).toEqual(['proposed','full','full'])
  expect(planSlots({ ...only,canManage:false },hours)).toEqual([])
  expect(planSlots({ ...only,items:[{ ...work,mine:false },{ ...work,stage:'done' }] },hours)).toEqual([])
  expect(planSlots({ ...only,items:[{ ...work,attention:'unavailable' }] },hours)[0].reason).toBe('unavailable')
  expect(planSlots({ ...only,scheduleUntil:'2026-12-07T01:59Z' },hours).every(row=>!row.start)).toBe(true)
  expect(planSlots({ ...only,asOf:'2026-12-07T01:30:00Z' },hours).every(row=>!row.start)).toBe(true)
})

it('can include weekends and replan a missed slot while leaving an in-progress booking in place', () => {
  const weekend = { ...input,asOf:'2026-12-05T01:10Z',items:[
    { ...work,scheduledAt:'2026-12-04T01:00Z' },{ ...work,id:'b',scheduledAt:'2026-12-05T01:00Z' },
  ] }
  expect(planSlots(weekend,hours)[0].start).toBe('2026-12-08T01:00Z')
  expect(planSlots(weekend,{ ...hours,weekends:true })).toEqual([{ id:'a',start:'2026-12-05T01:30Z',reason:'proposed' }])
})
