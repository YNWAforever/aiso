-- Opt-in is scoped to a specific grant. A replacement starts with no policy.
create table public.weekly_review_policy_events (
  account_id uuid not null, client_id uuid not null, grant_revision integer not null check(grant_revision>0),
  version integer not null check(version>0), actor_id uuid not null,
  auto_measure boolean not null, reminder_days integer not null check(reminder_days in (1,2,3,7)),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(account_id,client_id,grant_revision,version),
  foreign key(account_id,client_id) references public.weekly_review_grants(account_id,client_id) on delete cascade,
  foreign key(actor_id,account_id) references public.profiles(id,account_id)
);

-- Only the latest policy is authoritative. Losing the enabling manager never revives an older opt-in.
create view public.weekly_review_policy with (security_invoker=true) as
  select distinct on (p.account_id,p.client_id) p.account_id,p.client_id,p.grant_revision,p.version,p.actor_id,
    (p.auto_measure and public.enterprise_active_member_role(p.account_id,p.actor_id) is not distinct from 'manager') as auto_measure,
    p.reminder_days,p.recorded_at
  from public.weekly_review_policy_events p join public.weekly_review_grants g
    on g.account_id=p.account_id and g.client_id=p.client_id and g.revision=p.grant_revision
  where g.enabled and g.expires_at>now()
  order by p.account_id,p.client_id,p.version desc;

alter table public.weekly_review_work_events
  add column automation_version integer,
  add constraint weekly_review_automation_event check(automation_version is null or kind='measured'),
  add foreign key (account_id,client_id,grant_revision,automation_version)
    references public.weekly_review_policy_events(account_id,client_id,grant_revision,version);

-- One retry checkpoint per work item. A new approved artifact bypasses the old delay.
create table public.weekly_review_outcome_holds (
  account_id uuid not null, client_id uuid not null, work_item_id uuid not null,
  report_id uuid not null, policy_version integer not null, grant_revision integer not null,
  retry_at timestamptz not null, primary key(account_id,client_id,work_item_id),
  foreign key(account_id,client_id,work_item_id) references public.evidence_work_items(account_id,client_id,id),
  foreign key(report_id,account_id,client_id) references public.enterprise_artifacts(id,account_id,client_id),
  foreign key(account_id,client_id,grant_revision,policy_version)
    references public.weekly_review_policy_events(account_id,client_id,grant_revision,version)
);

-- Retain a bounded set of diagnostic facts, never MCP inputs, receipts or response bodies.
create table public.weekly_review_diagnostics (
  id uuid primary key default gen_random_uuid(),account_id uuid not null, client_id uuid not null,
  actor_id uuid not null,grant_revision integer not null check(grant_revision>=0),
  checked_at timestamptz not null default clock_timestamp(),
  contract_version text not null check(char_length(contract_version) between 1 and 100),
  status text not null check(status in ('ready','protocol','catalogue','allowance','unavailable','receipt','proposal','guard')),
  passed integer not null check(passed between 0 and 4), guards integer not null check(guards between 0 and 3),
  foreign key(client_id,account_id) references public.clients(id,account_id) on delete cascade,
  foreign key(actor_id,account_id) references public.profiles(id,account_id)
);
create index weekly_review_diagnostics_recent on public.weekly_review_diagnostics(account_id,client_id,grant_revision,checked_at desc);

-- Both automated and interactive checks use this exact candidate definition.
create function public.weekly_next_report(p_account uuid,p_client uuid,p_actor uuid,p_work uuid,p_grant integer,p_decision integer)
returns table(id uuid,content_hash text) language sql stable as $$
    select a.id,a.content_hash from weekly_review_work_events e
    join weekly_reviews j on j.account_id=e.account_id and j.client_id=e.client_id and j.id=e.job_id
    join enterprise_artifacts base on base.account_id=j.account_id and base.client_id=j.client_id
      and base.id=j.artifact_id and base.content_hash=j.content_hash
    join search_console_bindings b on b.account_id=j.account_id and b.client_id=j.client_id
      and b.bound_at <= (base.payload->>'generatedAt')::timestamptz
    join enterprise_artifacts a on a.account_id=e.account_id and a.client_id=e.client_id
      and a.kind='executive_report' and a.id<>base.id
    where e.account_id=p_account::uuid and e.client_id=p_client::uuid and e.work_item_id=p_work::uuid
      and e.kind='completed' and e.decision_version=p_decision and e.grant_revision=p_grant
      and weekly_work_allowed(e.account_id,e.client_id,p_actor::uuid,j.id,e.grant_revision,e.decision_version)
      and weekly_review_allowed(a.account_id,a.client_id,p_actor::uuid,a.id,a.content_hash,e.grant_revision)
      and (a.payload->'window'->>'start')::date > (e.recorded_at at time zone 'UTC')::date
      and a.payload->'window'->>'start' > base.payload->'window'->>'end'
      and not exists(select 1 from weekly_review_work_events prior where prior.account_id=e.account_id
        and prior.client_id=e.client_id and prior.work_item_id=e.work_item_id and prior.kind='measured'
        and prior.facts->>'start'=a.payload->'window'->>'start')
      and (a.payload->'window'->>'end')::date - (a.payload->'window'->>'start')::date=6
      and not exists(select 1 from weekly_reviews prior where prior.account_id=a.account_id and prior.client_id=a.client_id
        and prior.artifact_id=a.id and prior.content_hash=a.content_hash and prior.grant_revision<>e.grant_revision)
    order by a.payload->'window'->>'start',a.created_at desc,a.id desc limit 1
$$;

-- Acknowledgement suppresses a continuing issue only for the configured interval.
create or replace function public.weekly_work_attention(p_account uuid,p_client uuid,p_work uuid)
returns text language sql stable as $$
  select case
    when reason is not null and last_kind='acknowledged' and reason=last_reason
      and last_action + reminder_days * interval '1 day' > now() then 'acknowledged'
    else reason end
  from (
    select case
      when coalesce(public.enterprise_active_member_role(w.account_id,w.owner_id),'') not in ('editor','manager') then 'unavailable'
      when w.due_at < (now() at time zone 'UTC')::date then 'overdue'
      when latest.kind in ('escalated','acknowledged') and latest.reason='requested' then 'requested'
    end reason, latest.kind last_kind, latest.reason last_reason,
      latest.recorded_at last_action,coalesce(config.reminder_days,2) reminder_days
    from public.evidence_work_items w
    left join lateral (
      select e.kind,e.reason,e.recorded_at from public.weekly_review_work_events e where e.account_id=w.account_id
        and e.client_id=w.client_id and e.work_item_id=w.id and e.kind in ('assigned','escalated','acknowledged')
      order by e.work_revision desc limit 1
    ) latest on true
    left join public.weekly_review_policy config on config.account_id=w.account_id and config.client_id=w.client_id
    where w.account_id=p_account and w.client_id=p_client and w.id=p_work
      and w.source_kind='agent-recommendation' and w.operation_status<>'done'
  ) flags
$$;

revoke all on public.weekly_review_policy_events,public.weekly_review_policy,public.weekly_review_diagnostics from public;
revoke all on public.weekly_review_outcome_holds from public;
revoke execute on function public.weekly_next_report(uuid,uuid,uuid,uuid,integer,integer) from public;
do $$ begin
  if to_regrole('aeo_app') is not null then
    revoke all on public.weekly_review_outcome_holds from aeo_app;
    grant select,insert,update on public.weekly_review_outcome_holds to aeo_app;
    revoke all on public.weekly_review_policy_events,public.weekly_review_policy,public.weekly_review_diagnostics from aeo_app;
    grant select,insert on public.weekly_review_policy_events,public.weekly_review_diagnostics to aeo_app;
    grant select on public.weekly_review_policy to aeo_app;
    grant execute on function public.weekly_next_report(uuid,uuid,uuid,uuid,integer,integer) to aeo_app;
  end if;
end $$;
