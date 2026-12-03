-- An omitted goal was not measured. An explicit zero is a measured count.
alter table public.outcome_events add column goal_conversions jsonb,
  add constraint outcome_goal_counts check (goal_conversions is null or case
    when kind = 'analytics' and jsonb_typeof(goal_conversions) = 'object'
      and goal_conversions <> '{}'::jsonb and goal_conversions - array['trials','orders','enquiries'] = '{}'::jsonb
      and not jsonb_path_exists(goal_conversions, 'strict $.* ? (@.type() != "number" || @ < 0 || @ > 1000000000 || @ != @.floor())')
    then coalesce((goal_conversions->>'trials')::numeric,0) + coalesce((goal_conversions->>'orders')::numeric,0)
      + coalesce((goal_conversions->>'enquiries')::numeric,0) <= conversions else false end);

alter table public.studio_page_improvements add column results_reviewed_at timestamptz,
  add constraint studio_results_review_after_window check (results_reviewed_at is null or
    (first_verified_at is not null and (results_reviewed_at at time zone 'UTC')::date >= (first_verified_at at time zone 'UTC')::date + 15)),
  drop constraint studio_section_verification,
  add constraint studio_section_verification check (
    (section_check is null and (approved_section is null or check_status is null)) or
    (approved_section is not null and section_check is not null and
     section_check in ('found','answerOnly','linkOnly','missing','placementMissing','oldAnswerPresent','linkConflict','unavailable') and
     check_status is not distinct from case section_check when 'found' then 'found' when 'unavailable' then 'unavailable' else 'missing' end)
  );
grant update (results_reviewed_at) on public.studio_page_improvements to aeo_app;

-- A later successful check must not erase a known offer change in the measurement window.
create table public.studio_offer_drift_days (
  improvement_id uuid not null, client_id uuid not null, account_id uuid not null, observed_on date not null,
  primary key (improvement_id,observed_on),
  foreign key (improvement_id,client_id,account_id) references public.studio_page_improvements(id,client_id,account_id) on delete cascade
);
insert into public.studio_offer_drift_days (improvement_id,client_id,account_id,observed_on)
  select id,client_id,account_id,(checked_at at time zone 'UTC')::date from public.studio_page_improvements
  where offer_review->>'state'='changed' and checked_at is not null;
alter table public.studio_offer_drift_days enable row level security;
revoke all on public.studio_offer_drift_days from public, aeo_app;
grant select,insert on public.studio_offer_drift_days to aeo_app;
