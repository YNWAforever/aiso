import type { Counts, Proposal } from './project'
import type { ActionSummary } from './effectiveness'

export type Vote = 'raise' | 'right' | 'lower'
export const voteWeights = { standard:0.25,reduced:0.125,evidence:0 } as const
export type RankProfile = keyof typeof voteWeights
export type RankPolicy = { profile:RankProfile; version:number }
export type Feedback = { votes: number; net: number; mine: Vote | null; version: number }

export type Candidate = {
  jobId?: string; decisionVersion?: number
  id: string; action: Proposal['action']; stage: 'review' | 'accepted' | 'todo' | 'in_progress'
  date: string; overdue: boolean; escalated: boolean; counts: Counts
}
export type Ranked = ReturnType<typeof rankRecommendations>[number]

type Signals = { calibrated: number; historyScore: number; coverage: number; gap: number }
export function compareSignals(a: Signals, b: Signals, includeVotes = true) {
  return (includeVotes ? b.calibrated - a.calibrated : b.historyScore - a.historyScore)
    || b.coverage - a.coverage || b.gap - a.gap
}

/** Transparent ordering, never a predicted probability or automatic decision. */
export function rankRecommendations(candidates: Candidate[], history: ActionSummary[], feedback = new Map<string,Feedback>(),
  profile:RankProfile='standard') {
  const byAction = new Map(history.map(row => [row.action, row]))
  return candidates.map(({ counts, ...row }) => {
    const past = byAction.get(row.action)
    const comparable = past ? past.higher + past.lower + past.unchanged : 0
    const trend = past && comparable >= 3 ? (past.higher - past.lower) / comparable : 0
    const votes = feedback.get(row.jobId ?? row.id) ?? { votes: 0, net: 0, mine: null, version: 0 }
    // Two neutral observations damp individual feedback. It can never cross urgency bands.
    const adjustment = voteWeights[profile] * votes.net / (votes.votes + 2)
    const historyScore = trend * comparable / (comparable + 3)
    const calibrated = historyScore + adjustment
    const reason = row.escalated ? 'escalation' : row.overdue ? 'overdue'
      : row.action === 'CHECK_CLASSIFICATION' ? 'classification' : row.action === 'CHECK_SAMPLE' ? 'sample'
      : row.action === 'REVIEW_UNMENTIONED_ANSWERS' ? 'omissions' : 'citations'
    const priority = row.escalated ? 0 : row.overdue ? 1 :
      reason === 'classification' || reason === 'sample' ? 2 : 3
    const coverage = counts.available ? counts.classified / counts.available : 0
    const gap = row.action === 'REVIEW_UNMENTIONED_ANSWERS' && counts.present !== null && counts.classified
      ? (counts.classified - counts.present) / counts.classified : 0
    return { ...row, reason, priority, coverage, gap, trend, comparable, votes, adjustment, historyScore, calibrated,
      higher: past?.higher ?? 0, lower: past?.lower ?? 0, classified: counts.classified, available: counts.available }
  }).sort((a,b) => a.priority - b.priority || compareSignals(a,b) ||
    a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
}

/** Stress the current ranking without changing its scores, user feedback or urgency bands. */
export function assessOrder(candidates: Candidate[], history: ActionSummary[], feedback: Map<string,Feedback>,
  profile:RankProfile='standard') {
  const current = rankRecommendations(candidates,history,feedback,profile)
  const positions = (rows: Ranked[]) => new Map(rows.map((row,i) => [row.id,i+1]))
  const noVotes = positions(rankRecommendations(candidates,history))
  const trials: Map<string,number>[] = []
  // Removing any result of a given kind has the same effect on the action score.
  for (const group of history) {
    if (group.higher + group.lower + group.unchanged < 3 || !candidates.some(c=>c.action===group.action)) continue
    for (const key of ['higher','lower','unchanged'] as const) {
      if (!group[key]) continue
      const omitted = history.map(row => row !== group ? row :
        { ...row, [key]:row[key]-1, completed:row.completed-1 })
      trials.push(positions(rankRecommendations(candidates,omitted,feedback,profile)))
    }
  }
  return current.slice(0,5).map((row,i) => {
    const withoutVotes = noVotes.get(row.id)!
    const ranks = [i+1,withoutVotes,...trials.map(order=>order.get(row.id)!)]
    return { ...row, reliability:{ withoutVotes,best:Math.min(...ranks),worst:Math.max(...ranks),
      historyChecks:trials.length } }
  })
}

export function rankOptions(candidates:Candidate[],history:ActionSummary[],feedback:Map<string,Feedback>,active:RankProfile) {
  const before=rankRecommendations(candidates,history,feedback,active)
  const positions=new Map(before.map((item,index)=>[item.id,index+1]))
  return (Object.keys(voteWeights) as RankProfile[]).map(profile=>{
    const rows=rankRecommendations(candidates,history,feedback,profile).slice(0,5)
      .map(({id,action})=>({id,action,previous:positions.get(id)!}))
    return {profile,rows}
  })
}

export type Forecast = { weeks: number; arrivals: number; finishes: number[] }

/** Freeze current due dates, carry overdue work forward, round expected incoming work up. */
export function projectLoad(load: Forecast & { open: number; limit: number | null }, extra = 0) {
  const weekly = (load.weeks > 0 ? load.arrivals / load.weeks : 0) + extra
  return [1,2,4].map((weeks, index) => {
    const incoming = Math.ceil(weekly * weeks)
    const projected = Math.max(0,load.open - load.finishes[index]) + incoming
    return { days: weeks * 7, incoming, projected, excess: load.limit === null ? null : Math.max(0,projected - load.limit) }
  })
}
