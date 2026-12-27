-- Backup coverage is metadata on a specific assignment. It grants no review authority.
alter table public.weekly_review_pilot_assignments
  add column backup_id uuid,
  add column backup_role_revision integer,
  add constraint weekly_pilot_backup_role check (
    (backup_id is null and backup_role_revision is null) or
    (backup_id is not null and backup_role_revision is not null and backup_role_revision>0
      and reviewer_id is not null and backup_id<>reviewer_id and backup_id<>author_id)
  ),
  add constraint weekly_pilot_backup_profile foreign key(backup_id,account_id)
    references public.profiles(id,account_id);

-- Historical replacements predate the operation link. New saves bind to the latest renewal owner.
alter table public.weekly_review_pilot_history
  add column renewal_operation_version integer,
  add constraint weekly_pilot_renewal_event_check check(
    renewal_operation_version is null or (renewed_from is not null and renewal_operation_version>0)),
  add constraint weekly_pilot_renewal_event foreign key(account_id,client_id,grant_revision,renewed_from,renewal_operation_version)
    references public.weekly_review_pilot_operations(account_id,client_id,grant_revision,history_version,version)
    on delete cascade;
