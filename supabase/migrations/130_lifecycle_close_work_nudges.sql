-- 130: Phase 11.3 monthly-close and Work nudges.
--
-- Additive only: extends the existing reminder ledger vocabulary, generalises
-- reservation across all four in-app touchpoints and enforces shared cadence
-- caps/minimum intervals. No table, backfill, email path or scheduler is added.

alter table public.lifecycle_reminders
  drop constraint lifecycle_reminders_action_kind_check,
  add constraint lifecycle_reminders_action_kind_check check (action_kind in (
    'resume_questions', 'confirm_prompts', 'review_run',
    'review_results', 'review_opportunity', 'review_work',
    'open_monthly_close', 'review_submitted_work', 'open_work_delivery'
  )),
  drop constraint lifecycle_reminders_action_href_check,
  add constraint lifecycle_reminders_action_href_check check (
    char_length(action_href) between 1 and 2048
    and (
      (
        action_href collate "C" ~ (
          '^/(en|zh-HK)/dashboard/' || client_id::text
          || '/(actions|monitor|sources|observations|opportunities|prompts)(/[a-zA-Z0-9_-]+)*'
          || '(\?[a-zA-Z]+=[a-zA-Z0-9_~-]+(&[a-zA-Z]+=[a-zA-Z0-9_~-]+)*)?'
          || '(#[a-zA-Z][a-zA-Z0-9_-]{0,63})?$'
        )
        and action_href collate "C" !~ (
          '[?&](?!(view|layer|status|scanId|draft|source|version|run|week|runStatus'
          || '|promptId|observation|runCursor|platform|question|limit|cursor|result|mention|m)=)'
        )
      )
      or action_href collate "C" ~ (
        '^/(en|zh-HK)/dashboard/reports/monthly/' || client_id::text
        || '(\?m=[0-9]{4}-(0[1-9]|1[0-2])(&view=report)?)?'
        || '(#[a-zA-Z][a-zA-Z0-9_-]{0,63})?$'
      )
    )
  ),
  add constraint lifecycle_reminders_touchpoint_action_check check (
    (touchpoint <> 'monthly_close' or (
      action_kind = 'open_monthly_close'
      and resource_id = 'monthly_close'
      and action_href collate "C" ~ (
        '^/(en|zh-HK)/dashboard/reports/monthly/' || client_id::text
        || '\?m=' || period_key || '&view=report$'
      )
    ))
    and (touchpoint not in ('approval_nudge', 'delivery_nudge') or (
      resource_id collate "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and period_key ~ '^v[1-9][0-9]{0,8}$'
      and action_kind = case touchpoint
        when 'approval_nudge' then 'review_submitted_work'
        else 'open_work_delivery' end
      and action_href collate "C" ~ (
        '^/(en|zh-HK)/dashboard/' || client_id::text || '/actions/' || resource_id
        || case touchpoint
          when 'approval_nudge' then '\?view=review$'
          else '\?view=delivery$' end
      )
    ))
    and (touchpoint <> 'weekly_next_move' or action_kind in (
      'resume_questions', 'confirm_prompts', 'review_run',
      'review_results', 'review_opportunity', 'review_work'
    ))
  );

create or replace function public.lifecycle_reserve_in_app(
  p_account_id uuid,
  p_recipient_profile_id uuid,
  p_client_id uuid,
  p_touchpoint text,
  p_reason text,
  p_resource_id text,
  p_period_key text,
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
  v_scope text;
  v_dedupe text;
  v_row jsonb;
  v_occurrence int;
  v_max_occ int;
  v_interval_hours int;
  v_last_reserved timestamptz;
begin
  if p_now is null then
    return jsonb_build_object('status', 'invalid_now');
  end if;
  if p_touchpoint is null or p_touchpoint not in (
    'weekly_next_move', 'monthly_close', 'approval_nudge', 'delivery_nudge'
  ) then
    return jsonb_build_object('status', 'invalid_touchpoint');
  end if;

  select lp.in_app_enabled, lp.weekly_next_move, lp.monthly_close,
         lp.approval_nudge, lp.delivery_nudge, lp.locale, lp.suppressed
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

  if not pref.in_app_enabled or not (
    (p_touchpoint = 'weekly_next_move' and pref.weekly_next_move)
    or (p_touchpoint = 'monthly_close' and pref.monthly_close)
    or (p_touchpoint = 'approval_nudge' and pref.approval_nudge)
    or (p_touchpoint = 'delivery_nudge' and pref.delivery_nudge)
  ) then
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

  if p_touchpoint = 'weekly_next_move' then
    if p_period_key is distinct from to_char((p_now at time zone 'UTC')::date, 'IYYY-"W"IW')
       or p_resource_id is distinct from 'home'
       or p_reason is distinct from 'home_next_move'
       or p_action_kind is null or p_action_kind not in (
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
         || '|promptId|observation|runCursor|platform|question|limit|cursor|result|mention|m)=)'
       ) then
      return jsonb_build_object('status', 'invalid_action');
    end if;
    v_max_occ := 1;
    v_interval_hours := 0;
    v_occurrence := 1;
    v_scope := 'weekly_next_move:' || p_account_id::text || ':' || p_recipient_profile_id::text
      || ':user_iso_week:' || p_period_key;
    v_dedupe := 'weekly_next_move:' || p_account_id::text || ':' || p_recipient_profile_id::text
      || ':-:home:' || p_period_key || ':1';
  elsif p_touchpoint = 'monthly_close' then
    if p_period_key is distinct from to_char((p_now at time zone 'Asia/Hong_Kong')::date, 'YYYY-MM')
       or p_resource_id is distinct from 'monthly_close'
       or p_reason is null or p_reason not in (
         'monthly_close_not_started', 'monthly_close_draft',
         'monthly_close_changes_requested', 'monthly_close_approved_not_published'
       )
       or p_action_kind is distinct from 'open_monthly_close'
       or p_action_href is distinct from (
         '/' || pref.locale || '/dashboard/reports/monthly/' || p_client_id::text
         || '?m=' || p_period_key || '&view=report'
       ) then
      return jsonb_build_object('status', 'invalid_action');
    end if;
    v_max_occ := 4;
    v_interval_hours := 168;
    v_scope := 'monthly_close:' || p_account_id::text || ':' || p_client_id::text
      || ':brand_month:' || p_period_key;
  else
    if p_period_key is null or p_period_key !~ '^v[1-9][0-9]{0,8}$'
       or p_resource_id is null
       or p_resource_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      return jsonb_build_object('status', 'invalid_action');
    end if;
    if p_touchpoint = 'approval_nudge' then
      if p_reason is distinct from 'work_awaiting_review'
         or p_action_kind is distinct from 'review_submitted_work'
         or p_action_href is distinct from (
           '/' || pref.locale || '/dashboard/' || p_client_id::text || '/actions/'
           || p_resource_id || '?view=review'
         ) then
        return jsonb_build_object('status', 'invalid_action');
      end if;
    else
      if p_reason is distinct from 'work_approved_not_delivered'
         or p_action_kind is distinct from 'open_work_delivery'
         or p_action_href is distinct from (
           '/' || pref.locale || '/dashboard/' || p_client_id::text || '/actions/'
           || p_resource_id || '?view=delivery'
         ) then
        return jsonb_build_object('status', 'invalid_action');
      end if;
    end if;
    v_max_occ := 2;
    v_interval_hours := 48;
    v_scope := p_touchpoint || ':' || p_account_id::text || ':' || p_client_id::text
      || ':' || p_resource_id || ':work_version:' || p_period_key;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_scope, 0));

  if p_touchpoint = 'weekly_next_move' then
    select to_jsonb(r) into v_row
      from public.lifecycle_reminders r
     where r.account_id = p_account_id and r.scope_key = v_scope
     order by r.reserved_at, r.id
     limit 1;
    if v_row is not null then
      return jsonb_build_object('status', 'already_reserved', 'reminder', v_row);
    end if;
  else
    select to_jsonb(r) into v_row
      from public.lifecycle_reminders r
     where r.account_id = p_account_id and r.scope_key = v_scope
       and r.state in ('reserved', 'delivered')
     order by r.reserved_at, r.id
     limit 1;
    if v_row is not null then
      if (v_row->>'recipient_profile_id')::uuid = p_recipient_profile_id then
        return jsonb_build_object('status', 'already_reserved', 'reminder', v_row);
      end if;
      return jsonb_build_object('status', 'scope_busy');
    end if;

    select coalesce(max(r.occurrence), 0)::int, max(r.reserved_at)
      into v_occurrence, v_last_reserved
      from public.lifecycle_reminders r
     where r.account_id = p_account_id and r.scope_key = v_scope;
    if v_occurrence >= v_max_occ then
      return jsonb_build_object('status', 'cadence_exhausted');
    end if;
    if v_last_reserved is not null
       and p_now < v_last_reserved + make_interval(hours => v_interval_hours) then
      return jsonb_build_object('status', 'cadence_wait');
    end if;
    v_occurrence := v_occurrence + 1;
    v_dedupe := p_touchpoint || ':' || p_account_id::text || ':' || p_recipient_profile_id::text
      || ':' || p_client_id::text || ':' || p_resource_id || ':' || p_period_key
      || ':' || v_occurrence::text;
  end if;

  insert into public.lifecycle_reminders (
    account_id, recipient_profile_id, client_id, touchpoint, channel, state, reason,
    resource_id, period_key, occurrence, scope_key, dedupe_key, action_kind, action_href,
    reserved_at, expires_at, updated_at
  ) values (
    p_account_id, p_recipient_profile_id, p_client_id, p_touchpoint, 'in_app',
    'reserved', p_reason, p_resource_id, p_period_key, v_occurrence, v_scope, v_dedupe,
    p_action_kind, p_action_href, p_now, p_now + interval '24 hours', p_now
  )
  returning to_jsonb(lifecycle_reminders.*) into v_row;

  return jsonb_build_object('status', 'reserved', 'reminder', v_row);
end;
$$;

revoke all on function public.lifecycle_reserve_in_app(
  uuid, uuid, uuid, text, text, text, text, text, text, timestamptz
) from public;

do $acl$
begin
  if to_regrole('anon') is not null then
    execute 'revoke all on function public.lifecycle_reserve_in_app(uuid, uuid, uuid, text, text, text, text, text, text, timestamptz) from anon';
  end if;
  if to_regrole('authenticated') is not null then
    execute 'revoke all on function public.lifecycle_reserve_in_app(uuid, uuid, uuid, text, text, text, text, text, text, timestamptz) from authenticated';
  end if;
  if to_regrole('service_role') is not null then
    execute 'revoke all on function public.lifecycle_reserve_in_app(uuid, uuid, uuid, text, text, text, text, text, text, timestamptz) from service_role';
  end if;
  if to_regrole('aeo_app') is not null then
    execute 'grant execute on function public.lifecycle_reserve_in_app(uuid, uuid, uuid, text, text, text, text, text, text, timestamptz) to aeo_app';
  end if;
end
$acl$;
