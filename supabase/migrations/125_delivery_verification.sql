-- Bind live checks to a frozen version, including checks without a handoff job.
alter table public.site_edit_live_checks
  alter column job_id drop not null,
  add column client_id uuid,
  add column work_item_id uuid,
  add column version_id uuid,
  add column content_hash text;

update public.site_edit_live_checks as live_check
set client_id = job.client_id,
    work_item_id = job.work_item_id,
    version_id = job.version_id,
    content_hash = job.content_hash
from public.site_edit_jobs as job
where job.id = live_check.job_id and job.account_id = live_check.account_id;

alter table public.site_edit_live_checks
  alter column client_id set not null,
  alter column work_item_id set not null,
  alter column version_id set not null,
  alter column content_hash set not null,
  add constraint site_edit_live_checks_version_fk
    foreign key (account_id, client_id, work_item_id, version_id, content_hash)
    references public.work_item_versions (account_id, client_id, work_item_id, id, content_hash) on delete restrict,
  add constraint site_edit_live_checks_job_version_fk
    foreign key (job_id, account_id, version_id, content_hash)
    references public.site_edit_jobs (id, account_id, version_id, content_hash) on delete restrict,
  add constraint site_edit_live_checks_version_identity_key unique (id, account_id, version_id, content_hash);

create index site_edit_live_checks_version_idx
  on public.site_edit_live_checks
    (account_id, client_id, work_item_id, version_id, checked_at desc, recorded_at desc, id desc);

-- Keep deployed handoff writers compatible during a migration-first rollout.
-- The app already has SELECT on jobs, so the trigger needs no elevated privileges.
create function public.fill_site_edit_live_check_job_identity()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
begin
  if new.job_id is not null then
    select job.client_id, job.work_item_id, job.version_id, job.content_hash
    into new.client_id, new.work_item_id, new.version_id, new.content_hash
    from public.site_edit_jobs as job
    where job.id = new.job_id and job.account_id = new.account_id;

    if not found then
      raise foreign_key_violation using
        message = 'Live check job does not satisfy the account foreign key',
        constraint = 'site_edit_live_checks_job_id_account_id_fkey';
    end if;
  end if;

  return new;
end;
$$;

-- Only the migration owner needs EXECUTE to create the trigger.
revoke execute on function public.fill_site_edit_live_check_job_identity() from public;

do $acl$
begin
  if to_regrole('aeo_app') is not null then
    revoke execute on function public.fill_site_edit_live_check_job_identity() from aeo_app;
  end if;
end
$acl$;

create trigger site_edit_live_checks_fill_job_identity
  before insert on public.site_edit_live_checks
  for each row execute function public.fill_site_edit_live_check_job_identity();

alter table public.work_item_delivery_events
  enable row level security;

alter table public.work_item_delivery_events
  add column site_edit_live_check_id uuid,
  drop constraint delivery_provenance_check,
  add constraint delivery_provenance_check check (
    (provenance = 'self_reported' and num_nonnulls(site_edit_job_id, site_edit_live_check_id) = 0)
    or (provenance = 'verified_live' and kind = 'attest'
      and num_nonnulls(site_edit_job_id, site_edit_live_check_id) = 1)
  ),
  add constraint delivery_site_edit_live_check_fk
    foreign key (site_edit_live_check_id, account_id, version_id, content_hash)
    references public.site_edit_live_checks (id, account_id, version_id, content_hash) on delete restrict;

create unique index work_item_delivery_events_live_check_idx
  on public.work_item_delivery_events (site_edit_live_check_id)
  where site_edit_live_check_id is not null;
