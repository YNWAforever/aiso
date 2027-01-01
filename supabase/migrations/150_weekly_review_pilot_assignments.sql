-- A saved deadline can shorten the grant and diagnostic window. Old entries keep their original limits.
alter table public.weekly_review_pilot_history
  add column review_until timestamptz check(review_until is null or isfinite(review_until));

-- A null reviewer records an explicit release. Assignment history is scoped to a single follow-up entry.
create table public.weekly_review_pilot_assignments (
  account_id uuid not null,
  client_id uuid not null,
  grant_revision integer not null,
  history_version integer not null,
  version integer not null check(version>0),
  author_id uuid not null,
  reviewer_id uuid,
  reviewer_role_revision integer,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(account_id,client_id,grant_revision,history_version,version),
  foreign key(account_id,client_id,grant_revision,history_version,author_id)
    references public.weekly_review_pilot_history(account_id,client_id,grant_revision,version,actor_id)
    on delete cascade,
  foreign key(reviewer_id,account_id) references public.profiles(id,account_id),
  check(reviewer_id is distinct from author_id),
  check((reviewer_id is null and reviewer_role_revision is null) or
    (reviewer_id is not null and reviewer_role_revision is not null and reviewer_role_revision>0))
);

alter table public.weekly_review_pilot_reviews
  add column assignment_version integer,
  add constraint weekly_pilot_review_assignment foreign key(account_id,client_id,grant_revision,history_version,assignment_version)
    references public.weekly_review_pilot_assignments(account_id,client_id,grant_revision,history_version,version)
    on delete cascade;

revoke all on public.weekly_review_pilot_assignments from public;
do $$ begin
  if to_regrole('aeo_app') is not null then
    revoke all on public.weekly_review_pilot_assignments from aeo_app;
    grant select,insert on public.weekly_review_pilot_assignments to aeo_app;
  end if;
end $$;
