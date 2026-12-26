import 'server-only'
import { db } from '@/lib/db'
import { conflict, enterpriseWrite } from '@/lib/enterprise/store'
import { OutcomeError, uuid } from '@/lib/outcome-integrations/input'
import type { Actor } from './store'
import type { Coordination } from './types'
import { transferLimit, type Transfer } from './optimizer'

export function parsePlan(ownerId: unknown, due: unknown) {
  if (typeof due !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(due) ||
    !Number.isFinite(Date.parse(due)) || new Date(due).toISOString().slice(0, 10) !== due) {
    throw new OutcomeError('INVALID_WEEKLY_INPUT')
  }
  return { ownerId: uuid(ownerId), due }
}

export async function coordinate(scope: Actor, cmd: Coordination) {
  const { accountId, clientId, actor } = scope
  const { workId, revision, version, expectedRevision, op } = cmd
  const plan = cmd.op === 'assignWork' ? cmd : null
  const kind = plan ? 'assigned' : op === 'escalateWork' ? 'escalated' : 'acknowledged'
  const sql = db()
  const rows = await enterpriseWrite(scope, sql`
    with current_plan as materialized (
      select w.id,w.account_id,w.client_id,w.owner_id,w.due_at,w.source_id,
        enterprise_active_member_role(w.account_id,${actor}::uuid) as actor_role,
        weekly_work_attention(w.account_id,w.client_id,w.id) as attention,
        (g.expires_at at time zone 'UTC')::date as expires,
        exists(select 1 from weekly_member_load(w.account_id,${actor}::uuid,${plan?.ownerId ?? null}::uuid) l
          where l.maximum is not null and l.open_count>=l.maximum) as at_limit
      from evidence_work_items w
      join weekly_review_work_events e on e.account_id=w.account_id and e.client_id=w.client_id
        and e.work_item_id=w.id and e.job_id=w.source_id and e.kind='created'
      join weekly_review_grants g on g.account_id=w.account_id and g.client_id=w.client_id and g.revision=e.grant_revision
      where w.account_id=${accountId}::uuid and w.client_id=${clientId}::uuid and w.id=${workId}::uuid
        and e.grant_revision=${revision} and e.decision_version=${version}
        and w.source_kind='agent-recommendation' and w.operation_status<>'done' and w.revision=${expectedRevision}
        and weekly_work_allowed(w.account_id,w.client_id,${actor}::uuid,w.source_id,e.grant_revision,e.decision_version)
    ), changed as (
      update evidence_work_items w set owner_id=coalesce(${plan?.ownerId ?? null}::uuid,p.owner_id),
        due_at=coalesce(${plan?.due ?? null}::date,p.due_at),updated_by=${actor}::uuid,
        updated_at=clock_timestamp(),revision=w.revision+1
      from current_plan p where w.account_id=p.account_id and w.client_id=p.client_id and w.id=p.id
        and w.revision=${expectedRevision}
        and case ${kind}::text
          when 'assigned' then p.actor_role='manager'
            and (not p.at_limit or p.owner_id=${plan?.ownerId ?? null}::uuid)
            and enterprise_active_member_role(p.account_id,${plan?.ownerId ?? null}::uuid) in ('editor','manager')
            and ${plan?.due ?? null}::date between (now() at time zone 'UTC')::date and p.expires
            and (p.owner_id is distinct from ${plan?.ownerId ?? null}::uuid or p.due_at is distinct from ${plan?.due ?? null}::date)
          when 'escalated' then p.attention is null and (p.actor_role='manager'
            or (p.actor_role='editor' and p.owner_id=${actor}::uuid))
          when 'acknowledged' then p.actor_role='manager' and p.attention in ('requested','overdue','unavailable')
        end
      returning w.*,p.owner_id as old_owner,p.due_at as old_due,p.attention
    ), logged as (
    insert into weekly_review_work_events(account_id,client_id,job_id,work_item_id,grant_revision,decision_version,
      actor_id,kind,work_revision,owner_id,due_at,previous_owner_id,previous_due_at,reason)
    select account_id,client_id,source_id,id,${revision},${version},updated_by,${kind},revision,owner_id,due_at,
      old_owner,old_due,case ${kind}::text when 'escalated' then 'requested' when 'acknowledged' then attention end
    from changed returning work_item_id)
    select work_item_id from logged union all
    select null::uuid from current_plan where at_limit and owner_id is distinct from ${plan?.ownerId ?? null}::uuid`)
  if (!rows.length) conflict()
  if (!rows[0].work_item_id) throw new OutcomeError('WEEKLY_CAPACITY_REACHED',409)
}

/** Only server-recomputed moves reach this statement. Recheck the entire group after the account lock. */
export async function allocate(scope:Actor,revision:number,choices:Transfer[],strategy:'spread'|'compact'|'earliest'='spread') {
  const { accountId,clientId,actor }=scope
  if (!choices.length || choices.length>transferLimit) conflict()
  const sql=db()
  const rows=await enterpriseWrite(scope,sql`
    with moves as materialized (
      select r.*,count(*) over(partition by r."ownerId") as incoming
      from jsonb_to_recordset(${JSON.stringify(choices)}::jsonb) as r(
        "workId" uuid,"expectedRevision" int,version int,"previousOwner" uuid,"ownerId" uuid,due date,
        "sourceOpen" int,"targetOpen" int,"sourceVersion" int,"targetVersion" int,start timestamptz)
    ), slots as materialized (
      select * from weekly_active_schedule(${accountId}::uuid,${actor}::uuid)
    ), eligible as materialized (
      select w.id,w.account_id,w.client_id,w.owner_id,w.revision,r."ownerId" as destination,
        r.start,r.version
      from moves r join evidence_work_items w on w.id=r."workId" and w.revision=r."expectedRevision"
      join weekly_review_work_events e on e.account_id=w.account_id and e.client_id=w.client_id
        and e.work_item_id=w.id and e.job_id=w.source_id and e.kind='created'
      join weekly_review_grants g on g.account_id=e.account_id and g.client_id=e.client_id and g.revision=e.grant_revision
      cross join lateral weekly_member_load(w.account_id,${actor}::uuid,r."ownerId") dest
      left join lateral weekly_member_load(w.account_id,${actor}::uuid,w.owner_id) src on true
      where w.account_id=${accountId}::uuid and w.client_id=${clientId}::uuid and w.source_kind='agent-recommendation'
        and e.grant_revision=${revision} and e.decision_version=r.version and w.operation_status='todo'
        and w.owner_id=r."previousOwner" and w.owner_id<>r."ownerId" and w.due_at=r.due
        and enterprise_active_member_role(w.account_id,${actor}::uuid)='manager'
        and enterprise_active_member_role(w.account_id,r."ownerId") in ('manager','editor')
        and weekly_work_allowed(w.account_id,w.client_id,${actor}::uuid,w.source_id,e.grant_revision,e.decision_version)
        and src.open_count is not distinct from r."sourceOpen" and src.capacity_version is not distinct from r."sourceVersion"
        and dest.open_count=r."targetOpen" and dest.capacity_version=r."targetVersion"
        and (dest.maximum is null or dest.open_count+r.incoming<=dest.maximum)
        and r.start>clock_timestamp() and r.start+interval '30 minutes'<=g.expires_at
        and (r.start at time zone 'UTC')::date<=w.due_at
        and not exists(select 1 from slots s where
          (s.client_id=w.client_id and s.work_item_id=w.id and s.starts_at+interval '30 minutes'>clock_timestamp())
          or (s.owner_id=r."ownerId" and s.starts_at=r.start))
      order by w.id for update of w
    ), valid as (
      select 1 from eligible having count(distinct id)=${choices.length}
        and count(distinct (destination,start))=${choices.length}
    ), changed as (
      update evidence_work_items w set revision=w.revision+1,owner_id=a.destination,
        updated_by=${actor}::uuid,updated_at=clock_timestamp()
      from eligible a cross join valid where w.account_id=a.account_id and w.client_id=a.client_id
        and w.id=a.id and w.revision=a.revision
      returning w.*,a.owner_id as old_owner,a.start as booked_at,a.version as decision
    ), logged as (
      insert into weekly_review_work_events(account_id,client_id,job_id,work_item_id,grant_revision,decision_version,
        actor_id,kind,work_revision,owner_id,due_at,previous_owner_id,previous_due_at)
      select account_id,client_id,source_id,id,${revision},decision,updated_by,'assigned',revision,owner_id,due_at,
        old_owner,due_at from changed returning work_item_id
    )
    insert into weekly_review_schedule_events(account_id,client_id,job_id,work_item_id,grant_revision,
      decision_version,work_revision,owner_id,actor_id,starts_at,allocation_strategy,allocation_size)
    select account_id,client_id,source_id,id,${revision},decision,revision,owner_id,updated_by,booked_at,${strategy},${choices.length}
      from changed returning work_item_id`)
  if (rows.length!==choices.length) conflict()
}
