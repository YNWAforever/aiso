import 'server-only'
import { db } from '@/lib/db'
import { enterpriseWrite, conflict } from '@/lib/enterprise/store'
import { OutcomeError } from '@/lib/outcome-integrations/input'
import type { Actor } from './store'

export function parseStart(value: unknown) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d\d-\d\dT\d\d:(00|30)Z$/.test(value) ||
    !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,16)+'Z' !== value) {
    throw new OutcomeError('INVALID_WEEKLY_INPUT')
  }
  return value
}

type Schedule = { workId: string; revision: number; version: number; expectedRevision: number; start: string | null }

/** The account lock serializes slot checks across all of the member's brands. */
export async function scheduleReview(scope: Actor, command: Schedule) {
  const sql = db()
  const { accountId, clientId, actor } = scope
  const { workId, revision, version, expectedRevision, start } = command
  const rows = await enterpriseWrite(scope, sql`
    with available as materialized (
      select w.id,w.account_id,w.client_id,w.owner_id,w.revision,g.expires_at,w.due_at,
        ${start}::timestamptz as requested
      from evidence_work_items w
      join weekly_review_work_events e on e.account_id=w.account_id and e.client_id=w.client_id
        and e.work_item_id=w.id and e.job_id=w.source_id and e.kind='created'
      join weekly_review_grants g on g.account_id=e.account_id and g.client_id=e.client_id and g.revision=e.grant_revision
      where w.account_id=${accountId}::uuid and w.client_id=${clientId}::uuid and w.id=${workId}::uuid
        and w.revision=${expectedRevision} and w.operation_status<>'done' and w.source_kind='agent-recommendation'
        and e.decision_version=${version} and e.grant_revision=${revision}
        and (enterprise_active_member_role(w.account_id,${actor}::uuid)='manager'
          or (w.owner_id=${actor}::uuid and enterprise_active_member_role(w.account_id,${actor}::uuid)='editor'))
        and (${start === null} or enterprise_active_member_role(w.account_id,w.owner_id) in ('editor','manager'))
        and weekly_work_allowed(w.account_id,w.client_id,${actor}::uuid,w.source_id,e.grant_revision,e.decision_version)
    ), slots as materialized (
      select * from weekly_active_schedule(${accountId}::uuid,${actor}::uuid)
    ), updated as (
      update evidence_work_items w set revision=w.revision+1,updated_by=${actor}::uuid,updated_at=clock_timestamp()
      from available a where w.account_id=a.account_id and w.client_id=a.client_id and w.id=a.id and w.revision=a.revision
        and case when a.requested is null then exists(
          select 1 from slots s where s.client_id=a.client_id and s.work_item_id=a.id)
        else a.requested>clock_timestamp() and a.requested+interval '30 minutes'<=a.expires_at
          and (a.requested at time zone 'UTC')::date<=a.due_at
          and not exists(select 1 from slots s where s.owner_id=a.owner_id and s.starts_at=a.requested) end
      returning w.*
    )
    insert into weekly_review_schedule_events(account_id,client_id,job_id,work_item_id,grant_revision,
      decision_version,work_revision,owner_id,actor_id,starts_at)
    select account_id,client_id,source_id,id,${revision},${version},revision,owner_id,updated_by,${start}::timestamptz
      from updated returning work_item_id`)
  if (!rows.length) conflict()
}
