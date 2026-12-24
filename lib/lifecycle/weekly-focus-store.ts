import 'server-only'
import { db } from '@/lib/db'
import type { Profile } from '@/lib/types'
import { parseLifecycleReminder, type LifecycleReminder } from './habit-store'
import type { LifecycleWeeklyDigestAction } from './contract'

type Member = Pick<Profile, 'id' | 'account_id'>
export type WeeklyReminder = LifecycleReminder & {
  touchpoint: 'weekly_next_move'
  actionKind: LifecycleWeeklyDigestAction
}

export async function readWeeklyRow(
  profile: Member, key: { period: string } | { id: string },
): Promise<WeeklyReminder | null> {
  const id = 'id' in key ? key.id : null
  const period = 'period' in key ? key.period : null
  const rows = await db()`
    select to_jsonb(reminder.*) as reminder
    from public.lifecycle_reminders reminder
    where reminder.account_id = ${profile.account_id}::uuid
      and reminder.recipient_profile_id = ${profile.id}::uuid
      and reminder.channel = 'in_app' and reminder.touchpoint = 'weekly_next_move'
      and (reminder.id = ${id}::uuid or reminder.period_key = ${period}::text)
    limit 1
  `
  return rows[0] ? parseLifecycleReminder(rows[0].reminder) as WeeklyReminder : null
}

export async function weeklyHistoryRows(profile: Member) {
  const rows = await db()`
    select to_jsonb(reminder.*) as reminder, client.brand_name
    from public.lifecycle_reminders reminder
    join public.clients client on client.id = reminder.client_id and client.account_id = reminder.account_id
    where reminder.account_id = ${profile.account_id}::uuid
      and reminder.recipient_profile_id = ${profile.id}::uuid
      and reminder.channel = 'in_app' and reminder.touchpoint = 'weekly_next_move'
      and reminder.delivered_at is not null and client.status = 'active'
    order by reminder.delivered_at desc, reminder.id desc
    limit 8
  `
  return rows.map(row => ({
    reminder: parseLifecycleReminder(row.reminder) as WeeklyReminder,
    brandName: row.brand_name as unknown,
  }))
}

export async function weeklyStateIsCurrent(
  profile: Member, reminder: LifecycleReminder, revision: number,
): Promise<boolean> {
  const rows = await db()`
    select 1 from public.lifecycle_reminders reminder
    join public.lifecycle_preferences pref on pref.profile_id = reminder.recipient_profile_id
      and pref.account_id = reminder.account_id
    join public.profiles member on member.id = pref.profile_id and member.account_id = pref.account_id
    join public.clients client on client.id = reminder.client_id and client.account_id = reminder.account_id
    where reminder.id = ${reminder.id}::uuid and reminder.account_id = ${profile.account_id}::uuid
      and reminder.recipient_profile_id = ${profile.id}::uuid
      and reminder.state = ${reminder.state} and reminder.channel = 'in_app'
      and reminder.touchpoint = 'weekly_next_move' and pref.revision = ${revision}
      and pref.in_app_enabled and pref.weekly_next_move and not pref.suppressed
      and member.deactivated_at is null and client.status = 'active'
  `
  return rows.length === 1
}
