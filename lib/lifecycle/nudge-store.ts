import 'server-only'
import { db } from '@/lib/db'
import type { Profile } from '@/lib/types'
import { parseLifecycleReminder, type LifecycleReminder } from './habit-store'

type Member = Pick<Profile, 'id' | 'account_id'>

export type MonthlyCloseSignalsRead = {
  brandName: string
  clientStatus: string
  report: { status: 'draft' | 'published' | 'revoked'; latestVersionId: string; publishedVersionId: string | null } | null
  latestDecision: 'approved' | 'changes_requested' | null
  earlierDecision: boolean
}

export type WorkNudgeSignals = {
  id: string
  title: string
  clientId: string
  brandName: string
  clientStatus: string
  versionId: string | null
  versionNumber: number | null
  submittedBy: string | null
  decision: string | null
  delivered: boolean
}

export async function readMonthlyCloseSignals(
  accountId: string, clientId: string, month: string,
): Promise<MonthlyCloseSignalsRead | null> {
  const rows = await db()`
    select c.id, c.brand_name, c.status as client_status,
      r.id as report_id, r.status as report_status, r.latest_version_id, r.published_version_id,
      (
        select rv.decision from public.client_report_reviews rv
        where rv.account_id = c.account_id and rv.client_id = c.id
          and rv.report_id = r.id and rv.version_id = r.latest_version_id
        limit 1
      ) as latest_decision,
      exists (
        select 1 from public.client_report_reviews rv
        where rv.account_id = c.account_id and rv.client_id = c.id
          and rv.report_id = r.id and rv.version_id <> r.latest_version_id
      ) as earlier_decision
    from public.clients c
    left join lateral (
      select cr.id, cr.status, cr.latest_version_id, cr.published_version_id
      from public.client_reports cr
      where cr.account_id = c.account_id and cr.client_id = c.id
        and cr.kind = 'monthly' and cr.report_month = ${`${month}-01`}::date
      limit 1
    ) r on true
    where c.id = ${clientId}::uuid and c.account_id = ${accountId}::uuid
    limit 1
  ` as Array<Record<string, unknown>>
  const row = rows[0]
  if (!row) return null
  const status = row.report_status
  const report = typeof row.report_id === 'string' && typeof row.latest_version_id === 'string'
    && (status === 'draft' || status === 'published' || status === 'revoked')
    ? {
        status: status as 'draft' | 'published' | 'revoked',
        latestVersionId: String(row.latest_version_id),
        publishedVersionId: typeof row.published_version_id === 'string' ? row.published_version_id : null,
      }
    : null
  const decision = row.latest_decision
  return {
    brandName: String(row.brand_name ?? ''),
    clientStatus: String(row.client_status ?? ''),
    report,
    latestDecision: decision === 'approved' || decision === 'changes_requested' ? decision : null,
    earlierDecision: row.earlier_decision === true,
  }
}

export async function readWorkNudgeSignals(
  accountId: string, clientId: string, workId: string,
): Promise<WorkNudgeSignals | null> {
  const rows = await db()`
    select w.id, w.title, w.client_id, c.brand_name, c.status as client_status,
      v.id as version_id, v.version_number, v.submitter->>'profileId' as submitted_by,
      d.decision,
      exists (
        select 1 from public.work_item_delivery_events e
        where e.account_id = w.account_id and e.client_id = w.client_id and e.work_item_id = w.id
          and e.version_id = v.id and e.kind = 'attest'
          and not exists (
            select 1 from public.work_item_delivery_events x
            where x.account_id = e.account_id and x.client_id = e.client_id
              and x.work_item_id = e.work_item_id and x.version_id = e.version_id
              and x.target_attestation_id = e.id and x.kind = 'withdraw'
          )
      ) as delivered
    from public.evidence_work_items w
    join public.clients c on c.id = w.client_id and c.account_id = w.account_id
    left join lateral (
      select lv.id, lv.version_number, lv.submitter
      from public.work_item_versions lv
      where lv.account_id = w.account_id and lv.client_id = w.client_id and lv.work_item_id = w.id
      order by lv.version_number desc
      limit 1
    ) v on true
    left join public.work_item_decisions d
      on d.account_id = w.account_id and d.client_id = w.client_id and d.work_item_id = w.id and d.version_id = v.id
    where w.account_id = ${accountId}::uuid and w.client_id = ${clientId}::uuid and w.id = ${workId}::uuid
    limit 1
  ` as Array<Record<string, unknown>>
  const row = rows[0]
  if (!row) return null
  const versionNumber = row.version_number === null || row.version_number === undefined
    ? null : Number(row.version_number)
  return {
    id: String(row.id),
    title: String(row.title ?? ''),
    clientId: String(row.client_id),
    brandName: String(row.brand_name ?? ''),
    clientStatus: String(row.client_status ?? ''),
    versionId: typeof row.version_id === 'string' ? row.version_id : null,
    versionNumber: versionNumber !== null && Number.isSafeInteger(versionNumber) ? versionNumber : null,
    submittedBy: typeof row.submitted_by === 'string' ? row.submitted_by.toLowerCase() : null,
    decision: typeof row.decision === 'string' ? row.decision : null,
    delivered: row.delivered === true,
  }
}

export async function isAccountApprover(accountId: string, profileId: string): Promise<boolean> {
  const rows = await db()`
    select exists (
      select 1 from public.profiles p
      join public.account_approver_state s
        on s.account_id = p.account_id and s.profile_id = p.id
      join public.account_approver_events e
        on e.account_id = s.account_id and e.profile_id = s.profile_id
          and e.new_revision = s.revision and e.id = s.last_event_id
      where p.id = ${profileId}::uuid and p.account_id = ${accountId}::uuid
        and p.deactivated_at is null and s.active is true and e.action = 'grant'
    ) as eligible
  ` as Array<Record<string, unknown>>
  return rows[0]?.eligible === true
}

export async function activeMonthlyNudges(profile: Member, clientId: string): Promise<LifecycleReminder[]> {
  const rows = await db()`
    select to_jsonb(reminder.*) as reminder
    from public.lifecycle_reminders reminder
    where reminder.account_id = ${profile.account_id}::uuid
      and reminder.recipient_profile_id = ${profile.id}::uuid
      and reminder.client_id = ${clientId}::uuid
      and reminder.channel = 'in_app' and reminder.touchpoint = 'monthly_close'
      and reminder.state in ('reserved', 'delivered')
    order by reminder.reserved_at, reminder.id
  ` as Array<Record<string, unknown>>
  return rows.map(row => parseLifecycleReminder(row.reminder))
}

export async function activeWorkNudges(
  profile: Member, clientId: string, workId: string,
): Promise<LifecycleReminder[]> {
  const rows = await db()`
    select to_jsonb(reminder.*) as reminder
    from public.lifecycle_reminders reminder
    where reminder.account_id = ${profile.account_id}::uuid
      and reminder.recipient_profile_id = ${profile.id}::uuid
      and reminder.client_id = ${clientId}::uuid
      and reminder.resource_id = ${workId}
      and reminder.channel = 'in_app'
      and reminder.touchpoint in ('approval_nudge', 'delivery_nudge')
      and reminder.state in ('reserved', 'delivered')
    order by reminder.reserved_at, reminder.id
  ` as Array<Record<string, unknown>>
  return rows.map(row => parseLifecycleReminder(row.reminder))
}

export async function readNudgeById(profile: Member, id: string): Promise<LifecycleReminder | null> {
  const rows = await db()`
    select to_jsonb(reminder.*) as reminder
    from public.lifecycle_reminders reminder
    where reminder.id = ${id}::uuid
      and reminder.account_id = ${profile.account_id}::uuid
      and reminder.recipient_profile_id = ${profile.id}::uuid
      and reminder.channel = 'in_app'
      and reminder.touchpoint in ('monthly_close', 'approval_nudge', 'delivery_nudge')
    limit 1
  ` as Array<Record<string, unknown>>
  return rows[0] ? parseLifecycleReminder(rows[0].reminder) : null
}

export async function listNudgeHistory(profile: Member): Promise<Array<{
  reminder: LifecycleReminder
  brandName: unknown
  title: unknown
}>> {
  const rows = await db()`
    select to_jsonb(reminder.*) as reminder, client.brand_name, work.title as title
    from public.lifecycle_reminders reminder
    join public.clients client
      on client.id = reminder.client_id and client.account_id = reminder.account_id
    left join public.evidence_work_items work
      on work.id::text = reminder.resource_id and work.account_id = reminder.account_id
        and work.client_id = reminder.client_id
    where reminder.account_id = ${profile.account_id}::uuid
      and reminder.recipient_profile_id = ${profile.id}::uuid
      and reminder.channel = 'in_app'
      and reminder.touchpoint in ('monthly_close', 'approval_nudge', 'delivery_nudge')
      and reminder.delivered_at is not null
      and reminder.state in ('delivered', 'actioned', 'dismissed', 'cancelled')
      and client.status = 'active'
    order by reminder.delivered_at desc, reminder.id desc
    limit 20
  ` as Array<Record<string, unknown>>
  return rows.map(row => ({
    reminder: parseLifecycleReminder(row.reminder),
    brandName: row.brand_name,
    title: row.title,
  }))
}
