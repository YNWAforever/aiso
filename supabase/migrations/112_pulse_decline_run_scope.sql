-- A canonical run and each explicit retest own their own observation. The
-- existing pulse_metrics_run_item index enforces one projection per ledger item.
create unique index pulse_metrics_legacy_declined_once
  on public.pulse_metrics (client_id, prompt_id, platform, scan_week)
  where run_item_id is null and collection_outcome = 'declined';
drop index public.pulse_metrics_declined_once;

-- Restore the terminal receipt, including for items whose projection was
-- suppressed by 111. Do not infer an absence from a blank historical answer.
update public.pulse_run_items i set accepted_attempt_id = a.id
from public.pulse_item_attempts a
where i.status = 'absent' and i.accepted_attempt_id is null
  and a.item_id = i.id and a.account_id = i.account_id and a.client_id = i.client_id
  and a.attempt_number = i.attempt_count and a.fence = i.fence
  and a.accepted and a.collection_status = 'absent' and a.finished_at is not null;

insert into public.pulse_metrics
  (client_id, prompt_id, platform, question, raw_answer, scan_week, run_item_id,
   collection_outcome, created_at, collected_at)
select i.client_id, p.id, i.platform, i.snapshot->>'question', null, r.scan_week,
       i.id, 'declined', a.finished_at, a.finished_at
from public.pulse_run_items i
join public.pulse_runs r on r.id = i.run_id and r.client_id = i.client_id and r.account_id = i.account_id
join public.pulse_item_attempts a on a.id = i.accepted_attempt_id and a.item_id = i.id
  and a.client_id = i.client_id and a.account_id = i.account_id
left join public.prompt_bank p on p.id = i.prompt_snapshot_id and p.client_id = i.client_id
where i.status = 'absent' and a.accepted and a.collection_status = 'absent'
  and a.attempt_number = i.attempt_count and a.fence = i.fence
  and a.finished_at is not null and not exists (
    select 1 from public.pulse_metrics m where m.run_item_id = i.id
  )
on conflict (run_item_id) where run_item_id is not null do nothing;
