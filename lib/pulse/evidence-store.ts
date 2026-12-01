import 'server-only'
import type { db } from '@/lib/db'
import { isoDate } from '@/lib/iso-date'
import { projectObservedSummary } from './observed-summary'
import { attachManifestCoverage } from './runs/read-coverage'
import { weeklyEvidence, type AlertWeek } from './weekly-visibility'

/**
 * The two most recent weeks of visibility evidence for a set of owned brands.
 *
 * Reads the same rows the answer log and the monthly report read, with the same
 * canonical-over-legacy deduplication, so an alert cannot disagree with the
 * observation it links to. One statement collects the weeks, the metric counts
 * and the weekly question sample; `attachManifestCoverage` then adds the frozen
 * manifest's expected/settled counts, and `projectObservedSummary` applies the
 * completeness rules.
 *
 * Bounded on purpose: at most two weeks per brand, and every relation is
 * filtered through the account's own client ids.
 */
export async function readWeeklyEvidence(
  sql: ReturnType<typeof db>,
  accountId: string,
  clientIds: readonly string[],
): Promise<Map<string, AlertWeek[]>> {
  const byClient = new Map<string, AlertWeek[]>()
  if (!clientIds.length) return byClient

  const rows = await sql`
    with owned as (
      select c.id from clients c
      where c.account_id = ${accountId} and c.id = any(${[...clientIds]}::uuid[])
    ), week_keys as (
      select s.client_id, s.scan_week
      from public.pulse_weekly_summary s join owned o on o.id = s.client_id
      where s.platform is null
      union
      select r.client_id, r.scan_week
      from public.pulse_runs r join owned o on o.id = r.client_id
      where r.account_id = ${accountId} and r.purpose = 'canonical'
    ), recent as (
      select client_id, scan_week from (
        select client_id, scan_week,
          row_number() over (partition by client_id order by scan_week desc) as rank
        from week_keys
      ) ranked where rank <= 2
    ), metrics as (
      select m.client_id, m.scan_week, m.platform, m.question, m.prompt_id, m.raw_answer,
        m.collection_outcome, m.classification_status, m.brand_mentioned, m.created_at, m.id,
        i.prompt_snapshot_id, i.snapshot,
        -- 110/111: one row per question and platform. A canonical row outranks a
        -- legacy row for the same question so a migrated brand counts it once.
        row_number() over (
          partition by m.client_id, m.scan_week, m.platform,
            coalesce(i.prompt_snapshot_id::text, m.prompt_id::text, 'question:' || m.question)
          order by (i.id is not null) desc, m.created_at desc nulls last, m.id desc
        ) as evidence_rank
      from public.pulse_metrics m
      join recent k on k.client_id = m.client_id and k.scan_week = m.scan_week
      join owned o on o.id = m.client_id
      left join public.pulse_run_items i
        on i.id = m.run_item_id and i.client_id = m.client_id and i.account_id = ${accountId}
      left join public.pulse_runs r
        on r.id = i.run_id and r.account_id = ${accountId} and r.client_id = m.client_id
      where m.run_item_id is null or r.purpose = 'canonical'
    ), observations as (
      select client_id, scan_week,
        count(*)::int as observed_queries,
        count(*) filter (where raw_answer ~ '[^[:space:]]')::int as collected_queries,
        count(*) filter (where collection_outcome = 'declined')::int as declined_queries,
        count(*) filter (where classification_status = 'classified' and brand_mentioned and raw_answer ~ '[^[:space:]]')::int as observed_brand_mentions,
        count(*) filter (where classification_status = 'classified' and brand_mentioned is not null and raw_answer ~ '[^[:space:]]')::int as successful_queries,
        count(distinct platform) filter (where classification_status = 'classified' and brand_mentioned is not null and raw_answer ~ '[^[:space:]]')::int as successful_platform_count,
        -- Identity of the answered sample: question, platform and the frozen
        -- collection context. Two weeks with different fingerprints are not a
        -- like-for-like comparison even when both are complete.
        md5(string_agg(
          coalesce(prompt_snapshot_id::text, prompt_id::text, 'q:' || lower(btrim(question)))
            || '|' || platform
            || '|' || coalesce(snapshot->>'market', '')
            || '|' || coalesce(snapshot->>'language', ''),
          ',' order by coalesce(prompt_snapshot_id::text, prompt_id::text, 'q:' || lower(btrim(question))), platform
        )) as sample,
        count(*)::int as sample_size
      from metrics where evidence_rank = 1
      group by client_id, scan_week
    ), aio as (
      -- The platform boundary from canonical-preference rows only: a retest or a
      -- foreign scope must not move the week a brand's platform set changed.
      select g.client_id, min(g.scan_week) as aio_first_week
      from public.pulse_metrics g
      join owned o on o.id = g.client_id
      left join public.pulse_run_items gi
        on gi.id = g.run_item_id and gi.client_id = g.client_id and gi.account_id = ${accountId}
      left join public.pulse_runs gr
        on gr.id = gi.run_id and gr.account_id = ${accountId} and gr.client_id = g.client_id
      where g.platform = 'google-aio' and (g.run_item_id is null or gr.purpose = 'canonical')
      group by g.client_id
    )
    select k.client_id, k.scan_week, null::text as platform, s.sov_score, s.total_queries, s.brand_mentions,
      o.observed_queries, o.collected_queries, o.declined_queries, o.observed_brand_mentions,
      o.successful_queries, o.successful_platform_count, o.sample, o.sample_size,
      a.aio_first_week
    from recent k
    left join public.pulse_weekly_summary s
      on s.client_id = k.client_id and s.scan_week = k.scan_week and s.platform is null
    left join observations o on o.client_id = k.client_id and o.scan_week = k.scan_week
    left join aio a on a.client_id = k.client_id
    order by k.client_id, k.scan_week desc
  ` as Record<string, unknown>[]

  // Overlay the frozen run ledger. This is the only source of an expected count,
  // so a legacy-only week keeps `expected: null` rather than inventing one.
  const covered = await attachManifestCoverage(sql, accountId, [...clientIds], rows)
  for (const row of covered) {
    if (row.platform !== null && row.platform !== undefined) continue
    const client = typeof row.client_id === 'string' ? row.client_id : ''
    const week = isoDate(row.scan_week as string | Date | null, '')
    if (!client || !/^\d{4}-\d{2}-\d{2}$/.test(week)) continue
    const summary = projectObservedSummary([row])
    const evidence = weeklyEvidence(summary, {
      sample: typeof row.sample === 'string' && row.sample !== '' ? row.sample : null,
      size: Number(row.sample_size ?? 0),
    })
    const aioFirstWeek = row.aio_first_week == null ? null : isoDate(row.aio_first_week as string | Date, '')
    const list = byClient.get(client) ?? []
    if (list.some(existing => existing.week === week)) continue
    list.push({
      week,
      score: row.sov_score == null ? null : Number(row.sov_score),
      evidence,
      aioFirstWeek: aioFirstWeek && /^\d{4}-\d{2}-\d{2}$/.test(aioFirstWeek) ? aioFirstWeek : null,
    })
    byClient.set(client, list)
  }
  for (const [client, list] of byClient) {
    byClient.set(client, list.sort((a, b) => b.week.localeCompare(a.week)).slice(0, 2))
  }
  return byClient
}

/** The same evidence for one owned brand, for the server-rendered monitor panel. */
export async function readOwnedWeeklyEvidence(
  sql: ReturnType<typeof db>,
  accountId: string,
  clientId: string,
): Promise<AlertWeek[]> {
  return (await readWeeklyEvidence(sql, accountId, [clientId])).get(clientId) ?? []
}
