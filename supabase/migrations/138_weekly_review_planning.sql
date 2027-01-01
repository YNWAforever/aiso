-- Scoped, append-only preferences. A new grant or decision starts with no votes.
create table public.weekly_review_rank_events (
  account_id uuid not null, client_id uuid not null, job_id uuid not null,
  grant_revision integer not null check(grant_revision>0), decision_version integer not null check(decision_version>0),
  actor_id uuid not null, version integer not null check(version>0),
  vote text not null check(vote in ('raise','right','lower')),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(account_id,client_id,job_id,grant_revision,decision_version,actor_id,version),
  foreign key(job_id,account_id,client_id) references public.weekly_reviews(id,account_id,client_id) on delete cascade,
  foreign key(actor_id,account_id) references public.profiles(id,account_id)
);

create table public.weekly_review_schedule_events (
  account_id uuid not null, client_id uuid not null, job_id uuid not null, work_item_id uuid not null,
  grant_revision integer not null check(grant_revision>0), decision_version integer not null check(decision_version>=2),
  work_revision integer not null check(work_revision>1), owner_id uuid not null, actor_id uuid not null,
  starts_at timestamptz, recorded_at timestamptz not null default clock_timestamp(),
  primary key(account_id,client_id,work_item_id,work_revision),
  foreign key(job_id,account_id,client_id) references public.weekly_reviews(id,account_id,client_id) on delete cascade,
  foreign key(account_id,client_id,work_item_id) references public.evidence_work_items(account_id,client_id,id),
  foreign key(actor_id,account_id) references public.profiles(id,account_id),
  foreign key(owner_id,account_id) references public.profiles(id,account_id),
  check(starts_at is null or (isfinite(starts_at) and mod(extract(epoch from starts_at),1800)=0))
);

-- A cancellation is a new record with no start. Rank the history before applying
-- filters so a cancellation or an intervening reassignment never revives an earlier slot.
create function public.weekly_active_schedule(p_account uuid,p_actor uuid)
returns table(client_id uuid,work_item_id uuid,owner_id uuid,starts_at timestamptz)
language sql stable set search_path=public as $$
  with latest as (
    select distinct on (s.client_id,s.work_item_id) s.*
    from weekly_review_schedule_events s
    where s.account_id=p_account
    order by s.client_id,s.work_item_id,s.work_revision desc
  )
  select s.client_id,s.work_item_id,s.owner_id,s.starts_at
  from latest s join evidence_work_items w on w.account_id=s.account_id and w.client_id=s.client_id
    and w.id=s.work_item_id and w.owner_id=s.owner_id and w.source_id=s.job_id
  where s.starts_at is not null and w.operation_status<>'done'
    and weekly_work_allowed(p_account,s.client_id,p_actor,s.job_id,s.grant_revision,s.decision_version)
    and not exists(select 1 from weekly_review_work_events e where e.account_id=s.account_id
      and e.client_id=s.client_id and e.work_item_id=s.work_item_id and e.kind='assigned'
      and e.work_revision>s.work_revision and (e.owner_id is distinct from e.previous_owner_id
        or e.due_at<(s.starts_at at time zone 'UTC')::date))
$$;

create table public.weekly_review_response_targets (
  account_id uuid not null, client_id uuid not null, grant_revision integer not null check(grant_revision>0),
  version integer not null check(version>0), hours integer not null check(hours in (4,8,24,48)),
  actor_id uuid not null, recorded_at timestamptz not null default clock_timestamp(),
  primary key(account_id,client_id,grant_revision,version),
  foreign key(account_id,client_id) references public.weekly_review_grants(account_id,client_id) on delete cascade,
  foreign key(actor_id,account_id) references public.profiles(id,account_id)
);

create function public.weekly_response_hours(p_account uuid,p_client uuid,p_revision integer,p_opened timestamptz)
returns integer language sql stable set search_path=public as $$
  select coalesce((select hours from weekly_review_response_targets where account_id=p_account
    and client_id=p_client and grant_revision=p_revision and recorded_at<=p_opened
    order by version desc limit 1),24)
$$;

-- Sprint 5 recorded only the last retry time. Preserve that best available
-- observation on upgrade, then keep it fixed for the same held report.
alter table public.weekly_review_outcome_holds add column first_held_at timestamptz;
update public.weekly_review_outcome_holds set first_held_at=retry_at-interval '15 minutes';
alter table public.weekly_review_outcome_holds alter column first_held_at set default clock_timestamp(),
  alter column first_held_at set not null;
create or replace function public.weekly_open_exceptions(p_account uuid,p_client uuid,p_actor uuid)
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
      'measurement:'||h.report_id::text||':'||h.policy_version::text,h.first_held_at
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

revoke all on public.weekly_review_rank_events,public.weekly_review_schedule_events,public.weekly_review_response_targets from public;
revoke execute on function public.weekly_active_schedule(uuid,uuid),public.weekly_response_hours(uuid,uuid,integer,timestamptz) from public;
do $$ begin
  if to_regrole('aeo_app') is not null then
    revoke all on public.weekly_review_rank_events,public.weekly_review_schedule_events,public.weekly_review_response_targets from aeo_app;
    grant select,insert on public.weekly_review_rank_events,public.weekly_review_schedule_events,public.weekly_review_response_targets to aeo_app;
    grant execute on function public.weekly_active_schedule(uuid,uuid),public.weekly_response_hours(uuid,uuid,integer,timestamptz) to aeo_app;
  end if;
end $$;
