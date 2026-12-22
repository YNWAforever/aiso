import {
  FUNNEL_ERROR_CODES, FUNNEL_EVENTS, FUNNEL_LOCALES, FUNNEL_PROVIDERS, GUIDED_DURATION_BUCKETS, GUIDED_EVENT_SPECS,
  isGuidedEventName,
} from '@/lib/funnel-schema'

const VARIANT_MAX = 240

export type FunnelAggregateBucket = { day: string; name: string; locale: string; variant: string }

export function funnelAggregateDay(now: Date): string {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new TypeError('Invalid funnel aggregate day')
  return now.toISOString().slice(0, 10)
}

/**
 * Projects a redacted event (`lib/observability/funnel.ts`) onto the closed
 * aggregate key stored in `funnel_daily_aggregates`.
 *
 * Returns null for anything outside the sealed vocabulary, so a caller can
 * never persist an arbitrary string. `attemptId` and `scanHash` are never part
 * of the variant: the first is an identifier and the second would create one
 * bucket per scan instead of an aggregate.
 */
export function funnelAggregateBucket(redacted: Record<string, string>, now: Date): FunnelAggregateBucket | null {
  const { name, locale } = redacted
  if (typeof name !== 'string' || !(FUNNEL_EVENTS as readonly string[]).includes(name)) return null
  if (typeof locale !== 'string' || !(FUNNEL_LOCALES as readonly string[]).includes(locale)) return null
  const fields: Record<string, string> = {}
  if (isGuidedEventName(name)) {
    const spec = GUIDED_EVENT_SPECS[name] as Record<string, readonly string[]>
    for (const [key, allowed] of Object.entries(spec)) {
      const value = redacted[key]
      if (typeof value !== 'string' || !allowed.includes(value)) return null
      fields[key] = value
    }
    const duration = redacted.durationBucket
    if (duration !== undefined) {
      if (name === 'guided_legacy_redirect' || typeof duration !== 'string' || !(GUIDED_DURATION_BUCKETS as readonly string[]).includes(duration)) {
        return null
      }
      fields.durationBucket = duration
    }
  } else {
    if (redacted.provider !== undefined && !(FUNNEL_PROVIDERS as readonly string[]).includes(redacted.provider)) return null
    if (redacted.errorCode !== undefined && !(FUNNEL_ERROR_CODES as readonly string[]).includes(redacted.errorCode)) return null
    if (redacted.provider !== undefined) fields.provider = redacted.provider
    if (redacted.errorCode !== undefined) fields.errorCode = redacted.errorCode
  }
  const variant = Object.keys(fields).sort().map(key => `${key}=${fields[key]}`).join('&')
  if (variant.length > VARIANT_MAX) return null
  return { day: funnelAggregateDay(now), name, locale, variant }
}
