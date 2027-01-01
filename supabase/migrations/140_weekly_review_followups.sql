-- A manager can own reminders only for the current verified observation.
create table public.weekly_review_followup_events (
  account_id uuid not null, client_id uuid not null, grant_revision integer not null,
  recovery_version integer not null, version integer not null check (version>0),
  actor_id uuid not null, lead_hours integer check (lead_hours in (24,48,72,120)),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(account_id,client_id,grant_revision,recovery_version,version),
  foreign key(account_id,client_id,grant_revision,recovery_version)
    references public.weekly_review_recovery_events(account_id,client_id,grant_revision,version) on delete cascade,
  foreign key(actor_id,account_id) references public.profiles(id,account_id)
);
revoke all on public.weekly_review_followup_events from public;
do $$ begin
  if to_regrole('aeo_app') is not null then
    revoke all on public.weekly_review_followup_events from aeo_app;
    grant select,insert on public.weekly_review_followup_events to aeo_app;
  end if;
end $$;
