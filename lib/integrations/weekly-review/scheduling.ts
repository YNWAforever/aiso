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

/** One account lock and one statement for both single edits and atomic booking batches. */
export async function scheduleReview(scope: Actor, command: Schedule | Schedule[]) {
  const sql = db()
  const { accountId, clientId, actor } = scope
  const batch = Array.isArray(command)
  const entries = batch ? command : [command]
  const rows = await enterpriseWrite(scope, sql`
    with requests as materialized (
      select * from jsonb_to_recordset(${JSON.stringify(entries)}::jsonb)
        as r("workId" uuid,revision int,version int,"expectedRevision" int,start timestamptz)
    ), slots as materialized (
      select * from weekly_active_schedule(${accountId}::uuid,${actor}::uuid)
    ), eligible as materialized (
      select w.id,w.account_id,w.client_id,w.owner_id,w.revision,r.start as requested,
        e.grant_revision,e.decision_version
      from requests r join evidence_work_items w on w.id=r."workId" and w.revision=r."expectedRevision"
      join weekly_review_work_events e on e.account_id=w.account_id and e.client_id=w.client_id
        and e.work_item_id=w.id and e.job_id=w.source_id and e.kind='created'
      join weekly_review_grants g on g.account_id=e.account_id and g.client_id=e.client_id and g.revision=e.grant_revision
      where w.account_id=${accountId}::uuid and w.client_id=${clientId}::uuid
        and w.operation_status<>'done' and w.source_kind='agent-recommendation'
        and e.decision_version=r.version and e.grant_revision=r.revision
        and (enterprise_active_member_role(w.account_id,${actor}::uuid)='manager'
          or (w.owner_id=${actor}::uuid and enterprise_active_member_role(w.account_id,${actor}::uuid)='editor'))
        and weekly_work_allowed(w.account_id,w.client_id,${actor}::uuid,w.source_id,e.grant_revision,e.decision_version)
        and case when r.start is null then not ${batch}::boolean and exists(
          select 1 from slots s where s.client_id=w.client_id and s.work_item_id=w.id)
        else enterprise_active_member_role(w.account_id,w.owner_id) in ('editor','manager')
          and r.start>clock_timestamp() and r.start+interval '30 minutes'<=g.expires_at
          and (r.start at time zone 'UTC')::date<=w.due_at
          and not exists(select 1 from slots s where s.owner_id=w.owner_id and s.starts_at=r.start)
          and (not ${batch}::boolean or not exists(select 1 from slots s where s.client_id=w.client_id
            and s.work_item_id=w.id and s.starts_at+interval '30 minutes'>clock_timestamp())) end
      order by w.id for update of w
    ), valid as (
      select 1 from eligible having count(distinct id)=${entries.length}
        and count(distinct (owner_id,requested))=${entries.length}
    ), updated as (
      update evidence_work_items w set revision=w.revision+1,updated_by=${actor}::uuid,updated_at=clock_timestamp()
      from eligible a cross join valid
      where w.account_id=a.account_id and w.client_id=a.client_id and w.id=a.id and w.revision=a.revision
      returning w.*,a.grant_revision,a.decision_version,a.requested
    )
    insert into weekly_review_schedule_events(account_id,client_id,job_id,work_item_id,grant_revision,
      decision_version,work_revision,owner_id,actor_id,starts_at)
    select account_id,client_id,source_id,id,grant_revision,decision_version,revision,owner_id,updated_by,requested
      from updated returning work_item_id`)
  if (rows.length !== entries.length) conflict()
}
