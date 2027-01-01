import type { Counts, Proposal } from './project'
import type { CustomerRow } from './types'

type Action = Proposal['action']
export type Result = 'higher' | 'unchanged' | 'lower' | 'insufficient' | 'pending'
export type Evaluation = { action: Action; baseline: Counts; latest: Counts | null }
export type ActionSummary = Record<Result, number> & { action: Action; completed: number }

function rate(action: Action, v: Counts) {
  if (!v || ![v.included, v.available, v.classified, v.unknown].every(n => Number.isSafeInteger(n) && n >= 0)
    || v.classified + v.unknown !== v.included || v.included > v.available || !v.available) return null
  if (action === 'CHECK_SAMPLE') return v.included / v.available
  if (v.included !== v.available) return null
  if (action === 'CHECK_CLASSIFICATION') return v.classified / v.included
  if (action === 'REVIEW_UNMENTIONED_ANSWERS' && v.classified > 0 && v.present !== null &&
    Number.isSafeInteger(v.present) && v.present >= 0 && v.present <= v.classified) return v.present / v.classified
  // Stored weekly outcomes do not contain a comparable citation-quality measure.
  return null
}

export function evaluateRecommendation({ action, baseline, latest }: Evaluation): Result {
  if (!latest) return 'pending'
  const a = rate(action, baseline), b = rate(action, latest)
  if (a === null || b === null) return 'insufficient'
  return b > a ? 'higher' : b < a ? 'lower' : 'unchanged'
}

// The SQL reader supplies one row per completed recommendation, independent of queue pagination.
export function summarizeRecommendations(rows: Evaluation[]): ActionSummary[] {
  const groups = new Map<Action, ActionSummary>()
  for (const row of rows) {
    const group = groups.get(row.action) ?? { action: row.action, completed: 0,
      higher: 0, unchanged: 0, lower: 0, pending: 0, insufficient: 0 }
    group.completed++
    group[evaluateRecommendation(row)]++
    groups.set(row.action, group)
  }
  return [...groups.values()].sort((a,b) => b.completed - a.completed || a.action.localeCompare(b.action))
}

/** Compare only against the preceding UTC week. Quiet and missing weeks are not successes. */
export function healthDirection(row: Pick<CustomerRow, 'health' | 'history'>, previousWeek: string) {
  const previous = row.history.at(-1)
  if (!previous || previous.week !== previousWeek || previous.health === 'quiet' ||
    row.health === 'quiet' || row.health === 'setup') return 'unknown'
  const ranks = { attention: 0, watch: 1, clear: 2 }
  const change = ranks[row.health] - ranks[previous.health]
  return change > 0 ? 'improving' : change < 0 ? 'worsening' : 'stable'
}
