import type { db } from '@/lib/db'
import { isFeatureEnabled } from '@/lib/flags'
import { MAX_PROMPTS } from '@/lib/pulse/limits'

type Sql = ReturnType<typeof db>

/**
 * Whether a Pulse answer was produced with web search (GEO parity Step 1).
 *
 *   native -- the model searches by itself (Perplexity Sonar)
 *   web    -- web search was requested for this call (OpenRouter `web` plugin)
 *   none   -- answered without search, from training data
 *
 * Recorded on every answer (migration 062) so no reader can present a
 * training-data answer as a live one.
 */
export type Grounding = 'native' | 'web' | 'none'

/** Runtime platforms that search by themselves, so never need (or spend) a requested web search. */
export const NATIVE_SEARCH_PLATFORMS: readonly string[] = ['perplexity-sonar', 'perplexity-sonar-pro', 'google-aio']
const NATIVE_SEARCH: ReadonlySet<string> = new Set(NATIVE_SEARCH_PLATFORMS)
/** Platforms that would search if asked: everything that does not search by itself. */
const SEARCHABLE_PLATFORMS = 3

export function groundingFor(platform: string, webSearchAllowed: boolean): Grounding {
  if (NATIVE_SEARCH.has(platform)) return 'native'
  return webSearchAllowed ? 'web' : 'none'
}

/**
 * The structural ceiling: every prompt on every platform that searches only
 * when asked, once a week. The cap exists to stop a retry loop or a runaway
 * driver spending past what a full week can legitimately cost.
 */
export const DEFAULT_GROUNDED_ANSWERS_PER_WEEK = MAX_PROMPTS * SEARCHABLE_PLATFORMS

/** PULSE_GROUNDED_ANSWERS_PER_WEEK as a whole number >= 0; anything else is the default. */
export function groundedAnswersCap(env: Record<string, string | undefined> = process.env): number {
  const raw = env.PULSE_GROUNDED_ANSWERS_PER_WEEK
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return DEFAULT_GROUNDED_ANSWERS_PER_WEEK
  return Number(raw.trim())
}

/**
 * May this account's Pulse ask for web search now? Off unless
 * FEATURE_PULSE_GROUNDING=1, and only while this week's web-searched answers
 * are under the cap. Decided once per chunk, so a chunk can overshoot by at most
 * its own size. Fails closed: if usage cannot be read, nothing is searched.
 *
 * Counts provider attempts (a failed web search still cost money), legacy
 * writer rows and active reservations; ledger projections carry a run_item_id
 * and are excluded so they are not counted twice. Outreach-run attempts are
 * excluded too: they spend their own per-brand allowance
 * (lib/outreach/allowance.ts), so buying questions never starve monitoring.
 * Recheck attempts are excluded: each recheck spends only its own reserved
 * recheck work, never the regular monitoring web-search allowance.
 */
export async function webSearchAllowance(sql: Sql, accountId: string, scanWeek: string): Promise<{ allowed: boolean; used: number|null; cap: number }> {
  const cap = groundedAnswersCap()
  if (!isFeatureEnabled('pulse_grounding') || cap === 0) return { allowed: false, used: 0, cap }
  try {
    const [row] = await sql`
      select (
        select count(*)::int from pulse_metrics m join clients c on c.id = m.client_id
        where c.account_id = ${accountId} and m.scan_week = ${scanWeek}::date
          and m.grounding = 'web' and m.run_item_id is null
      ) + (
        select count(*)::int from pulse_item_attempts a
        join pulse_run_items i on i.id = a.item_id and i.account_id = a.account_id
        join pulse_runs r on r.id = i.run_id and r.account_id = a.account_id
        where a.account_id = ${accountId} and r.scan_week = ${scanWeek}::date and a.grounding = 'web'
          and r.purpose in ('canonical','retest')
      ) + (
        select count(*)::int from grounded_search_reservations r
        where r.account_id = ${accountId}::uuid and r.scan_week = ${scanWeek}::date
      ) as used
    `
    const raw=(row as {used?:unknown}|undefined)?.used;const used=raw===null||raw===undefined?null:Number(raw)
    if(used===null||!Number.isSafeInteger(used)||used<0)return {allowed:false,used:null,cap}
    return { allowed: used < cap, used, cap }
  } catch {
    console.error('[pulse] grounded-answer usage could not be read; web search disabled for this chunk')
    return { allowed: false, used: null, cap }
  }
}

export type SearchEvidence = {aioContext?:import('./aio-keys').AioContext;requested:'web'|'native'|'none'|'unknown';execution:'confirmed'|'unknown';basis:'provider-search-event'|'request-only'|'legacy'}
export type SearchReservationSource = 'pulse' | 'studio' | 'legacy'

export async function reserveWebSearches(
  sql: Sql,
  args: { accountId: string; scanWeek: string; count: number; source: SearchReservationSource; reservationId?: string },
): Promise<{ allowed: boolean; reservationIds: string[] }> {
  const { accountId, scanWeek, count, source, reservationId = null } = args
  const cap = groundedAnswersCap()
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
  if (!isFeatureEnabled('pulse_grounding') || cap === 0 || !accountId
    || !/^\d{4}-\d{2}-\d{2}$/.test(scanWeek) || !Number.isSafeInteger(count) || count < 1 || count > cap
    || !['pulse', 'studio', 'legacy'].includes(source)
    || (reservationId !== null && (!uuid.test(reservationId) || source !== 'pulse' || count !== 1))
    || (source === 'pulse' && reservationId === null)) return { allowed: false, reservationIds: [] }
  try {
    const [, rows] = await sql.transaction([
      sql`select pg_advisory_xact_lock(pg_catalog.hashtextextended(${`grounded-search:${accountId}:${scanWeek}`}, 0))`,
      sql`
        with usage as (
          select (
            (select count(*)::int from pulse_metrics m join clients c on c.id = m.client_id
              where c.account_id = ${accountId}::uuid and m.scan_week = ${scanWeek}::date
                and m.grounding = 'web' and m.run_item_id is null)
            + (select count(*)::int from pulse_item_attempts a
              join pulse_run_items i on i.id = a.item_id and i.account_id = a.account_id
              join pulse_runs r on r.id = i.run_id and r.account_id = a.account_id
              where a.account_id = ${accountId}::uuid and r.scan_week = ${scanWeek}::date
                and a.grounding = 'web' and r.purpose in ('canonical','retest'))
            + (select count(*)::int from grounded_search_reservations r
              where r.account_id = ${accountId}::uuid and r.scan_week = ${scanWeek}::date)
          ) as used
        ), inserted as (
          insert into grounded_search_reservations (id, account_id, scan_week, source)
          select coalesce(${reservationId}::uuid, gen_random_uuid()), ${accountId}::uuid, ${scanWeek}::date, ${source}
          from usage, generate_series(1, ${count})
          where used + ${count} <= ${cap} and (${reservationId}::uuid is null or generate_series = 1)
          returning id
        )
        select id::text as id from inserted
      `,
    ])
    const reservationIds = ((rows ?? []) as Array<{ id: string }>).map(row => row.id)
    return { allowed: reservationIds.length === (reservationId ? 1 : count), reservationIds }
  } catch (error) {
    console.error('[pulse] grounded-search reservation failed; web search disabled', error instanceof Error ? error.name : 'Error')
    return { allowed: false, reservationIds: [] }
  }
}

/** OpenRouter documents usage.server_tool_use.web_search_requests. Citations alone never prove execution. */
export function searchEvidenceFor(grounding:Grounding|null|undefined,usage?:unknown):SearchEvidence {
 const value=(usage as {server_tool_use?:{web_search_requests?:unknown}}|null)?.server_tool_use?.web_search_requests
 const confirmed=typeof value==='number'&&Number.isSafeInteger(value)&&value>0
 return {requested:grounding??'unknown',execution:confirmed?'confirmed':'unknown',basis:confirmed?'provider-search-event':grounding?'request-only':'legacy'}
}
export function readSearchEvidence(value:unknown,grounding:Grounding|null):SearchEvidence {
 const v=value as Partial<SearchEvidence>|null
 if(v&&['web','native','none','unknown'].includes(v.requested??'')&&((v.execution==='confirmed'&&v.basis==='provider-search-event')||(v.execution==='unknown'&&['request-only','legacy'].includes(v.basis??''))))return v as SearchEvidence
 return searchEvidenceFor(grounding)
}
