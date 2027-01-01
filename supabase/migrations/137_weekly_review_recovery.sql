-- An episode is bound to one permission revision. Preserve the observed signals
-- at each manager check, including follow-ups that could not confirm recovery.
create table public.weekly_review_recovery_events (
  account_id uuid not null, client_id uuid not null, grant_revision integer not null check(grant_revision>0),
  version integer not null check(version>0), episode integer not null check(episode between 1 and version),
  kind text not null check(kind in ('started','checked','recovered')),
  actor_id uuid not null, recorded_at timestamptz not null default clock_timestamp(),
  health text not null check (health in ('watch','attention','quiet','clear')),
  overdue integer not null check(overdue>=0), escalations integer not null check(escalations>=0),
  exceptions integer not null check(exceptions>=0), blocked integer not null check(blocked>=0),
  unmeasured integer not null check(unmeasured>=0), awaiting integer not null check(awaiting>=0),
  due_soon integer not null check(due_soon>=0),
  primary key(account_id,client_id,grant_revision,version),
  foreign key(client_id,account_id) references public.clients(id,account_id) on delete cascade,
  foreign key(actor_id,account_id) references public.profiles(id,account_id),
  check((kind='recovered')=(health='clear')),
  check(kind<>'started' or (episode=version and health in ('watch','attention')))
);

-- Sprint 6 claims did not preserve an opening timestamp. Keep their latency unknown.
alter table public.weekly_review_exception_events add column opened_at timestamptz;
create index weekly_exception_first_take on public.weekly_review_exception_events
  (account_id,client_id,grant_revision,job_id,occurrence,version) where kind='take';

-- Count intake in up to four complete UTC weeks since the earliest active
-- permission. A task arriving twice in a week counts only once for that member.
create function public.weekly_member_forecast(p_account uuid,p_actor uuid,p_member uuid)
returns table(week_count integer,arrivals integer,due7 integer,due14 integer,due28 integer)
language sql stable set search_path=public as $$
  with bounds as (
    select (now() at time zone 'UTC')::date today,date_trunc('week',now() at time zone 'UTC')::date monday,
      greatest(0,least(4,coalesce((date_trunc('week',now() at time zone 'UTC')::date -
        min((g.updated_at at time zone 'UTC')::date) - 1)/7,0))) weeks
    from weekly_review_grants g join clients c on c.account_id=g.account_id and c.id=g.client_id
    where g.account_id=p_account and g.enabled and g.expires_at>now() and c.domain=g.domain and c.status='active'
      and enterprise_active_member_role(g.account_id,g.owner_id)='manager'
  ), work as materialized (
    select w.id,w.account_id,w.client_id,w.source_id,w.owner_id,w.operation_status,w.due_at
    from evidence_work_items w join weekly_review_work_events e
      on e.account_id=w.account_id and e.client_id=w.client_id and e.work_item_id=w.id
      and e.job_id=w.source_id and e.kind='created'
    where w.account_id=p_account and w.source_kind='agent-recommendation'
      and weekly_work_allowed(w.account_id,w.client_id,p_actor,e.job_id,e.grant_revision,e.decision_version)
  )
  select b.weeks,(
    select count(distinct (h.work_item_id,date_trunc('week',h.recorded_at at time zone 'UTC')))::int
      from work w join weekly_review_work_events h on h.account_id=w.account_id and h.client_id=w.client_id
        and h.work_item_id=w.id and h.job_id=w.source_id
      where h.account_id=p_account and (h.recorded_at at time zone 'UTC')::date>=b.monday-b.weeks*7
        and (h.recorded_at at time zone 'UTC')::date<b.monday
        and ((h.kind='created' and h.actor_id=p_member) or
          (h.kind='assigned' and h.owner_id=p_member and h.previous_owner_id is distinct from p_member))
  ),d.*
  from bounds b cross join lateral (
    select count(*) filter(where due_at<=b.today+7)::int,
      count(*) filter(where due_at<=b.today+14)::int,
      count(*) filter(where due_at<=b.today+28)::int
    from work where account_id=p_account and owner_id=p_member and operation_status<>'done' and due_at>=b.today
  ) d
  where enterprise_active_member_role(p_account,p_actor)='manager'
    and enterprise_active_member_role(p_account,p_member) in ('editor','manager')
$$;

revoke all on public.weekly_review_recovery_events from public;
revoke execute on function public.weekly_member_forecast(uuid,uuid,uuid) from public;
do $$ begin
  if to_regrole('aeo_app') is not null then
    revoke all on public.weekly_review_recovery_events from aeo_app;
    grant select,insert on public.weekly_review_recovery_events to aeo_app;
    grant execute on function public.weekly_member_forecast(uuid,uuid,uuid) to aeo_app;
  end if;
end $$;
