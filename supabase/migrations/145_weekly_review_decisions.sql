-- Existing trial snapshots and ordinary bookings retain NULL provenance.
alter table public.weekly_review_rank_policies add column trial_reason text
  check (trial_reason is null or (change_kind in ('keep','restore') and trial_result is not null
    and trial_reason in ('evidence','continuity','judgement')));

alter table public.weekly_review_schedule_events
  add column allocation_strategy text,
  add column allocation_size integer,
  add constraint weekly_allocation_origin check (
    (allocation_strategy is null and allocation_size is null) or
    (starts_at is not null and allocation_strategy is not null and allocation_size is not null
      and allocation_strategy in ('spread','compact','earliest') and allocation_size between 1 and 5));
