import 'server-only'
import { db } from '@/lib/db'
import type { Actor } from './store'
import type { ExceptionSummary } from './types'

/** A case leaving the queue does not establish resolution. Require a verified
 * draft, a measurement for that exact report or a recorded unresolved close. */
export async function exceptionSummary(scope: Actor, revision: number): Promise<ExceptionSummary> {
  const { accountId, clientId, actor } = scope
  const sql = db()
  const [row] = await sql`
    with claims as (
      select distinct on (e.job_id,e.occurrence) e.job_id,e.occurrence,e.recorded_at,e.opened_at,
        e.account_id,e.client_id,e.grant_revision
      from weekly_review_exception_events e
      join weekly_reviews j on j.account_id=e.account_id and j.client_id=e.client_id and j.id=e.job_id
        and j.grant_revision=e.grant_revision
      where e.account_id=${accountId}::uuid and e.client_id=${clientId}::uuid and e.grant_revision=${revision}
        and e.kind='take' and enterprise_active_member_role(e.account_id,${actor}::uuid)='manager'
        and case when split_part(e.occurrence,':',1)='measurement'
          then weekly_work_allowed(j.account_id,j.client_id,${actor}::uuid,j.id,j.grant_revision,j.version)
          else weekly_review_allowed(j.account_id,j.client_id,${actor}::uuid,j.artifact_id,j.content_hash,j.grant_revision) end
      order by e.job_id,e.occurrence,e.version
    ), outcomes as (
      select c.*,case when split_part(c.occurrence,':',1)='measurement' then
        (select 'verified' from weekly_review_work_events m where m.account_id=c.account_id and m.client_id=c.client_id
          and m.job_id=c.job_id and m.grant_revision=c.grant_revision and m.kind='measured'
          and m.report_id::text=split_part(c.occurrence,':',2) and m.recorded_at>=c.recorded_at limit 1)
      else (select case when v.transition='draft' then 'verified' else 'closed' end
        from weekly_review_events v where v.account_id=c.account_id and v.client_id=c.client_id and v.job_id=c.job_id
          and v.grant_revision=c.grant_revision and v.created_at>=c.recorded_at
          and (v.transition='draft' or (v.transition='held' and v.reason='close'))
        order by v.created_at limit 1) end as outcome
      from claims c
    ), live as (
      select x.* from weekly_open_exceptions(${accountId}::uuid,${clientId}::uuid,${actor}::uuid) x
      where x.grant_revision=${revision}
    ), cases as (
      select l.job_id is not null as active,l.claimed_by,o.recorded_at,o.opened_at,o.outcome,
        case split_part(coalesce(o.occurrence,l.occurrence),':',1)
          when 'measurement' then 'measurement' when 'reconcile' then 'reconcile'
          when 'held' then 'blocked' when 'budget' then 'blocked' when 'failed' then 'blocked'
          else 'delayed' end as category,
        weekly_response_hours(${accountId}::uuid,${clientId}::uuid,${revision},coalesce(o.opened_at,l.changed_at)) as hours,
        case when o.recorded_at is null then extract(epoch from now()-l.changed_at)/60 end as waiting,
        extract(epoch from o.recorded_at-o.opened_at)/60 as elapsed
      from live l full join outcomes o on o.job_id=l.job_id and o.occurrence=l.occurrence
    ), breakdown as (
      select category,count(*) filter(where active)::int as open,
        count(*) filter(where waiting>hours*60)::int as overdue,
        count(elapsed)::int as timed,count(*) filter(where elapsed<=hours*60)::int as timely,
        round(avg(elapsed))::int as minutes
      from cases group by category
    )
    select count(*) filter(where active)::int as open,
      count(*) filter(where active and claimed_by is null)::int as unassigned,
      count(*) filter(where waiting>hours*60)::int as overdue,
      count(recorded_at)::int as claimed,count(opened_at)::int as timed,
      count(*) filter(where elapsed<=hours*60)::int as timely,
      count(*) filter(where outcome='verified')::int as verified,
      count(*) filter(where outcome='closed')::int as closed,
      round(avg(elapsed))::int as minutes,round(max(waiting))::int as oldest,
      weekly_response_hours(${accountId}::uuid,${clientId}::uuid,${revision},clock_timestamp()) as target,
      coalesce((select max(version) from weekly_review_response_targets where account_id=${accountId}::uuid
        and client_id=${clientId}::uuid and grant_revision=${revision}),0) as "targetVersion",
      coalesce((select jsonb_agg(b order by b.category) from breakdown b),'[]'::jsonb) as breakdown
    from cases`
  return row as ExceptionSummary
}
