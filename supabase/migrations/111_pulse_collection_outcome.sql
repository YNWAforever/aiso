-- A Google AI Overview that Google does not show is an observation, not an answer.
--
-- Before this, a declined overview wrote nothing at all: the weekly run had no
-- record that the question was asked, so coverage could not report "6 of 10
-- questions had an overview", the same question was re-billed on the next run, and
-- the ledger path looked permanently incomplete because its expected item count
-- included questions with no metric row.
--
-- The row stays in pulse_metrics so one table answers "what was observed this
-- week", but it carries no answer and a distinct outcome, so every score
-- (share of voice, mention rate, citations) explicitly excludes it instead of
-- counting it as "answered, brand not mentioned".

alter table public.pulse_metrics
  add column if not exists collection_outcome text not null default 'answered';

alter table public.pulse_metrics drop constraint if exists pulse_metrics_collection_outcome_check;
alter table public.pulse_metrics add constraint pulse_metrics_collection_outcome_check
  check (collection_outcome in ('answered','declined'));

-- One declined observation per question, platform and week. Without it a retried
-- chunk — or the legacy producer's per-prompt loop — would stack duplicates, and
-- `pulse_metrics` has no general unique key to absorb them.
create unique index if not exists pulse_metrics_declined_once
  on public.pulse_metrics (client_id, prompt_id, platform, scan_week)
  where collection_outcome = 'declined';
