import { redirect } from 'next/navigation'
import {
  guidedOperatingLoopAccess,
  normalizeRolloutId,
} from '@/lib/guided-rollout'
import { guidedLegacyRedirect, type RawSearchParams } from './redirects'
import { logLegacyRedirect } from './redirect-telemetry'

/**
 * Server-only redirect adapter for legacy brand routes.
 *
 * Reads the rollout environment through the pure guided-rollout module rather
 * than `@/lib/flags` so unit tests that stub the flags module for one page stay
 * valid. A brand on the client allow-list can redirect before auth; an
 * account-allow-list decision requires the signed-in viewer's account and an
 * ownership check, so callers pass `viewer.accountId` after `requireAuth`/
 * `requireStudioBrand`, and unowned ids are never probed or redirected.
 *
 * Only an actual redirect emits the redacted `guided_legacy_redirect` line.
 */
export async function serveGuidedMigration(
  lang: string,
  clientId: string,
  segment: string,
  rest: readonly string[] = [],
  raw: RawSearchParams = {},
  viewer?: { accountId?: string | null },
): Promise<void> {
  const access = guidedOperatingLoopAccess({
    flag: process.env.FEATURE_GUIDED_OPERATING_LOOP,
    accounts: process.env.GUIDED_ROLLOUT_ACCOUNT_IDS,
    clients: process.env.GUIDED_ROLLOUT_CLIENT_IDS,
  })
  if (access.mode === 'off') return
  if (access.mode === 'restricted') {
    const listedClient = normalizeRolloutId(clientId)
    const clientAllowed = listedClient !== null && access.clients.includes(listedClient)
    if (!clientAllowed) {
      const accountId = normalizeRolloutId(viewer?.accountId)
      if (!accountId || !access.accounts.includes(accountId)) return
      if (!await clientOwnedByAccount(accountId, clientId)) return
    }
  }
  const target = guidedLegacyRedirect(lang, clientId, segment, rest, raw)
  if (!target) return
  logLegacyRedirect({ locale: lang, legacySegment: segment, rest, target })
  redirect(target)
}

/** Ownership probe used only for account-allow-list rollout decisions. Fails closed. */
async function clientOwnedByAccount(accountId: string, clientId: string): Promise<boolean> {
  const normalizedClient = normalizeRolloutId(clientId)
  if (!normalizedClient) return false
  try {
    const { db } = await import('@/lib/db')
    const rows = await db()`
      select 1 as owned from clients
      where id = ${normalizedClient} and account_id = ${accountId}
      limit 1
    `
    return rows.length > 0
  } catch {
    return false
  }
}
