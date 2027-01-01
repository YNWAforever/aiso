-- One independent check of each saved follow-up record. No approval or waiver column.
alter table public.weekly_review_pilot_history add constraint weekly_pilot_history_author
  unique(account_id,client_id,grant_revision,version,actor_id);

create table public.weekly_review_pilot_reviews (
  account_id uuid not null,
  client_id uuid not null,
  grant_revision integer not null,
  history_version integer not null,
  author_id uuid not null,
  reviewer_id uuid not null,
  author_role_revision integer not null check(author_role_revision>0),
  reviewer_role_revision integer not null check(reviewer_role_revision>0),
  recorded_at timestamptz not null default clock_timestamp(),
  findings text[] not null check(array_ndims(findings)=1 and cardinality(findings)=6
    and array_lower(findings,1)=1 and array_position(findings,null) is null
    and findings <@ array['clear','missing','mismatch','expired','escalate']::text[]),
  primary key(account_id,client_id,grant_revision,history_version),
  foreign key(account_id,client_id,grant_revision,history_version,author_id)
    references public.weekly_review_pilot_history(account_id,client_id,grant_revision,version,actor_id)
    on delete cascade,
  foreign key(reviewer_id,account_id) references public.profiles(id,account_id),
  check(author_id<>reviewer_id)
);
revoke all on public.weekly_review_pilot_reviews from public;
do $$ begin
  if to_regrole('aeo_app') is not null then
    revoke all on public.weekly_review_pilot_reviews from aeo_app;
    grant select,insert on public.weekly_review_pilot_reviews to aeo_app;
  end if;
end $$;
