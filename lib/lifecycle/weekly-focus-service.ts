import 'server-only'
import type { ProfileWithAccount } from '@/lib/types'
import { lifecycleUtcWeekKey, type LifecycleLocale } from './contract'
import { normalizeLifecycleCopyValue } from './copy'
import { loadOwnLifecyclePreferences, reserveWeeklyInAppReminder, transitionLifecycleReminder } from './habit-service'
import type { LifecyclePreferencesView } from './habit-state'
import type { LifecycleReminder, LifecycleReminderTransition } from './habit-store'
import { isLifecycleInAppMasterEnabled, lifecycleInAppDecision } from './in-app'
import { isWeeklyHref, type WeeklyFocus, type WeeklyHistoryItem, type WeeklyIntent } from './weekly-focus'
import { readWeeklyRow, weeklyHistoryRows, weeklyStateIsCurrent, type WeeklyReminder } from './weekly-focus-store'
import { currentWeeklyCandidate } from './weekly-home'
import type { WeeklyNextMoveCandidate } from './weekly-selection'

async function consent(profile: ProfileWithAccount) {
  const preferences = await loadOwnLifecyclePreferences(profile)
  const decision = lifecycleInAppDecision({
    touchpoint: 'weekly_next_move',
    recipient: {
      accountId: profile.account_id, recipientProfileId: profile.id,
      active: true, preferences, suppressed: preferences.suppressed,
    },
  })
  return decision.allowed ? preferences : null
}

function matches(row: LifecycleReminder, candidate: WeeklyNextMoveCandidate | null): candidate is WeeklyNextMoveCandidate {
  const originalLocale = row.actionHref.startsWith('/en/') ? 'en' : 'zh-HK'
  return !!candidate && candidate.scopeKey === row.scopeKey && candidate.dedupeKey === row.dedupeKey
    && candidate.brandId === row.clientId && candidate.action.kind === row.actionKind
    && isWeeklyHref(row.actionHref, originalLocale, row.clientId)
    && row.actionHref.slice(originalLocale.length + 1) === candidate.action.href.slice(candidate.locale.length + 1)
}

function localHref(candidate: WeeklyNextMoveCandidate, locale: LifecycleLocale) {
  return `/${locale}${candidate.action.href.slice(candidate.locale.length + 1)}`
}

async function transition(
  profile: ProfileWithAccount, row: LifecycleReminder, target: LifecycleReminderTransition,
  preferences?: LifecyclePreferencesView,
) {
  const result = await transitionLifecycleReminder({
    accountId: profile.account_id, recipientProfileId: profile.id, reminderId: row.id,
    target, weeklyRevision: preferences?.revision,
  })
  if (result.status === 'updated') {
    if (target === 'delivered' || target === 'dismissed' || target === 'actioned') {
      console.info('[weekly-focus]', target === 'actioned' ? 'opened' : target)
    }
    return true
  }
  return result.status === 'unchanged' && (!preferences
    || await weeklyStateIsCurrent(profile, result.reminder, preferences.revision))
}

export async function visitWeeklyFocus(profile: ProfileWithAccount, locale: LifecycleLocale): Promise<WeeklyFocus | null> {
  if (!isLifecycleInAppMasterEnabled()) return null
  const preferences = await consent(profile)
  if (!preferences) return null
  const now = Date.now()
  const period = lifecycleUtcWeekKey(now)
  let row = await readWeeklyRow(profile, { period })
  if (row && row.state !== 'reserved' && row.state !== 'delivered') return null
  if (row?.state === 'reserved' && Date.parse(row.expiresAt) <= now) {
    await transition(profile, row, 'expired')
    return null
  }
  let candidate = await currentWeeklyCandidate(profile, preferences, now, row?.clientId)
  if (period !== lifecycleUtcWeekKey(Date.now())) return null
  if (!row) {
    if (!candidate) return null
    const result = await reserveWeeklyInAppReminder({
      accountId: profile.account_id, recipientProfileId: profile.id, clientId: candidate.brandId,
      actionKind: candidate.action.kind, actionHref: candidate.action.href, nowMs: now,
    })
    row = result.reminder as WeeklyReminder | null
    if (!row || (row.state !== 'reserved' && row.state !== 'delivered')) return null
    if (result.status === 'already_reserved' && !matches(row, candidate)) {
      candidate = await currentWeeklyCandidate(profile, preferences, now, row.clientId)
    }
  }
  if (!matches(row, candidate)) {
    await transition(profile, row, 'cancelled')
    return null
  }
  const live = row.state === 'reserved'
    ? await transition(profile, row, 'delivered', preferences)
    : await weeklyStateIsCurrent(profile, row, preferences.revision)
  if (!live || period !== lifecycleUtcWeekKey(Date.now())) return null
  return {
    id: row.id, brandId: row.clientId, brandName: candidate.brandName, periodKey: period,
    actionKind: row.actionKind, href: localHref(candidate, locale),
  }
}

export async function readWeeklyHistory(profile: ProfileWithAccount): Promise<WeeklyHistoryItem[]> {
  if (!isLifecycleInAppMasterEnabled()) return []
  const preferences = await consent(profile)
  const rows = await weeklyHistoryRows(profile)
  const history: WeeklyHistoryItem[] = []
  for (const { reminder: row, brandName } of rows) {
    if (!row.deliveredAt || row.state === 'reserved' || row.state === 'expired') continue
    let name: string
    try {
      name = normalizeLifecycleCopyValue('brandName', brandName)
    } catch {
      continue
    }
    const now = Date.now()
    let actionable = false
    if (preferences && row.state === 'delivered' && row.periodKey === lifecycleUtcWeekKey(now)) {
      const candidate = await currentWeeklyCandidate(profile, preferences, now, row.clientId)
      actionable = matches(row, candidate) && await weeklyStateIsCurrent(profile, row, preferences.revision)
    }
    history.push({
      id: row.id, state: row.state, brandName: name, actionKind: row.actionKind,
      periodKey: row.periodKey, deliveredAt: row.deliveredAt, actionable,
    })
  }
  return history
}

type Settlement = { status: 'ok'; href: string | null } | { status: 'stale' } | { status: 'not_found' }

export async function settleWeeklyFocus(profile: ProfileWithAccount, request: WeeklyIntent): Promise<Settlement> {
  if (!isLifecycleInAppMasterEnabled()) return { status: 'not_found' }
  const row = await readWeeklyRow(profile, { id: request.id })
  if (!row) return { status: 'not_found' }
  const now = Date.now()
  const target = request.intent === 'open' ? 'actioned' : 'dismissed'
  if (row.periodKey !== lifecycleUtcWeekKey(now) || (row.state !== 'delivered' && row.state !== target)) {
    return { status: 'stale' }
  }
  const preferences = await consent(profile)
  if (!preferences) return { status: 'stale' }
  let href: string | null = null
  if (request.intent === 'open') {
    const candidate = await currentWeeklyCandidate(profile, preferences, now, row.clientId)
    if (!matches(row, candidate)) {
      if (row.state === 'delivered') await transition(profile, row, 'cancelled')
      return { status: 'stale' }
    }
    href = localHref(candidate, request.locale)
  }
  if (row.periodKey !== lifecycleUtcWeekKey(Date.now()) || !await transition(profile, row, target, preferences)) {
    return { status: 'stale' }
  }
  return { status: 'ok', href }
}
