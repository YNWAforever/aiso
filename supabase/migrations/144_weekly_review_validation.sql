-- Keep the evidence used for a trial decision separate from subsequent measurements.
alter table public.weekly_review_rank_policies add column trial_result jsonb
  check(trial_result is null or (change_kind in ('keep','restore') and jsonb_typeof(trial_result)='object'
    and octet_length(trial_result::text)<=1024));

-- Append-only aggregate results for the exact locally accepted rehearsal evidence.
create table public.weekly_review_sandbox_validations (
  account_id uuid not null,client_id uuid not null,grant_revision integer not null,
  diagnostic_id uuid not null,decision_version integer not null,
  version integer not null check(version>0),actor_id uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  passed boolean not null, checks jsonb not null check(jsonb_typeof(checks)='object'
    and octet_length(checks::text)<=512),
  primary key(account_id,client_id,grant_revision,diagnostic_id,decision_version,version),
  foreign key(account_id,client_id,grant_revision,diagnostic_id,decision_version)
    references public.weekly_review_sandbox_decisions(account_id,client_id,grant_revision,diagnostic_id,version)
    on delete cascade,
  foreign key(actor_id,account_id) references public.profiles(id,account_id)
);
revoke all on public.weekly_review_sandbox_validations from public;
do $$ begin
  if to_regrole('aeo_app') is not null then
    revoke all on public.weekly_review_sandbox_validations from aeo_app;
    grant select,insert on public.weekly_review_sandbox_validations to aeo_app;
  end if;
end $$;
