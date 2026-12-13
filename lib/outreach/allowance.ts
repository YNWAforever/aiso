import type { db } from '@/lib/db'
import { isFeatureEnabled } from '@/lib/flags'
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
 * Claims one of the brand's weekly outreach web-search slots
 * (`outreach_search_slots`, against OUTREACH_GROUNDED_ANSWERS_PER_BRAND_PER_WEEK)
 * immediately before a requested web search. One conditional upsert, so
 * overlapping consumers can never claim more than the cap between them.
 *
 * Only requested (non-native) web searches claim; native search platforms never do.
 * A slot is not refunded when the provider call then fails: a failed search still
 * cost money. Fails closed: false when the week is spent or the claim could not be
 * made, and the caller searches nothing.
 */
export async function claimOutreachSearchSlot(sql: Sql, accountId: string, clientId: string, scanWeek: string): Promise<boolean> {
  try {
    const rows = await sql`
      insert into outreach_search_slots (account_id, client_id, week_start, used)
      values (${accountId}, ${clientId}::uuid, ${scanWeek}::date, 1)
      on conflict (account_id, client_id, week_start)
      do update set used = outreach_search_slots.used + 1, updated_at = now()
      where outreach_search_slots.used < ${OUTREACH_GROUNDED_ANSWERS_PER_BRAND_PER_WEEK}
        and outreach_search_slots.account_id = ${accountId}
      returning used
    `
    return rows.length === 1
  } catch {
    console.error('[outreach] search slot could not be claimed; outreach web search refused')
    return false
  }
}
