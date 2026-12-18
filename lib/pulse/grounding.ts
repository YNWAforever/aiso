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
 * Counts provider attempts (a failed web search still cost money) plus legacy
 * writer rows; ledger projections into pulse_metrics carry a run_item_id and
 * are excluded so they are not counted twice. Outreach-run attempts are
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
