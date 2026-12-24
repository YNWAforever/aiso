alter table public.lifecycle_reminders
  drop constraint lifecycle_reminders_action_href_check,
  add constraint lifecycle_reminders_action_href_check check (
    char_length(action_href) between 1 and 2048
    and action_href collate "C" ~ (
      '^/(en|zh-HK)/dashboard/' || client_id::text
      || '/(actions|monitor|sources|observations|opportunities|prompts)(/[a-zA-Z0-9_-]+)*'
      || '(\?[a-zA-Z]+=[a-zA-Z0-9_~-]+(&[a-zA-Z]+=[a-zA-Z0-9_~-]+)*)?'
      || '(#[a-zA-Z][a-zA-Z0-9_-]{0,63})?$'
    )
    and action_href collate "C" !~ (
      '[?&](?!(view|layer|status|scanId|draft|source|version|run|week|runStatus'
      || '|promptId|observation|runCursor|platform|question|limit|cursor|result|mention)=)'
    )
  );

create or replace function public.lifecycle_reserve_weekly_in_app(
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
  v_period text;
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
  if p_action_href is null
     or char_length(p_action_href) not between 1 and 2048
     or p_action_href collate "C" !~ (
       '^/' || pref.locale || '/dashboard/' || p_client_id::text
       || '/(actions|monitor|sources|observations|opportunities|prompts)(/[a-zA-Z0-9_-]+)*'
       || '(\?[a-zA-Z]+=[a-zA-Z0-9_~-]+(&[a-zA-Z]+=[a-zA-Z0-9_~-]+)*)?'
       || '(#[a-zA-Z][a-zA-Z0-9_-]{0,63})?$'
     )
     or p_action_href collate "C" ~ (
       '[?&](?!(view|layer|status|scanId|draft|source|version|run|week|runStatus'
       || '|promptId|observation|runCursor|platform|question|limit|cursor|result|mention)=)'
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
