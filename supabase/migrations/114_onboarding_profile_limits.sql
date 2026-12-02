-- A valid multilingual profile and its reviewed aliases can exceed 16 KiB.
-- Keep a bounded draft large enough for all fields accepted by onboarding.
alter table public.onboarding_progress
  drop constraint onboarding_progress_draft_check,
  add constraint onboarding_progress_draft_check check (pg_column_size(draft) <= 65536);

-- Mention tracking uses the same brand display name collected at onboarding.
alter table public.client_entities
  drop constraint client_entities_display_name_check,
  add constraint client_entities_display_name_check check (char_length(display_name) between 1 and 160);
