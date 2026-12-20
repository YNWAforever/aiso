import { redirect } from 'next/navigation'
import { isUuid } from './links'
import {
  guidedLegacyCombinedRedirect, guidedLegacyPulseRedirect, guidedLegacyRedirect, guidedLegacyThisMonthRedirect,
  guidedStepRedirect, type RawSearchParams,
} from './redirects'
import { logLegacyRedirect } from './redirect-telemetry'

/**
 * Permanent, redirect-only legacy URL adapters.
 *
 * Every legacy customer URL is a thin adapter that resolves its canonical
 * target through the pure helpers in `./redirects` and immediately redirects
 * (Next's 307). Adapters never authenticate, read data or render UI; the
 * canonical destination enforces auth, ownership and entitlements. Unknown or
 * malformed ids fail closed to the canonical account parent, and only a
 * redacted closed-vocabulary counter line is logged.
 */

type Locale = 'en' | 'zh-HK'

function localeOf(lang: string): Locale {
  return lang === 'zh-HK' ? 'zh-HK' : 'en'
}

function accountHome(locale: Locale): string {
  return `/${locale}/dashboard`
}

function canonicalClientId(clientId: string): string | null {
  return isUuid(clientId) ? clientId.toLowerCase() : null
}

function fire(locale: Locale, legacySegment: string, rest: readonly string[], target: string): never {
  logLegacyRedirect({ locale, legacySegment, rest, target })
  redirect(target)
}

/** Permanent adapter for a brand-scoped legacy URL (`/[lang]/dashboard/[clientId]/...`). */
export function legacyBrandRedirect(
  lang: string,
  clientId: string,
  segment: string,
  rest: readonly string[] = [],
  raw: RawSearchParams = {},
): never {
  const locale = localeOf(lang)
  const canonical = canonicalClientId(clientId)
  if (!canonical) return fire(locale, segment, rest, accountHome(locale))
  const target = guidedLegacyRedirect(locale, canonical, segment, rest, raw) ?? accountHome(locale)
  return fire(locale, segment, rest, target)
}

/** Permanent adapter for the brand root's legacy `?step=` aliases. */
export function legacyStepRedirect(lang: string, clientId: string, raw: RawSearchParams): never {
  const locale = localeOf(lang)
  const canonical = canonicalClientId(clientId)
  if (!canonical) return fire(locale, 'step', [], accountHome(locale))
  const target = guidedStepRedirect(locale, canonical, raw) ?? `/${locale}/dashboard/${canonical}`
  return fire(locale, 'step', [], target)
}

/** Permanent adapter for the legacy `/report/[clientId]/combined` URL. */
export function legacyCombinedRedirect(lang: string, clientId: string): never {
  const locale = localeOf(lang)
  const canonical = canonicalClientId(clientId)
  if (!canonical) return fire(locale, 'combined', [], accountHome(locale))
  return fire(locale, 'combined', [], guidedLegacyCombinedRedirect(locale, canonical))
}

/** Permanent adapter for the legacy `/[lang]/pulse/[clientId]` URL. */
export function legacyPulseRedirect(lang: string, clientId: string): never {
  const locale = localeOf(lang)
  const canonical = canonicalClientId(clientId)
  if (!canonical) return fire(locale, 'pulse', [], accountHome(locale))
  return fire(locale, 'pulse', [], guidedLegacyPulseRedirect(locale, canonical))
}

/** Permanent adapter for the legacy `/[lang]/dashboard/this-month` URL. */
export function legacyThisMonthRedirect(lang: string): never {
  const locale = localeOf(lang)
  return fire(locale, 'this-month', [], guidedLegacyThisMonthRedirect(locale))
}
