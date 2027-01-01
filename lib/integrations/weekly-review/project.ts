import type { ExecutiveSnapshot } from '@/lib/enterprise/reports'

export const fields = ['present', 'classified', 'unknown', 'included', 'available'] as const
export type Counts = { present: number | null; classified: number; unknown: number; included: number; available: number }
export type Facts = { clicks: number; impressions: number; sessions: number; conversions: number; visibility: Counts }
export type Controls = {
  searchDays: number; clicks: number | null; impressions: number | null
  events: number; cells: number; mapped: number; currencyMatches: boolean
  sessions: number | null; conversions: number | null; revenue: number | null
}
type Evidence = {
  visibility: Pick<ExecutiveSnapshot['visibility'], 'classified' | 'unknown' | 'observations' | 'availableObservations' | 'answerPresence' | 'provenance'>
  outcomes: ExecutiveSnapshot['outcomes']
}
const whole = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0

/** Compare the immutable report with fresh, complete UTC day and page controls. */
export function project(snapshot: Evidence, controls: Controls, end: string, currency: string, pages: number) {
  const search = snapshot.outcomes?.search
  if (!search || search.days !== 7 || controls.searchDays !== 7 ||
    !(search.through === end || search.through === end + 'T00:00:00.000Z') ||
    !whole(search.clicks) || !whole(search.impressions) ||
    search.clicks !== controls.clicks || search.impressions !== controls.impressions) return 'searchGap'

  const buckets = snapshot.outcomes.analyticsByCurrency
  if (!Array.isArray(buckets) || !buckets.length || !controls.events) return 'incomplete'
  if (buckets.length !== 1 || buckets[0]?.currency !== currency || !controls.currencyMatches) return 'currency'
  const row = buckets[0]
  if (pages < 1 || controls.cells !== pages * 7 || controls.events !== controls.cells ||
    controls.mapped !== controls.events || row.events !== controls.events ||
    !whole(row.sessions) || !whole(row.conversions) || !whole(row.revenue_minor) ||
    row.sessions !== controls.sessions || row.conversions !== controls.conversions ||
    row.revenue_minor !== controls.revenue) return 'incomplete'

  const v = snapshot.visibility
  if (v?.provenance !== 'accepted-provider-ledger') return 'visibilityGap'
  const { classified, unknown, observations: included, availableObservations: available, answerPresence: rate } = v
  if (![classified, unknown, included, available].every(whole) || classified + unknown !== included ||
    included > 500 || included > available) return 'visibilityGap'
  if (classified === 0 ? rate !== null : typeof rate !== 'number' || !Number.isFinite(rate) ||
    rate < 0 || rate > 1 || Math.abs(rate * classified - Math.round(rate * classified)) > 1e-6) return 'visibilityGap'
  return {
    clicks: search.clicks, impressions: search.impressions, sessions: row.sessions, conversions: row.conversions,
    visibility: { present: rate === null ? null : Math.round(rate * classified), classified, unknown, included, available },
  } satisfies Facts
}

export function recommend(v: Counts) {
  const action = v.classified === 0 ? 'CHECK_CLASSIFICATION'
    : v.included < v.available ? 'CHECK_SAMPLE'
    : v.present !== null && v.present < v.classified ? 'REVIEW_UNMENTIONED_ANSWERS'
    : 'REVIEW_CITATION_EVIDENCE'
  return { action, evidence: ['visibility'], owner: 'search_editor' } as const
}
export type Proposal = ReturnType<typeof recommend>
export type Gap = Extract<ReturnType<typeof project>, string>
