import { SITE_EDIT_MONTHLY_SENDS_PER_BRAND } from '@/lib/site-edit/handoff'

/** A brand with active questions and no Pulse rollup for a week starting in the last 14 days is overdue (two missed weeks). */
export const PULSE_OVERDUE_DAYS = 14
/** A bound Search Console brand with no sync in this many days is stale. */
export const SEARCH_CONSOLE_STALE_DAYS = 3
/** Sends at or above this count (of the 10 a month) put a brand on the queue. */
export const NEAR_CAP_SENDS = SITE_EDIT_MONTHLY_SENDS_PER_BRAND - 2

/** The month's deliverable, derived from the current monthly report and the version-bound review and share records. */
export const MONTH_CLOSE_STATES = ['not_started', 'draft', 'changes_requested', 'awaiting_review', 'approved', 'published', 'revoked'] as const
export type MonthCloseState = typeof MONTH_CLOSE_STATES[number]

export type MonthCloseSignals = {
  /** The current Hong Kong month's monthly report for this brand, if one exists. */
  report: { status: 'draft' | 'published' | 'revoked'; latestVersionId: string; publishedVersionId: string | null } | null
  /** The decision recorded on the latest version. A decision on an older version never applies here. */
  latestDecision: 'approved' | 'changes_requested' | null
  /** Whether an earlier version of the same report has a recorded decision (its review link already points at the latest version). */
  earlierDecision: boolean
}

/**
 * One closed state per brand for the month. Version-bound: only a decision on
 * the latest version can mark it approved or changes requested, and a newer
 * draft after a published version is never shown as published or approved.
 *
 * Precedence: an actionable review decision, then the live share, then a
 * stopped share, then a later version awaiting its decision, otherwise a draft.
 */
export function monthCloseState({ report, latestDecision, earlierDecision }: MonthCloseSignals): MonthCloseState {
  if (!report) return 'not_started'
  if (latestDecision === 'changes_requested') return 'changes_requested'
  const latestIsPublished = report.status === 'published' && report.publishedVersionId === report.latestVersionId
  if (latestDecision === 'approved') return latestIsPublished ? 'published' : 'approved'
  if (latestIsPublished) return 'published'
  if (report.status === 'revoked') return 'revoked'
  if (earlierDecision) return 'awaiting_review'
  return 'draft'
}

export type QueueRow = {
  clientId: string
  brandName: string
  approvalsWaiting: number
  editsUnverified: number
  monthSends: number
  nearCap: boolean
  activeQuestions: number
  lastPulseWeek: string | null
  pulseOverdue: boolean
  searchConsole: 'not_connected' | 'ok' | 'stale'
  lastSync: string | null
  snapshotsPending: boolean
  /** Hong Kong month key (`YYYY-MM`) the monthly close refers to. */
  reportMonth: string
  monthlyClose: MonthCloseState
}

/** Whether a row needs anything from the operator. */
export const needsAttention = (r: QueueRow) => r.approvalsWaiting > 0 || r.editsUnverified > 0 || r.nearCap || r.pulseOverdue
  || r.searchConsole === 'stale' || r.snapshotsPending
  // Monthly close states where the operator has a clear next move. Awaiting a
  // client decision, a closed (published) month and an intentionally stopped
  // share are not waiting on the operator.
  || r.monthlyClose === 'not_started' || r.monthlyClose === 'draft'
  || r.monthlyClose === 'changes_requested' || r.monthlyClose === 'approved'
