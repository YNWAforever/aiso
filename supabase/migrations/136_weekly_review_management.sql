-- Manager settings are account-wide. NULL removes a limit and zero pauses intake.
create table public.weekly_review_capacity_events (
  account_id uuid not null, member_id uuid not null, actor_id uuid not null,
  version integer not null check(version>0), maximum integer check(maximum between 0 and 10000),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(account_id,member_id,version),
  foreign key(member_id,account_id) references public.profiles(id,account_id),
  foreign key(actor_id,account_id) references public.profiles(id,account_id)
);

-- The same load calculation drives the team panel and admission under the account lock.
create function public.weekly_member_load(p_account uuid,p_actor uuid,p_member uuid)
returns table(open_count integer,overdue integer,due_soon integer,escalations integer,maximum integer,capacity_version integer)
language sql stable set search_path=public as $$
  select workload.*,cap.maximum,coalesce(cap.version,0)
  from (
        select count(*)::int open_count,
          count(*) filter(where w.due_at < (now() at time zone 'UTC')::date)::int overdue,
          count(*) filter(where w.due_at between (now() at time zone 'UTC')::date and (now() at time zone 'UTC')::date+2)::int due_soon,
          count(*) filter(where weekly_work_attention(w.account_id,w.client_id,w.id)
            in ('unavailable','requested','overdue'))::int escalations
        from evidence_work_items w join weekly_review_work_events e on e.account_id=w.account_id and e.client_id=w.client_id
          and e.work_item_id=w.id and w.source_id=e.job_id and e.kind='created'
        where w.account_id=p_account and w.owner_id=p_member and w.operation_status<>'done'
          and w.source_kind='agent-recommendation'
          and weekly_work_allowed(w.account_id,w.client_id,p_actor,e.job_id,e.grant_revision,e.decision_version)
  ) workload
  left join lateral (
    select h.maximum,h.version from weekly_review_capacity_events h
    where h.account_id=p_account and h.member_id=p_member order by h.version desc limit 1
  ) cap on true
  where enterprise_active_member_role(p_account,p_actor) in ('manager','editor')
    and enterprise_active_member_role(p_account,p_member) in ('manager','editor')
$$;

create table public.weekly_review_health_history (
  account_id uuid not null,client_id uuid not null,grant_revision integer not null check(grant_revision>0),
  week_start date not null check(extract(isodow from week_start)=1),
  captured_at timestamptz not null default clock_timestamp(),
  health text not null check(health in ('attention','watch','clear','quiet')),
  open_count integer not null check(open_count>=0),overdue integer not null check(overdue>=0),
  escalations integer not null check(escalations>=0),exceptions integer not null check(exceptions>=0),
  unmeasured integer not null check(unmeasured>=0),blocked integer not null check(blocked>=0),
  actor_id uuid not null,automatic boolean not null,
  primary key(account_id,client_id,grant_revision,week_start),
  foreign key(account_id,client_id) references public.weekly_review_grants(account_id,client_id) on delete cascade,
  foreign key(actor_id,account_id) references public.profiles(id,account_id)
);

-- Current and saved health must use identical signal definitions.
create function public.weekly_customer_health(p_account uuid)
returns table(id uuid,name text,state text,expires_at timestamptz,automated boolean,
  open_count integer,due_soon integer,unmeasured integer,blocked integer,overdue integer,escalations integer,
  measured integer,last_measurement timestamptz,recent integer,awaiting integer,exceptions integer,
  grant_revision integer,owner_id uuid,health text)
language sql stable set search_path=public as $$
    with owned as (
      select c.account_id,c.id,g.owner_id,coalesce(nullif(c.brand_name,''),c.domain) as name,g.revision,g.expires_at,
        coalesce(policy.auto_measure,false) as automated,policy.version as policy_version,
        case when g.client_id is null then 'disconnected'
          when not g.enabled then 'inactive'
          when g.expires_at<=now() then 'expired'
          when c.domain is distinct from g.domain or
            enterprise_active_member_role(c.account_id,g.owner_id) is distinct from 'manager' then 'inactive'
          when g.expires_at<=now()+interval '7 days' then 'expiring' else 'active' end as state
      from clients c left join weekly_review_grants g on g.account_id=c.account_id and g.client_id=c.id
      left join weekly_review_policy policy on policy.account_id=c.account_id and policy.client_id=c.id
      where c.account_id=p_account and c.status='active'

    )
    select o.id,o.name::text,o.state,o.expires_at,o.automated,w.*,j.*,o.revision,o.owner_id,
      case
        when o.state in ('expired','inactive') or w.escalations+w.overdue+j.exceptions+w.blocked>0 then 'attention'
        when o.state='expiring' or w.due_soon+w.unmeasured+j.awaiting>0 then 'watch'
        when o.state='disconnected' then 'setup'
        when w.open_count+w.measured+j.recent=0 then 'quiet'
        else 'clear' end as health
    from owned o
    cross join lateral (
      select count(*) filter(where i.operation_status<>'done')::int as open_count,
        count(*) filter(where i.operation_status<>'done' and i.due_at between (now() at time zone 'UTC')::date
          and (now() at time zone 'UTC')::date+2)::int as due_soon,
        count(*) filter(where (done.recorded_at at time zone 'UTC')::date < date_trunc('week',now() at time zone 'UTC')::date-7
          and (latest.last_week is null or latest.last_week < (date_trunc('week',now() at time zone 'UTC')::date-7)::text))::int unmeasured,
        count(*) filter(where h.work_item_id is not null and o.automated and exists (
          select 1 from weekly_next_report(i.account_id,i.client_id,o.owner_id,i.id,e.grant_revision,e.decision_version) next
          where next.id=h.report_id))::int blocked,
        count(*) filter(where i.operation_status<>'done' and i.due_at<(now() at time zone 'UTC')::date)::int as overdue,
        count(*) filter(where weekly_work_attention(i.account_id,i.client_id,i.id)
          in ('requested','overdue','unavailable'))::int as escalations,
        count(*) filter(where latest.measured is not null)::int as measured,max(latest.measured) as last_measurement
      from weekly_review_work_events e join evidence_work_items i
        on i.account_id=e.account_id and i.client_id=e.client_id and i.id=e.work_item_id and i.source_id=e.job_id
      left join weekly_review_work_events done on done.account_id=e.account_id and done.client_id=e.client_id
        and done.work_item_id=e.work_item_id and done.job_id=e.job_id and done.kind='completed'
      left join weekly_review_outcome_holds h on h.account_id=i.account_id and h.client_id=i.client_id
        and h.work_item_id=i.id and h.grant_revision=e.grant_revision and h.policy_version=o.policy_version
      left join lateral (
        select max(m.recorded_at) as measured,max(m.facts->>'start') as last_week from weekly_review_work_events m
        where m.account_id=e.account_id and m.client_id=e.client_id and m.work_item_id=e.work_item_id
          and m.job_id=e.job_id and m.kind='measured'
      ) latest on true
      where e.account_id=o.account_id and e.client_id=o.id and e.kind='created' and e.grant_revision=o.revision
        and weekly_work_allowed(e.account_id,e.client_id,o.owner_id,e.job_id,e.grant_revision,e.decision_version)
    ) w
    cross join lateral (
      select count(*)::int recent,count(*) filter(where r.state='draft' and r.disposition is null)::int as awaiting,
        count(*) filter(where r.state in ('reconcile','held','failed','budget')
          or (r.state in ('reading','submitting') and r.lease_until<=now())
          or (r.state in ('waiting','queued') and r.updated_at<now()-interval '2 minutes'))::int as exceptions
      from weekly_reviews r where r.account_id=o.account_id and r.client_id=o.id and r.grant_revision=o.revision
        and weekly_review_allowed(r.account_id,r.client_id,o.owner_id,r.artifact_id,r.content_hash,r.grant_revision)
    ) j
$$;

-- Responsibility for a specific occurrence never changes job or recommendation state.
create table public.weekly_review_exception_events (
  account_id uuid not null,client_id uuid not null,job_id uuid not null,grant_revision integer not null,
  occurrence text not null check(char_length(occurrence) between 1 and 100),
  version integer not null check(version>0),actor_id uuid not null,
  kind text not null check(kind in ('take','release')),recorded_at timestamptz not null default clock_timestamp(),
  primary key(account_id,client_id,job_id,grant_revision,occurrence,version),
  foreign key(job_id,account_id,client_id) references public.weekly_reviews(id,account_id,client_id) on delete cascade,
  foreign key(actor_id,account_id) references public.profiles(id,account_id)
);

create function public.weekly_open_exceptions(p_account uuid,p_client uuid,p_actor uuid)
returns table(job_id uuid,grant_revision integer,artifact_id uuid,state text,occurrence text,
  changed_at timestamptz,version integer,claimed_by uuid,owner_name text)
language sql stable set search_path=public as $$
  with cases as (
    select j.id,j.grant_revision,j.artifact_id,j.state,
      j.state||':'||extract(epoch from j.updated_at)::text as stamp,j.updated_at
    from weekly_reviews j
    where j.account_id=p_account and j.client_id=p_client
      and weekly_review_allowed(p_account,p_client,p_actor,j.artifact_id,j.content_hash,j.grant_revision)
      and (j.state in ('reconcile','held','failed','budget')
        or (j.state in ('submitting','reading') and j.lease_until<=clock_timestamp())
        or (j.state in ('waiting','queued') and j.updated_at<clock_timestamp()-interval '2 minutes'))
    union all
    select j.id,j.grant_revision,h.report_id,'measurement',
      'measurement:'||h.report_id::text||':'||h.policy_version::text,h.retry_at-interval '15 minutes'
    from weekly_review_outcome_holds h
    join weekly_review_policy p on p.account_id=h.account_id and p.client_id=h.client_id
      and p.grant_revision=h.grant_revision and p.version=h.policy_version and p.auto_measure
    join weekly_review_work_events e on e.account_id=h.account_id and e.client_id=h.client_id
      and e.work_item_id=h.work_item_id and e.grant_revision=h.grant_revision and e.kind='completed'
    join weekly_reviews j on j.account_id=e.account_id and j.client_id=e.client_id and j.id=e.job_id
    where h.account_id=p_account and h.client_id=p_client and exists(
      select 1 from weekly_next_report(p_account,p_client,p_actor,h.work_item_id,h.grant_revision,e.decision_version) r
      where r.id=h.report_id)
  )
  select c.id,c.grant_revision,c.artifact_id,c.state,c.stamp,c.updated_at,coalesce(latest.version,0),
    a.id,coalesce(nullif(a.display_name,''),left(a.id::text,8))
  from cases c left join lateral (
    select x.version,x.actor_id,x.kind from weekly_review_exception_events x
    where x.account_id=p_account and x.client_id=p_client and x.job_id=c.id
      and x.grant_revision=c.grant_revision and x.occurrence=c.stamp order by x.version desc limit 1
  ) latest on true
  left join profiles a on a.account_id=p_account and a.id=latest.actor_id and latest.kind='take'
    and enterprise_active_member_role(p_account,a.id)='manager'
$$;

revoke all on public.weekly_review_capacity_events,public.weekly_review_health_history,public.weekly_review_exception_events from public;
revoke execute on function public.weekly_customer_health(uuid),public.weekly_member_load(uuid,uuid,uuid),
  public.weekly_open_exceptions(uuid,uuid,uuid) from public;
do $$ begin
  if to_regrole('aeo_app') is not null then
    revoke all on public.weekly_review_capacity_events,public.weekly_review_health_history,public.weekly_review_exception_events from aeo_app;
    grant select,insert on public.weekly_review_capacity_events,public.weekly_review_health_history,public.weekly_review_exception_events to aeo_app;
    grant execute on function public.weekly_customer_health(uuid),public.weekly_member_load(uuid,uuid,uuid),
      public.weekly_open_exceptions(uuid,uuid,uuid) to aeo_app;
  end if;
end $$;
