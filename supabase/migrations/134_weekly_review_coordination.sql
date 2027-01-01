-- Preserve Sprint 3 events. Only creation, start and completion are singletons.
-- The old unique constraint's generated name is truncated by PostgreSQL.
alter table public.weekly_review_work_events
  drop constraint weekly_review_work_events_pkey,
  drop constraint weekly_review_work_events_account_id_client_id_work_item_id_key,
  drop constraint weekly_review_work_events_kind_check,
  add column id uuid default gen_random_uuid() primary key,
  add column work_revision integer check(work_revision>0),
  add column owner_id uuid,
  add column previous_owner_id uuid,
  add column due_at date,
  add column previous_due_at date,
  add column reason text check(reason in ('requested','overdue','unavailable')),
  add foreign key(owner_id,account_id) references public.profiles(id,account_id),
  add foreign key(previous_owner_id,account_id) references public.profiles(id,account_id),
  add constraint weekly_review_work_events_kind_check check(kind in
    ('created','started','completed','measured','assigned','escalated','acknowledged')),
  add constraint weekly_work_plan_check check(
    (kind not in ('assigned','escalated','acknowledged') or
      (work_revision is not null and owner_id is not null and due_at is not null))
    and ((kind in ('escalated','acknowledged'))=(reason is not null))
    and (kind<>'measured' or (facts->>'start' is not null and facts->>'start' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'))
  );

create unique index weekly_work_once on public.weekly_review_work_events(account_id,client_id,work_item_id,kind)
  where kind in ('created','started','completed');
create unique index weekly_job_once on public.weekly_review_work_events(account_id,client_id,job_id,kind)
  where kind in ('created','started','completed');
create unique index weekly_work_week on public.weekly_review_work_events(account_id,client_id,work_item_id,(facts->>'start'))
  where kind='measured';
create unique index weekly_job_week on public.weekly_review_work_events(account_id,client_id,job_id,(facts->>'start'))
  where kind='measured';
create unique index weekly_work_change on public.weekly_review_work_events(account_id,client_id,work_item_id,work_revision)
  where work_revision is not null;

-- A missed UTC deadline and an unavailable owner are visible immediately without a scheduled sender.
-- Acknowledgement applies only to the reason reviewed. A new assignment starts a new cycle.
create function public.weekly_work_attention(p_account uuid,p_client uuid,p_work uuid)
returns text language sql stable as $$
  select case
    when reason is not null and last_kind='acknowledged' and reason=last_reason then 'acknowledged'
    else reason end
  from (
    select case
      when coalesce(public.enterprise_active_member_role(w.account_id,w.owner_id),'') not in ('editor','manager') then 'unavailable'
      when w.due_at < (now() at time zone 'UTC')::date then 'overdue'
      when latest.kind in ('escalated','acknowledged') and latest.reason='requested' then 'requested'
    end reason, latest.kind last_kind, latest.reason last_reason
    from public.evidence_work_items w
    left join lateral (
      select e.kind,e.reason from public.weekly_review_work_events e where e.account_id=w.account_id
        and e.client_id=w.client_id and e.work_item_id=w.id and e.kind in ('assigned','escalated','acknowledged')
      order by e.work_revision desc limit 1
    ) latest on true
    where w.account_id=p_account and w.client_id=p_client and w.id=p_work
      and w.source_kind='agent-recommendation' and w.operation_status<>'done'
  ) flags
$$;
revoke execute on function public.weekly_work_attention(uuid,uuid,uuid) from public;
do $$ begin
  if to_regrole('aeo_app') is not null then
    grant execute on function public.weekly_work_attention(uuid,uuid,uuid) to aeo_app;
  end if;
end $$;
