-- Preserve the forecast's comparison at issue time. Legacy forecasts have no recoverable baseline.
alter table public.weekly_review_forecasts add column standard_prediction integer check(standard_prediction>=0);

-- Manager decisions cover only a local, versioned rehearsal. They confer no transport permission.
create table public.weekly_review_sandbox_decisions (
  account_id uuid not null, client_id uuid not null, grant_revision integer not null,
  diagnostic_id uuid not null, run_version integer not null check(run_version>0),
  version integer not null check(version>0), actor_id uuid not null,
  decision text not null check(decision in ('accept','return')),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(account_id,client_id,grant_revision,diagnostic_id,version),
  foreign key(account_id,client_id,grant_revision,diagnostic_id,run_version)
    references public.weekly_review_sandbox_runs(account_id,client_id,grant_revision,diagnostic_id,version) on delete cascade,
  foreign key(actor_id,account_id) references public.profiles(id,account_id)
);

revoke all on public.weekly_review_sandbox_decisions from public;
do $$ begin
  if to_regrole('aeo_app') is not null then
    revoke all on public.weekly_review_sandbox_decisions from aeo_app;
    grant select,insert on public.weekly_review_sandbox_decisions to aeo_app;
  end if;
end $$;
