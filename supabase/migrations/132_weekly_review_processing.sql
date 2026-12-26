-- New state before the first (and only) dispatch. No existing job is re-queued.
alter table public.weekly_reviews
  drop constraint weekly_reviews_state_check,
  add constraint weekly_reviews_state_check check (state in
    ('queued','submitting','waiting','reading','draft','held','failed','budget','reconcile')),
  add constraint weekly_reviews_unsubmitted check
    (state <> 'queued' or (attempt=0 and reference is null and polls=0));
alter table public.weekly_review_events
  drop constraint weekly_review_events_transition_check,
  add constraint weekly_review_events_transition_check check (transition in
    ('grant','revoke','queued','submitting','waiting','reading','draft','held','failed','budget','reconcile','accept','return','dismiss'));
create index weekly_review_due on public.weekly_reviews (account_id, updated_at, id)
  where state in ('queued','submitting','waiting','reading');
create index weekly_review_timeline on public.weekly_review_events (account_id,client_id,job_id,created_at desc);

-- Private index into the accepted answer ledger at generation time. No answer text,
-- prompts or source URLs copied into the artifact, grant, audit or provider request.
create table public.weekly_review_samples (
  account_id uuid not null, client_id uuid not null, artifact_id uuid not null,
  content_hash text not null, ordinal integer not null check (ordinal between 1 and 500),
  observation_id uuid not null, present boolean, fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  primary key (account_id,client_id,artifact_id,ordinal),
  unique (account_id,client_id,artifact_id,observation_id),
  foreign key (artifact_id,account_id,client_id,content_hash)
    references public.enterprise_artifacts(id,account_id,client_id,content_hash) on delete cascade
);
revoke all on public.weekly_review_samples from public;
do $$ begin
  if exists(select 1 from pg_roles where rolname='aeo_app') then
    revoke all on public.weekly_review_samples from aeo_app;
    grant select,insert on public.weekly_review_samples to aeo_app;
  end if;
end $$;
