import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { redactFunnelEvent, logFunnelEvent } from '@/lib/observability/funnel'

const ATTEMPT_ID = '550e8400-e29b-41d4-a716-446655440000'

describe('redactFunnelEvent', () => {
  it('keeps only allowlisted fields and hashes scan identifiers', () => {
    const event = redactFunnelEvent({
      name: 'signup_started', attemptId: ATTEMPT_ID, locale: 'en',
      scanId: 'scan-1', provider: 'google', ignored: 'discarded',
    })

    expect(event).toEqual({
      name: 'signup_started', attemptId: ATTEMPT_ID, locale: 'en', provider: 'google',
      scanHash: createHash('sha256').update('scan-1').digest('hex').slice(0, 16),
    })
  })

  it('rejects user content and unknown enum values', () => {
    expect(redactFunnelEvent({
      name: 'signup_started', attemptId: ATTEMPT_ID, locale: 'en',
      email: 'person@example.com', url: 'https://example.com',
    })).toBeNull()
    expect(redactFunnelEvent({ name: 'unknown', attemptId: ATTEMPT_ID, locale: 'en' })).toBeNull()
    expect(redactFunnelEvent({ name: 'signup_started', attemptId: ATTEMPT_ID, locale: 'en', provider: 'apple' })).toBeNull()
    expect(redactFunnelEvent({ name: 'scan_claim_failed', attemptId: ATTEMPT_ID, locale: 'en', errorCode: 'bad' })).toBeNull()
    expect(redactFunnelEvent({ name: 'scan_completed', attemptId: ATTEMPT_ID, locale: 'en', results: [] })).toBeNull()
    expect(redactFunnelEvent({ name: 'scan_completed', attemptId: ATTEMPT_ID, locale: 'en', competitors: [] })).toBeNull()
  })

  it('rejects sensitive keys nested in unknown objects and arrays', () => {
    expect(redactFunnelEvent({
      name: 'scan_completed', attemptId: ATTEMPT_ID, locale: 'en',
      metadata: { context: { email: 'person@example.com' } },
    })).toBeNull()
    expect(redactFunnelEvent({
      name: 'scan_completed', attemptId: ATTEMPT_ID, locale: 'en',
      metadata: [{ competitors: ['Acme'] }],
    })).toBeNull()
  })

  it('rejects sensitive keys stored in class instances', () => {
    class RequestMetadata {
      email = 'person@example.com'
    }

    expect(redactFunnelEvent({
      name: 'scan_completed', attemptId: ATTEMPT_ID, locale: 'en', metadata: new RequestMetadata(),
    })).toBeNull()
  })

  it('terminates safely and rejects cyclic payloads containing sensitive keys', () => {
    const metadata: Record<string, unknown> = { competitors: ['Acme'] }
    metadata.self = metadata

    expect(redactFunnelEvent({
      name: 'scan_completed', attemptId: ATTEMPT_ID, locale: 'en', metadata,
    })).toBeNull()
  })

  it('logs only the redacted payload', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const result = logFunnelEvent({ name: 'scan_completed', attemptId: ATTEMPT_ID, locale: 'zh-HK', scanId: 'scan-1' })
    expect(result).toBeUndefined()
    expect(info).toHaveBeenCalledWith('[funnel]', JSON.stringify({
      name: 'scan_completed', attemptId: ATTEMPT_ID, locale: 'zh-HK',
      scanHash: createHash('sha256').update('scan-1').digest('hex').slice(0, 16),
    }))
  })

  it.each(['attempt-1', 'person@example.com', 'https://example.com/result/scan-1'])
  ('rejects a non-UUID attempt ID before logging', (attemptId) => {
    expect(redactFunnelEvent({ name: 'scan_completed', attemptId, locale: 'en' })).toBeNull()
  })
})

describe('redactFunnelEvent — guided journey events', () => {
  const base = { attemptId: ATTEMPT_ID, locale: 'en' as const }

  it('keeps only the sealed enum fields for each guided event', () => {
    expect(redactFunnelEvent({ ...base, name: 'guided_home_viewed', surface: 'home' })).toEqual({
      name: 'guided_home_viewed', attemptId: ATTEMPT_ID, locale: 'en', surface: 'home',
    })
    expect(redactFunnelEvent({ ...base, name: 'guided_report_wizard_step', step: 'preview', reportType: 'combined', durationBucket: '5_30m' })).toEqual({
      name: 'guided_report_wizard_step', attemptId: ATTEMPT_ID, locale: 'en', step: 'preview', reportType: 'combined', durationBucket: '5_30m',
    })
    expect(redactFunnelEvent({ ...base, name: 'guided_legacy_redirect', legacyRoute: 'step', targetRoute: 'home' })).toEqual({
      name: 'guided_legacy_redirect', attemptId: ATTEMPT_ID, locale: 'en', legacyRoute: 'step', targetRoute: 'home',
    })
    expect(Object.keys(redactFunnelEvent({ ...base, name: 'guided_report_document_viewed', reportType: 'scan', mode: 'public' })!).sort())
      .toEqual(['attemptId', 'locale', 'mode', 'name', 'reportType'])
  })

  it('rejects missing required fields, unknown enum values and wrong value types', () => {
    expect(redactFunnelEvent({ ...base, name: 'guided_report_wizard_step', step: 'brand' })).toBeNull()
    expect(redactFunnelEvent({ ...base, name: 'guided_report_wizard_step', step: 'brand', reportType: 'pdf' })).toBeNull()
    expect(redactFunnelEvent({ ...base, name: 'guided_decision_recorded', decision: 'maybe' })).toBeNull()
    expect(redactFunnelEvent({ ...base, name: 'guided_decision_recorded' })).toBeNull()
    expect(redactFunnelEvent({ ...base, name: 'guided_home_viewed', surface: 'home', durationBucket: '10m' })).toBeNull()
    expect(redactFunnelEvent({ ...base, name: 'guided_home_viewed', surface: ['home'] })).toBeNull()
    expect(redactFunnelEvent({ ...base, name: 'guided_work_viewed', view: 'review', durationBucket: 123 })).toBeNull()
    expect(redactFunnelEvent({ ...base, name: 'guided_legacy_redirect', legacyRoute: 'step', targetRoute: 'home', durationBucket: '10_60s' })).toBeNull()
  })

  it('rejects any extra property — ids, brand text, prompts, emails, URLs, report contents or other events’ enums', () => {
    const extras: Record<string, unknown>[] = [
      { clientId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
      { brandName: 'Acme' },
      { prompt: 'What is the best CRM?' },
      { question: 'raw question' },
      { email: 'person@example.com' },
      { url: 'https://example.com' },
      { results: ['raw report'] },
      { view: 'review' },
      { scanId: 'scan-1' },
      { metadata: { nested: true } },
    ]
    for (const extra of extras) {
      expect(redactFunnelEvent({ ...base, name: 'guided_home_viewed', surface: 'home', ...extra })).toBeNull()
    }
    expect(redactFunnelEvent({ ...base, name: 'guided_home_viewed', surface: 'home', durationBucket: '10_60s', question: 'raw' })).toBeNull()
    expect(redactFunnelEvent({ ...base, name: 'guided_legacy_redirect', legacyRoute: '/en/dashboard/x', targetRoute: 'home' })).toBeNull()
    expect(redactFunnelEvent({ ...base, name: 'guided_legacy_redirect', legacyRoute: 'step', targetRoute: '/en/dashboard/x' })).toBeNull()
  })

  it('rejects a non-UUID attempt id and never hashes or echoes extra identifiers on guided events', () => {
    expect(redactFunnelEvent({ name: 'guided_home_viewed', surface: 'home', locale: 'en', attemptId: 'person@example.com' })).toBeNull()
    const redacted = redactFunnelEvent({ ...base, name: 'guided_report_document_viewed', reportType: 'scan', mode: 'public' })
    expect(redacted).not.toHaveProperty('scanHash')
    expect(JSON.stringify(redacted)).not.toContain('scan-1')
  })

  it('logs only the redacted guided payload', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    logFunnelEvent({ name: 'guided_decision_recorded', attemptId: ATTEMPT_ID, locale: 'en', decision: 'approved' })
    expect(info).toHaveBeenCalledWith('[funnel]', JSON.stringify({
      name: 'guided_decision_recorded', attemptId: ATTEMPT_ID, locale: 'en', decision: 'approved',
    }))
    info.mockRestore()
  })
})
