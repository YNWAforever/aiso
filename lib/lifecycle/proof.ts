import {
  LIFECYCLE_TOUCHPOINTS,
  type LifecycleTouchpoint,
// @ts-expect-error -- plain-node consumers import this module directly
} from './contract.ts'

/**
 * Phase 12.0 lifecycle proof receipt.
 *
 * Pure, read-only evaluator over aggregates from the in-app reminder ledger.
 * It never activates a feature, writes a reminder or sends email. Thresholds
 * are fixed by the Phase 12 spec (2026-12-24.v1); callers cannot override them.
 */

export const LIFECYCLE_PROOF_SCHEMA_VERSION = 1
export const LIFECYCLE_PROOF_RULE_VERSION = '2026-12-24.v1'
export const LIFECYCLE_PROOF_MIN_DELIVERED = 20
export const LIFECYCLE_PROOF_MAX_DISMISSED_PERCENT = 30
export const LIFECYCLE_PROOF_MAX_CURRENTLY_DISABLED_PERCENT = 20
export const LIFECYCLE_PROOF_MIN_ACTIONED_PERCENT = 20
export const LIFECYCLE_PROOF_MAX_WINDOW_DAYS = 180

const DAY_MS = 86_400_000
const MAX_WINDOW_MS = LIFECYCLE_PROOF_MAX_WINDOW_DAYS * DAY_MS
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type LifecycleProofDecision = 'hold' | 'widen' | 'retire'
export type LifecycleProofWindowState = 'invalid' | 'open' | 'closed'

export type LifecycleProofReason =
  | 'facts_unavailable'
  | 'window_invalid'
  | 'window_open'
  | 'cadence_violation'
  | 'insufficient_evidence'
  | 'dismissal_above_threshold'
  | 'currently_disabled_above_threshold'
  | 'actioned_below_threshold'
  | 'thresholds_met'

export type LifecycleProofUnavailableReason =
  | 'database_url_missing'
  | 'query_failed'
  | 'invalid_facts'
  | 'facts_unavailable'

export type LifecycleProofNextAction =
  | 'keep_lifecycle_inapp_disabled'
  | 'restore_database_access'
  | 'await_window_close'
  | 'fix_receipt_window'
  | 'investigate_integrity'
  | 'collect_more_evidence'
  | 'review_touchpoint_retirement'
  | 'review_manual_widening'

export type LifecycleProofCounts = {
  reserved: number
  delivered: number
  actioned: number
  dismissed: number
  cancelled: number
  expired: number
  active: number
  staleReserved: number
  cadenceViolations: number
  reachedRecipients: number
  currentlyDisabledRecipients: number
  medianSecondsToDelivery: number | null
  medianSecondsToSettle: number | null
}

export type LifecycleProofLoadedFacts = Record<LifecycleTouchpoint, LifecycleProofCounts>

export type LifecycleProofThresholds = {
  minDelivered: number
  maxDismissedPercent: number
  maxCurrentlyDisabledPercent: number
  minActionedPercent: number
}

export type LifecycleProofTouchpointResult = {
  touchpoint: LifecycleTouchpoint
  decision: LifecycleProofDecision
  reasons: LifecycleProofReason[]
  counts: LifecycleProofCounts
}

export type LifecycleProofSnapshot = {
  schemaVersion: number
  phase: 12
  stage: '12.0'
  ruleVersion: string
  generatedAt: string
  readOnly: true
  outcome: LifecycleProofDecision
  window: {
    state: LifecycleProofWindowState
    since: string | null
    until: string | null
  }
  scope: { accounts: string[] | null }
  evidence: { available: boolean; reason: LifecycleProofUnavailableReason | null }
  thresholds: LifecycleProofThresholds
  touchpoints: LifecycleProofTouchpointResult[]
  reasons: LifecycleProofReason[]
  nextActions: LifecycleProofNextAction[]
}

export type LifecycleProofWindow = {
  state: LifecycleProofWindowState
  since: string | null
  until: string | null
  sinceMs: number | null
  untilMs: number | null
}

export type LifecycleProofEvaluationInput = {
  now: number
  window: { since: string; until: string }
  accounts?: readonly string[] | null
  facts?: LifecycleProofLoadedFacts | null
  factsUnavailableReason?: LifecycleProofUnavailableReason | null
}

const COUNT_KEYS = [
  'reserved', 'delivered', 'actioned', 'dismissed', 'cancelled', 'expired', 'active',
  'staleReserved', 'cadenceViolations', 'reachedRecipients', 'currentlyDisabledRecipients',
] as const

export function emptyLifecycleProofCounts(): LifecycleProofCounts {
  return {
    reserved: 0, delivered: 0, actioned: 0, dismissed: 0, cancelled: 0, expired: 0,
    active: 0, staleReserved: 0, cadenceViolations: 0, reachedRecipients: 0,
    currentlyDisabledRecipients: 0, medianSecondsToDelivery: null, medianSecondsToSettle: null,
  }
}

export function lifecycleProofThresholds(): LifecycleProofThresholds {
  return {
    minDelivered: LIFECYCLE_PROOF_MIN_DELIVERED,
    maxDismissedPercent: LIFECYCLE_PROOF_MAX_DISMISSED_PERCENT,
    maxCurrentlyDisabledPercent: LIFECYCLE_PROOF_MAX_CURRENTLY_DISABLED_PERCENT,
    minActionedPercent: LIFECYCLE_PROOF_MIN_ACTIONED_PERCENT,
  }
}

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const DATE_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})$/

function validCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

/**
 * Strict UTC timer parser for `YYYY-MM-DD` (UTC midnight) and ISO-8601
 * date-times with `Z` or an explicit offset. Returns epoch milliseconds.
 */
export function parseLifecycleProofTimestamp(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const input = value.trim()
  if (!input || input.length > 64) return null
  const dateOnly = DATE_ONLY_RE.exec(input)
  if (dateOnly) {
    const year = Number(dateOnly[1])
    const month = Number(dateOnly[2])
    const day = Number(dateOnly[3])
    if (!validCalendarDate(year, month, day)) return null
    return Date.UTC(year, month - 1, day)
  }
  const dateTime = DATE_TIME_RE.exec(input)
  if (!dateTime) return null
  const year = Number(dateTime[1])
  const month = Number(dateTime[2])
  const day = Number(dateTime[3])
  const hour = Number(dateTime[4])
  const minute = Number(dateTime[5])
  const second = dateTime[6] === undefined ? 0 : Number(dateTime[6])
  if (!validCalendarDate(year, month, day) || hour > 23 || minute > 59 || second > 59) return null
  if (dateTime[8] !== 'Z') {
    const offset = dateTime[8].slice(1).split(':')
    if (Number(offset[0]) > 23 || Number(offset[1]) > 59) return null
  }
  const parsed = Date.parse(input)
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * Derive the evidence window. An invalid window or a non-finite clock is
 * fail-closed; a window whose `until` is still in the future is `open` and
 * cannot earn a widening or retiring decision.
 */
export function deriveLifecycleProofWindow(input: {
  since: unknown
  until: unknown
  now: number
}): LifecycleProofWindow {
  const sinceMs = parseLifecycleProofTimestamp(input.since)
  const untilMs = parseLifecycleProofTimestamp(input.until)
  const now = Number.isFinite(input.now) ? input.now : Date.now()
  if (sinceMs === null || untilMs === null || sinceMs >= untilMs || untilMs - sinceMs > MAX_WINDOW_MS) {
    return { state: 'invalid', since: null, until: null, sinceMs: null, untilMs: null }
  }
  return {
    state: untilMs > now ? 'open' : 'closed',
    since: new Date(sinceMs).toISOString(),
    until: new Date(untilMs).toISOString(),
    sinceMs,
    untilMs,
  }
}

export function normalizeLifecycleProofAccounts(
  accounts: readonly string[] | null | undefined,
): string[] | null | 'invalid' {
  if (accounts === null || accounts === undefined) return null
  if (!Array.isArray(accounts)) return 'invalid'
  const normalized = new Set<string>()
  for (const account of accounts) {
    if (typeof account !== 'string' || !UUID_RE.test(account)) return 'invalid'
    normalized.add(account.toLowerCase())
  }
  return normalized.size === 0 ? null : [...normalized].sort()
}

function validCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function validMedian(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0)
}

function normalizeCounts(value: unknown): LifecycleProofCounts | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  for (const key of COUNT_KEYS) if (!validCount(row[key])) return null
  if (!validMedian(row.medianSecondsToDelivery) || !validMedian(row.medianSecondsToSettle)) return null
  const counts: LifecycleProofCounts = {
    reserved: row.reserved as number,
    delivered: row.delivered as number,
    actioned: row.actioned as number,
    dismissed: row.dismissed as number,
    cancelled: row.cancelled as number,
    expired: row.expired as number,
    active: row.active as number,
    staleReserved: row.staleReserved as number,
    cadenceViolations: row.cadenceViolations as number,
    reachedRecipients: row.reachedRecipients as number,
    currentlyDisabledRecipients: row.currentlyDisabledRecipients as number,
    medianSecondsToDelivery: row.medianSecondsToDelivery as number | null,
    medianSecondsToSettle: row.medianSecondsToSettle as number | null,
  }
  if (counts.reserved !== counts.active + counts.actioned + counts.dismissed + counts.cancelled + counts.expired) return null
  if (counts.delivered > counts.reserved) return null
  if (counts.actioned + counts.dismissed > counts.delivered) return null
  if (counts.staleReserved > counts.active) return null
  if (counts.reachedRecipients > counts.delivered) return null
  if (counts.currentlyDisabledRecipients > counts.reachedRecipients) return null
  return counts
}

function normalizeFacts(value: unknown): LifecycleProofLoadedFacts | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const facts = {} as LifecycleProofLoadedFacts
  for (const touchpoint of LIFECYCLE_TOUCHPOINTS) {
    const counts = normalizeCounts(raw[touchpoint])
    if (!counts) return null
    facts[touchpoint] = counts
  }
  return facts
}

function decideTouchpoint(counts: LifecycleProofCounts): {
  decision: LifecycleProofDecision
  reasons: LifecycleProofReason[]
} {
  const holdReasons: LifecycleProofReason[] = []
  if (counts.cadenceViolations > 0) holdReasons.push('cadence_violation')
  if (counts.delivered < LIFECYCLE_PROOF_MIN_DELIVERED) {
    holdReasons.push('insufficient_evidence')
    return { decision: 'hold', reasons: holdReasons.sort() }
  }
  const retireReasons: LifecycleProofReason[] = []
  if (counts.dismissed * 100 > counts.delivered * LIFECYCLE_PROOF_MAX_DISMISSED_PERCENT) {
    retireReasons.push('dismissal_above_threshold')
  }
  if (counts.reachedRecipients > 0
    && counts.currentlyDisabledRecipients * 100 > counts.reachedRecipients * LIFECYCLE_PROOF_MAX_CURRENTLY_DISABLED_PERCENT) {
    retireReasons.push('currently_disabled_above_threshold')
  }
  if (counts.actioned * 100 < counts.delivered * LIFECYCLE_PROOF_MIN_ACTIONED_PERCENT) {
    holdReasons.push('actioned_below_threshold')
  }
  if (retireReasons.length > 0) {
    return {
      decision: 'retire',
      reasons: [...holdReasons, ...retireReasons].sort(),
    }
  }
  if (holdReasons.length > 0) return { decision: 'hold', reasons: holdReasons.sort() }
  return { decision: 'widen', reasons: ['thresholds_met'] }
}

export function evaluateLifecycleProof(input: LifecycleProofEvaluationInput): LifecycleProofSnapshot {
  const now = Number.isFinite(input.now) ? input.now : Date.now()
  const window = deriveLifecycleProofWindow({
    since: input.window?.since, until: input.window?.until, now,
  })
  const accounts = input.accounts && input.accounts.length > 0
    ? [...new Set(input.accounts.map(account => account.toLowerCase()))].sort()
    : null
  const normalizedFacts = input.facts ? normalizeFacts(input.facts) : null
  const factsAvailable = normalizedFacts !== null
  const unavailableReason: LifecycleProofUnavailableReason | null = factsAvailable
    ? null
    : input.facts
      ? 'invalid_facts'
      : (input.factsUnavailableReason ?? 'facts_unavailable')

  const touchpoints: LifecycleProofTouchpointResult[] = LIFECYCLE_TOUCHPOINTS.map(touchpoint => {
    let decision: LifecycleProofDecision
    let reasons: LifecycleProofReason[]
    let counts: LifecycleProofCounts
    if (window.state === 'invalid') {
      decision = 'hold'
      reasons = ['window_invalid']
      counts = emptyLifecycleProofCounts()
    } else if (window.state === 'open') {
      decision = 'hold'
      reasons = ['window_open']
      counts = factsAvailable ? normalizedFacts[touchpoint] : emptyLifecycleProofCounts()
    } else if (!factsAvailable) {
      decision = 'hold'
      reasons = ['facts_unavailable']
      counts = emptyLifecycleProofCounts()
    } else {
      counts = normalizedFacts[touchpoint]
      const decided = decideTouchpoint(counts)
      decision = decided.decision
      reasons = decided.reasons
    }
    return { touchpoint, decision, reasons, counts }
  })

  const outcome: LifecycleProofDecision = touchpoints.some(entry => entry.decision === 'retire')
    ? 'retire'
    : touchpoints.every(entry => entry.decision === 'widen')
      ? 'widen'
      : 'hold'
  const reasons = [...new Set(touchpoints.flatMap(entry => entry.reasons))].sort()
  const nextActions = new Set<LifecycleProofNextAction>(['keep_lifecycle_inapp_disabled'])
  if (window.state === 'invalid') {
    nextActions.add('fix_receipt_window')
  } else if (window.state === 'open') {
    nextActions.add('await_window_close')
  } else if (!factsAvailable) {
    nextActions.add('restore_database_access')
  } else {
    if (reasons.includes('cadence_violation')) nextActions.add('investigate_integrity')
    if (reasons.includes('insufficient_evidence') || reasons.includes('actioned_below_threshold')) {
      nextActions.add('collect_more_evidence')
    }
    if (outcome === 'retire') nextActions.add('review_touchpoint_retirement')
    if (outcome === 'widen') nextActions.add('review_manual_widening')
  }

  return {
    schemaVersion: LIFECYCLE_PROOF_SCHEMA_VERSION,
    phase: 12,
    stage: '12.0',
    ruleVersion: LIFECYCLE_PROOF_RULE_VERSION,
    generatedAt: new Date(now).toISOString(),
    readOnly: true,
    outcome,
    window: { state: window.state, since: window.since, until: window.until },
    scope: { accounts },
    evidence: { available: factsAvailable, reason: factsAvailable ? null : unavailableReason },
    thresholds: lifecycleProofThresholds(),
    touchpoints,
    reasons,
    nextActions: [...nextActions].sort(),
  }
}

function formatMedian(value: number | null): string {
  return value === null ? '-' : `${Math.round(value)}s`
}

/** Human-readable read-only summary; uses the same closed vocabulary as the JSON. */
export function formatLifecycleProof(snapshot: LifecycleProofSnapshot): string {
  const lines = [
    `Phase 12.0 lifecycle receipt · rule ${snapshot.ruleVersion} · ${snapshot.generatedAt} · read-only`,
    `Outcome: ${snapshot.outcome.toUpperCase()}`,
    snapshot.window.since && snapshot.window.until
      ? `Window: ${snapshot.window.state} · ${snapshot.window.since} → ${snapshot.window.until}`
      : `Window: ${snapshot.window.state}`,
    `Scope: ${snapshot.scope.accounts ? `${snapshot.scope.accounts.length} account(s)` : 'all accounts'}`,
    `Evidence: ${snapshot.evidence.available ? 'available' : `unavailable (${snapshot.evidence.reason})`}`,
    `Thresholds: min delivered ${snapshot.thresholds.minDelivered} · max dismissed ${snapshot.thresholds.maxDismissedPercent}% · `
      + `max currently disabled ${snapshot.thresholds.maxCurrentlyDisabledPercent}% · min actioned ${snapshot.thresholds.minActionedPercent}%`,
  ]
  for (const entry of snapshot.touchpoints) {
    const c = entry.counts
    lines.push(
      `- ${entry.touchpoint}: ${entry.decision.toUpperCase()} (${entry.reasons.join(', ')}) · `
      + `reserved ${c.reserved} · delivered ${c.delivered} · actioned ${c.actioned} · dismissed ${c.dismissed} · `
      + `cancelled ${c.cancelled} · expired ${c.expired} · active ${c.active} · staleReserved ${c.staleReserved} · `
      + `cadenceViolations ${c.cadenceViolations} · reached ${c.reachedRecipients} · `
      + `currentlyDisabled ${c.currentlyDisabledRecipients} · medianDelivery ${formatMedian(c.medianSecondsToDelivery)} · `
      + `medianSettle ${formatMedian(c.medianSecondsToSettle)}`,
    )
  }
  lines.push(`Next actions: ${snapshot.nextActions.join(', ')}`)
  return lines.join('\n')
}
