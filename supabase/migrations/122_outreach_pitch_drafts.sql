-- 122: citation outreach pitch drafts. Design:
-- docs/superpowers/specs/2026-12-14-citation-outreach-pitch-drafts-design.md
--
--   outreach_pitch_briefs      one pitch brief per brand (offer, up to 3 points, signer, link).
--   outreach_pitch_drafts      one current draft per brand and cited URL: subject, body, the
--                              contact address found and where, pitched state.
--   outreach_pitch_draft_slots per-brand weekly counter of draft attempts; a slot is claimed
--                              atomically before any work and never refunded.
--   outreach_target_dismissals per-brand dismissal of a cited URL. Dismissal belongs to the
--                              target, not the draft: a page can be hidden whether or not it
--                              was ever drafted, and restoring it clears dismissed_at.
--
-- No profile FK on updated_by / pitched_by / dismissed_by: frozen identities survive profile removal.
-- No policy is created (036). aeo_app may select/insert/update the new tables, never delete.

create table if not exists public.outreach_pitch_briefs (
  account_id uuid not null,
  client_id uuid not null,
  offer text not null,
  points text[] not null,
  signer_name text not null,
  signer_role text not null,
  link text,
  version integer not null default 1,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  constraint outreach_pitch_briefs_pkey primary key (account_id, client_id),
  constraint outreach_pitch_briefs_client_tenant_fkey
    foreign key (client_id, account_id)
    references public.clients (id, account_id)
    on delete restrict,
  constraint outreach_pitch_briefs_version_check check (version >= 1),
  constraint outreach_pitch_briefs_offer_check check (char_length(offer) between 1 and 500),
  constraint outreach_pitch_briefs_points_check check (cardinality(points) between 1 and 3),
  constraint outreach_pitch_briefs_signer_name_check check (char_length(signer_name) between 1 and 100),
  constraint outreach_pitch_briefs_signer_role_check check (char_length(signer_role) between 1 and 100),
  constraint outreach_pitch_briefs_link_check
    check (link is null or (link ~ '^https://' and char_length(link) <= 500))
);

revoke all on public.outreach_pitch_briefs from public;

do $acl$
begin
  if to_regrole('anon') is not null then
    execute 'revoke all on public.outreach_pitch_briefs from anon';
  end if;
  if to_regrole('authenticated') is not null then
    execute 'revoke all on public.outreach_pitch_briefs from authenticated';
  end if;
  if to_regrole('service_role') is not null then
    execute 'revoke all on public.outreach_pitch_briefs from service_role';
  end if;
  if to_regrole('aeo_app') is not null then
    execute 'revoke all on public.outreach_pitch_briefs from aeo_app';
    execute 'grant select, insert, update on public.outreach_pitch_briefs to aeo_app';
  end if;
end
$acl$;

create table if not exists public.outreach_pitch_drafts (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null,
  client_id uuid not null,
  url text not null,
  contact_email text,
  contact_source text,
  contact_found_on text,
  subject text not null,
  body text not null,
  language text not null,
  used_claims jsonb not null default '[]',
  brief_version integer not null,
  page_read boolean not null,
  status text not null default 'drafted',
  pitched_at timestamptz,
  pitched_by uuid,
  edited_at timestamptz,
  model text,
  cost_usd numeric,
  prompt_version text,
  drafted_at timestamptz not null default now(),
  constraint outreach_pitch_drafts_client_tenant_fkey
    foreign key (client_id, account_id)
    references public.clients (id, account_id)
    on delete restrict,
  constraint outreach_pitch_drafts_url_unique unique (client_id, url),
  constraint outreach_pitch_drafts_subject_check check (char_length(subject) between 1 and 200),
  constraint outreach_pitch_drafts_body_check check (char_length(body) between 1 and 4000),
  constraint outreach_pitch_drafts_status_check check (status in ('drafted', 'pitched')),
  constraint outreach_pitch_drafts_contact_source_check
    check (contact_source is null or contact_source in ('page', 'contact_page', 'member')),
  constraint outreach_pitch_drafts_contact_shape_check
    check ((contact_email is null) = (contact_source is null)),
  constraint outreach_pitch_drafts_pitched_shape_check
    check ((status = 'pitched') = (pitched_at is not null)),
  constraint outreach_pitch_drafts_contact_email_length_check
    check (contact_email is null or char_length(contact_email) <= 254)
);

create index if not exists outreach_pitch_drafts_scope_time_idx
  on public.outreach_pitch_drafts (client_id, drafted_at);

revoke all on public.outreach_pitch_drafts from public;

do $acl$
begin
  if to_regrole('anon') is not null then
    execute 'revoke all on public.outreach_pitch_drafts from anon';
  end if;
  if to_regrole('authenticated') is not null then
    execute 'revoke all on public.outreach_pitch_drafts from authenticated';
  end if;
  if to_regrole('service_role') is not null then
    execute 'revoke all on public.outreach_pitch_drafts from service_role';
  end if;
  if to_regrole('aeo_app') is not null then
    execute 'revoke all on public.outreach_pitch_drafts from aeo_app';
    execute 'grant select, insert, update on public.outreach_pitch_drafts to aeo_app';
  end if;
end
$acl$;

create table if not exists public.outreach_pitch_draft_slots (
  account_id uuid not null,
  client_id uuid not null,
  week_start date not null,
  claimed integer not null default 0,
  constraint outreach_pitch_draft_slots_pkey primary key (account_id, client_id, week_start),
  constraint outreach_pitch_draft_slots_client_tenant_fkey
    foreign key (client_id, account_id)
    references public.clients (id, account_id)
    on delete restrict,
  -- OUTREACH_PITCH_DRAFTS_PER_BRAND_PER_WEEK; the claim's own WHERE is the gate.
  constraint outreach_pitch_draft_slots_claimed_check check (claimed between 0 and 20),
  constraint outreach_pitch_draft_slots_week_check check (extract(isodow from week_start) = 1)
);

revoke all on public.outreach_pitch_draft_slots from public;

do $acl$
begin
  if to_regrole('anon') is not null then
    execute 'revoke all on public.outreach_pitch_draft_slots from anon';
  end if;
  if to_regrole('authenticated') is not null then
    execute 'revoke all on public.outreach_pitch_draft_slots from authenticated';
  end if;
  if to_regrole('service_role') is not null then
    execute 'revoke all on public.outreach_pitch_draft_slots from service_role';
  end if;
  if to_regrole('aeo_app') is not null then
    execute 'revoke all on public.outreach_pitch_draft_slots from aeo_app';
    execute 'grant select, insert, update on public.outreach_pitch_draft_slots to aeo_app';
  end if;
end
$acl$;

create table if not exists public.outreach_target_dismissals (
  account_id uuid not null,
  client_id uuid not null,
  url text not null,
  dismissed_at timestamptz,
  dismissed_by uuid,
  updated_at timestamptz not null default now(),
  constraint outreach_target_dismissals_pkey primary key (client_id, url),
  constraint outreach_target_dismissals_client_tenant_fkey
    foreign key (client_id, account_id)
    references public.clients (id, account_id)
    on delete restrict
);

revoke all on public.outreach_target_dismissals from public;

do $acl$
begin
  if to_regrole('anon') is not null then
    execute 'revoke all on public.outreach_target_dismissals from anon';
  end if;
  if to_regrole('authenticated') is not null then
    execute 'revoke all on public.outreach_target_dismissals from authenticated';
  end if;
  if to_regrole('service_role') is not null then
    execute 'revoke all on public.outreach_target_dismissals from service_role';
  end if;
  if to_regrole('aeo_app') is not null then
    execute 'revoke all on public.outreach_target_dismissals from aeo_app';
    execute 'grant select, insert, update on public.outreach_target_dismissals to aeo_app';
  end if;
end
$acl$;
