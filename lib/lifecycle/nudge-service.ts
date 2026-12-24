import 'server-only'
import { isUuid } from '@/lib/operating-loop/links'
import { monthCloseState } from '@/lib/brand-month/queue-rules'
import { hongKongMonthKey } from '@/lib/brand-month/period'
import { workStateForTask } from '@/lib/operating-loop/work'
import { taskStatus } from '@/lib/tasks/status'
import { resolveCommercialEntitlement } from '@/lib/tier'
import type { ProfileWithAccount } from '@/lib/types'
import {
  isLifecycleInAppMasterEnabled,
  lifecycleInAppDecision,
} from './in-app'
import {
  monthCloseReminderReason,
  workReminderFor,
  type LifecycleLocale,
  type LifecycleNudgeAction,
  type LifecycleReason,
} from './contract'
import { normalizeLifecycleCopyValue } from './copy'
import {
  loadOwnLifecyclePreferences,
  reserveInAppReminder,
  transitionLifecycleReminder,
} from './habit-service'
import type { LifecycleReminder } from './habit-store'
import {
  isMonthlyCloseNudgeHref, isNudgeTouchpoint, isWorkNudgeHref, monthlyCloseNudgeHref, nudgeActionKindFor,
  workNudgeHref,
  type InAppNudge, type NudgeHistoryState, type NudgeTouchpoint, type ReminderHistoryItem,
} from './nudges'
import {
  activeMonthlyNudges, activeWorkNudges, isAccountApprover, listNudgeHistory, readMonthlyCloseSignals,
  readNudgeById, readWorkNudgeSignals,
} from './nudge-store'
import { readWeeklyHistory } from './weekly-focus-service'

type Candidate = {
  touchpoint: NudgeTouchpoint
  reason: LifecycleReason
  clientId: string
  brandName: string
  title: string | null
  periodKey: string
  resourceId: string
  actionKind: LifecycleNudgeAction
  actionHref: string
  workId: string | null
}

export type InAppSettlement = { status: 'ok'; href: string | null } | { status: 'stale' } | { status: 'not_found' }

function withoutLocale(href: string): string {
  return href.replace(/^\/(?:en|zh-HK)(?=\/)/, '')
}

function hrefForRow(row: LifecycleReminder): { locale: LifecycleLocale; valid: boolean } {
  const locale = row.actionHref.startsWith('/zh-HK/') ? 'zh-HK'
    : row.actionHref.startsWith('/en/') ? 'en' : null
  if (!locale) return { locale: 'en', valid: false }
  if (row.touchpoint === 'monthly_close') {
    return { locale, valid: isMonthlyCloseNudgeHref(row.actionHref, locale, row.clientId, row.periodKey) }
  }
  if (row.touchpoint === 'approval_nudge' || row.touchpoint === 'delivery_nudge') {
    return {
      locale,
      valid: isWorkNudgeHref(row.actionHref, locale, row.clientId, row.resourceId, row.touchpoint),
    }
  }
  return { locale, valid: false }
}

function sameTarget(row: LifecycleReminder, candidate: Candidate | null): candidate is Candidate {
  if (!candidate) return false
  return hrefForRow(row).valid
    && row.touchpoint === candidate.touchpoint
    && row.clientId === candidate.clientId
    && row.reason === candidate.reason
    && row.periodKey === candidate.periodKey
    && row.resourceId === candidate.resourceId
    && row.actionKind === candidate.actionKind
    && withoutLocale(row.actionHref) === withoutLocale(candidate.actionHref)
}

function toNudge(row: LifecycleReminder, candidate: Candidate): InAppNudge {
  return {
    id: row.id,
    touchpoint: candidate.touchpoint,
    reason: candidate.reason,
    clientId: candidate.clientId,
    brandName: candidate.brandName,
    title: candidate.title,
    periodKey: candidate.periodKey,
    actionKind: candidate.actionKind,
    href: candidate.actionHref,
  }
}

async function transitionRow(
  profile: ProfileWithAccount, row: LifecycleReminder, target: 'delivered' | 'actioned' | 'dismissed' | 'cancelled' | 'expired',
): Promise<LifecycleReminder | null> {
  const result = await transitionLifecycleReminder({
    accountId: profile.account_id,
    recipientProfileId: profile.id,
    reminderId: row.id,
    target,
  })
  return result.status === 'updated' || result.status === 'unchanged' ? result.reminder : null
}

async function buildMonthlyCandidate(
  profile: ProfileWithAccount, clientId: string, locale: LifecycleLocale, nowMs: number,
): Promise<Candidate | null> {
  if (!resolveCommercialEntitlement(profile.accounts).features.client_reports_online) return null
  const month = hongKongMonthKey(new Date(nowMs))
  const signals = await readMonthlyCloseSignals(profile.account_id, clientId, month)
  if (!signals || signals.clientStatus !== 'active') return null
  const state = monthCloseState({
    report: signals.report,
    latestDecision: signals.latestDecision,
    earlierDecision: signals.earlierDecision,
  })
  const reason = monthCloseReminderReason(state)
  if (!reason) return null
  let brandName: string
  try {
    brandName = normalizeLifecycleCopyValue('brandName', signals.brandName)
  } catch {
    return null
  }
  return {
    touchpoint: 'monthly_close',
    reason,
    clientId,
    brandName,
    title: null,
    periodKey: month,
    resourceId: 'monthly_close',
    actionKind: 'open_monthly_close',
    actionHref: monthlyCloseNudgeHref(locale, clientId, month),
    workId: null,
  }
}

async function buildWorkCandidate(
  profile: ProfileWithAccount, clientId: string, workId: string, touchpoint: NudgeTouchpoint, locale: LifecycleLocale,
): Promise<Candidate | null> {
  if (touchpoint === 'monthly_close') return null
  const signals = await readWorkNudgeSignals(profile.account_id, clientId, workId)
  if (!signals || signals.clientStatus !== 'active' || !signals.versionNumber || signals.versionNumber < 1) return null
  const status = taskStatus({
    versionId: signals.versionId,
    decision: signals.decision,
    delivered: signals.delivered,
  })
  const reminder = workReminderFor(workStateForTask(status))
  if (!reminder || reminder.touchpoint !== touchpoint) return null
  if (touchpoint === 'approval_nudge') {
    if (signals.submittedBy === profile.id) return null
    if (!(await isAccountApprover(profile.account_id, profile.id))) return null
  }
  let brandName: string
  let title: string
  try {
    brandName = normalizeLifecycleCopyValue('brandName', signals.brandName)
    title = normalizeLifecycleCopyValue('title', signals.title)
  } catch {
    return null
  }
  return {
    touchpoint,
    reason: reminder.reason,
    clientId,
    brandName,
    title,
    periodKey: `v${signals.versionNumber}`,
    resourceId: workId,
    actionKind: nudgeActionKindFor(touchpoint),
    actionHref: workNudgeHref(locale, clientId, workId, touchpoint),
    workId,
  }
}

async function activeRowsFor(
  profile: ProfileWithAccount, touchpoint: NudgeTouchpoint, clientId: string, workId: string | null,
): Promise<LifecycleReminder[]> {
  return touchpoint === 'monthly_close'
    ? activeMonthlyNudges(profile, clientId)
    : activeWorkNudges(profile, clientId, workId!)
}

export async function visitInAppNudge(
  profile: ProfileWithAccount,
  input: { touchpoint: NudgeTouchpoint; clientId: string; workId?: string; locale: LifecycleLocale },
): Promise<InAppNudge | null> {
  if (!isLifecycleInAppMasterEnabled()) return null
  const { touchpoint, locale } = input
  if (!isNudgeTouchpoint(touchpoint) || !isUuid(input.clientId)) return null
  if (touchpoint !== 'monthly_close' && (!input.workId || !isUuid(input.workId))) return null
  const clientId = input.clientId.toLowerCase()
  const workId = touchpoint === 'monthly_close' ? null : input.workId!.toLowerCase()
  const now = Date.now()
  const preferences = await loadOwnLifecyclePreferences(profile)
  const decision = lifecycleInAppDecision({
    touchpoint,
    recipient: {
      accountId: profile.account_id, recipientProfileId: profile.id,
      active: true, suppressed: preferences.suppressed, preferences,
    },
  })
  const rows = await activeRowsFor(profile, touchpoint, clientId, workId)
  const candidate = decision.allowed
    ? touchpoint === 'monthly_close'
      ? await buildMonthlyCandidate(profile, clientId, locale, now)
      : await buildWorkCandidate(profile, clientId, workId!, touchpoint, locale)
    : null
  let activeRow: LifecycleReminder | null = null
  for (const row of rows) {
    if (row.state === 'reserved' && Date.parse(row.expiresAt) <= now) {
      await transitionRow(profile, row, 'expired')
      continue
    }
    const rowTouchpoint = row.touchpoint as NudgeTouchpoint
    let rowCandidate: Candidate | null = candidate
    if (rowTouchpoint !== touchpoint) {
      const rowDecision = lifecycleInAppDecision({
        touchpoint: rowTouchpoint,
        recipient: {
          accountId: profile.account_id, recipientProfileId: profile.id,
          active: true, suppressed: preferences.suppressed, preferences,
        },
      })
      rowCandidate = rowDecision.allowed && rowTouchpoint !== 'monthly_close'
        ? await buildWorkCandidate(profile, clientId, workId!, rowTouchpoint, locale)
        : null
    }
    if (!rowCandidate || !sameTarget(row, rowCandidate)) {
      await transitionRow(profile, row, 'cancelled')
      continue
    }
    if (rowTouchpoint === touchpoint) activeRow = row
  }
  if (!candidate) return null
  if (activeRow) {
    const deliveredRow = activeRow.state === 'reserved'
      ? await transitionRow(profile, activeRow, 'delivered')
      : activeRow
    return deliveredRow && deliveredRow.state === 'delivered' ? toNudge(deliveredRow, candidate) : null
  }
  const reserved = await reserveInAppReminder({
    accountId: profile.account_id,
    recipientProfileId: profile.id,
    clientId,
    touchpoint,
    reason: candidate.reason,
    resourceId: candidate.resourceId,
    periodKey: candidate.periodKey,
    actionKind: candidate.actionKind,
    actionHref: candidate.actionHref,
    nowMs: now,
  })
  const row = reserved.reminder
  if (!row) return null
  if (row.recipientProfileId !== profile.id || !sameTarget(row, candidate)) {
    if (row.state === 'reserved' || row.state === 'delivered') await transitionRow(profile, row, 'cancelled')
    return null
  }
  if (row.state === 'reserved') {
    const deliveredRow = await transitionRow(profile, row, 'delivered')
    return deliveredRow && deliveredRow.state === 'delivered' ? toNudge(deliveredRow, candidate) : null
  }
  return row.state === 'delivered' ? toNudge(row, candidate) : null
}

export async function settleInAppNudge(
  profile: ProfileWithAccount,
  request: { id: string; intent: 'open' | 'dismiss'; locale: LifecycleLocale },
): Promise<InAppSettlement> {
  if (!isLifecycleInAppMasterEnabled()) return { status: 'not_found' }
  const row = await readNudgeById(profile, request.id.toLowerCase())
  if (!row) return { status: 'not_found' }
  const touchpoint = row.touchpoint
  if (touchpoint !== 'monthly_close' && touchpoint !== 'approval_nudge' && touchpoint !== 'delivery_nudge') {
    return { status: 'not_found' }
  }
  const now = Date.now()
  const preferences = await loadOwnLifecyclePreferences(profile)
  const decision = lifecycleInAppDecision({
    touchpoint,
    recipient: {
      accountId: profile.account_id, recipientProfileId: profile.id,
      active: true, suppressed: preferences.suppressed, preferences,
    },
  })
  const candidate = decision.allowed
    ? touchpoint === 'monthly_close'
      ? await buildMonthlyCandidate(profile, row.clientId, request.locale, now)
      : await buildWorkCandidate(profile, row.clientId, row.resourceId, touchpoint, request.locale)
    : null
  if (!candidate || !sameTarget(row, candidate)) {
    if (row.state === 'delivered') await transitionRow(profile, row, 'cancelled')
    return { status: 'stale' }
  }
  const target = request.intent === 'open' ? 'actioned' : 'dismissed'
  if (row.state === target) {
    return { status: 'ok', href: request.intent === 'open' ? candidate.actionHref : null }
  }
  if (row.state !== 'delivered') return { status: 'stale' }
  const changed = await transitionRow(profile, row, target)
  if (!changed) return { status: 'stale' }
  return { status: 'ok', href: request.intent === 'open' ? candidate.actionHref : null }
}

export async function readInAppReminderHistory(profile: ProfileWithAccount): Promise<ReminderHistoryItem[]> {
  if (!isLifecycleInAppMasterEnabled()) return []
  const preferences = await loadOwnLifecyclePreferences(profile)
  const [weekly, nudges] = await Promise.all([readWeeklyHistory(profile), listNudgeHistory(profile)])
  const history: ReminderHistoryItem[] = weekly.map(item => ({
    id: item.id, touchpoint: 'weekly_next_move', state: item.state,
    brandName: item.brandName, title: null, periodKey: item.periodKey,
    actionKind: item.actionKind, deliveredAt: item.deliveredAt, actionable: item.actionable,
  }))
  const now = Date.now()
  for (const { reminder, brandName, title } of nudges) {
    let name: string
    try {
      name = normalizeLifecycleCopyValue('brandName', brandName)
    } catch {
      continue
    }
    if (reminder.state === 'reserved' || reminder.state === 'expired' || !reminder.deliveredAt) continue
    const touchpoint = reminder.touchpoint as NudgeTouchpoint
    let normalizedTitle: string | null = null
    if (touchpoint !== 'monthly_close') {
      try {
        normalizedTitle = normalizeLifecycleCopyValue('title', title)
      } catch {
        normalizedTitle = null
      }
    }
    let actionable = false
    if (reminder.state === 'delivered') {
      const decision = lifecycleInAppDecision({
        touchpoint,
        recipient: {
          accountId: profile.account_id, recipientProfileId: profile.id,
          active: true, suppressed: preferences.suppressed, preferences,
        },
      })
      if (decision.allowed) {
        const locale = preferences.locale ?? 'en'
        const candidate = touchpoint === 'monthly_close'
          ? await buildMonthlyCandidate(profile, reminder.clientId, locale, now)
          : await buildWorkCandidate(profile, reminder.clientId, reminder.resourceId, touchpoint, locale)
        actionable = !!candidate && sameTarget(reminder, candidate)
      }
    }
    history.push({
      id: reminder.id, touchpoint, state: reminder.state as NudgeHistoryState,
      brandName: name, title: normalizedTitle, periodKey: reminder.periodKey,
      actionKind: reminder.actionKind, deliveredAt: reminder.deliveredAt, actionable,
    })
  }
  return history.sort((left, right) =>
    Date.parse(right.deliveredAt) - Date.parse(left.deliveredAt) || right.id.localeCompare(left.id),
  ).slice(0, 10)
}
