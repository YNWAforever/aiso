import 'server-only'
import { randomUUID } from 'node:crypto'
import { db } from '@/lib/db'
import { conflict, enterpriseWrite, missing } from '@/lib/enterprise/store'
import type { OutcomeScope } from '@/lib/outcome-integrations/store'
import { fields, type Controls, type Proposal } from './project'
import type { Connection, Decision, GrantInput, History, Release, Status } from './types'

export type Actor = OutcomeScope & { actor: string; domain: string }
export type Key = Actor & Release & { revision: number }

export async function connection({ accountId, clientId, actor, domain }: Actor): Promise<Connection> {
  const sql = db()
  const [row] = await sql`
    select enterprise_active_member_role(c.account_id,${actor}::uuid)='manager' as manager,
      g.revision, g.enabled, g.pages, g.currency, cardinality(g.allowed_fields)>0 as simulate,
      policy.version as policy_version,policy.auto_measure,policy.reminder_days,
      g.enabled and g.expires_at>clock_timestamp() and c.domain=g.domain
        and enterprise_active_member_role(c.account_id,g.owner_id)='manager' as active,
      g.expires_at, coalesce(nullif(p.display_name,''),left(g.owner_id::text,8)) as owner
    from clients c left join weekly_review_grants g on g.account_id=c.account_id and g.client_id=c.id
    left join weekly_review_policy policy on policy.account_id=c.account_id and policy.client_id=c.id
    left join profiles p on p.account_id=g.account_id and p.id=g.owner_id
    where c.account_id=${accountId}::uuid and c.id=${clientId}::uuid and c.status='active'
      and enterprise_active_member_role(c.account_id,${actor}::uuid) is not null`
  if (!row) missing()
  return {
    revision: row.revision ?? 0, manager: row.manager, domain,
    policy: { version: row.policy_version ?? 0, autoMeasure: row.auto_measure === true, reminderDays: row.reminder_days ?? 2 },
    enabled: row.enabled === true, active: row.active === true,
    expires: row.expires_at ? new Date(row.expires_at).toISOString() : null, owner: row.owner,
    settings: row.revision ? { pages: row.pages, currency: row.currency, simulate: row.simulate } : null,
  }
}

export async function changeGrant(scope: Actor, revision: number, input: GrantInput | null) {
  const { accountId, clientId, actor, domain } = scope
  const sql = db()
  const rows = await enterpriseWrite(scope, sql`
    with eligible as (
      select c.account_id,c.id from clients c
      where c.account_id=${accountId}::uuid and c.id=${clientId}::uuid and c.status='active'
        and c.domain=${domain} and enterprise_active_member_role(c.account_id,${actor}::uuid)='manager'
    ), saved as (
      insert into weekly_review_grants(account_id,client_id,owner_id,revision,domain,pages,currency,allowed_fields,enabled,expires_at)
      select account_id,id,${actor}::uuid,1,${domain},${input?.pages ?? []}::text[],${input?.currency ?? null},
        ${input?.simulate ? [...fields] : []}::text[],true,clock_timestamp()+interval '30 days'
      from eligible where ${revision}::int=0 and ${!!input}::boolean
      on conflict do nothing returning *
    ), changed as (
      update weekly_review_grants g set revision=g.revision+1, updated_at=clock_timestamp(),
        enabled=${!!input}, owner_id=case when ${!!input} then ${actor}::uuid else g.owner_id end,
        domain=case when ${!!input} then ${domain} else g.domain end,
        pages=coalesce(${input?.pages ?? null}::text[],g.pages), currency=coalesce(${input?.currency ?? null},g.currency),
        allowed_fields=${input?.simulate ? [...fields] : []}::text[],
        expires_at=case when ${!!input} then clock_timestamp()+interval '30 days' else clock_timestamp() end
      from eligible e where g.account_id=e.account_id and g.client_id=e.id and g.revision=${revision}
      returning g.*
    ), stopped as (
      update weekly_reviews j set state='held', lease_token=null, lease_until=null, next_read=null,
        updated_at=clock_timestamp()
      from changed c where j.account_id=c.account_id and j.client_id=c.client_id
        and j.grant_revision<c.revision and j.state in ('queued','submitting','reading','waiting','reconcile')
      returning j.*
    ), logged as (
      insert into weekly_review_events(account_id,client_id,job_id,actor_id,grant_revision,transition,reason)
      select account_id,client_id,id,${actor}::uuid,grant_revision,state,'grant_changed' from stopped
    )
    insert into weekly_review_events(account_id,client_id,actor_id,grant_revision,transition,reason)
      select account_id,client_id,${actor}::uuid,revision,${input ? 'grant' : 'revoke'},'manager'
      from (select * from saved union all select * from changed) mutations returning id`)
  if (!rows.length) conflict()
}

export async function sourceControls(key: Key, start: string, end: string, boundAt: string): Promise<Controls | null> {
  const { accountId, clientId, actor, artifactId, hash, revision } = key
  const sql = db()
  const [row] = await sql`
    select b.*,s.* from weekly_review_grants g
    cross join lateral (
      select count(*)::int events, count(distinct (page_url,(occurred_at at time zone 'UTC')::date))::int cells,
        count(*) filter (where page_url=any(g.pages) and occurred_at=date_trunc('day',occurred_at,'UTC'))::int mapped,
        bool_and(currency=g.currency) as "currencyMatches", sum(sessions)::float8 sessions,
        sum(conversions)::float8 conversions, sum(revenue_minor)::float8 revenue
      from outcome_events where account_id=g.account_id and client_id=g.client_id and kind='analytics'
        and occurred_at>=(${start}::date::timestamp at time zone 'UTC')
        and occurred_at<((${end}::date+1)::timestamp at time zone 'UTC')
    ) b
    cross join lateral (
      select count(distinct date)::int as "searchDays", sum(clicks)::float8 clicks, sum(impressions)::float8 impressions
      from search_console_daily where account_id=g.account_id and client_id=g.client_id and scope='property'
        and date between ${start}::date and ${end}::date and synced_at>=${boundAt}::timestamptz
        and exists (select 1 from search_console_bindings sb join google_connections gc
          on gc.id=sb.connection_id and gc.account_id=sb.account_id and gc.status='active'
          where sb.account_id=g.account_id and sb.client_id=g.client_id and sb.bound_at=${boundAt}::timestamptz)
    ) s
    where g.account_id=${accountId}::uuid and g.client_id=${clientId}::uuid
      and weekly_review_allowed(g.account_id,g.client_id,${actor}::uuid,${artifactId}::uuid,${hash},${revision})`
  return row ? row as Controls : null
}

export type Job = {
  id: string; locale: 'en' | 'zh-HK'; work_id: string | null; accepted_version: number | null
  state: Status; polls: number; version: number; reference: string | null; action: string | null
  expired: boolean; due: boolean; history: History[]; updated_at: string; requested_by: string
  lease_token: string | null; manager: boolean
}
export async function readJob(key: Key) {
  const { accountId, clientId, actor, artifactId, hash, revision } = key
  const sql = db()
  const [row] = await sql`
    select weekly_review_approver(a.account_id,${actor}::uuid) as approver,
      j.id,a.payload->>'locale' as locale,created.work_item_id as work_id,
      case when weekly_review_approver(a.account_id,j.reviewer_id) then created.decision_version end as accepted_version,
      enterprise_active_member_role(a.account_id,${actor}::uuid) in ('editor','manager') as editor,
      exists(select 1 from weekly_reviews old where old.account_id=a.account_id and old.client_id=a.client_id
        and old.artifact_id=a.id and old.content_hash=a.content_hash and old.grant_revision<>${revision}) as replaced,
      j.state,j.polls,j.version,j.reference,j.action,j.grant_revision,j.lease_until<=clock_timestamp() as expired,
      j.next_read<=clock_timestamp() as due,j.updated_at,j.requested_by,j.lease_token,
      enterprise_active_member_role(a.account_id,${actor}::uuid)='manager' as manager,
      exists(select 1 from weekly_review_samples s where s.account_id=a.account_id and s.client_id=a.client_id
        and s.artifact_id=a.id and s.content_hash=a.content_hash) as sampled,
      coalesce((select jsonb_agg(jsonb_build_object('version',e.version,'decision',e.transition,'time',e.created_at,
        'reviewer',coalesce(nullif(p.display_name,''),left(e.actor_id::text,8))) order by e.version desc)
        from weekly_review_events e join profiles p on p.account_id=e.account_id and p.id=e.actor_id
        where e.account_id=a.account_id and e.client_id=a.client_id and e.job_id=j.id
          and e.grant_revision=${revision} and e.version is not null),'[]'::jsonb) as history
    from enterprise_artifacts a left join weekly_reviews j on j.account_id=a.account_id and j.client_id=a.client_id
      and j.artifact_id=a.id and j.content_hash=a.content_hash and j.grant_revision=${revision}
    left join weekly_review_work_events created on created.account_id=j.account_id and created.client_id=j.client_id
      and created.job_id=j.id and created.kind='created'
    where a.account_id=${accountId}::uuid and a.client_id=${clientId}::uuid and a.id=${artifactId}::uuid
      and a.content_hash=${hash} and weekly_review_allowed(a.account_id,a.client_id,${actor}::uuid,a.id,a.content_hash,${revision})`
  if (!row || row.replaced) return null
  return { approver: !!row.approver, editor: !!row.editor, sampled: !!row.sampled, job: row.state ? row as Job : null }
}

export async function enqueue(key: Key, local: Proposal | null) {
  const { accountId, clientId, actor, artifactId, hash, revision } = key
  const sql = db()
  const rows = await enterpriseWrite(key, sql`
    with saved as (
      insert into weekly_reviews(account_id,client_id,artifact_id,content_hash,grant_revision,requested_by,
        state,attempt,action)
      select g.account_id,g.client_id,${artifactId}::uuid,${hash},g.revision,${actor}::uuid,
        ${local ? 'draft' : 'queued'},0,${local?.action ?? null}
      from weekly_review_grants g where g.account_id=${accountId}::uuid and g.client_id=${clientId}::uuid
        and g.revision=${revision} and g.allowed_fields=${local ? [] : [...fields]}::text[]
        and enterprise_active_member_role(g.account_id,${actor}::uuid) in ('editor','manager')
        and weekly_review_allowed(g.account_id,g.client_id,${actor}::uuid,${artifactId}::uuid,${hash},g.revision)
      on conflict do nothing returning *
    )
    insert into weekly_review_events(account_id,client_id,job_id,actor_id,grant_revision,transition,reason)
    select account_id,client_id,id,requested_by,grant_revision,state,${local ? 'local' : 'claimed'} from saved returning id`)
  return rows.length > 0
}

// A single SQL compare-and-swap for lease acquisition, completion and crash recovery.
type Transition =
  | { kind: 'submit' }
  | { kind: 'evidence_changed' }
  | { kind: 'check' | 'close'; polls: number }
  | { kind: 'poll' }
  | { kind: 'expire' }
  | { kind: 'finish'; token: string; manual?: boolean; state: 'waiting' | 'reconcile' | 'held' | 'failed' | 'budget' | 'draft'
      reason: string; reference?: string; proposal?: Proposal }

export async function transition(key: Key, change: Transition) {
  const { accountId, clientId, actor, artifactId, hash, revision } = key
  const sql = db(), lease = randomUUID()
  const finish = change.kind === 'finish' ? change : null
  const reading = change.kind === 'poll' || change.kind === 'check'
  const leased = reading || change.kind === 'submit'
  const state = finish?.state ?? (reading ? 'reading' : change.kind === 'submit' ? 'submitting'
    : change.kind === 'close' || change.kind === 'evidence_changed' ? 'held' : 'reconcile')
  const rows = await enterpriseWrite(key, sql`
    -- enterpriseWrite takes the account lock first. Match the unique receipt scope across all grants.
    with acknowledgement as (
      select exists(select 1 from weekly_reviews previous
        where previous.account_id=${accountId}::uuid and previous.client_id=${clientId}::uuid
          and previous.reference=${finish?.reference ?? null}::text) as reused
    ), saved as (
      update weekly_reviews j set state=case when ack.reused then 'reconcile' else ${state} end,
        updated_at=clock_timestamp(),
        reference=case when ack.reused then null else coalesce(${finish?.reference ?? null},j.reference) end,
        action=${finish?.proposal?.action ?? null},
        polls=j.polls+${reading ? 1 : 0}::int, attempt=j.attempt+${change.kind === 'submit' ? 1 : 0}::int,
        lease_token=${leased ? lease : null}::uuid,
        lease_until=case when ${leased} then clock_timestamp()+interval '30 seconds' end,
        next_read=case when not ack.reused and ${state === 'waiting'} then clock_timestamp()+interval '1 second' end
      from acknowledgement ack
      where j.account_id=${accountId}::uuid and j.client_id=${clientId}::uuid and j.artifact_id=${artifactId}::uuid
        and j.content_hash=${hash} and j.grant_revision=${revision}
        and weekly_review_allowed(j.account_id,j.client_id,${actor}::uuid,j.artifact_id,j.content_hash,j.grant_revision)
        and enterprise_active_member_role(j.account_id,${actor}::uuid) in ('editor','manager')
        and (not ${!!finish?.manual}::boolean or enterprise_active_member_role(j.account_id,${actor}::uuid)='manager')
        and (${!('polls' in change)} or (j.polls=${'polls' in change ? change.polls : null}::int
          and enterprise_active_member_role(j.account_id,${actor}::uuid)='manager'))
        and case ${change.kind}::text
          when 'submit' then j.state='queued' and j.attempt=0 and j.requested_by=${actor}::uuid
          when 'evidence_changed' then j.state in ('queued','waiting') and j.requested_by=${actor}::uuid
          when 'check' then j.state='reconcile' and j.reference is not null and j.polls<6
          when 'close' then j.state='reconcile'
          when 'poll' then j.state='waiting' and j.polls<6 and j.next_read<=clock_timestamp() and j.requested_by=${actor}::uuid
          when 'expire' then j.state in ('reading','submitting') and j.lease_until<=clock_timestamp()
          when 'finish' then j.state in ('reading','submitting') and j.lease_token=${finish?.token ?? null}::uuid
            and j.lease_until>clock_timestamp()
        end returning j.*,ack.reused
    )
    insert into weekly_review_events(account_id,client_id,job_id,actor_id,grant_revision,transition,reason)
    select account_id,client_id,id,${actor}::uuid,grant_revision,state,
      case when reused then 'duplicate_receipt' else ${finish?.reason ?? change.kind} end from saved returning transition`)
  return rows[0]?.transition===state ? lease : null
}

export async function recordDecision(key: Key, version: number, decision: Decision) {
  const { accountId, clientId, actor, artifactId, hash, revision } = key
  const sql = db()
  const rows = await enterpriseWrite(key, sql`
    with saved as (
      update weekly_reviews j set disposition=${decision},reviewer_id=${actor}::uuid,
        reviewed_at=clock_timestamp(),updated_at=clock_timestamp(),version=j.version+1
      where j.account_id=${accountId}::uuid and j.client_id=${clientId}::uuid and j.artifact_id=${artifactId}::uuid
        and j.content_hash=${hash} and j.grant_revision=${revision} and j.version=${version} and j.state='draft'
        and weekly_review_approver(j.account_id,${actor}::uuid)
        and weekly_review_allowed(j.account_id,j.client_id,${actor}::uuid,j.artifact_id,j.content_hash,j.grant_revision)
      returning j.*
    )
    insert into weekly_review_events(account_id,client_id,job_id,actor_id,grant_revision,transition,reason,version)
    select account_id,client_id,id,reviewer_id,grant_revision,disposition,'human_review',version from saved returning id`)
  if (!rows.length) conflict()
}
