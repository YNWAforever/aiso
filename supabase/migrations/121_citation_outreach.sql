-- 121: citation outreach targets. Design:
-- docs/superpowers/specs/2026-12-13-citation-outreach-targets-design.md
--
--   prompt_bank.purpose / outreach_shape  buying questions live in the same bank
--                                         but are a separate purpose, so monitor
--                                         counts and caps are untouched.
--   pulse_runs.purpose 'outreach'         a separate weekly run per brand; every
--                                         brand number reads canonical runs only.
--   outreach_page_checks                  one row per brand and cited URL: what
--                                         was read and what the judge concluded.
--                                         Owned, competitor and bare-homepage
--                                         citations are recorded as 'skipped'
--                                         (never read, no verdict).
--   outreach_page_check_slots             per-brand weekly counter; a slot is claimed
--                                         atomically before any page read, so the
--                                         60-a-week ceiling holds across concurrent passes.
--   outreach_search_slots                 per-brand weekly counter of requested outreach
--                                         web searches; a slot is claimed atomically right
--                                         before each provider call, so the 30-a-week
--                                         ceiling holds across overlapping consumers.
--
-- No policy is created (036). aeo_app may select/insert/update the new tables, never delete.

alter table public.prompt_bank
  add column if not exists purpose text not null default 'monitor',
  add column if not exists outreach_shape text;

alter table public.prompt_bank
  add constraint prompt_bank_purpose_check check (purpose in ('monitor', 'outreach')),
  add constraint prompt_bank_outreach_shape_values_check
    check (outreach_shape is null or outreach_shape in ('best_for', 'alternatives', 'versus')),
  -- A buying question always has a shape; a monitor question never does.
  add constraint prompt_bank_outreach_shape_check
    check ((purpose = 'outreach') = (outreach_shape is not null));

-- 065 declared the purpose CHECK inline, so find its generated name.
do $drop$
declare
  con text;
begin
  for con in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.pulse_runs'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) like '%canonical%retest%'
      and pg_get_constraintdef(c.oid) not like '%intent_key%'
  loop
    execute format('alter table public.pulse_runs drop constraint %I', con);
  end loop;
end
$drop$;

alter table public.pulse_runs
  add constraint pulse_runs_purpose_check check (purpose in ('canonical', 'retest', 'outreach'));

create unique index if not exists pulse_run_outreach_week
  on public.pulse_runs (client_id, scan_week) where purpose = 'outreach';

create table if not exists public.outreach_page_checks (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null,
  client_id uuid not null,
  url text not null,
  domain text,
  outcome text not null,
  page_type text,
  competitors_named text[] not null default '{}',
  brand_named boolean,
  title text,
  excerpt text,
  model text,
  cost_usd numeric,
  prompt_version text,
  checked_at timestamptz not null default now(),
  constraint outreach_page_checks_client_tenant_fkey
    foreign key (client_id, account_id)
    references public.clients (id, account_id)
    on delete restrict,
  constraint outreach_page_checks_url_unique unique (client_id, url),
  constraint outreach_page_checks_outcome_check
    check (outcome in ('read', 'skipped', 'disallowed', 'blocked', 'login', 'not_html', 'too_large', 'timeout', 'error')),
  constraint outreach_page_checks_page_type_check
    check (page_type is null or page_type in
      ('listicle', 'review', 'comparison', 'guide', 'news', 'homepage', 'directory', 'owned', 'competitor', 'other')),
  constraint outreach_page_checks_excerpt_check
    check (excerpt is null or char_length(excerpt) <= 500),
  -- A page that was not read (skipped from its URL alone, or unreadable) never carries a verdict.
  constraint outreach_page_checks_read_shape_check
    check (outcome = 'read' or (page_type is null and brand_named is null))
);

create index if not exists outreach_page_checks_scope_time_idx
  on public.outreach_page_checks (client_id, checked_at);

revoke all on public.outreach_page_checks from public;

do $acl$
begin
  if to_regrole('anon') is not null then
    execute 'revoke all on public.outreach_page_checks from anon';
  end if;
  if to_regrole('authenticated') is not null then
    execute 'revoke all on public.outreach_page_checks from authenticated';
  end if;
  if to_regrole('service_role') is not null then
    execute 'revoke all on public.outreach_page_checks from service_role';
  end if;
  if to_regrole('aeo_app') is not null then
    execute 'revoke all on public.outreach_page_checks from aeo_app';
    execute 'grant select, insert, update on public.outreach_page_checks to aeo_app';
  end if;
end
$acl$;

create table if not exists public.outreach_page_check_slots (
  account_id uuid not null,
  client_id uuid not null,
  week_start date not null,
  claimed integer not null default 0,
  constraint outreach_page_check_slots_pkey primary key (account_id, client_id, week_start),
  constraint outreach_page_check_slots_client_tenant_fkey
    foreign key (client_id, account_id)
    references public.clients (id, account_id)
    on delete restrict,
  -- OUTREACH_PAGE_CHECKS_PER_BRAND_PER_WEEK; the claim's own WHERE is the gate.
  constraint outreach_page_check_slots_claimed_check check (claimed between 0 and 60),
  constraint outreach_page_check_slots_week_check check (extract(isodow from week_start) = 1)
);

revoke all on public.outreach_page_check_slots from public;

do $acl$
begin
  if to_regrole('anon') is not null then
    execute 'revoke all on public.outreach_page_check_slots from anon';
  end if;
  if to_regrole('authenticated') is not null then
    execute 'revoke all on public.outreach_page_check_slots from authenticated';
  end if;
  if to_regrole('service_role') is not null then
    execute 'revoke all on public.outreach_page_check_slots from service_role';
  end if;
  if to_regrole('aeo_app') is not null then
    execute 'revoke all on public.outreach_page_check_slots from aeo_app';
    execute 'grant select, insert, update on public.outreach_page_check_slots to aeo_app';
  end if;
end
$acl$;

create table if not exists public.outreach_search_slots (
  account_id uuid not null,
  client_id uuid not null,
  week_start date not null,
  used integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint outreach_search_slots_pkey primary key (account_id, client_id, week_start),
  constraint outreach_search_slots_client_tenant_fkey
    foreign key (client_id, account_id)
    references public.clients (id, account_id)
    on delete restrict,
  -- OUTREACH_GROUNDED_ANSWERS_PER_BRAND_PER_WEEK; the claim's own WHERE is the gate.
  constraint outreach_search_slots_used_check check (used between 0 and 30),
  constraint outreach_search_slots_week_check check (extract(isodow from week_start) = 1)
);

revoke all on public.outreach_search_slots from public;

do $acl$
begin
  if to_regrole('anon') is not null then
    execute 'revoke all on public.outreach_search_slots from anon';
  end if;
  if to_regrole('authenticated') is not null then
    execute 'revoke all on public.outreach_search_slots from authenticated';
  end if;
  if to_regrole('service_role') is not null then
    execute 'revoke all on public.outreach_search_slots from service_role';
  end if;
  if to_regrole('aeo_app') is not null then
    execute 'revoke all on public.outreach_search_slots from aeo_app';
    execute 'grant select, insert, update on public.outreach_search_slots to aeo_app';
  end if;
end
$acl$;
