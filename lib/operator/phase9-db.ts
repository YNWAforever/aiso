import {
  PILOT_CLASSIFICATION_CEILING_MICROS,
  PILOT_COLLECTION_CEILING_MICROS,
  PILOT_MODEL,
  PILOT_PLATFORM,
  PILOT_QUESTION_MAX_CHARS,
  PILOT_QUESTIONS_PER_BRAND,
  type PilotWindow,
// @ts-expect-error -- the plain-node operator CLI imports this module directly
} from '../pulse/pilot/contract.ts'
import type { Phase9FrictionFacts, Phase9PilotFacts } from './phase9.ts'

export type Phase9Sql = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => Promise<Array<Record<string, unknown>>>

export type Phase9LoadedFacts = {
  facts: Phase9PilotFacts
  friction: Phase9FrictionFacts
}

function count(value: unknown, label: string): number {
  const parsed = typeof value === 'number' ? value : Number(String(value ?? '0'))
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(`Invalid phase9 fact: ${label}`)
  return parsed
}

/**
 * Read-only aggregate facts for the automatic evidence window. Every statement
 * is SELECT-only and account-scoped; no prompt, answer, email or provider
 * payload is selected. Friction aggregate failure is non-fatal to pilot facts.
 */
export async function loadPhase9Facts(sql: Phase9Sql, window: PilotWindow): Promise<Phase9LoadedFacts> {
  const ids = [...window.clientIds].map(id => id.toLowerCase())
  const startAt = window.startAt
  const endAt = new Date(window.endMs).toISOString()
  const closeoutDueAt = new Date(window.endMs + 24 * 60 * 60 * 1000).toISOString()

  const brandRows = await sql`
    select c.id::text as client_id,
      count(r.id) filter (where r.purpose = 'canonical' and r.status = 'completed'
        and r.created_at >= ${startAt}::timestamptz and r.created_at < ${endAt}::timestamptz)::int as completed_runs,
      count(r.id) filter (where r.purpose = 'canonical' and r.status = 'completed'
        and r.created_at >= ${startAt}::timestamptz and r.created_at < ${endAt}::timestamptz
        and exists (select 1 from pulse_weekly_summary s
          where s.client_id = r.client_id and s.scan_week = r.scan_week and s.platform is null))::int as summarized_runs
    from clients c
    left join pulse_runs r on r.client_id = c.id and r.account_id = c.account_id
    where c.id = any(${ids}::uuid[])
    group by c.id`
  const byId = new Map(brandRows.map(row => [String(row.client_id).toLowerCase(), row]))
  const brands = ids.map(clientId => {
    const row = byId.get(clientId)
    return {
      completedCanonicalRuns: count(row?.completed_runs, 'completed_runs'),
      summarizedCanonicalRuns: count(row?.summarized_runs, 'summarized_runs'),
    }
  })

  const [attemptRow] = await sql`
    select
      (select count(*)::int from pulse_item_attempts a
        where a.client_id = any(${ids}::uuid[]) and a.started_at >= ${startAt}::timestamptz and a.started_at < ${endAt}::timestamptz
          and a.account_id = (select c.account_id from clients c where c.id = a.client_id)) as collection_attempts,
      (select coalesce(sum(case when a.cost_usd is not null and a.cost_usd > 0
          then ceil(a.cost_usd * 1000000)::bigint else 0::bigint end), 0)::text
        from pulse_item_attempts a
        where a.client_id = any(${ids}::uuid[]) and a.started_at >= ${startAt}::timestamptz and a.started_at < ${endAt}::timestamptz
          and a.account_id = (select c.account_id from clients c where c.id = a.client_id)) as collection_known_micros,
      (select coalesce(sum(case when a.cost_usd is not null and a.cost_usd > 0
          then 0::bigint else ${PILOT_COLLECTION_CEILING_MICROS}::bigint end), 0)::text
        from pulse_item_attempts a
        where a.client_id = any(${ids}::uuid[]) and a.started_at >= ${startAt}::timestamptz and a.started_at < ${endAt}::timestamptz
          and a.account_id = (select c.account_id from clients c where c.id = a.client_id)) as collection_held_micros,
      (select count(*)::int from pulse_classification_attempts ca
        where ca.client_id = any(${ids}::uuid[]) and ca.started_at >= ${startAt}::timestamptz and ca.started_at < ${endAt}::timestamptz
          and ca.account_id = (select c.account_id from clients c where c.id = ca.client_id)) as classification_attempts,
      (select coalesce(sum(case
          when jsonb_typeof(ca.usage->'costUsd') = 'number'
            then case when (ca.usage->>'costUsd')::numeric > 0
              then ceil((ca.usage->>'costUsd')::numeric * 1000000)::bigint else 0::bigint end
          else 0::bigint end), 0)::text
        from pulse_classification_attempts ca
        where ca.client_id = any(${ids}::uuid[]) and ca.started_at >= ${startAt}::timestamptz and ca.started_at < ${endAt}::timestamptz
          and ca.account_id = (select c.account_id from clients c where c.id = ca.client_id)) as classification_known_micros,
      (select coalesce(sum(case
          when jsonb_typeof(ca.usage->'costUsd') = 'number' and (ca.usage->>'costUsd')::numeric > 0
            then 0::bigint else ${PILOT_CLASSIFICATION_CEILING_MICROS}::bigint end), 0)::text
        from pulse_classification_attempts ca
        where ca.client_id = any(${ids}::uuid[]) and ca.started_at >= ${startAt}::timestamptz and ca.started_at < ${endAt}::timestamptz
          and ca.account_id = (select c.account_id from clients c where c.id = ca.client_id)) as classification_held_micros`

  const [guardRow] = await sql`
    select
      ((select count(*)::int from pulse_item_attempts a
          where a.started_at >= ${startAt}::timestamptz and a.started_at < ${endAt}::timestamptz
            and not (a.client_id = any(${ids}::uuid[])))
        + (select count(*)::int from pulse_classification_attempts ca
          where ca.started_at >= ${startAt}::timestamptz and ca.started_at < ${endAt}::timestamptz
            and not (ca.client_id = any(${ids}::uuid[])))) as non_cohort_attempts,
      ((select count(*)::int from pulse_item_attempts a
          join pulse_run_items i on i.id = a.item_id and i.account_id = a.account_id and i.client_id = a.client_id
          join pulse_runs r on r.id = i.run_id and r.account_id = i.account_id and r.client_id = i.client_id
          where a.client_id = any(${ids}::uuid[]) and a.started_at >= ${startAt}::timestamptz and a.started_at < ${endAt}::timestamptz
            and r.purpose <> 'canonical')
        + (select count(*)::int from pulse_classification_attempts ca
          join pulse_run_items i on i.id = ca.item_id and i.account_id = ca.account_id and i.client_id = ca.client_id
          join pulse_runs r on r.id = i.run_id and r.account_id = i.account_id and r.client_id = i.client_id
          where ca.client_id = any(${ids}::uuid[]) and ca.started_at >= ${startAt}::timestamptz and ca.started_at < ${endAt}::timestamptz
            and r.purpose <> 'canonical')) as non_canonical_attempts,
      ((select count(*)::int from pulse_item_attempts a
          join pulse_run_items i on i.id = a.item_id and i.account_id = a.account_id and i.client_id = a.client_id
          where a.client_id = any(${ids}::uuid[]) and a.started_at >= ${startAt}::timestamptz and a.started_at < ${endAt}::timestamptz
            and (i.platform <> ${PILOT_PLATFORM} or i.model_id <> ${PILOT_MODEL}))
        + (select count(*)::int from pulse_classification_attempts ca
          join pulse_run_items i on i.id = ca.item_id and i.account_id = ca.account_id and i.client_id = ca.client_id
          where ca.client_id = any(${ids}::uuid[]) and ca.started_at >= ${startAt}::timestamptz and ca.started_at < ${endAt}::timestamptz
            and (i.platform <> ${PILOT_PLATFORM} or i.model_id <> ${PILOT_MODEL}))) as non_gemini_attempts,
      ((select count(*)::int from pulse_item_attempts a
          where a.client_id = any(${ids}::uuid[]) and a.started_at >= ${endAt}::timestamptz and a.started_at < ${closeoutDueAt}::timestamptz)
        + (select count(*)::int from pulse_classification_attempts ca
          where ca.client_id = any(${ids}::uuid[]) and ca.started_at >= ${endAt}::timestamptz and ca.started_at < ${closeoutDueAt}::timestamptz)) as post_window_attempts,
      (select count(*)::int from pulse_runs r
        where r.client_id = any(${ids}::uuid[]) and r.created_at >= ${startAt}::timestamptz and r.created_at < ${endAt}::timestamptz
          and r.account_id = (select c.account_id from clients c where c.id = r.client_id)
          and r.purpose <> 'canonical') as non_canonical_runs,
      (select count(*)::int from pulse_runs r
        where r.client_id = any(${ids}::uuid[]) and r.created_at >= ${startAt}::timestamptz and r.created_at < ${endAt}::timestamptz
          and r.account_id = (select c.account_id from clients c where c.id = r.client_id)
          and r.purpose = 'canonical'
          and (case when jsonb_typeof(r.manifest->'items') <> 'array' then true
            else jsonb_array_length(r.manifest->'items') not between 1 and ${PILOT_QUESTIONS_PER_BRAND}
              or exists (select 1 from jsonb_array_elements(r.manifest->'items') m
                where m->>'platform' <> ${PILOT_PLATFORM} or m->>'model' <> ${PILOT_MODEL}
                  or coalesce(char_length(btrim(m->>'question')), 0) = 0
                  or char_length(m->>'question') > ${PILOT_QUESTION_MAX_CHARS})
            end)) as manifest_violations`

  let friction: Phase9FrictionFacts
  try {
    const startDay = startAt.slice(0, 10)
    const endDay = new Date(window.endMs - 1).toISOString().slice(0, 10)
    const [frictionRow] = await sql`
      select coalesce(sum(hits), 0)::int as total_hits, count(*)::int as row_count
      from funnel_daily_aggregates
      where day between ${startDay}::date and ${endDay}::date`
    friction = {
      available: true,
      totalHits: count(frictionRow?.total_hits, 'total_hits'),
      rows: count(frictionRow?.row_count, 'row_count'),
      unavailableReason: null,
    }
  } catch {
    friction = { available: false, totalHits: null, rows: null, unavailableReason: 'query_failed' }
  }

  return {
    facts: {
      collectionAttempts: count(attemptRow?.collection_attempts, 'collection_attempts'),
      classificationAttempts: count(attemptRow?.classification_attempts, 'classification_attempts'),
      collectionKnownMicros: count(attemptRow?.collection_known_micros, 'collection_known_micros'),
      collectionHeldMicros: count(attemptRow?.collection_held_micros, 'collection_held_micros'),
      classificationKnownMicros: count(attemptRow?.classification_known_micros, 'classification_known_micros'),
      classificationHeldMicros: count(attemptRow?.classification_held_micros, 'classification_held_micros'),
      brands,
      nonCohortAttempts: count(guardRow?.non_cohort_attempts, 'non_cohort_attempts'),
      nonCanonicalAttempts: count(guardRow?.non_canonical_attempts, 'non_canonical_attempts'),
      nonGeminiAttempts: count(guardRow?.non_gemini_attempts, 'non_gemini_attempts'),
      postWindowAttempts: count(guardRow?.post_window_attempts, 'post_window_attempts'),
      nonCanonicalRuns: count(guardRow?.non_canonical_runs, 'non_canonical_runs'),
      manifestViolations: count(guardRow?.manifest_violations, 'manifest_violations'),
    },
    friction,
  }
}
