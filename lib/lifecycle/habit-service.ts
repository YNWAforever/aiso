import 'server-only'
import {
  isLifecycleInAppActionKind,
  isLifecycleLocale,
  isWeeklyDigestActionKind,
  type LifecycleInAppAction,
  type LifecycleReason,
  type LifecycleTouchpoint,
  type LifecycleWeeklyDigestAction,
} from '@/lib/lifecycle/contract'
import {
  isAllowedLifecycleInAppHref,
  isLifecycleInAppMasterEnabled,
} from '@/lib/lifecycle/in-app'
import {
  loadLifecyclePreferences,
  reserveInAppReminder as reserveInAppStore,
  reserveWeeklyInAppReminder as reserveInStore,
  saveLifecyclePreferences,
  transitionLifecycleReminder as transitionInStore,
  type LifecycleReservationResult,
  type LifecycleReminderTransitionResult,
  type LifecycleReminderTransition,
} from '@/lib/lifecycle/habit-store'
import type {
  LifecyclePreferenceUpdate,
  LifecyclePreferencesView,
} from '@/lib/lifecycle/habit-state'

type ProfileIdentity = { id: string; account_id: string }
type Env = Record<string, string | undefined>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TRANSITIONS = new Set<LifecycleReminderTransition>([
  'delivered', 'actioned', 'dismissed', 'cancelled', 'expired',
])

function enabled(env: Env): void {
  if (!isLifecycleInAppMasterEnabled(env)) throw new Error('LIFECYCLE_INAPP_DISABLED')
}

function uuid(value: unknown): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new Error('INVALID_LIFECYCLE_INPUT')
  return value.toLowerCase()
}

export async function loadOwnLifecyclePreferences(
  profile: ProfileIdentity,
  env: Env = process.env,
): Promise<LifecyclePreferencesView> {
  enabled(env)
  const view = await loadLifecyclePreferences({
    accountId: uuid(profile.account_id),
    profileId: uuid(profile.id),
  })
  if (!view) throw new Error('LIFECYCLE_PROFILE_NOT_FOUND')
  return view
}

export async function updateOwnLifecyclePreferences(
  profile: ProfileIdentity,
  update: LifecyclePreferenceUpdate,
  env: Env = process.env,
): Promise<LifecyclePreferencesView> {
  enabled(env)
  if (typeof update.weeklyNextMove !== 'boolean' || !isLifecycleLocale(update.locale)) {
    throw new Error('INVALID_LIFECYCLE_INPUT')
  }
  for (const key of ['monthlyClose', 'approvalNudge', 'deliveryNudge'] as const) {
    if (update[key] !== undefined && typeof update[key] !== 'boolean') {
      throw new Error('INVALID_LIFECYCLE_INPUT')
    }
  }
  const accountId = uuid(profile.account_id)
  const profileId = uuid(profile.id)
  let monthlyClose = update.monthlyClose
  let approvalNudge = update.approvalNudge
  let deliveryNudge = update.deliveryNudge
  if (monthlyClose === undefined || approvalNudge === undefined || deliveryNudge === undefined) {
    const current = await loadLifecyclePreferences({ accountId, profileId })
    if (!current) throw new Error('LIFECYCLE_PROFILE_NOT_FOUND')
    monthlyClose ??= current.monthlyClose
    approvalNudge ??= current.approvalNudge
    deliveryNudge ??= current.deliveryNudge
  }
  const saved = await saveLifecyclePreferences({
    accountId,
    profileId,
    weeklyNextMove: update.weeklyNextMove,
    monthlyClose,
    approvalNudge,
    deliveryNudge,
    locale: update.locale,
  })
  if (!saved) throw new Error('LIFECYCLE_PROFILE_NOT_FOUND')
  if (saved.optedOut) console.info('[weekly-focus]', 'opted_out')
  return saved.preferences
}

export async function reserveWeeklyInAppReminder(input: {
  accountId: string
  recipientProfileId: string
  clientId: string
  actionKind: LifecycleWeeklyDigestAction
  actionHref: string
  nowMs?: number
}, env: Env = process.env): Promise<LifecycleReservationResult> {
  enabled(env)
  const accountId = uuid(input.accountId)
  const recipientProfileId = uuid(input.recipientProfileId)
  const clientId = uuid(input.clientId)
  const nowMs = input.nowMs ?? Date.now()
  if (!Number.isFinite(nowMs)) throw new Error('INVALID_LIFECYCLE_INPUT')
  if (!isWeeklyDigestActionKind(input.actionKind) || typeof input.actionHref !== 'string') {
    throw new Error('INVALID_LIFECYCLE_INPUT')
  }
  const current = await loadLifecyclePreferences({ accountId, profileId: recipientProfileId })
  if (current && isLifecycleLocale(current.locale)
    && !isAllowedLifecycleInAppHref(input.actionHref, current.locale)) {
    return { status: 'invalid_action', reminder: null }
  }
  return reserveInStore({
    accountId,
    recipientProfileId,
    clientId,
    actionKind: input.actionKind,
    actionHref: input.actionHref,
    now: new Date(nowMs),
  })
}

export async function transitionLifecycleReminder(input: {
  accountId: string
  recipientProfileId: string
  reminderId: string
  target: LifecycleReminderTransition
  nowMs?: number
  weeklyRevision?: number
}, env: Env = process.env): Promise<LifecycleReminderTransitionResult> {
  enabled(env)
  const nowMs = input.nowMs ?? Date.now()
  if (!Number.isFinite(nowMs) || !TRANSITIONS.has(input.target)) {
    throw new Error('INVALID_LIFECYCLE_INPUT')
  }
  return transitionInStore({
    accountId: uuid(input.accountId),
    recipientProfileId: uuid(input.recipientProfileId),
    reminderId: uuid(input.reminderId),
    target: input.target,
    weeklyRevision: input.weeklyRevision,
    now: new Date(nowMs),
  })
}

export async function reserveInAppReminder(input: {
  accountId: string
  recipientProfileId: string
  clientId: string
  touchpoint: LifecycleTouchpoint
  reason: LifecycleReason
  resourceId: string
  periodKey: string
  actionKind: LifecycleInAppAction
  actionHref: string
  nowMs?: number
}, env: Env = process.env): Promise<LifecycleReservationResult> {
  enabled(env)
  const nowMs = input.nowMs ?? Date.now()
  if (!Number.isFinite(nowMs)) throw new Error('INVALID_LIFECYCLE_INPUT')
  if (!isLifecycleInAppActionKind(input.actionKind)
    || typeof input.resourceId !== 'string' || typeof input.periodKey !== 'string'
    || typeof input.actionHref !== 'string') {
    throw new Error('INVALID_LIFECYCLE_INPUT')
  }
  return reserveInAppStore({
    accountId: uuid(input.accountId),
    recipientProfileId: uuid(input.recipientProfileId),
    clientId: uuid(input.clientId),
    touchpoint: input.touchpoint,
    reason: input.reason,
    resourceId: input.resourceId,
    periodKey: input.periodKey,
    actionKind: input.actionKind,
    actionHref: input.actionHref,
    now: new Date(nowMs),
  })
}
