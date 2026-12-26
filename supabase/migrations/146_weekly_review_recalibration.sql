-- Preserve the unadjusted prediction only when the manager accepts a one-claim correction.
alter table public.weekly_review_forecasts add column base_prediction integer
  check (base_prediction is null or (base_prediction>=0 and abs(predicted-base_prediction)=1
    and samples=2 and radius is null));
