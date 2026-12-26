import 'server-only'
import { db } from '@/lib/db'
import type { Actor } from './store'
import type { ClaimForecast, ExceptionSummary } from './types'
import { validateForecast } from './outlook'
import { conflict, enterpriseWrite } from '@/lib/enterprise/store'

/** A case leaving the queue does not establish resolution. Require a verified
 * draft, a measurement for that exact report or a recorded unresolved close. */
export async function exceptionSummary(scope: Actor, revision: number): Promise<ExceptionSummary> {
  const { accountId, clientId, actor } = scope
  const sql = db()
  const [row] = await sql`
    with weeks as (
      select date_trunc('week',now() at time zone 'UTC')::date-7*i as week
      from generate_series(0,3) i
    ), permission as (
      select g.updated_at,g.expires_at from weekly_review_grants g
      join clients c on c.account_id=g.account_id and c.id=g.client_id and c.domain=g.domain and c.status='active'
      where g.account_id=${accountId}::uuid and g.client_id=${clientId}::uuid and g.revision=${revision}
        and g.enabled and g.expires_at>now() and enterprise_active_member_role(g.account_id,g.owner_id)='manager'
        and enterprise_active_member_role(g.account_id,${actor}::uuid)='manager'
    ), warnings as (
      select j.artifact_id as "artifactId",
        case when j.state='draft' then 'draft' when j.polls>=5 then 'polls' else 'delay' end as risk,
        case when j.state='draft' then (a.payload->>'generatedAt')::timestamptz+interval '72 hours'
          else j.updated_at+interval '2 minutes' end as deadline
      from weekly_reviews j cross join permission p
      join enterprise_artifacts a on a.account_id=j.account_id and a.client_id=j.client_id
        and a.id=j.artifact_id and a.content_hash=j.content_hash
      where j.account_id=${accountId}::uuid and j.client_id=${clientId}::uuid and j.grant_revision=${revision}
        and weekly_review_allowed(j.account_id,j.client_id,${actor}::uuid,j.artifact_id,j.content_hash,j.grant_revision)
        and ((j.state in ('waiting','queued') and j.updated_at>=now()-interval '2 minutes'
          and (j.updated_at<=now()-interval '1 minute' or j.polls>=5))
          or (j.state='draft' and j.disposition is null
            and (a.payload->>'generatedAt')::timestamptz<=now()-interval '48 hours'))
      order by deadline,j.artifact_id limit 5
    ), first_claims as (
      -- Historical timing aggregates use the claim ledger, never expired report contents.
      select distinct on (e.job_id,e.occurrence) e.recorded_at,
        extract(epoch from e.recorded_at-e.opened_at)/60 as minutes,
        weekly_response_hours(e.account_id,e.client_id,e.grant_revision,e.opened_at) as target
      from weekly_review_exception_events e cross join permission p
      where e.account_id=${accountId}::uuid and e.client_id=${clientId}::uuid and e.grant_revision=${revision}
        and e.kind='take' and e.recorded_at>=p.updated_at and e.recorded_at<=now()
      order by e.job_id,e.occurrence,e.version
    ), forecasts as (
      select s.starts_on as "startsOn",s.method,s.predicted,s.samples,s.radius,s.standard_prediction as standard,
        s.base_prediction as "basePrediction",
        case when s.starts_on+7<=(now() at time zone 'UTC')::date then (
          select count(*)::int from first_claims f where (f.recorded_at at time zone 'UTC')::date>=s.starts_on
            and (f.recorded_at at time zone 'UTC')::date<s.starts_on+7) end as actual
      from weekly_review_forecasts s cross join permission p
      where s.account_id=${accountId}::uuid and s.client_id=${clientId}::uuid and s.grant_revision=${revision}
    ), progress as (
      select s."startsOn",(now() at time zone 'UTC')::date-s."startsOn"+1 as day,
        (select count(*)::int from first_claims f where (f.recorded_at at time zone 'UTC')::date>=s."startsOn") as observed
      from forecasts s where s.actual is null and s."startsOn"<=(now() at time zone 'UTC')::date
    ), daily as (
      select d.date,count(f.recorded_at)::int as claims
      from permission p cross join lateral (
        select (now() at time zone 'UTC')::date-i as date from generate_series(1,28) i
      ) d left join first_claims f on (f.recorded_at at time zone 'UTC')::date=d.date
      where (d.date::timestamp at time zone 'UTC')>=p.updated_at group by d.date
    ), trend as (
      select w.week,
        case when p.updated_at >= ((w.week+7)::timestamp at time zone 'UTC') then 'none'
          when p.updated_at > (w.week::timestamp at time zone 'UTC') or w.week+7>(now() at time zone 'UTC')::date
          then 'partial' else 'full' end as coverage,
        count(f.recorded_at)::int as claims,count(f.minutes)::int as timed,
        count(*) filter(where f.minutes<=60*f.target)::int as timely,round(avg(f.minutes))::int as minutes
      from weeks w cross join permission p left join first_claims f
        on date_trunc('week',f.recorded_at at time zone 'UTC')::date=w.week
      group by w.week,p.updated_at
    ), claims as (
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
      ((now() at time zone 'UTC')::date+1)::text as tomorrow,
      exists(select 1 from permission where expires_at>((now() at time zone 'UTC')::date+8)::timestamp at time zone 'UTC') as "canRecord",
      coalesce((select jsonb_agg(case when s."basePrediction" is null then to_jsonb(s)-'basePrediction'
        else to_jsonb(s) end order by s."startsOn" desc) from forecasts s),'[]'::jsonb) as forecasts,
      coalesce((select jsonb_agg(s order by s."startsOn" desc) from progress s),'[]'::jsonb) as progress,
      coalesce((select jsonb_agg(d order by d.date) from daily d),'[]'::jsonb) as daily,
      (select jsonb_agg(b order by b.hours) from (
        select horizon.hours,count(*) filter(where c.waiting<=c.hours*60 and
          c.hours*60-c.waiting<=horizon.hours*60)::int as due
        from (values (4),(8),(24),(48)) horizon(hours) left join cases c on c.active and c.waiting is not null
        group by horizon.hours
      ) b) as deadlines,
      count(*) filter(where waiting between hours*45 and hours*60)::int as approaching,
      coalesce((select jsonb_agg(w order by deadline,"artifactId") from warnings w),'[]'::jsonb) as warnings,
      count(*) filter(where active and claimed_by is null)::int as unassigned,
      count(*) filter(where waiting>hours*60)::int as overdue,
      count(recorded_at)::int as claimed,count(opened_at)::int as timed,
      count(*) filter(where elapsed<=hours*60)::int as timely,
      count(*) filter(where outcome='verified')::int as verified,
      count(*) filter(where outcome='closed')::int as closed,
      round(avg(elapsed))::int as minutes,round(max(waiting))::int as oldest,
      coalesce((select jsonb_agg(t order by t.week) from trend t),'[]'::jsonb) as trend,
      weekly_response_hours(${accountId}::uuid,${clientId}::uuid,${revision},clock_timestamp()) as target,
      coalesce((select max(version) from weekly_review_response_targets where account_id=${accountId}::uuid
        and client_id=${clientId}::uuid and grant_revision=${revision}),0) as "targetVersion",
      coalesce((select jsonb_agg(b order by b.category) from breakdown b),'[]'::jsonb) as breakdown
    from cases`
  const { daily,...summary } = row
  return { ...summary,validation:validateForecast(daily) } as ExceptionSummary
}

export async function recordForecast(scope:Actor,revision:number,forecast:ClaimForecast) {
  const {accountId,clientId,actor}=scope
  const sql=db()
  const rows=await enterpriseWrite(scope,sql`
    insert into weekly_review_forecasts(account_id,client_id,grant_revision,actor_id,starts_on,method,predicted,samples,radius,
      standard_prediction,base_prediction)
    select g.account_id,g.client_id,g.revision,${actor}::uuid,${forecast.startsOn}::date,
      ${forecast.method},${forecast.predicted},${forecast.samples},${forecast.radius}::int,${forecast.standard}::int,
      ${forecast.basePrediction ?? null}::int
    from weekly_review_grants g where g.account_id=${accountId}::uuid and g.client_id=${clientId}::uuid
      and g.revision=${revision} and weekly_manager_allowed(g.account_id,g.client_id,${actor}::uuid,g.revision)
      and ${forecast.startsOn}::date=(statement_timestamp() at time zone 'UTC')::date+1
      and g.expires_at>((${forecast.startsOn}::date+7)::timestamp at time zone 'UTC')
    on conflict do nothing returning starts_on`)
  if (!rows.length) conflict()
}
