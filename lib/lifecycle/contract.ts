import type { MonthCloseState } from '@/lib/brand-month/queue-rules'
import type { WorkState } from '@/lib/operating-loop/contracts'
import type { PrimaryNextStep } from '@/lib/view-models/primary-next-step'

/**
 * Phase 10 lifecycle contract.
 *
 * Pure, closed vocabulary for future habit/lifecycle reminders. It does not
 * read a database, call a provider or send email. Phase 10.0 ships only this
 * contract and a read-only inventory; the master email flag is default off and
 * no sender consumes it yet.
 */

export const LIFECYCLE_RULE_VERSION = '2026-12-23.v1'
export const LIFECYCLE_EMAIL_FLAG = 'FEATURE_LIFECYCLE_EMAIL'
export const LIFECYCLE_SENDER_IMPLEMENTED = false

export const LIFECYCLE_TOUCHPOINTS = [
  'weekly_next_move',
  'monthly_close',
  'approval_nudge',
  'delivery_nudge',
] as const

export type LifecycleTouchpoint = (typeof LIFECYCLE_TOUCHPOINTS)[number]

export const LIFECYCLE_LOCALES = ['en', 'zh-HK'] as const
export type LifecycleLocale = (typeof LIFECYCLE_LOCALES)[number]
export type LifecycleEnv = Record<string, string | undefined>

export const LIFECYCLE_REASONS = [
  'home_next_move',
  'work_awaiting_review',
  'work_approved_not_delivered',
  'monthly_close_not_started',
  'monthly_close_draft',
  'monthly_close_changes_requested',
  'monthly_close_approved_not_published',
] as const

export type LifecycleReason = (typeof LIFECYCLE_REASONS)[number]

export type LifecyclePreferences = {
  emailEnabled: boolean
  weeklyNextMove: boolean
  monthlyClose: boolean
  approvalNudge: boolean
  deliveryNudge: boolean
  locale: LifecycleLocale | null
}

export const DEFAULT_LIFECYCLE_PREFERENCES: Readonly<LifecyclePreferences> = Object.freeze({
  emailEnabled: false,
  weeklyNextMove: false,
  monthlyClose: false,
  approvalNudge: false,
  deliveryNudge: false,
  locale: null,
})

export type LifecycleEmailReason =
  | 'allowed'
  | 'master_disabled'
  | 'preference_missing'
  | 'email_disabled'
  | 'touchpoint_disabled'
  | 'locale_unsupported'
  | 'suppressed'
  | 'quiet_hours'

export type LifecycleEmailDecision = { allowed: boolean; reason: LifecycleEmailReason }

export type LifecycleCadence = {
  period: 'user_iso_week' | 'brand_month' | 'work_version'
  maxPerPeriod: number
  minIntervalHours: number | null
}

export const LIFECYCLE_CADENCE: Readonly<Record<LifecycleTouchpoint, LifecycleCadence>> = {
  weekly_next_move: { period: 'user_iso_week', maxPerPeriod: 1, minIntervalHours: null },
  monthly_close: { period: 'brand_month', maxPerPeriod: 4, minIntervalHours: 168 },
  approval_nudge: { period: 'work_version', maxPerPeriod: 2, minIntervalHours: 48 },
  delivery_nudge: { period: 'work_version', maxPerPeriod: 2, minIntervalHours: 48 },
}

const HKT_OFFSET_MS = 8 * 60 * 60 * 1000
const DAY_MS = 86_400_000
export const LIFECYCLE_SEND_WINDOW_START_HKT = '08:00'
export const LIFECYCLE_SEND_WINDOW_END_HKT = '20:00'

export function isLifecycleEmailMasterEnabled(env: LifecycleEnv = process.env): boolean {
  return env[LIFECYCLE_EMAIL_FLAG] === '1'
}

/**
 * True only inside the 08:00 <= HKT < 20:00 send window. HKT is fixed UTC+8,
 * so the boundary is deterministic without a locale or DST database.
 */
export function isLifecycleSendWindow(nowMs: number): boolean {
  if (!Number.isFinite(nowMs)) return false
  const msOfDay = ((nowMs + HKT_OFFSET_MS) % DAY_MS + DAY_MS) % DAY_MS
  return msOfDay >= 8 * 3_600_000 && msOfDay < 20 * 3_600_000
}

/** UTC ISO week key (Monday-based, ISO 8601 week-numbering year). */
export function lifecycleUtcWeekKey(nowMs: number): string {
  if (!Number.isFinite(nowMs)) throw new Error('INVALID_LIFECYCLE_PERIOD')
  const date = new Date(nowMs)
  if (!Number.isFinite(date.getTime())) throw new Error('INVALID_LIFECYCLE_PERIOD')
  const weekday = date.getUTCDay() || 7
  const thursday = new Date(Date.UTC(
    date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 4 - weekday,
  ))
  const isoYear = thursday.getUTCFullYear()
  const yearStart = Date.UTC(isoYear, 0, 1)
  const week = Math.ceil(((thursday.getTime() - yearStart) / DAY_MS + 1) / 7)
  return `${isoYear}-W${String(week).padStart(2, '0')}`
}

export function isLifecycleLocale(value: unknown): value is LifecycleLocale {
  return value === 'en' || value === 'zh-HK'
}

export function touchpointPreferenceEnabled(
  preferences: Pick<LifecyclePreferences, 'weeklyNextMove' | 'monthlyClose' | 'approvalNudge' | 'deliveryNudge'>,
  touchpoint: LifecycleTouchpoint,
): boolean {
  switch (touchpoint) {
    case 'weekly_next_move': return preferences.weeklyNextMove === true
    case 'monthly_close': return preferences.monthlyClose === true
    case 'approval_nudge': return preferences.approvalNudge === true
    case 'delivery_nudge': return preferences.deliveryNudge === true
  }
}

/**
 * Fail-closed lifecycle email gate. Every future sender must call this before
 * allocating or dispatching a reminder. Missing preference is disabled, never
 * defaulted on; `alert_configs` is not consent.
 */
export function lifecycleEmailDecision(input: {
  touchpoint: LifecycleTouchpoint
  preferences: LifecyclePreferences | null | undefined
  env?: LifecycleEnv
  now: number
  suppressed: boolean | null | undefined
}): LifecycleEmailDecision {
  if (!isLifecycleEmailMasterEnabled(input.env ?? process.env)) {
    return { allowed: false, reason: 'master_disabled' }
  }
  const preferences = input.preferences
  if (!preferences) return { allowed: false, reason: 'preference_missing' }
  if (preferences.emailEnabled !== true) return { allowed: false, reason: 'email_disabled' }
  if (!touchpointPreferenceEnabled(preferences, input.touchpoint)) {
    return { allowed: false, reason: 'touchpoint_disabled' }
  }
  if (!isLifecycleLocale(preferences.locale)) return { allowed: false, reason: 'locale_unsupported' }
  if (input.suppressed !== false) return { allowed: false, reason: 'suppressed' }
  if (!isLifecycleSendWindow(input.now)) return { allowed: false, reason: 'quiet_hours' }
  return { allowed: true, reason: 'allowed' }
}

export const LIFECYCLE_WEEKLY_DIGEST_ACTIONS = [
  'resume_questions',
  'confirm_prompts',
  'review_run',
  'review_results',
  'review_opportunity',
  'review_work',
] as const satisfies readonly PrimaryNextStep['kind'][]

export type LifecycleWeeklyDigestAction = (typeof LIFECYCLE_WEEKLY_DIGEST_ACTIONS)[number]

export function isWeeklyDigestActionKind(value: unknown): value is LifecycleWeeklyDigestAction {
  return typeof value === 'string' && (LIFECYCLE_WEEKLY_DIGEST_ACTIONS as readonly string[]).includes(value)
}

export const LIFECYCLE_NUDGE_ACTIONS = [
  'open_monthly_close',
  'review_submitted_work',
  'open_work_delivery',
] as const

export type LifecycleNudgeAction = (typeof LIFECYCLE_NUDGE_ACTIONS)[number]
export type LifecycleNudgeTouchpoint = 'monthly_close' | 'approval_nudge' | 'delivery_nudge'
export type LifecycleInAppAction = LifecycleWeeklyDigestAction | LifecycleNudgeAction

export function isLifecycleNudgeActionKind(value: unknown): value is LifecycleNudgeAction {
  return typeof value === 'string' && (LIFECYCLE_NUDGE_ACTIONS as readonly string[]).includes(value)
}

export function isLifecycleInAppActionKind(value: unknown): value is LifecycleInAppAction {
  return isWeeklyDigestActionKind(value) || isLifecycleNudgeActionKind(value)
}

export const MONTHLY_CLOSE_NUDGE_REASONS = [
  'monthly_close_not_started',
  'monthly_close_draft',
  'monthly_close_changes_requested',
  'monthly_close_approved_not_published',
] as const satisfies readonly LifecycleReason[]

export const APPROVAL_NUDGE_REASON: LifecycleReason = 'work_awaiting_review'
export const DELIVERY_NUDGE_REASON: LifecycleReason = 'work_approved_not_delivered'

export const WORK_REMINDER_BY_STATE: Readonly<Record<WorkState, { touchpoint: 'approval_nudge' | 'delivery_nudge'; reason: LifecycleReason } | null>> = {
  suggested: null,
  drafting: null,
  awaiting_review: { touchpoint: 'approval_nudge', reason: 'work_awaiting_review' },
  changes_requested: null,
  approved: { touchpoint: 'delivery_nudge', reason: 'work_approved_not_delivered' },
  delivered: null,
  outcome_recorded: null,
  dismissed: null,
}

export function workReminderFor(state: WorkState): { touchpoint: 'approval_nudge' | 'delivery_nudge'; reason: LifecycleReason } | null {
  return Object.hasOwn(WORK_REMINDER_BY_STATE, state) ? WORK_REMINDER_BY_STATE[state] : null
}

export const MONTH_CLOSE_REMINDER_BY_STATE: Readonly<Record<MonthCloseState, LifecycleReason | null>> = {
  not_started: 'monthly_close_not_started',
  draft: 'monthly_close_draft',
  changes_requested: 'monthly_close_changes_requested',
  awaiting_review: null,
  approved: 'monthly_close_approved_not_published',
  published: null,
  revoked: null,
}

export function monthCloseReminderReason(state: MonthCloseState): LifecycleReason | null {
  return Object.hasOwn(MONTH_CLOSE_REMINDER_BY_STATE, state) ? MONTH_CLOSE_REMINDER_BY_STATE[state] : null
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ISO_WEEK_RE = /^([1-9]\d{3})-W(\d{2})$/
const MONTH_RE = /^([1-9]\d{3})-(0[1-9]|1[0-2])$/
const VERSION_RE = /^v[1-9]\d{0,8}$/

export type LifecycleCadenceScopeInput =
  | {
    touchpoint: 'weekly_next_move'
    accountId: string
    recipientProfileId: string
    periodKey: string
  }
  | {
    touchpoint: 'monthly_close'
    accountId: string
    recipientProfileId: string
    clientId: string
    periodKey: string
  }
  | {
    touchpoint: 'approval_nudge' | 'delivery_nudge'
    accountId: string
    recipientProfileId: string
    clientId: string
    workId: string
    periodKey: string
  }

type NormalizedLifecycleCadenceScope = {
  touchpoint: LifecycleTouchpoint
  accountId: string
  recipientProfileId: string
  clientId?: string | null
  workId?: string
  periodKey: string
  resourceId: string
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
}

function isoWeeksInYear(year: number): number {
  const januaryFirst = new Date(Date.UTC(year, 0, 1)).getUTCDay()
  return januaryFirst === 4 || (januaryFirst === 3 && isLeapYear(year)) ? 53 : 52
}

function isValidIsoWeek(value: string): boolean {
  const match = ISO_WEEK_RE.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const week = Number(match[2])
  return week >= 1 && week <= isoWeeksInYear(year)
}

function isValidMonth(value: string): boolean {
  return MONTH_RE.test(value)
}

function requireUuid(value: unknown): string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) throw new Error('INVALID_LIFECYCLE_KEY')
  return value.toLowerCase()
}

function requirePeriod(valid: boolean): void {
  if (!valid) throw new Error('INVALID_LIFECYCLE_KEY')
}

function normalizeLifecycleCadenceScope(input: LifecycleCadenceScopeInput): NormalizedLifecycleCadenceScope {
  if (!input || typeof input !== 'object'
    || !(LIFECYCLE_TOUCHPOINTS as readonly string[]).includes(input.touchpoint)) {
    throw new Error('INVALID_LIFECYCLE_KEY')
  }
  const accountId = requireUuid(input.accountId)
  const recipientProfileId = requireUuid(input.recipientProfileId)
  switch (input.touchpoint) {
    case 'weekly_next_move':
      requirePeriod(isValidIsoWeek(input.periodKey))
      return {
        touchpoint: input.touchpoint, accountId, recipientProfileId, clientId: null,
        resourceId: 'home', periodKey: input.periodKey,
      }
    case 'monthly_close': {
      const clientId = requireUuid(input.clientId)
      requirePeriod(isValidMonth(input.periodKey))
      return {
        touchpoint: input.touchpoint, accountId, recipientProfileId, clientId,
        resourceId: 'monthly_close', periodKey: input.periodKey,
      }
    }
    case 'approval_nudge':
    case 'delivery_nudge': {
      const clientId = requireUuid(input.clientId)
      const workId = requireUuid(input.workId)
      requirePeriod(VERSION_RE.test(input.periodKey))
      return {
        touchpoint: input.touchpoint, accountId, recipientProfileId, clientId,
        workId, resourceId: workId, periodKey: input.periodKey,
      }
    }
  }
}

/**
 * Stable cadence bucket used to count sends and enforce minimum intervals.
 * Weekly buckets are per recipient; monthly and work-version buckets are
 * shared across recipients so adding or changing a brand cannot bypass a cap.
 */
export function lifecycleCadenceScopeKey(input: LifecycleCadenceScopeInput): string {
  const scope = normalizeLifecycleCadenceScope(input)
  switch (scope.touchpoint) {
    case 'weekly_next_move':
      return [scope.touchpoint, scope.accountId, scope.recipientProfileId, 'user_iso_week', scope.periodKey].join(':')
    case 'monthly_close':
      return [scope.touchpoint, scope.accountId, scope.clientId, 'brand_month', scope.periodKey].join(':')
    case 'approval_nudge':
    case 'delivery_nudge':
      return [scope.touchpoint, scope.accountId, scope.clientId, scope.workId, 'work_version', scope.periodKey].join(':')
  }
}

/**
 * Deterministic per-occurrence reminder key. Future senders reserve the
 * cadence scope and occurrence atomically, then send idempotently on this key.
 */
export function lifecycleDedupeKey(input: LifecycleCadenceScopeInput, occurrence: number): string {
  const scope = normalizeLifecycleCadenceScope(input)
  const cadence = LIFECYCLE_CADENCE[scope.touchpoint]
  if (!Number.isInteger(occurrence) || occurrence < 1 || occurrence > cadence.maxPerPeriod) {
    throw new Error('INVALID_LIFECYCLE_KEY')
  }
  const clientId = scope.clientId ?? '-'
  return [
    scope.touchpoint,
    scope.accountId,
    scope.recipientProfileId,
    clientId,
    scope.resourceId,
    scope.periodKey,
    String(occurrence),
  ].join(':')
}

export function lifecyclePreferencesHref(locale: LifecycleLocale): string {
  if (!isLifecycleLocale(locale)) throw new Error('INVALID_LIFECYCLE_LOCALE')
  return `/${locale}/dashboard/settings`
}

/**
 * One primary action must be an internal app route for the message locale.
 * External URLs, protocol-relative URLs, other locales, path traversal and
 * signed review/session/token query parameters are rejected.
 */
export function isAllowedLifecycleHref(href: string, locale: LifecycleLocale): boolean {
  if (!isLifecycleLocale(locale) || typeof href !== 'string') return false
  if (!href.startsWith(`/${locale}/`) || /[\s\u0000-\u001f\u007f-\u009f\\%#]/.test(href)) return false
  if (/(?:[a-z][a-z0-9+.-]*:\/\/|(?:^|[?&=])\/\/|(?:^|[?&=])(?:mailto|javascript|data):)/i.test(href)) return false
  const queryIndex = href.indexOf('?')
  const pathname = queryIndex === -1 ? href : href.slice(0, queryIndex)
  if (pathname.includes('//') || pathname.split('/').some(segment => segment === '.' || segment === '..')) return false
  if (pathname !== `/${locale}/dashboard`
    && !pathname.startsWith(`/${locale}/dashboard/`)
    && pathname !== `/${locale}/onboarding`) return false
  try {
    const parsed = new URL(href, 'https://aiso.invalid')
    if (parsed.origin !== 'https://aiso.invalid' || parsed.pathname !== pathname || parsed.hash) return false
    const sensitiveQueryKeys = new Set([
      'review', 'reviewtoken', 'token', 'accesstoken', 'refreshtoken', 'idtoken',
      'session', 'sessiontoken', 'secret', 'magic', 'magiclink', 'key', 'apikey',
      'auth', 'code', 'signature', 'sig',
    ])
    for (const key of parsed.searchParams.keys()) {
      const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, '')
      if (sensitiveQueryKeys.has(normalizedKey)) return false
    }
    return true
  } catch {
    return false
  }
}
