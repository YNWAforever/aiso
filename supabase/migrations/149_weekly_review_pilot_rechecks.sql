-- Legacy entries have no file comparison. Do not backfill claims about prior evidence.
alter table public.weekly_review_pilot_history
  add column pair_check text check(pair_check is null or pair_check ~ '^[0-9a-f]{64}$');

-- A recheck can point only to an older review of this same grant.
alter table public.weekly_review_pilot_reviews
  add column recheck_of integer check(recheck_of is null or recheck_of<history_version),
  add constraint weekly_pilot_recheck_parent foreign key(account_id,client_id,grant_revision,recheck_of)
    references public.weekly_review_pilot_reviews(account_id,client_id,grant_revision,history_version)
    on delete cascade;
