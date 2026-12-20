import { redirect } from 'next/navigation'
import { guidedLegacyRedirect, type RawSearchParams } from './redirects'

/**
 * Server-only redirect adapter for legacy brand routes. Reads the flag
 * directly so unit tests that stub the flags module for one page stay valid;
 * the value is the same FEATURE_GUIDED_OPERATING_LOOP the rest of the app uses.
 */
export function serveGuidedMigration(
  lang: string,
  clientId: string,
  segment: string,
  rest: readonly string[] = [],
  raw: RawSearchParams = {},
): void {
  if (process.env.FEATURE_GUIDED_OPERATING_LOOP !== '1') return
  const target = guidedLegacyRedirect(lang, clientId, segment, rest, raw)
  if (target) redirect(target)
}
