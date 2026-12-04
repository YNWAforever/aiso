import 'server-only'
import { db } from '@/lib/db'
import type { StudioWeek } from './overview'
import { areConsecutiveWeeks, pulseChange, type PulseComparison } from './weekly-view'
import { resolvePulseImprovement } from './improvement-starts'
import type { ImprovementScope } from './page-improvements'

/** Read both sides in one snapshot, scoped to two report dates and accepted canonical collections. */
export async function loadWeeklyPulseComparison(scope: ImprovementScope, current: StudioWeek, previous: StudioWeek): Promise<PulseComparison> {
  if (!areConsecutiveWeeks(current, previous)) return { status: 'unmatched' }
  const direction = Math.sign(pulseChange(current, previous)?.delta ?? 0)
  try {
    const [primary, second] = await db()`with observations as (
      select m.id, m.question, m.platform, m.scan_week, m.brand_mentioned, conflict.matched_name, a.finished_at,
        left(btrim(regexp_replace(a.raw_answer,'[[:space:]]+',' ','g')),141) as excerpt,
        jsonb_build_array(i.snapshot->>'market', i.snapshot->>'language', a.requested_model, a.actual_model,
          a.collector, a.collector_version, a.grounding, a.search_evidence->>'requested', a.search_evidence->>'execution',
          a.search_evidence->>'basis', i.snapshot->>'contextVersion', i.snapshot->'monitoring',
          i.snapshot->'aioContext', a.search_evidence->'aioContext') as context
      from clients c join pulse_metrics m on m.client_id=c.id
      left join pulse_mention_conflicts conflict on conflict.id=m.id and conflict.client_id=c.id and conflict.account_id=c.account_id
      join pulse_run_items i on i.id=m.run_item_id and i.account_id=c.account_id and i.client_id=c.id
      join pulse_runs r on r.id=i.run_id and r.account_id=c.account_id and r.client_id=c.id and r.purpose='canonical' and r.scan_week=m.scan_week
      join pulse_item_attempts a on a.id=i.accepted_attempt_id and a.item_id=i.id and a.account_id=c.account_id and a.client_id=c.id
      where c.account_id=${scope.accountId} and c.id=${scope.clientId}::uuid and m.scan_week in (${current.week}::date,${previous.week}::date)
        and a.accepted and a.collection_status='succeeded' and a.raw_answer ~ '[^[:space:]]' and m.raw_answer ~ '[^[:space:]]'
        and m.classification_status='classified' and m.brand_mentioned is not null and m.platform=i.platform and m.question=i.snapshot->>'question'
        and char_length(m.question) between 1 and 500 and m.question !~ '[[:cntrl:]]' and m.question ~ '[^[:space:]]'
        and char_length(m.platform) between 1 and 100 and m.platform ~ '[^[:space:]]'
        and nullif(btrim(i.snapshot->>'market'),'') is not null and nullif(btrim(i.snapshot->>'language'),'') is not null
        and nullif(btrim(a.requested_model),'') is not null and nullif(btrim(a.actual_model),'') is not null and a.grounding in ('web','native','none')
        and a.search_evidence->>'execution' in ('unknown','confirmed')
        and (m.platform <> 'google-aio' or coalesce(a.search_evidence->'aioContext',i.snapshot->'aioContext')->>'locationCode' is not null
          and coalesce(a.search_evidence->'aioContext',i.snapshot->'aioContext')->>'languageCode' is not null)
    ), ranked as (
      select distinct on (scan_week,question,platform,context) * from observations
      order by scan_week,question,platform,context,finished_at desc nulls last,id desc
    ), aligned as (
      select question,platform,c.id as current_id,c.brand_mentioned as current_mention,c.excerpt as current_excerpt,
        p.id as previous_id,p.brand_mentioned as previous_mention,p.excerpt as previous_excerpt,
        c.brand_mentioned::int-p.brand_mentioned::int as change
      from (select * from ranked where scan_week=${current.week}::date and matched_name is null) c
      full join (select * from ranked where scan_week=${previous.week}::date and matched_name is null) p using (question,platform,context)
    ), totals as (
      select count(change) as matched, count(*) filter (where previous_id is null) as current_only,
        count(*) filter (where current_id is null) as previous_only,
        count(*) filter (where change=1) as gained, count(*) filter (where change=-1) as lost,
        count(*) filter (where change=0) as unchanged from aligned
    ), examples as (
      select distinct on (change) * from aligned where change is not null
      order by change,question collate "C",platform collate "C",current_id,previous_id
    ) select examples.*, totals.* from totals left join examples on true
      order by (${direction}::int <> 0 and change=${direction}::int) desc, (change <> 0) desc,
        question collate "C",platform collate "C",current_id,previous_id limit 2`
    const coverage = { matched: Number(primary.matched), currentOnly: Number(primary.current_only), previousOnly: Number(primary.previous_only) }
    if (!primary.current_id) return { status: 'unmatched', coverage }
    const source = (id: unknown, week: string, mentioned: unknown, raw: unknown) => {
      const chars = Array.from(String(raw))
      return { id: String(id), week, mentioned: mentioned === true, excerpt: chars.length > 140 ? chars.slice(0, 139).join('') + '…' : chars.join('') }
    }
    const example = (row: typeof primary) => ({
      question: String(row.question), platform: String(row.platform),
      current: source(row.current_id, current.week, row.current_mention, row.current_excerpt),
      previous: source(row.previous_id, previous.week, row.previous_mention, row.previous_excerpt),
    })
    const first = example(primary)
    const movement = { gained: Number(primary.gained), lost: Number(primary.lost), unchanged: Number(primary.unchanged) }
    const opposite = movement.gained > 0 && movement.lost > 0 && second ? example(second) : undefined
    const examples = opposite ? [first, opposite] : [first]
    const options = await Promise.all(examples.map(async example => ({
      example, action: await resolvePulseImprovement(scope, example.current.id).catch(() => null),
    })))
    const selected = options.find(({ action }) => action?.kind === 'resume') ?? options.find(({ action, example }) =>
      action?.kind === 'start' && example.previous.mentioned && !example.current.mentioned)
    return {
      status: 'matched', ...first, movement, coverage, ...(opposite && { opposite }),
      ...(selected?.action && { improvement: selected.action.kind }),
      ...(selected && selected.example === opposite && { improvementTarget: 'opposite' }),
    }
  } catch { return { status: 'unavailable' } }
}
