alter table public.pulse_runs
  drop constraint pulse_runs_purpose_check,
  add constraint pulse_runs_purpose_check check (purpose in ('canonical', 'retest', 'outreach', 'recheck'));

create unique index pulse_run_items_run_scope_idx
  on public.pulse_run_items (id, run_id, client_id, account_id);

create table public.work_item_answer_rechecks (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete restrict,
  client_id uuid not null,
  work_item_id uuid not null,
  version_id uuid not null,
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  delivery_event_id uuid not null,
  delivery_event_kind text generated always as ('attest'::text) stored not null,
  live_check_id uuid not null,
  actor_id uuid not null,
  run_id uuid not null unique,
  request_id uuid not null,
  plan_fingerprint text not null check (plan_fingerprint ~ '^[0-9a-f]{64}$'),
  scan_week date not null check (extract(isodow from scan_week) = 1),
  reserved_units integer not null check (reserved_units between 1 and 50),
  created_at timestamptz not null default now(),
  unique (account_id, client_id, work_item_id, version_id, content_hash),
  unique (account_id, request_id),
  unique (id, run_id, client_id, account_id),
  foreign key (client_id, account_id)
    references public.clients (id, account_id) on delete restrict,
  foreign key (account_id, client_id, work_item_id, version_id, content_hash)
    references public.work_item_versions (account_id, client_id, work_item_id, id, content_hash) on delete restrict,
  foreign key (account_id, client_id, work_item_id, version_id, content_hash, delivery_event_id, delivery_event_kind)
    references public.work_item_delivery_events (account_id, client_id, work_item_id, version_id, content_hash, id, kind) on delete restrict,
  foreign key (live_check_id, account_id, version_id, content_hash)
    references public.site_edit_live_checks (id, account_id, version_id, content_hash) on delete restrict,
  foreign key (run_id, client_id, account_id)
    references public.pulse_runs (id, client_id, account_id) on delete restrict
);

create index work_item_answer_rechecks_account_week_idx
  on public.work_item_answer_rechecks (account_id, scan_week);

create table public.work_item_answer_recheck_subjects (
  id uuid primary key default gen_random_uuid(),
  recheck_id uuid not null,
  run_id uuid not null,
  account_id uuid not null,
  client_id uuid not null,
  ordinal smallint not null check (ordinal between 1 and 50),
  question text not null check (question ~ '[^[:space:]]'),
  platform text not null check (platform ~ '[^[:space:]]'),
  baseline_observation_id uuid not null,
  baseline_run_id uuid,
  baseline_run_item_id uuid,
  baseline_attempt_id uuid,
  baseline_mentioned boolean not null,
  baseline_recorded_at timestamptz,
  baseline_scan_week date,
  baseline_finished_at timestamptz,
  baseline_snapshot jsonb,
  baseline_provenance jsonb,
  prompt_snapshot_id uuid,
  model_id text,
  baseline_actual_model text,
  baseline_identity jsonb,
  baseline_brand jsonb,
  scheduled boolean not null,
  exclusion_reason text check (exclusion_reason in (
    'baseline_not_reproducible', 'conflicting_baseline', 'platform_unavailable', 'baseline_model_unknown'
  )),
  run_item_id uuid unique,
  unique (recheck_id, ordinal),
  unique (recheck_id, baseline_observation_id),
  foreign key (recheck_id, run_id, client_id, account_id)
    references public.work_item_answer_rechecks (id, run_id, client_id, account_id) on delete restrict,
  foreign key (client_id, account_id)
    references public.clients (id, account_id) on delete restrict,
  foreign key (run_item_id, run_id, client_id, account_id)
    references public.pulse_run_items (id, run_id, client_id, account_id) on delete restrict,
  foreign key (baseline_run_id, client_id, account_id)
    references public.pulse_runs (id, client_id, account_id) on delete restrict,
  foreign key (baseline_run_item_id, baseline_run_id, client_id, account_id)
    references public.pulse_run_items (id, run_id, client_id, account_id) on delete restrict,
  foreign key (baseline_attempt_id, baseline_run_item_id, client_id, account_id)
    references public.pulse_item_attempts (id, item_id, client_id, account_id) on delete restrict,
  constraint answer_recheck_baseline_links_check check (
    (baseline_run_item_id is null or baseline_run_id is not null)
    and (baseline_attempt_id is null or baseline_run_item_id is not null)
  ),
  constraint answer_recheck_schedule_check check (
    scheduled = (run_item_id is not null) and scheduled = (exclusion_reason is null)
  ),
  constraint answer_recheck_scheduled_evidence_check check ((not scheduled or (
    baseline_run_id is not null and baseline_run_item_id is not null and baseline_attempt_id is not null
    and baseline_finished_at is not null and prompt_snapshot_id is not null
    and model_id ~ '[^[:space:]]' and baseline_actual_model ~ '[^[:space:]]'
  )) is true),
  constraint answer_recheck_identity_check check ((not scheduled or (
    jsonb_typeof(baseline_identity->'name') = 'string' and baseline_identity->>'name' ~ '[^[:space:]]'
    and jsonb_typeof(baseline_identity->'aliases') = 'array'
    and jsonb_typeof(baseline_identity->'revision') = 'number' and baseline_identity->>'revision' ~ '^[0-9]+$'
    and jsonb_typeof(baseline_brand->'name') = 'string' and baseline_brand->>'name' ~ '[^[:space:]]'
    and jsonb_typeof(baseline_brand->'competitors') = 'array'
  )) is true),
  constraint answer_recheck_snapshot_check check ((not scheduled or (
    jsonb_typeof(baseline_snapshot->'question') = 'string' and baseline_snapshot->>'question' ~ '[^[:space:]]'
    and jsonb_typeof(baseline_snapshot->'language') = 'string' and baseline_snapshot->>'language' ~ '[^[:space:]]'
    and jsonb_typeof(baseline_snapshot->'market') = 'string' and baseline_snapshot->>'market' ~ '[^[:space:]]'
    and jsonb_typeof(baseline_snapshot->'contextVersion') = 'string' and baseline_snapshot->>'contextVersion' ~ '[^[:space:]]'
  )) is true),
  constraint answer_recheck_provenance_check check ((not scheduled or (
    jsonb_typeof(baseline_provenance->'collector') = 'string' and baseline_provenance->>'collector' ~ '[^[:space:]]'
    and jsonb_typeof(baseline_provenance->'collectorVersion') = 'string' and baseline_provenance->>'collectorVersion' ~ '[^[:space:]]'
    and jsonb_typeof(baseline_provenance->'classifierVersion') = 'string' and baseline_provenance->>'classifierVersion' ~ '[^[:space:]]'
    and baseline_provenance->>'grounding' in ('none', 'native', 'web')
    and baseline_provenance->'searchEvidence'->>'requested' = baseline_provenance->>'grounding'
    and (
      (baseline_provenance->'searchEvidence'->>'execution' = 'unknown'
        and baseline_provenance->'searchEvidence'->>'basis' in ('request-only', 'legacy'))
      or (baseline_provenance->'searchEvidence'->>'execution' = 'confirmed'
        and baseline_provenance->'searchEvidence'->>'basis' = 'provider-search-event'
        and baseline_provenance->>'grounding' <> 'none')
    )
  )) is true)
);

create unique index work_item_answer_recheck_subjects_target_idx
  on public.work_item_answer_recheck_subjects (recheck_id, prompt_snapshot_id, model_id) where scheduled;

alter table public.work_item_answer_rechecks enable row level security;
alter table public.work_item_answer_recheck_subjects enable row level security;

revoke all on public.work_item_answer_rechecks, public.work_item_answer_recheck_subjects from public;
do $acl$
begin
  if to_regrole('anon') is not null then
    execute 'revoke all on public.work_item_answer_rechecks, public.work_item_answer_recheck_subjects from anon';
  end if;
  if to_regrole('authenticated') is not null then
    execute 'revoke all on public.work_item_answer_rechecks, public.work_item_answer_recheck_subjects from authenticated';
  end if;
  if to_regrole('service_role') is not null then
    execute 'revoke all on public.work_item_answer_rechecks, public.work_item_answer_recheck_subjects from service_role';
  end if;
  if to_regrole('aeo_app') is not null then
    revoke all on public.work_item_answer_rechecks, public.work_item_answer_recheck_subjects from aeo_app;
    grant select, insert on public.work_item_answer_rechecks, public.work_item_answer_recheck_subjects to aeo_app;
  end if;
end
$acl$;
