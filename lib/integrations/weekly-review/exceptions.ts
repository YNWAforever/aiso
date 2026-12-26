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
    )
    select (select count(*)::int from live) as open,
      (select count(*)::int from live where claimed_by is null) as unassigned,
      (select count(*)::int from live l where l.changed_at<now()-interval '24 hours'
        and not exists(select 1 from claims c where c.job_id=l.job_id and c.occurrence=l.occurrence)) as overdue,
      count(*)::int as claimed,count(opened_at)::int as timed,
      count(*) filter(where recorded_at<=opened_at+interval '24 hours')::int as timely,
      count(*) filter(where outcome='verified')::int as verified,
      count(*) filter(where outcome='closed')::int as closed
    from outcomes`
  return row as ExceptionSummary
}
