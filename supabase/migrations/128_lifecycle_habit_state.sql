-- 128: Phase 11.1 durable in-app habit state.
--
-- Adds explicit per-profile lifecycle preferences and a stateful in-app
-- reminder ledger. There is no backfill: a missing preference row means all
-- reminders are off. No notification, email, schedule or Pulse behavior is
-- added here.

create table public.lifecycle_preferences (
  profile_id uuid primary key,
  account_id uuid not null,
  in_app_enabled boolean not null default false,
  weekly_next_move boolean not null default false,
  monthly_close boolean not null default false,
  approval_nudge boolean not null default false,
  delivery_nudge boolean not null default false,
  suppressed boolean not null default false,
  locale text,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lifecycle_preferences_profile_fk
    foreign key (profile_id, account_id)
    references public.profiles (id, account_id) on delete cascade,
  constraint lifecycle_preferences_locale_check
    check (locale is null or locale in ('en', 'zh-HK')),
  constraint lifecycle_preferences_master_check
    check (in_app_enabled = (weekly_next_move or monthly_close or approval_nudge or delivery_nudge)),
  constraint lifecycle_preferences_revision_check
    check (revision >= 1),
  constraint lifecycle_preferences_timestamp_check
    check (updated_at >= created_at)
);

create index lifecycle_preferences_account_idx
  on public.lifecycle_preferences (account_id, updated_at desc);

create table public.lifecycle_reminders (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null,
  recipient_profile_id uuid not null,
  client_id uuid not null,
  touchpoint text not null,
  channel text not null,
  state text not null,
  reason text not null,
  resource_id text not null,
  period_key text not null,
  occurrence smallint not null,
  scope_key text not null,
  dedupe_key text not null,
  action_kind text not null,
  action_href text not null,
  reserved_at timestamptz not null,
  expires_at timestamptz not null,
  delivered_at timestamptz,
  settled_at timestamptz,
  updated_at timestamptz not null,
  constraint lifecycle_reminders_recipient_fk
    foreign key (recipient_profile_id, account_id)
    references public.profiles (id, account_id) on delete cascade,
  constraint lifecycle_reminders_client_fk
    foreign key (client_id, account_id)
    references public.clients (id, account_id) on delete cascade,
  constraint lifecycle_reminders_dedupe_unique unique (dedupe_key),
  constraint lifecycle_reminders_scope_occurrence_unique unique (scope_key, occurrence),
  constraint lifecycle_reminders_touchpoint_check check (touchpoint in (
    'weekly_next_move', 'monthly_close', 'approval_nudge', 'delivery_nudge'
  )),
  constraint lifecycle_reminders_channel_check check (channel in ('in_app')),
  constraint lifecycle_reminders_state_check check (state in (
    'reserved', 'delivered', 'actioned', 'dismissed', 'cancelled', 'expired'
  )),
  constraint lifecycle_reminders_reason_check check (reason in (
    'home_next_move', 'work_awaiting_review', 'work_approved_not_delivered',
    'monthly_close_not_started', 'monthly_close_draft',
    'monthly_close_changes_requested', 'monthly_close_approved_not_published'
  )),
  constraint lifecycle_reminders_resource_check
    check (resource_id ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  constraint lifecycle_reminders_period_check
    check (period_key ~ '^([0-9]{4}-W(0[1-9]|[1-4][0-9]|5[0-3])|[0-9]{4}-(0[1-9]|1[0-2])|v[1-9][0-9]{0,8})$'),
  constraint lifecycle_reminders_occurrence_check check (occurrence between 1 and 4),
  constraint lifecycle_reminders_scope_key_check check (
    char_length(scope_key) between 1 and 256 and scope_key !~ '[[:space:][:cntrl:]]'
  ),
  constraint lifecycle_reminders_dedupe_key_check check (
    char_length(dedupe_key) between 1 and 256 and dedupe_key !~ '[[:space:][:cntrl:]]'
  ),
  constraint lifecycle_reminders_action_kind_check check (action_kind in (
    'resume_questions', 'confirm_prompts', 'review_run',
    'review_results', 'review_opportunity', 'review_work'
  )),
  constraint lifecycle_reminders_action_href_check check (
    char_length(action_href) between 1 and 2048
    and action_href ~ '^/[a-z0-9._~/?&=#-]+$'
    and action_href !~ '\.\.'
    and position('//' in action_href) = 0
  ),
  constraint lifecycle_reminders_weekly_shape_check check (
    touchpoint <> 'weekly_next_move'
    or (occurrence = 1 and resource_id = 'home' and reason = 'home_next_move')
  ),
  constraint lifecycle_reminders_state_time_check check (
    (state = 'reserved' and delivered_at is null and settled_at is null)
    or (state = 'delivered' and delivered_at is not null and settled_at is null)
    or (state in ('actioned', 'dismissed') and delivered_at is not null and settled_at is not null)
    or (state in ('cancelled', 'expired') and settled_at is not null)
  ),
  constraint lifecycle_reminders_timestamp_check check (
    expires_at > reserved_at
    and updated_at >= reserved_at
    and (delivered_at is null or (delivered_at >= reserved_at and delivered_at <= updated_at))
    and (settled_at is null or (settled_at >= reserved_at and settled_at <= updated_at))
    and (delivered_at is null or settled_at is null or settled_at >= delivered_at)
  )
);

create index lifecycle_reminders_recipient_idx
  on public.lifecycle_reminders (account_id, recipient_profile_id, reserved_at desc, id desc);

create index lifecycle_reminders_scope_idx
  on public.lifecycle_reminders (account_id, scope_key, state);

-- Atomically reserve the one weekly in-app next move for a recipient.
-- The preference row lock serializes concurrent callers; unique keys remain a
-- second guard. The server computes no keys here: the database derives them
-- from UTC time and the canonical tenant IDs.
create function public.lifecycle_reserve_weekly_in_app(
  p_account_id uuid,
  p_recipient_profile_id uuid,
  p_client_id uuid,
  p_action_kind text,
  p_action_href text,
  p_now timestamptz
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  pref record;
  existing record;
  v_period text;
  v_prefix text;
  v_scope text;
  v_dedupe text;
  v_row jsonb;
begin
  if p_now is null then
    return jsonb_build_object('status', 'invalid_now');
  end if;

  select lp.in_app_enabled, lp.weekly_next_move, lp.locale, lp.suppressed
    into pref
    from public.lifecycle_preferences lp
   where lp.profile_id = p_recipient_profile_id
     and lp.account_id = p_account_id
   for update;
  if not found then
    return jsonb_build_object('status', 'preference_missing');
  end if;

  if not exists (
    select 1 from public.profiles p
     where p.id = p_recipient_profile_id
       and p.account_id = p_account_id
       and p.deactivated_at is null
  ) then
    return jsonb_build_object('status', 'recipient_inactive');
  end if;
  if not pref.in_app_enabled or not pref.weekly_next_move then
    return jsonb_build_object('status', 'touchpoint_disabled');
  end if;
  if pref.locale is null or pref.locale not in ('en', 'zh-HK') then
    return jsonb_build_object('status', 'locale_unsupported');
  end if;
  if pref.suppressed then
    return jsonb_build_object('status', 'suppressed');
  end if;
  if not exists (
    select 1 from public.clients c
     where c.id = p_client_id
       and c.account_id = p_account_id
       and c.status = 'active'
  ) then
    return jsonb_build_object('status', 'client_unavailable');
  end if;

  if p_action_kind is null or p_action_kind not in (
    'resume_questions', 'confirm_prompts', 'review_run',
    'review_results', 'review_opportunity', 'review_work'
  ) then
    return jsonb_build_object('status', 'invalid_action');
  end if;
  v_prefix := '/' || pref.locale || '/dashboard';
  if p_action_href is null
     or char_length(p_action_href) not between 1 and 2048
     or p_action_href !~ '^/[a-z0-9._~/?&=#-]+$'
     or p_action_href ~ '\.\.'
     or position('//' in p_action_href) > 0
     or not (
       p_action_href = v_prefix
       or left(p_action_href, char_length(v_prefix) + 1) = v_prefix || '/'
       or p_action_href = '/' || pref.locale || '/onboarding'
     ) then
    return jsonb_build_object('status', 'invalid_action');
  end if;

  v_period := to_char((p_now at time zone 'UTC')::date, 'IYYY-"W"IW');
  v_scope := 'weekly_next_move:' || p_account_id::text || ':' || p_recipient_profile_id::text
    || ':user_iso_week:' || v_period;
  v_dedupe := 'weekly_next_move:' || p_account_id::text || ':' || p_recipient_profile_id::text
    || ':-:home:' || v_period || ':1';

  select to_jsonb(r) into v_row
    from public.lifecycle_reminders r
   where r.account_id = p_account_id and r.scope_key = v_scope
   order by r.reserved_at, r.id
   limit 1;
  if v_row is not null then
    return jsonb_build_object('status', 'already_reserved', 'reminder', v_row);
  end if;

  insert into public.lifecycle_reminders (
    account_id, recipient_profile_id, client_id, touchpoint, channel, state, reason,
    resource_id, period_key, occurrence, scope_key, dedupe_key, action_kind, action_href,
    reserved_at, expires_at, updated_at
  ) values (
    p_account_id, p_recipient_profile_id, p_client_id, 'weekly_next_move', 'in_app',
    'reserved', 'home_next_move', 'home', v_period, 1, v_scope, v_dedupe,
    p_action_kind, p_action_href, p_now, p_now + interval '24 hours', p_now
  )
  returning to_jsonb(lifecycle_reminders.*) into v_row;

  return jsonb_build_object('status', 'reserved', 'reminder', v_row);
end;
$$;

alter table public.lifecycle_preferences enable row level security;
alter table public.lifecycle_reminders enable row level security;

revoke all on public.lifecycle_preferences, public.lifecycle_reminders from public;
revoke all on function public.lifecycle_reserve_weekly_in_app(uuid, uuid, uuid, text, text, timestamptz) from public;

do $acl$
begin
  if to_regrole('anon') is not null then
    execute 'revoke all on public.lifecycle_preferences, public.lifecycle_reminders from anon';
    execute 'revoke execute on function public.lifecycle_reserve_weekly_in_app(uuid, uuid, uuid, text, text, timestamptz) from anon';
  end if;
  if to_regrole('authenticated') is not null then
    execute 'revoke all on public.lifecycle_preferences, public.lifecycle_reminders from authenticated';
    execute 'revoke execute on function public.lifecycle_reserve_weekly_in_app(uuid, uuid, uuid, text, text, timestamptz) from authenticated';
  end if;
  if to_regrole('service_role') is not null then
    execute 'revoke all on public.lifecycle_preferences, public.lifecycle_reminders from service_role';
    execute 'revoke execute on function public.lifecycle_reserve_weekly_in_app(uuid, uuid, uuid, text, text, timestamptz) from service_role';
  end if;
  if to_regrole('aeo_app') is not null then
    execute 'revoke all on public.lifecycle_preferences, public.lifecycle_reminders from aeo_app';
    execute 'grant select, insert, update on public.lifecycle_preferences, public.lifecycle_reminders to aeo_app';
    execute 'grant execute on function public.lifecycle_reserve_weekly_in_app(uuid, uuid, uuid, text, text, timestamptz) to aeo_app';
  end if;
end
$acl$;
