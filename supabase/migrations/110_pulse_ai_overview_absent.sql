-- Google AI Overviews answer some queries and not others.
--
-- "Google showed no overview for this question" is a fact about the platform, not
-- a failure and not an answer. Recording it as a failure would look like our
-- outage and invite retries that Google will answer the same way; recording it as
-- a succeeded answer with no text would put "answered, brand not mentioned" into
-- share of voice, understating the brand on questions the platform never answered.
--
-- So it gets a terminal status of its own. `pulse_metrics` is written only for
-- accepted `succeeded` items, so an absent item produces no answer row and cannot
-- enter share of voice, while run coverage can still report how often the platform
-- had nothing to say.
--
-- Applied before the code that writes 'absent' reaches production: the schema gate
-- fails a build whose shipped migrations are not recorded.

alter table public.pulse_run_items drop constraint if exists pulse_run_items_status_check;
alter table public.pulse_run_items add constraint pulse_run_items_status_check
  check (status in ('queued','running','retry_wait','succeeded','failed','blocked','absent'));

alter table public.pulse_item_attempts drop constraint if exists pulse_item_attempts_collection_status_check;
alter table public.pulse_item_attempts add constraint pulse_item_attempts_collection_status_check
  check (collection_status in ('started','succeeded','failed','blocked','interrupted','absent'));
