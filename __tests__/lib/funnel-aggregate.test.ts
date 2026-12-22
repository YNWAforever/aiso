import { describe, expect, it } from 'vitest'
import { FUNNEL_EVENTS, FUNNEL_LOCALES, GUIDED_EVENT_SPECS, isGuidedEventName } from '@/lib/funnel-schema'
import { funnelAggregateBucket, funnelAggregateDay } from '@/lib/observability/funnel-aggregate'

const NOW = new Date('2026-12-22T10:30:00.000Z')

describe('funnelAggregateBucket', () => {
  it('keys a guided event by its closed fields and coarse duration only', () => {
    expect(funnelAggregateBucket({
      name: 'guided_work_viewed', attemptId: 'a', locale: 'en', view: 'delivery', durationBucket: '1_5m',
    }, NOW)).toEqual({ day: '2026-12-22', name: 'guided_work_viewed', locale: 'en', variant: 'durationBucket=1_5m&view=delivery' })
    expect(funnelAggregateBucket({
      name: 'guided_legacy_redirect', locale: 'zh-HK', legacyRoute: 'this-month', targetRoute: 'reports-this-month',
    }, NOW)).toEqual({ day: '2026-12-22', name: 'guided_legacy_redirect', locale: 'zh-HK',
      variant: 'legacyRoute=this-month&targetRoute=reports-this-month' })
    expect(funnelAggregateBucket({
      name: 'guided_next_move_opened', locale: 'en', actionKind: 'work', evidenceState: 'partial',
    }, NOW)?.variant).toBe('actionKind=work&evidenceState=partial')
  })

  it('never includes attemptId, scanHash or other identifiers', () => {
    const first = funnelAggregateBucket({ name: 'scan_completed', attemptId: 'a', scanHash: 'deadbeef', locale: 'en' }, NOW)
    const second = funnelAggregateBucket({ name: 'scan_completed', attemptId: 'b', scanHash: 'cafebabe', locale: 'en' }, NOW)
    expect(first).toEqual({ day: '2026-12-22', name: 'scan_completed', locale: 'en', variant: '' })
    expect(second).toEqual(first)
    expect(JSON.stringify(first)).not.toContain('deadbeef')
    expect(JSON.stringify(first)).not.toContain('attemptId')
  })

  it('keeps closed provider and error-code buckets for core events', () => {
    expect(funnelAggregateBucket({ name: 'signup_started', locale: 'en', provider: 'google' }, NOW)?.variant).toBe('provider=google')
    expect(funnelAggregateBucket({ name: 'scan_claim_failed', locale: 'zh-HK', errorCode: 'conflict' }, NOW)?.variant).toBe('errorCode=conflict')
    expect(funnelAggregateBucket({
      name: 'scan_claim_failed', locale: 'en', policy: 'agent', plan: 'pro', provider: 'magic_link', errorCode: 'rate_limited',
    }, NOW)?.variant).toBe('errorCode=rate_limited&provider=magic_link')
  })

  it('rejects unknown names, locales, closed values and recorded-only fields', () => {
    expect(funnelAggregateBucket({ name: 'unknown_event', locale: 'en' }, NOW)).toBeNull()
    expect(funnelAggregateBucket({ name: 'scan_completed', locale: 'fr' }, NOW)).toBeNull()
    expect(funnelAggregateBucket({ name: 'scan_completed', locale: 'en', provider: 'apple' }, NOW)).toBeNull()
    expect(funnelAggregateBucket({ name: 'scan_completed', locale: 'en', errorCode: 'bad' }, NOW)).toBeNull()
    expect(funnelAggregateBucket({ name: 'guided_work_viewed', locale: 'en', view: 'bogus' }, NOW)).toBeNull()
    expect(funnelAggregateBucket({ name: 'guided_work_viewed', locale: 'en' }, NOW)).toBeNull()
    expect(funnelAggregateBucket({ name: 'guided_work_viewed', locale: 'en', view: 'delivery', durationBucket: 'forever' }, NOW)).toBeNull()
    expect(funnelAggregateBucket({ name: 'guided_legacy_redirect', locale: 'en', legacyRoute: 'pulse', targetRoute: 'home', durationBucket: '1_5m' }, NOW)).toBeNull()
  })

  it('assigns the UTC calendar day on both sides of midnight', () => {
    expect(funnelAggregateDay(new Date('2026-12-22T00:00:00.000Z'))).toBe('2026-12-22')
    expect(funnelAggregateDay(new Date('2026-12-22T23:59:59.999Z'))).toBe('2026-12-22')
    expect(funnelAggregateDay(new Date('2026-12-23T00:00:00.000Z'))).toBe('2026-12-23')
    expect(funnelAggregateDay(new Date('2026-12-22T00:00:00+08:00'))).toBe('2026-12-21')
    expect(() => funnelAggregateDay(new Date('not a date'))).toThrow(TypeError)
  })

  it('maps every sealed event and locale to a canonical DB-acceptable variant', () => {
    const canonical = /^([a-z][a-zA-Z]*=[a-z0-9_-]+(&[a-z][a-zA-Z]*=[a-z0-9_-]+)*)?$/
    for (const name of FUNNEL_EVENTS) {
      for (const locale of FUNNEL_LOCALES) {
        const extra: Record<string, string> = {}
        if (isGuidedEventName(name)) {
          const spec = GUIDED_EVENT_SPECS[name as keyof typeof GUIDED_EVENT_SPECS] as Record<string, readonly string[]>
          for (const [key, values] of Object.entries(spec)) extra[key] = values[0]!
        }
        const bucket = funnelAggregateBucket({ name, locale, attemptId: 'ignored', ...extra }, NOW)
        expect(bucket, `${name}/${locale}`).not.toBeNull()
        expect(bucket!.name).toMatch(/^[a-z][a-z0-9_]{0,63}$/)
        expect(bucket!.variant).toMatch(canonical)
        expect(bucket!.variant.length).toBeLessThanOrEqual(240)
      }
    }
  })
})
