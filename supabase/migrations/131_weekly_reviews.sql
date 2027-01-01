-- One installation per owned brand. A revision never changes the duplicate key.
create table public.weekly_review_grants (
  account_id uuid not null, client_id uuid not null, owner_id uuid not null,
  revision integer not null check (revision > 0),
  capability text not null default 'weekly-review-v1' check (capability = 'weekly-review-v1'),
  domain text not null, pages text[] not null check (cardinality(pages) between 1 and 100),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  allowed_fields text[] not null check (allowed_fields = '{}'::text[] or
    allowed_fields = array['present','classified','unknown','included','available']),
  enabled boolean not null, expires_at timestamptz not null, updated_at timestamptz not null default now(),
  primary key (account_id, client_id),
  foreign key (client_id, account_id) references public.clients(id, account_id) on delete cascade,
  foreign key (owner_id, account_id) references public.profiles(id, account_id)
);

-- The job is also the single private review. Only a verified action can become a draft.
create table public.weekly_reviews (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null, client_id uuid not null, artifact_id uuid not null, content_hash text not null,
  workflow text not null default 'weekly-review-v1' check (workflow = 'weekly-review-v1'),
  grant_revision integer not null check (grant_revision > 0), requested_by uuid not null,
  state text not null check (state in ('submitting','waiting','reading','draft','held','failed','budget','reconcile')),
  attempt integer not null check (attempt in (0,1)),
  reference text check (char_length(reference) between 1 and 128),
  polls integer not null default 0 check (polls between 0 and 6),
  lease_token uuid, lease_until timestamptz, next_read timestamptz,
  action text check (action in ('CHECK_CLASSIFICATION','CHECK_SAMPLE','REVIEW_UNMENTIONED_ANSWERS','REVIEW_CITATION_EVIDENCE')),
  evidence text not null default 'visibility' check (evidence = 'visibility'),
  owner_role text not null default 'search_editor' check (owner_role = 'search_editor'),
  version integer not null default 1 check (version > 0),
  disposition text check (disposition in ('accept','return','dismiss')), reviewer_id uuid, reviewed_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (account_id, client_id, artifact_id, content_hash, workflow),
  unique (id, account_id, client_id),
  unique (account_id, client_id, reference),
  foreign key (account_id, client_id) references public.weekly_review_grants(account_id, client_id) on delete cascade,
  foreign key (artifact_id, account_id, client_id, content_hash)
    references public.enterprise_artifacts(id, account_id, client_id, content_hash) on delete cascade,
  foreign key (requested_by, account_id) references public.profiles(id, account_id),
  foreign key (reviewer_id, account_id) references public.profiles(id, account_id),
  check ((state = 'draft') = (action is not null)),
  check ((state in ('submitting','reading')) = (lease_token is not null) and (lease_token is null) = (lease_until is null)),
  check (state not in ('reading','waiting') or reference is not null),
  check ((disposition is null) = (reviewer_id is null) and (reviewer_id is null) = (reviewed_at is null)),
  check (disposition is null or state = 'draft')
);

-- Separate from enterprise_audit, whose events are visible in the general workspace.
create table public.weekly_review_events (
  id uuid primary key default gen_random_uuid(), account_id uuid not null, client_id uuid not null,
  job_id uuid, actor_id uuid not null, grant_revision integer not null,
  transition text not null check (transition in ('grant','revoke','submitting','waiting','reading','draft','held',
    'failed','budget','reconcile','accept','return','dismiss')),
  reason text not null check (reason ~ '^[a-z_]{1,40}$'), version integer,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (client_id, account_id) references public.clients(id, account_id) on delete cascade,
  foreign key (job_id, account_id, client_id) references public.weekly_reviews(id, account_id, client_id) on delete cascade,
  foreign key (actor_id, account_id) references public.profiles(id, account_id)
);
create unique index weekly_review_decisions on public.weekly_review_events(account_id, client_id, job_id, version)
  where version is not null;

create function public.weekly_review_approver(p_account uuid, p_actor uuid) returns boolean
language sql stable as $$
  select exists (
    select 1 from public.account_approver_state s join public.account_approver_events e
      on e.account_id=s.account_id and e.profile_id=s.profile_id and e.new_revision=s.revision
      and e.id=s.last_event_id and e.action='grant'
    where s.account_id=p_account and s.profile_id=p_actor and s.active is true
      and public.enterprise_active_member_role(p_account,p_actor) is not null
  )
$$;

-- Recheck the owner and exact release inside every mutation, after the enterprise account lock.
create function public.weekly_review_allowed(p_account uuid, p_client uuid, p_actor uuid, p_artifact uuid,
  p_hash text, p_revision integer) returns boolean language sql stable as $$
  select exists (
    select 1 from public.weekly_review_grants g
    join public.clients c on c.account_id=g.account_id and c.id=g.client_id and c.domain=g.domain and c.status='active'
    join public.enterprise_artifacts a on a.account_id=g.account_id and a.client_id=g.client_id
      and a.id=p_artifact and a.kind='executive_report' and a.content_hash=p_hash
    join public.enterprise_decisions d on d.account_id=a.account_id and d.client_id=a.client_id
      and d.artifact_id=a.id and d.content_hash=a.content_hash and d.decision='approved'
    where g.account_id=p_account and g.client_id=p_client and g.enabled and g.revision=p_revision
      and g.expires_at>clock_timestamp() and g.capability='weekly-review-v1'
      and public.enterprise_active_member_role(p_account,g.owner_id)='manager'
      and public.enterprise_active_member_role(p_account,p_actor) is not null
      and a.payload->'client'->>'domain'=c.domain and a.payload->>'version'='executive-report.v1'
      and (a.payload->>'generatedAt')::timestamptz between clock_timestamp()-interval '72 hours' and d.created_at
      and d.created_at<=clock_timestamp()
  )
$$;

revoke all on public.weekly_review_grants, public.weekly_reviews, public.weekly_review_events from public;
revoke execute on function public.weekly_review_approver(uuid,uuid),
  public.weekly_review_allowed(uuid,uuid,uuid,uuid,text,integer) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname='aeo_app') then
    revoke all on public.weekly_review_grants, public.weekly_reviews, public.weekly_review_events from aeo_app;
    grant select,insert,update on public.weekly_review_grants, public.weekly_reviews to aeo_app;
    grant select,insert on public.weekly_review_events to aeo_app;
    grant execute on function public.weekly_review_approver(uuid,uuid),
      public.weekly_review_allowed(uuid,uuid,uuid,uuid,text,integer) to aeo_app;
  end if;
end $$;
