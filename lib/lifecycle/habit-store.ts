import 'server-only'
import { db } from '@/lib/db'
import {
  isLifecycleInAppActionKind,
  isLifecycleLocale,
  type LifecycleInAppAction,
  type LifecycleLocale,
  type LifecycleReason,
  type LifecycleTouchpoint,
  type LifecycleWeeklyDigestAction,
} from '@/lib/lifecycle/contract'
import {
  parseLifecyclePreferencesView,
  type LifecyclePreferencesView,
} from '@/lib/lifecycle/habit-state'

export type LifecycleReminderState =
  | 'reserved'
  | 'delivered'
  | 'actioned'
  | 'dismissed'
  | 'cancelled'
  | 'expired'

export type LifecycleReminder = {
  id: string
  accountId: string
  recipientProfileId: string
  clientId: string
  touchpoint: LifecycleTouchpoint
  channel: 'in_app'
  state: LifecycleReminderState
  reason: LifecycleReason
  resourceId: string
  periodKey: string
  occurrence: number
  scopeKey: string
  dedupeKey: string
  actionKind: LifecycleInAppAction
  actionHref: string
  reservedAt: string
  expiresAt: string
  deliveredAt: string | null
  settledAt: string | null
  updatedAt: string
}

export type LifecycleReservationStatus =
  | 'reserved'
  | 'already_reserved'
  | 'invalid_now'
  | 'invalid_touchpoint'
  | 'preference_missing'
  | 'recipient_inactive'
  | 'touchpoint_disabled'
  | 'locale_unsupported'
  | 'suppressed'
  | 'client_unavailable'
  | 'invalid_action'
  | 'scope_busy'
  | 'cadence_wait'
  | 'cadence_exhausted'

export type LifecycleReservationResult =
  | { status: 'reserved' | 'already_reserved'; reminder: LifecycleReminder }
  | { status: Exclude<LifecycleReservationStatus, 'reserved' | 'already_reserved'>; reminder: null }

export type LifecycleReminderTransitionResult =
  | { status: 'updated' | 'unchanged'; reminder: LifecycleReminder }
  | { status: 'not_found'; reminder: null }
  | { status: 'invalid_state'; reminder: LifecycleReminder }

export type LifecycleReminderTransition = 'delivered' | 'actioned' | 'dismissed' | 'cancelled' | 'expired'

const TOUCHPOINTS = new Set<LifecycleTouchpoint>([
  'weekly_next_move', 'monthly_close', 'approval_nudge', 'delivery_nudge',
])
const REMINDER_STATES = new Set<LifecycleReminderState>([
  'reserved', 'delivered', 'actioned', 'dismissed', 'cancelled', 'expired',
])
const REASONS = new Set<LifecycleReason>([
  'home_next_move', 'work_awaiting_review', 'work_approved_not_delivered',
  'monthly_close_not_started', 'monthly_close_draft',
  'monthly_close_changes_requested', 'monthly_close_approved_not_published',
])

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('INVALID_LIFECYCLE_REMINDER_ROW')
  }
  return value as Record<string, unknown>
}

function text(row: Record<string, unknown>, key: string): string {
  const value = row[key]
  if (typeof value !== 'string' || !value) throw new Error('INVALID_LIFECYCLE_REMINDER_ROW')
  return value
}

function timestamp(row: Record<string, unknown>, key: string, nullable = false): string | null {
  const value = row[key]
  if (value === null && nullable) return null
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
    throw new Error('INVALID_LIFECYCLE_REMINDER_ROW')
  }
  return value
}

export function parseLifecycleReminder(value: unknown): LifecycleReminder {
  const row = object(value)
  const touchpoint = text(row, 'touchpoint') as LifecycleTouchpoint
  const channel = text(row, 'channel')
  const state = text(row, 'state') as LifecycleReminderState
  const reason = text(row, 'reason') as LifecycleReason
  const actionKind = text(row, 'action_kind')
  const occurrence = row.occurrence
  if (!TOUCHPOINTS.has(touchpoint) || channel !== 'in_app' || !REMINDER_STATES.has(state)
    || !REASONS.has(reason) || !isLifecycleInAppActionKind(actionKind)
    || typeof occurrence !== 'number' || !Number.isInteger(occurrence) || occurrence < 1 || occurrence > 4) {
    throw new Error('INVALID_LIFECYCLE_REMINDER_ROW')
  }
  return {
    id: text(row, 'id'),
    accountId: text(row, 'account_id'),
    recipientProfileId: text(row, 'recipient_profile_id'),
    clientId: text(row, 'client_id'),
    touchpoint,
    channel,
    state,
    reason,
    resourceId: text(row, 'resource_id'),
    periodKey: text(row, 'period_key'),
    occurrence,
    scopeKey: text(row, 'scope_key'),
    dedupeKey: text(row, 'dedupe_key'),
    actionKind,
    actionHref: text(row, 'action_href'),
    reservedAt: timestamp(row, 'reserved_at')!,
    expiresAt: timestamp(row, 'expires_at')!,
    deliveredAt: timestamp(row, 'delivered_at', true),
    settledAt: timestamp(row, 'settled_at', true),
    updatedAt: timestamp(row, 'updated_at')!,
  }
}

function preferencesFromJson(value: unknown): LifecyclePreferencesView {
  const row = object(value)
  const locale = row.locale
  if (locale !== null && !isLifecycleLocale(locale)) throw new Error('INVALID_LIFECYCLE_PREFERENCES_ROW')
  const parsed = parseLifecyclePreferencesView({
    inAppEnabled: row.in_app_enabled,
    weeklyNextMove: row.weekly_next_move,
    monthlyClose: row.monthly_close,
    approvalNudge: row.approval_nudge,
    deliveryNudge: row.delivery_nudge,
    locale,
    suppressed: row.suppressed,
    revision: row.revision,
    updatedAt: row.updated_at,
  })
  if (!parsed) throw new Error('INVALID_LIFECYCLE_PREFERENCES_ROW')
  return parsed
}

export async function loadLifecyclePreferences(input: {
  accountId: string
  profileId: string
}): Promise<LifecyclePreferencesView | null> {
  const sql = db()
  const rows = await sql`
    select
      p.id as profile_id,
      p.account_id,
      coalesce(lp.in_app_enabled, false) as in_app_enabled,
      coalesce(lp.weekly_next_move, false) as weekly_next_move,
      coalesce(lp.monthly_close, false) as monthly_close,
      coalesce(lp.approval_nudge, false) as approval_nudge,
      coalesce(lp.delivery_nudge, false) as delivery_nudge,
      coalesce(lp.suppressed, false) as suppressed,
      lp.locale,
      coalesce(lp.revision, 0)::int as revision,
      case when lp.profile_id is null then null
        else to_char(lp.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
      end as updated_at
    from public.profiles p
    left join public.lifecycle_preferences lp
      on lp.profile_id = p.id and lp.account_id = p.account_id
    where p.id = ${input.profileId}::uuid
      and p.account_id = ${input.accountId}::uuid
      and p.deactivated_at is null
    limit 1
  ` as Array<Record<string, unknown>>
  const row = rows[0]
  if (!row) return null
  const locale = row.locale
  if (locale !== null && !isLifecycleLocale(locale)) throw new Error('INVALID_LIFECYCLE_PREFERENCES_ROW')
  const view = parseLifecyclePreferencesView({
    inAppEnabled: row.in_app_enabled,
    weeklyNextMove: row.weekly_next_move,
    monthlyClose: row.monthly_close,
    approvalNudge: row.approval_nudge,
    deliveryNudge: row.delivery_nudge,
    locale,
    suppressed: row.suppressed,
    revision: row.revision,
    updatedAt: row.updated_at,
  })
  if (!view) throw new Error('INVALID_LIFECYCLE_PREFERENCES_ROW')
  return view
}

export async function saveLifecyclePreferences(input: {
  accountId: string
  profileId: string
  weeklyNextMove: boolean
  monthlyClose: boolean
  approvalNudge: boolean
  deliveryNudge: boolean
  locale: LifecycleLocale
}): Promise<{ preferences: LifecyclePreferencesView; cancelled: number; optedOut: boolean } | null> {
  const sql = db()
  const previous = sql`
    select weekly_next_move from public.lifecycle_preferences
    where account_id = ${input.accountId}::uuid and profile_id = ${input.profileId}::uuid
    for update
  `
  const write = sql`
    with saved as (
      insert into public.lifecycle_preferences (
        profile_id, account_id, in_app_enabled, weekly_next_move, monthly_close,
        approval_nudge, delivery_nudge, locale
      )
      select p.id, p.account_id,
        (${input.weeklyNextMove} or ${input.monthlyClose} or ${input.approvalNudge} or ${input.deliveryNudge}),
        ${input.weeklyNextMove}, ${input.monthlyClose}, ${input.approvalNudge}, ${input.deliveryNudge}, ${input.locale}
      from public.profiles p
      where p.id = ${input.profileId}::uuid
        and p.account_id = ${input.accountId}::uuid
        and p.deactivated_at is null
      on conflict (profile_id) do update
      set weekly_next_move = excluded.weekly_next_move,
          monthly_close = excluded.monthly_close,
          approval_nudge = excluded.approval_nudge,
          delivery_nudge = excluded.delivery_nudge,
          in_app_enabled = excluded.in_app_enabled,
          locale = excluded.locale,
          revision = lifecycle_preferences.revision + 1,
          updated_at = now()
      where lifecycle_preferences.account_id = excluded.account_id
      returning weekly_next_move, monthly_close, approval_nudge, delivery_nudge,
        to_jsonb(lifecycle_preferences.*) as preferences
    ), cancelled as (
      update public.lifecycle_reminders reminder
      set state = 'cancelled',
          settled_at = greatest(now(), reminder.reserved_at, coalesce(reminder.delivered_at, reminder.reserved_at)),
          updated_at = greatest(now(), reminder.reserved_at, coalesce(reminder.delivered_at, reminder.reserved_at))
      where reminder.account_id = ${input.accountId}::uuid
        and reminder.recipient_profile_id = ${input.profileId}::uuid
        and reminder.channel = 'in_app'
        and reminder.state in ('reserved', 'delivered')
        and exists (
          select 1 from saved saved_row where
            (reminder.touchpoint = 'weekly_next_move' and not saved_row.weekly_next_move)
            or (reminder.touchpoint = 'monthly_close' and not saved_row.monthly_close)
            or (reminder.touchpoint = 'approval_nudge' and not saved_row.approval_nudge)
            or (reminder.touchpoint = 'delivery_nudge' and not saved_row.delivery_nudge)
        )
      returning reminder.id
    )
    select
      (select preferences from saved limit 1) as preferences,
      (select count(*)::int from cancelled) as cancelled
  `
  const [before, rows] = await sql.transaction([previous, write], { isolationLevel: 'ReadCommitted' })
  const row = rows[0]
  if (!row || !row.preferences) return null
  return {
    preferences: preferencesFromJson(row.preferences),
    cancelled: Number(row.cancelled ?? 0),
    optedOut: before[0]?.weekly_next_move === true && !input.weeklyNextMove,
  }
}

export async function reserveWeeklyInAppReminder(input: {
  accountId: string
  recipientProfileId: string
  clientId: string
  actionKind: LifecycleWeeklyDigestAction
  actionHref: string
  now: Date
}): Promise<LifecycleReservationResult> {
  const sql = db()
  const rows = await sql`
    select public.lifecycle_reserve_weekly_in_app(
      ${input.accountId}::uuid,
      ${input.recipientProfileId}::uuid,
      ${input.clientId}::uuid,
      ${input.actionKind},
      ${input.actionHref},
      ${input.now.toISOString()}::timestamptz
    ) as result
  ` as Array<Record<string, unknown>>
  const result = object(rows[0]?.result)
  const status = result.status
  if (status === 'reserved' || status === 'already_reserved') {
    return { status, reminder: parseLifecycleReminder(result.reminder) }
  }
  const closed = new Set<LifecycleReservationStatus>([
    'invalid_now', 'preference_missing', 'recipient_inactive', 'touchpoint_disabled',
    'locale_unsupported', 'suppressed', 'client_unavailable', 'invalid_action',
  ])
  if (typeof status !== 'string' || !closed.has(status as LifecycleReservationStatus)) {
    throw new Error('INVALID_LIFECYCLE_RESERVATION_RESULT')
  }
  return { status: status as Exclude<LifecycleReservationStatus, 'reserved' | 'already_reserved'>, reminder: null }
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
  now: Date
}): Promise<LifecycleReservationResult> {
  const sql = db()
  const rows = await sql`
    select public.lifecycle_reserve_in_app(
      ${input.accountId}::uuid,
      ${input.recipientProfileId}::uuid,
      ${input.clientId}::uuid,
      ${input.touchpoint},
      ${input.reason},
      ${input.resourceId},
      ${input.periodKey},
      ${input.actionKind},
      ${input.actionHref},
      ${input.now.toISOString()}::timestamptz
    ) as result
  ` as Array<Record<string, unknown>>
  const result = object(rows[0]?.result)
  const status = result.status
  if (status === 'reserved' || status === 'already_reserved') {
    return { status, reminder: parseLifecycleReminder(result.reminder) }
  }
  const closed = new Set<LifecycleReservationStatus>([
    'invalid_now', 'invalid_touchpoint', 'preference_missing', 'recipient_inactive',
    'touchpoint_disabled', 'locale_unsupported', 'suppressed', 'client_unavailable',
    'invalid_action', 'scope_busy', 'cadence_wait', 'cadence_exhausted',
  ])
  if (typeof status !== 'string' || !closed.has(status as LifecycleReservationStatus)) {
    throw new Error('INVALID_LIFECYCLE_RESERVATION_RESULT')
  }
  return { status: status as Exclude<LifecycleReservationStatus, 'reserved' | 'already_reserved'>, reminder: null }
}

export async function transitionLifecycleReminder(input: {
  accountId: string
  recipientProfileId: string
  reminderId: string
  target: LifecycleReminderTransition
  now: Date
  weeklyRevision?: number
}): Promise<LifecycleReminderTransitionResult> {
  const sql = db()
  const now = input.now.toISOString()
  const revision = input.weeklyRevision ?? null
  const updatedRows = await sql`
      update public.lifecycle_reminders reminder
      set state = ${input.target},
          delivered_at = case when ${input.target} = 'delivered'
            then greatest(${now}::timestamptz, reminder.reserved_at) else reminder.delivered_at end,
          settled_at = case when ${input.target} = 'delivered' then null
            else greatest(${now}::timestamptz, reminder.reserved_at, reminder.delivered_at) end,
          updated_at = greatest(${now}::timestamptz, reminder.reserved_at, coalesce(reminder.delivered_at, reminder.reserved_at))
      where reminder.id = ${input.reminderId}::uuid
        and reminder.account_id = ${input.accountId}::uuid
        and reminder.recipient_profile_id = ${input.recipientProfileId}::uuid
        and (
          (${input.target} = 'delivered' and reminder.state = 'reserved' and reminder.expires_at > ${now}::timestamptz)
          or (${input.target} = 'cancelled' and reminder.state in ('reserved', 'delivered'))
          or (${input.target} = 'expired' and reminder.state = 'reserved' and reminder.expires_at <= ${now}::timestamptz)
          or (${input.target} in ('actioned', 'dismissed') and reminder.state = 'delivered')
        )
        and (${revision}::int is null or (
          reminder.channel = 'in_app' and reminder.touchpoint = 'weekly_next_move'
          and reminder.period_key = to_char(${now}::timestamptz at time zone 'UTC', 'IYYY-"W"IW')
          and exists (
            select 1 from public.lifecycle_preferences pref
            join public.profiles member on member.account_id = pref.account_id and member.id = pref.profile_id
            join public.clients client on client.account_id = pref.account_id and client.id = reminder.client_id
            where pref.profile_id = reminder.recipient_profile_id and pref.account_id = reminder.account_id
              and pref.revision = ${revision}::int and pref.in_app_enabled and pref.weekly_next_move
              and not pref.suppressed and member.deactivated_at is null and client.status = 'active'
            for update of pref
          )
        ))
      returning to_jsonb(reminder.*) as reminder
    ` as Array<Record<string, unknown>>
  if (updatedRows[0]?.reminder) {
    return { status: 'updated', reminder: parseLifecycleReminder(updatedRows[0].reminder) }
  }
  const existingRows = await sql`
    select to_jsonb(reminder.*) as reminder
    from public.lifecycle_reminders reminder
    where reminder.id = ${input.reminderId}::uuid
      and reminder.account_id = ${input.accountId}::uuid
      and reminder.recipient_profile_id = ${input.recipientProfileId}::uuid
    limit 1
  ` as Array<Record<string, unknown>>
  if (!existingRows[0]?.reminder) return { status: 'not_found', reminder: null }
  const existing = parseLifecycleReminder(existingRows[0].reminder)
  if (existing.state === input.target) return { status: 'unchanged', reminder: existing }
  return { status: 'invalid_state', reminder: existing }
}
