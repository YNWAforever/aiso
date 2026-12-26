-- The native work item and its first source stay in 041/051. This private,
-- append-only ledger binds each step to one accepted version and its grant.
create table public.weekly_review_work_events (
  account_id uuid not null, client_id uuid not null, job_id uuid not null, work_item_id uuid not null,
  grant_revision integer not null check(grant_revision>0),
  decision_version integer not null check(decision_version>=2),
  actor_id uuid not null, kind text not null check(kind in ('created','started','completed','measured')),
  recorded_at timestamptz not null default clock_timestamp(),
  report_id uuid, report_hash text, facts jsonb,
  primary key(account_id,client_id,job_id,kind),
  unique(account_id,client_id,work_item_id,kind),
  foreign key(job_id,account_id,client_id) references public.weekly_reviews(id,account_id,client_id) on delete cascade,
  foreign key(account_id,client_id,work_item_id) references public.evidence_work_items(account_id,client_id,id),
  foreign key(actor_id,account_id) references public.profiles(id,account_id),
  foreign key(report_id,account_id,client_id,report_hash)
    references public.enterprise_artifacts(id,account_id,client_id,content_hash),
  check ((kind in ('created','measured')) = (facts is not null)
    and (facts is null)=(report_id is null) and (report_id is null)=(report_hash is null)),
  check (facts is null or (jsonb_typeof(facts)='object' and octet_length(facts::text)<=2048))
);
create index weekly_work_recent on public.weekly_review_work_events(account_id,client_id,recorded_at desc);

-- New work still requires weekly_review_allowed and its 72-hour release window.
-- Tracking already accepted work outlives that window, never its original grant.
create function public.weekly_work_allowed(p_account uuid,p_client uuid,p_actor uuid,p_job uuid,p_grant integer,p_version integer)
returns boolean language sql stable as $$
  select exists (
    select 1 from public.weekly_reviews j
    join public.weekly_review_grants g on g.account_id=j.account_id and g.client_id=j.client_id and g.revision=j.grant_revision
    join public.clients c on c.account_id=g.account_id and c.id=g.client_id and c.domain=g.domain and c.status='active'
    join public.enterprise_artifacts a on a.account_id=j.account_id and a.client_id=j.client_id and a.id=j.artifact_id
      and a.content_hash=j.content_hash and a.kind='executive_report' and a.payload->'client'->>'domain'=c.domain
    join public.enterprise_decisions d on d.account_id=a.account_id and d.client_id=a.client_id and d.artifact_id=a.id
      and d.content_hash=a.content_hash and d.decision='approved'
    join public.weekly_review_events e on e.account_id=j.account_id and e.client_id=j.client_id and e.job_id=j.id
      and e.grant_revision=g.revision and e.version=j.version and e.transition='accept' and e.actor_id=j.reviewer_id
    where j.account_id=p_account and j.client_id=p_client and j.id=p_job and j.state='draft'
      and j.version=p_version and j.grant_revision=p_grant and j.disposition='accept'
      and g.enabled and g.expires_at>clock_timestamp()
      and public.enterprise_active_member_role(j.account_id,g.owner_id)='manager'
      and public.enterprise_active_member_role(j.account_id,p_actor) is not null
      and public.weekly_review_approver(j.account_id,j.reviewer_id)
  )
$$;

-- Closing an editorial review is not a site deployment. Keep the 075 event
-- producer unchanged for every other work item and never enqueue a paid retest.
drop trigger visibility_work_completion on public.evidence_work_items;
create trigger visibility_work_completion after update of operation_status on public.evidence_work_items
  for each row when (new.source_kind <> 'agent-recommendation' or
    new.evidence_snapshot->>'kind' is distinct from 'weekly-review')
  execute function public.record_visibility_work_completion();

revoke all on public.weekly_review_work_events from public;
revoke execute on function public.weekly_work_allowed(uuid,uuid,uuid,uuid,integer,integer) from public;
do $$ begin
  if to_regrole('aeo_app') is not null then
    revoke all on public.weekly_review_work_events from aeo_app;
    grant select,insert on public.weekly_review_work_events to aeo_app;
    grant execute on function public.weekly_work_allowed(uuid,uuid,uuid,uuid,integer,integer) to aeo_app;
  end if;
end $$;
