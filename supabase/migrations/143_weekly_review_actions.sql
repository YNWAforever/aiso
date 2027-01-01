-- Time-box the review of a policy, never change a shared ranking on a timer.
alter table public.weekly_review_rank_policies
  add column change_kind text not null default 'manual' check(change_kind in ('manual','trial','keep','restore')),
  add column previous_profile text check(previous_profile in ('standard','reduced','evidence')),
  add column review_at timestamptz,
  add constraint weekly_rank_trial_fields check(
    (change_kind='trial')=(review_at is not null) and
    (change_kind='trial')=(previous_profile is not null) and
    (review_at is null or review_at>recorded_at));

-- This alias identifies an offline packet, without exposing the diagnostic or the customer.
alter table public.weekly_review_sandbox_decisions add column packet_id uuid not null default gen_random_uuid();

create table public.weekly_review_recovery_actions (
  account_id uuid not null,client_id uuid not null,grant_revision integer not null check(grant_revision>0),
  version integer not null check(version>0),start_version integer not null check(start_version between 1 and version),
  actor_id uuid not null,recorded_at timestamptz not null default clock_timestamp(),
  kind text not null check(kind in ('begin','complete','cancel')),
  step text not null check(step in ('blocked','exceptions','escalations','overdue','unmeasured','awaiting',
    'dueSoon','checkpoint','access','recheck','evidence','owner')),
  health text not null check(health in ('clear','watch','attention','quiet')),
  signal_count integer check(signal_count>=0),recovery_version integer not null check(recovery_version>=0),
  primary key(account_id,client_id,grant_revision,version),
  foreign key(account_id,client_id) references public.weekly_review_grants(account_id,client_id) on delete cascade,
  foreign key(actor_id,account_id) references public.profiles(id,account_id),
  check((kind='begin' and start_version=version) or (kind<>'begin' and start_version=version-1))
);
revoke all on public.weekly_review_recovery_actions from public;
do $$ begin
  if to_regrole('aeo_app') is not null then
    revoke all on public.weekly_review_recovery_actions from aeo_app;
    grant select,insert on public.weekly_review_recovery_actions to aeo_app;
  end if;
end $$;
