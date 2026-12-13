import type { db } from '@/lib/db'
import { isFeatureEnabled } from '@/lib/flags'
import { NATIVE_SEARCH_PLATFORMS } from '@/lib/pulse/grounding'
import { OUTREACH_GROUNDED_ANSWERS_PER_BRAND_PER_WEEK } from '@/lib/pulse/limits'

type Sql = ReturnType<typeof db>

/** Thrown by the outreach collector instead of asking a provider once the week's allowance is spent. */
export class SearchAllowanceExhausted extends Error {
  constructor() {
    super('Outreach search allowance exhausted')
    this.name = 'SearchAllowanceExhausted'
  }
}

/**
 * May this brand's outreach run spend at all? Needs the flag and the plan
 * feature together. `citationOutreach` is the resolved
 * `resolveCommercialEntitlement(...).features.citation_outreach` that
 * `readPulseTarget` and `listPendingRunPage` carry, so a downgrade, expiry or
 * override is honoured exactly as it is for platform access.
 */
export function isOutreachEntitled(target: { citationOutreach?: boolean } | null | undefined): boolean {
  return isFeatureEnabled('citation_outreach') && target?.citationOutreach === true
}

/**
 * The Citations page's Outreach targets tab (ruling R8). The flag decides whether the
 * tab exists at all; the plan feature (the resolved
 * `resolveCommercialEntitlement(...).features`) decides what it shows: the targets, or
 * the upgrade note with nothing fetched. The route re-checks both.
 */
export function citationOutreachTab(features: { citation_outreach?: boolean }): { show: boolean; entitled: boolean } {
  return { show: isFeatureEnabled('citation_outreach'), entitled: features.citation_outreach === true }
}

/**
 * Web-searched outreach attempts this brand has made this week, against
 * `OUTREACH_GROUNDED_ANSWERS_PER_BRAND_PER_WEEK`.
 *
 * Counts provider attempts on the brand's outreach run (a failed web search still
 * cost money, so failed attempts record `grounding='web'` too), never canonical or
 * retest attempts, which have their own account-wide cap.
 *
 * `ownAttemptId` is the caller's own started attempt. In-flight web attempts
 * claimed before it (lower id) count as used, so a batch claimed together is
 * granted exactly the remaining slots and can never push past the ceiling. Native
 * platforms never consume the allowance.
 *
 * Fails closed: if usage cannot be read, nothing is searched.
 */
export async function outreachSearchAllowance(sql: Sql, accountId: string, clientId: string, scanWeek: string, ownAttemptId?: string):
  Promise<{ allowed: boolean; used: number | null; cap: number }> {
  const cap = OUTREACH_GROUNDED_ANSWERS_PER_BRAND_PER_WEEK
  try {
    const [row] = await sql`
      select count(*)::int as used
      from pulse_item_attempts a
      join pulse_run_items i on i.id = a.item_id and i.account_id = a.account_id and i.client_id = a.client_id
      join pulse_runs r on r.id = i.run_id and r.account_id = a.account_id and r.client_id = a.client_id
      where a.account_id = ${accountId} and a.client_id = ${clientId}::uuid
        and r.purpose = 'outreach' and r.scan_week = ${scanWeek}::date
        and (a.grounding = 'web'
          or (${ownAttemptId ?? null}::uuid is not null and a.collection_status = 'started' and a.id < ${ownAttemptId ?? null}::uuid
            and not (i.platform = any(${NATIVE_SEARCH_PLATFORMS as string[]}::text[]))))
    `
    const raw = (row as { used?: unknown } | undefined)?.used
    const used = raw === null || raw === undefined ? null : Number(raw)
    if (used === null || !Number.isSafeInteger(used) || used < 0) return { allowed: false, used: null, cap }
    return { allowed: used < cap, used, cap }
  } catch {
    console.error('[outreach] search allowance could not be read; outreach web search refused')
    return { allowed: false, used: null, cap }
  }
}
