import { expect, it } from 'vitest'
import { rankRecommendations, projectLoad, type Candidate } from '@/lib/integrations/weekly-review/planning'

const candidate: Candidate = {
  id: 'a', action: 'REVIEW_UNMENTIONED_ANSWERS', stage: 'todo', overdue: false, escalated: false,
  date: '2026-12-21', counts: { present: 18, classified: 30, unknown: 2, included: 32, available: 32 },
}

it('puts escalations and overdue work ahead of historical movement and uses stable ties', () => {
  const rows: Candidate[] = [
    { ...candidate, id:'b' }, candidate, { ...candidate, id:'c', overdue:true },
    { ...candidate, id:'d', escalated:true }, { ...candidate, id:'e', action:'CHECK_SAMPLE', counts:{ ...candidate.counts, available:500 } },
  ]
  const ranked = rankRecommendations(rows, [])
  expect(ranked.map(r => r.id)).toEqual(['d','c','e','a','b'])
  expect(ranked[0].reason).toBe('escalation')
  expect(rankRecommendations([...rows].reverse(), [])).toEqual(ranked)
})

it('shrinks small samples and keeps even unanimous feedback within the current urgency band', () => {
  const history = [{ action: candidate.action, completed: 3, lower: 0, higher: 3, unchanged: 0, pending: 0, insufficient: 0 }]
  const items = [candidate, { ...candidate, id:'b' }, { ...candidate, id:'c', action:'CHECK_SAMPLE' as const }]
  const rank = rankRecommendations(items, history, new Map([
    ['b', { votes:1, net:1, mine:'raise' as const, version:1 }],
    ['c', { votes:1000, net:-1000, mine:null, version:1 }],
  ]))
  expect(rank.map(r => r.id)).toEqual(['c','b','a'])
  expect(rank[0].adjustment).toBeGreaterThan(-0.25)
  expect(rank[1].calibrated).toBeCloseTo(0.5 + 0.25 / 3)
  expect(rank[2].calibrated).toBe(0.5)
})

it('keeps overdue work in projected load and makes additional intake explicit', () => {
  const series = projectLoad({ open: 5, finishes: [1,3,4], limit: 6, arrivals: 3, weeks: 2 }, 1)
  expect(series.map(row => row.projected)).toEqual([7,7,11])
  expect(series.map(row => row.excess)).toEqual([1,1,5])
})

it('uses only comparable history and makes evidence coverage and cold starts explicit', () => {
  const other: Candidate = { ...candidate, id:'citation',action:'REVIEW_CITATION_EVIDENCE',
    counts: { ...candidate.counts, present:30 } }
  const past = { action: candidate.action, completed: 8, lower: 2, higher: 0, unchanged: 0, pending: 4, insufficient: 2 }
  expect(rankRecommendations([candidate,other],[past])[0]).toMatchObject({ id:'a',comparable:2,trend:0 })
  expect(rankRecommendations([candidate,other],[{...past,lower:3,completed:9}])[0].id).toBe('citation')
  expect(rankRecommendations([candidate,{...candidate,id:'z', counts:{ ...candidate.counts, available:50 }}],[])[0].id).toBe('a')
})

it('distinguishes no intake history and an unlimited team member from zero capacity', () => {
  const current = { open: 3, finishes: [0,1,1], limit: null, arrivals: 0, weeks: 0 }
  expect(projectLoad(current)[2]).toEqual({ days:28, incoming:0, projected:2, excess:null })
  expect(projectLoad({ ...current, limit:0 }, 2)[0]).toMatchObject({ projected:5, excess:5 })
})
