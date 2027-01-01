-- Private append-only decisions and evidence. Historic rows never cross a permission revision.
create table public.weekly_review_rank_policies (
  account_id uuid not null, client_id uuid not null, grant_revision integer not null check(grant_revision>0),
  version integer not null check(version>0), actor_id uuid not null,
  profile text not null check(profile in ('standard','reduced','evidence')),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(account_id,client_id,grant_revision,version),
  foreign key(account_id,client_id) references public.weekly_review_grants(account_id,client_id) on delete cascade,
  foreign key(actor_id,account_id) references public.profiles(id,account_id)
);

create table public.weekly_review_forecasts (
  account_id uuid not null, client_id uuid not null, grant_revision integer not null check(grant_revision>0),
  actor_id uuid not null, recorded_at timestamptz not null default statement_timestamp(),
  starts_on date not null check(starts_on=(recorded_at at time zone 'UTC')::date+1),
  method text not null check(method in ('mean','recent','weighted')),
  predicted integer not null check(predicted>=0), radius integer check(radius>=0),
  samples integer not null check(samples between 0 and 8),
  primary key(account_id,client_id,grant_revision,starts_on),
  foreign key(account_id,client_id) references public.weekly_review_grants(account_id,client_id) on delete cascade,
  foreign key(actor_id,account_id) references public.profiles(id,account_id)
);

create unique index weekly_diagnostic_scope on public.weekly_review_diagnostics(account_id,client_id,grant_revision,id);
create table public.weekly_review_sandbox_runs (
  account_id uuid not null, client_id uuid not null, grant_revision integer not null check(grant_revision>0),
  diagnostic_id uuid not null, version integer not null check(version>0), actor_id uuid not null,
  recorded_at timestamptz not null default clock_timestamp(), passed boolean not null,
  submissions integer not null check(submissions between 0 and 2),
  reads integer not null check(reads between 0 and 4), negotiations integer not null check(negotiations between 0 and 6),
  primary key(account_id,client_id,grant_revision,diagnostic_id,version),
  foreign key(account_id,client_id,grant_revision,diagnostic_id)
    references public.weekly_review_diagnostics(account_id,client_id,grant_revision,id) on delete cascade,
  foreign key(actor_id,account_id) references public.profiles(id,account_id),
  check(not passed or (submissions=2 and reads=4 and negotiations=6))
);

create function public.weekly_manager_allowed(p_account uuid,p_client uuid,p_actor uuid,p_revision integer)
returns boolean language sql stable set search_path=public as $$
  select exists(
    select 1 from weekly_review_grants g join clients c on c.account_id=g.account_id and c.id=g.client_id
      and c.status='active' and c.domain=g.domain
    where g.account_id=p_account and g.client_id=p_client and g.revision=p_revision
      and g.enabled and g.expires_at>clock_timestamp() and g.capability='weekly-review-v1'
      and enterprise_active_member_role(p_account,g.owner_id)='manager'
      and enterprise_active_member_role(p_account,p_actor)='manager')
$$;

revoke all on public.weekly_review_rank_policies,public.weekly_review_forecasts,public.weekly_review_sandbox_runs from public;
revoke execute on function public.weekly_manager_allowed(uuid,uuid,uuid,integer) from public;
do $$ begin
  if to_regrole('aeo_app') is not null then
    revoke all on public.weekly_review_rank_policies,public.weekly_review_forecasts,public.weekly_review_sandbox_runs from aeo_app;
    grant select,insert on public.weekly_review_rank_policies,public.weekly_review_forecasts,public.weekly_review_sandbox_runs to aeo_app;
    grant execute on function public.weekly_manager_allowed(uuid,uuid,uuid,integer) to aeo_app;
  end if;
end $$;
