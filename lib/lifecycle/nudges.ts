import { isUuid } from '@/lib/operating-loop/links'
import {
  isLifecycleNudgeActionKind,
  isWeeklyDigestActionKind,
  type LifecycleInAppAction,
  type LifecycleLocale,
  type LifecycleNudgeAction,
  type LifecycleNudgeTouchpoint,
  type LifecycleReason,
  type LifecycleTouchpoint,
} from './contract'
import { normalizeLifecycleCopyValue } from './copy'
import { isAllowedLifecycleInAppHref } from './in-app'

export const NUDGE_TOUCHPOINTS = ['monthly_close', 'approval_nudge', 'delivery_nudge'] as const
export type NudgeTouchpoint = LifecycleNudgeTouchpoint

export const NUDGE_HISTORY_STATES = ['delivered', 'actioned', 'dismissed', 'cancelled'] as const
export type NudgeHistoryState = (typeof NUDGE_HISTORY_STATES)[number]

export type InAppNudge = {
  id: string
  touchpoint: NudgeTouchpoint
  reason: LifecycleReason
  clientId: string
  brandName: string
  title: string | null
  periodKey: string
  actionKind: LifecycleNudgeAction
  href: string
}

export type ReminderHistoryItem = {
  id: string
  touchpoint: LifecycleTouchpoint
  state: NudgeHistoryState
  brandName: string
  title: string | null
  periodKey: string
  actionKind: LifecycleInAppAction
  deliveredAt: string
  actionable: boolean
}

export type WeeklyIntentIntent = 'open' | 'dismiss'

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const VERSION_RE = /^v[1-9]\d{0,8}$/
const WEEK_RE = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/

export function nudgeActionKindFor(touchpoint: NudgeTouchpoint): LifecycleNudgeAction {
  if (touchpoint === 'monthly_close') return 'open_monthly_close'
  if (touchpoint === 'approval_nudge') return 'review_submitted_work'
  return 'open_work_delivery'
}

export function isNudgeTouchpoint(value: unknown): value is NudgeTouchpoint {
  return typeof value === 'string' && (NUDGE_TOUCHPOINTS as readonly string[]).includes(value)
}

export function monthlyCloseNudgeHref(locale: LifecycleLocale, clientId: string, month: string): string {
  return `/${locale}/dashboard/reports/monthly/${clientId}?m=${month}&view=report`
}

export function workNudgeHref(
  locale: LifecycleLocale, clientId: string, workId: string, touchpoint: 'approval_nudge' | 'delivery_nudge',
): string {
  const view = touchpoint === 'approval_nudge' ? 'review' : 'delivery'
  return `/${locale}/dashboard/${clientId}/actions/${workId}?view=${view}`
}

export function isMonthlyCloseNudgeHref(
  href: unknown, locale: LifecycleLocale, clientId: string, month: string,
): href is string {
  if (typeof href !== 'string' || href.length > 2048 || !isAllowedLifecycleInAppHref(href, locale)) return false
  try {
    const url = new URL(href, 'https://aiso.invalid')
    return url.pathname === `/${locale}/dashboard/reports/monthly/${clientId}`
      && url.search === `?m=${month}&view=report` && url.hash === ''
  } catch {
    return false
  }
}

export function isWorkNudgeHref(
  href: unknown, locale: LifecycleLocale, clientId: string, workId: string,
  touchpoint: 'approval_nudge' | 'delivery_nudge',
): href is string {
  if (typeof href !== 'string' || href.length > 2048 || !isAllowedLifecycleInAppHref(href, locale)) return false
  try {
    const url = new URL(href, 'https://aiso.invalid')
    const view = touchpoint === 'approval_nudge' ? 'review' : 'delivery'
    return url.pathname === `/${locale}/dashboard/${clientId}/actions/${workId}`
      && url.search === `?view=${view}` && url.hash === ''
  } catch {
    return false
  }
}

export function isAllowedNudgeSettlementHref(href: unknown, locale: LifecycleLocale): href is string {
  if (typeof href !== 'string' || href.length > 2048 || href.includes('#')
    || !isAllowedLifecycleInAppHref(href, locale)) return false
  try {
    const url = new URL(href, 'https://aiso.invalid')
    const parts = url.pathname.split('/')
    if (parts.length === 6 && parts[1] === locale && parts[2] === 'dashboard'
      && parts[3] === 'reports' && parts[4] === 'monthly' && isUuid(parts[5])) {
      const month = url.searchParams.get('m')
      return url.searchParams.size === 2 && url.searchParams.get('view') === 'report'
        && typeof month === 'string' && MONTH_RE.test(month)
    }
    return parts.length === 6 && parts[1] === locale && parts[2] === 'dashboard'
      && isUuid(parts[3]) && parts[4] === 'actions' && isUuid(parts[5])
      && url.searchParams.size === 1
      && (url.searchParams.get('view') === 'review' || url.searchParams.get('view') === 'delivery')
  } catch {
    return false
  }
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null
}

function exact(input: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(input).length === keys.length && keys.every(key => Object.hasOwn(input, key))
}

function normalized(value: unknown, key: 'brandName' | 'title'): value is string {
  try {
    return typeof value === 'string' && normalizeLifecycleCopyValue(key, value) === value
  } catch {
    return false
  }
}

function validReasonForTouchpoint(touchpoint: NudgeTouchpoint, reason: unknown): reason is LifecycleReason {
  if (touchpoint === 'monthly_close') {
    return typeof reason === 'string' && [
      'monthly_close_not_started', 'monthly_close_draft',
      'monthly_close_changes_requested', 'monthly_close_approved_not_published',
    ].includes(reason)
  }
  return reason === (touchpoint === 'approval_nudge' ? 'work_awaiting_review' : 'work_approved_not_delivered')
}

function validPeriodKey(touchpoint: NudgeTouchpoint, value: unknown): value is string {
  return typeof value === 'string'
    && (touchpoint === 'monthly_close' ? MONTH_RE : VERSION_RE).test(value)
}

export type NudgeVisitRequest = {
  touchpoint: NudgeTouchpoint
  clientId: string
  workId?: string
}

export function parseNudgeVisit(value: unknown, locale: LifecycleLocale, request: NudgeVisitRequest): { nudge: InAppNudge | null } | null {
  const body = object(value)
  if (!body || !exact(body, ['nudge'])) return null
  const nudge = body.nudge
  if (nudge === null) return { nudge: null }
  const item = object(nudge)
  if (!item || !exact(item, [
    'id', 'touchpoint', 'reason', 'clientId', 'brandName', 'title', 'periodKey', 'actionKind', 'href',
  ])) return null
  if (!isUuid(item.id) || item.touchpoint !== request.touchpoint || item.clientId !== request.clientId
    || !validReasonForTouchpoint(request.touchpoint, item.reason)
    || !validPeriodKey(request.touchpoint, item.periodKey)
    || item.actionKind !== nudgeActionKindFor(request.touchpoint)
    || !normalized(item.brandName, 'brandName')) return null
  if (request.touchpoint === 'monthly_close') {
    if (item.title !== null || !isMonthlyCloseNudgeHref(item.href, locale, request.clientId, item.periodKey)) return null
  } else {
    if (!request.workId || !normalized(item.title, 'title')
      || !isWorkNudgeHref(item.href, locale, request.clientId, request.workId, request.touchpoint)) return null
  }
  return { nudge: item as unknown as InAppNudge }
}

function actionValidForTouchpoint(touchpoint: LifecycleTouchpoint, actionKind: unknown): actionKind is LifecycleInAppAction {
  if (touchpoint === 'weekly_next_move') return isWeeklyDigestActionKind(actionKind)
  if (!isLifecycleNudgeActionKind(actionKind)) return false
  return actionKind === nudgeActionKindFor(touchpoint)
}

function validHistoryPeriod(touchpoint: LifecycleTouchpoint, periodKey: unknown): boolean {
  if (typeof periodKey !== 'string') return false
  if (touchpoint === 'weekly_next_move') return WEEK_RE.test(periodKey)
  if (touchpoint === 'monthly_close') return MONTH_RE.test(periodKey)
  return VERSION_RE.test(periodKey)
}

function isReminderHistoryItem(value: unknown): value is ReminderHistoryItem {
  const item = object(value)
  if (!item || !exact(item, [
    'id', 'touchpoint', 'state', 'brandName', 'title', 'periodKey', 'actionKind', 'deliveredAt', 'actionable',
  ])) return false
  const touchpoint = item.touchpoint
  const validTouchpoint = touchpoint === 'weekly_next_move' || isNudgeTouchpoint(touchpoint)
  const validTitle = item.title === null
    || (touchpoint !== 'weekly_next_move' && touchpoint !== 'monthly_close' && normalized(item.title, 'title'))
  return isUuid(item.id) && validTouchpoint
    && typeof item.state === 'string' && (NUDGE_HISTORY_STATES as readonly string[]).includes(item.state)
    && normalized(item.brandName, 'brandName') && validTitle
    && validHistoryPeriod(touchpoint, item.periodKey)
    && actionValidForTouchpoint(touchpoint, item.actionKind)
    && typeof item.deliveredAt === 'string' && Number.isFinite(Date.parse(item.deliveredAt))
    && typeof item.actionable === 'boolean' && (!item.actionable || item.state === 'delivered')
}

export function parseNudgeHistory(value: unknown): { history: ReminderHistoryItem[] } | null {
  const body = object(value)
  if (!body || !exact(body, ['history']) || !Array.isArray(body.history)
    || body.history.length > 10 || !body.history.every(isReminderHistoryItem)) return null
  return { history: body.history }
}

export function parseNudgeSettlement(
  value: unknown, locale: LifecycleLocale, intent: WeeklyIntentIntent,
): { href: string | null } | null {
  const body = object(value)
  if (!body || !exact(body, ['href'])) return null
  if (intent === 'dismiss') return body.href === null ? { href: null } : null
  return isAllowedNudgeSettlementHref(body.href, locale) ? { href: body.href } : null
}

