-- Freeze only the server ranking visible at start. Prior events have no historical prediction.
alter table public.weekly_review_work_events add column rank_at_start jsonb,
  add constraint weekly_rank_at_start check (rank_at_start is null or (
    kind='started' and jsonb_typeof(rank_at_start)='object'
    and rank_at_start ?& array['position','priority','score','peers']
    and (rank_at_start->>'position')::int between 1 and 5
    and (rank_at_start->>'priority')::int between 0 and 3
    and jsonb_typeof(rank_at_start->'score')='number'
    and jsonb_array_length(rank_at_start->'peers')<=4
    and octet_length(rank_at_start::text)<=1024));

-- A null result predates the bounded offline recovery checks.
alter table public.weekly_review_diagnostics add column recovery_passed integer
  check(recovery_passed between 0 and 8);
create index weekly_review_claim_trend on public.weekly_review_exception_events
  (account_id,client_id,grant_revision,recorded_at) where kind='take';
