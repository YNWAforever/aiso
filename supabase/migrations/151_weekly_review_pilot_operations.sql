-- Operational events contain only a local owner and action. No message, evidence file or release decision.
create table public.weekly_review_pilot_operations (
  account_id uuid not null,
  client_id uuid not null,
  grant_revision integer not null,
  history_version integer not null,
  version integer not null check(version>0),
  kind text not null check(kind in ('take','release','renew')),
  actor_id uuid not null,
  actor_role_revision integer not null check(actor_role_revision>0),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(account_id,client_id,grant_revision,history_version,version),
  foreign key(account_id,client_id,grant_revision,history_version)
    references public.weekly_review_pilot_history(account_id,client_id,grant_revision,version)
    on delete cascade,
  foreign key(actor_id,account_id) references public.profiles(id,account_id)
);

alter table public.weekly_review_pilot_history
  add column renewed_from integer check(renewed_from is null or renewed_from<version),
  add constraint weekly_pilot_renewal_parent foreign key(account_id,client_id,grant_revision,renewed_from)
    references public.weekly_review_pilot_history(account_id,client_id,grant_revision,version)
    on delete cascade;

-- One definition of a current assignment for reminders, reviewer load and writes under the account lock.
create function public.weekly_pilot_queue(p_account uuid,p_actor uuid,p_contract text)
returns table(client_id uuid, name text, revision integer, version integer, deadline timestamptz,
  task text, urgency text, issues integer, carried boolean, assigned uuid, mine boolean,
  operation_version integer, escalation text, renewing boolean,
  can_take boolean, can_release boolean, can_renew boolean)
language sql stable set search_path=public as $$
    with latest as (
      select g.account_id,g.client_id,g.revision,c.brand_name::text as name,p.version,p.actor_id,
        p.diagnostic_id,p.decision_version,p.validation_version,p.pair_check is not null as bound,
        least(g.expires_at,p.review_until,diag.checked_at+interval '24 hours') as deadline,
        diag.contract_version=p_contract and diag.status='ready'
          and enterprise_active_member_role(g.account_id,p.actor_id)='manager'
          and enterprise_active_member_role(g.account_id,v.actor_id)='manager'
          and v.decision='accept' and valid.passed
          and diag.id=(select d.id from weekly_review_diagnostics d where d.account_id=g.account_id
            and d.client_id=g.client_id and d.grant_revision=g.revision order by d.checked_at desc,d.id desc limit 1)
          and v.run_version=(select max(run.version) from weekly_review_sandbox_runs run where run.account_id=g.account_id
            and run.client_id=g.client_id and run.grant_revision=g.revision and run.diagnostic_id=diag.id)
          and v.version=(select max(dec.version) from weekly_review_sandbox_decisions dec where dec.account_id=g.account_id
            and dec.client_id=g.client_id and dec.grant_revision=g.revision and dec.diagnostic_id=diag.id)
          and valid.version=(select max(z.version) from weekly_review_sandbox_validations z where z.account_id=g.account_id
            and z.client_id=g.client_id and z.grant_revision=g.revision and z.diagnostic_id=diag.id
            and z.decision_version=v.version) as fresh
      from weekly_review_grants g join clients c on c.account_id=g.account_id and c.id=g.client_id
      cross join lateral (
        select version,actor_id,diagnostic_id,decision_version,validation_version,pair_check,review_until
        from weekly_review_pilot_history h where h.account_id=g.account_id and h.client_id=g.client_id
          and h.grant_revision=g.revision order by version desc limit 1
      ) p
      join weekly_review_diagnostics diag on diag.account_id=g.account_id and diag.client_id=g.client_id
        and diag.grant_revision=g.revision and diag.id=p.diagnostic_id
      join weekly_review_sandbox_decisions v on v.account_id=g.account_id and v.client_id=g.client_id
        and v.grant_revision=g.revision and v.diagnostic_id=diag.id and v.version=p.decision_version
      join weekly_review_sandbox_validations valid on valid.account_id=g.account_id and valid.client_id=g.client_id
        and valid.grant_revision=g.revision and valid.diagnostic_id=diag.id and valid.decision_version=v.version
        and valid.version=p.validation_version
      where g.account_id=p_account and weekly_manager_allowed(g.account_id,g.client_id,p_actor,g.revision)
    ), work as (
      select l.*,t.reviewer_id as assigned,r.history_version as reviewed,coalesce(r.issues,0) as issues,
        coalesce(r.issues>0 and (l.fresh is not true or r.carried),false) as carried,
        case when l.deadline<=statement_timestamp() then 'expired'
          when l.deadline<=statement_timestamp()+interval '4 hours' then 'soon' else 'later' end as urgency,
        case when l.fresh is not true or not l.bound or l.deadline<=statement_timestamp() then 'renew'
          when r.history_version=l.version and r.active is not true then 'renew'
          when r.history_version=l.version then case when r.issues>0 then 'correct' else 'watch' end
          when t.reviewer_id is null then 'assign'
          when t.active is not true then 'reassign'
          when r.issues>0 then 'recheck' else 'review' end as task
      from latest l
      left join lateral (
        select s.reviewer_id,er.revision=s.reviewer_role_revision
          and enterprise_active_member_role(s.account_id,s.reviewer_id)='manager' as active
        from weekly_review_pilot_assignments s left join enterprise_roles er
          on er.account_id=s.account_id and er.profile_id=s.reviewer_id
        where s.account_id=l.account_id and s.client_id=l.client_id and s.grant_revision=l.revision
          and s.history_version=l.version order by s.version desc limit 1
      ) t on true
      left join lateral (
        select q.history_version,cardinality(array_remove(q.findings,'clear')) as issues,
          (h.diagnostic_id,h.decision_version,h.validation_version)<>
            (l.diagnostic_id,l.decision_version,l.validation_version) as carried,
          a.revision=q.author_role_revision and b.revision=q.reviewer_role_revision
            and enterprise_active_member_role(q.account_id,q.reviewer_id)='manager' as active
        from weekly_review_pilot_reviews q join weekly_review_pilot_history h
          on h.account_id=q.account_id and h.client_id=q.client_id and h.grant_revision=q.grant_revision and h.version=q.history_version
        left join enterprise_roles a on a.account_id=q.account_id and a.profile_id=q.author_id
        left join enterprise_roles b on b.account_id=q.account_id and b.profile_id=q.reviewer_id
        where q.account_id=l.account_id and q.client_id=l.client_id and q.grant_revision=l.revision
        order by q.history_version desc limit 1
      ) r on true
    ), ownership as (
      select w.*,coalesce(op.version,0) as operation_version,coalesce(op.kind='renew',false) as renewing,
        case when op.kind<>'release' and er.revision=op.actor_role_revision
          and enterprise_active_member_role(w.account_id,op.actor_id)='manager' then op.actor_id end as owner_id
      from work w left join lateral (
        select o.version,o.kind,o.actor_id,o.actor_role_revision from weekly_review_pilot_operations o
        where o.account_id=w.account_id and o.client_id=w.client_id and o.grant_revision=w.revision
          and o.history_version=w.version order by o.version desc limit 1
      ) op on true
      left join enterprise_roles er on er.account_id=w.account_id and er.profile_id=op.actor_id
    )
    select o.client_id,o.name,o.revision,o.version,o.deadline,
      case when o.renewing then 'renew' else o.task end,o.urgency,o.issues,o.carried,
      case when not o.renewing and o.task in ('review','recheck') then o.assigned end,
      coalesce(o.owner_id,case when o.task in ('review','recheck') and not o.renewing then o.assigned else o.actor_id end)=p_actor,
      o.operation_version,
      case when o.urgency<>'expired' then 'none' when o.owner_id is null then 'unowned' else 'owned' end,
      o.renewing,
      o.urgency='expired' and o.owner_id is null and not o.renewing,
      o.urgency='expired' and coalesce(o.owner_id=p_actor,false) and not o.renewing,
      case when o.renewing then o.owner_id is null
        when o.urgency='expired' then coalesce(o.owner_id=p_actor,false)
        else (o.urgency='soon' or o.task='renew') and (o.actor_id=p_actor
          or enterprise_active_member_role(o.account_id,o.actor_id) is distinct from 'manager') end
    from ownership o
$$;

revoke all on public.weekly_review_pilot_operations from public;
revoke execute on function public.weekly_pilot_queue(uuid,uuid,text) from public;
do $$ begin
  if to_regrole('aeo_app') is not null then
    revoke all on public.weekly_review_pilot_operations from aeo_app;
    grant select,insert on public.weekly_review_pilot_operations to aeo_app;
    grant execute on function public.weekly_pilot_queue(uuid,uuid,text) to aeo_app;
  end if;
end $$;
