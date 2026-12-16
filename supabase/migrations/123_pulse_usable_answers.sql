-- Read-only, account-scoped evidence for the first-answer recovery surface.
-- Raw answers and run snapshots remain in their existing immutable tables.
-- Ranking is applied before usability filters so a newer superseded row cannot
-- revive an older verdict.

create view public.pulse_usable_answers with (security_invoker = true) as
with ranked as (
  select
    c.account_id,
    c.id as client_id,
    m.id as observation_id,
    case when m.run_item_id is null then null::uuid else r.id end as run_id,
    m.scan_week,
    m.platform,
    m.prompt_id,
    m.created_at as recorded_at,
    m.brand_mentioned,
    m.collection_outcome,
    m.classification_status,
    case when m.run_item_id is null then m.raw_answer else a.raw_answer end as effective_answer,
    case
      when m.run_item_id is null then true
      when i.status = 'succeeded' and i.accepted_attempt_id = a.id
        and a.item_id = i.id and a.client_id = c.id and a.account_id = c.account_id
        and a.accepted = true and a.collection_status = 'succeeded'
      then true else false
    end as ledger_ok,
    conflict.matched_name,
    row_number() over (
      partition by c.id, m.scan_week, m.platform,
        coalesce(i.prompt_snapshot_id::text, m.prompt_id::text, 'question:' || m.question)
      order by (i.id is not null) desc, m.created_at desc nulls last, m.id desc
    ) as evidence_rank
  from public.pulse_metrics m
  join public.clients c on c.id = m.client_id
  left join public.pulse_run_items i
    on i.id = m.run_item_id and i.client_id = c.id and i.account_id = c.account_id
  left join public.pulse_runs r
    on r.id = i.run_id and r.client_id = c.id and r.account_id = c.account_id
  left join public.pulse_item_attempts a
    on a.id = i.accepted_attempt_id and a.item_id = i.id
   and a.client_id = c.id and a.account_id = c.account_id
  left join public.pulse_mention_conflicts conflict
    on conflict.id = m.id and conflict.client_id = c.id and conflict.account_id = c.account_id
  where m.run_item_id is null or r.purpose = 'canonical'
)
select
  account_id, client_id, observation_id, run_id, scan_week, platform, prompt_id, recorded_at, brand_mentioned
from ranked
where evidence_rank = 1
  and recorded_at is not null and scan_week is not null
  and ledger_ok
  and collection_outcome = 'answered'
  and effective_answer ~ '[^[:space:]]'
  and classification_status = 'classified'
  and brand_mentioned is not null
  and matched_name is null;

revoke all on public.pulse_usable_answers from public;
do $$
begin
  if to_regrole('aeo_app') is not null then
    revoke all on public.pulse_usable_answers from aeo_app;
    grant select on public.pulse_usable_answers to aeo_app;
  end if;
end $$;
