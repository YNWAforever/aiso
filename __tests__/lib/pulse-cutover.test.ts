import { describe, expect, it } from 'vitest'
import { aioCutoverWeek, crossesAioCutover } from '@/lib/pulse/cutover'

describe('aioCutoverWeek', () => {
  it('is the first week the brand was measured on Google AI Overviews', () => {
    expect(aioCutoverWeek([
      { scan_week: '2026-11-16', platform: 'google-aio' },
      { scan_week: '2026-11-09', platform: 'gemini-flash' },
      { scan_week: '2026-11-23', platform: 'google-aio' },
    ])).toBe('2026-11-16')
  })

  it('accepts a date object and ignores rows with no usable week', () => {
    expect(aioCutoverWeek([
      { scan_week: new Date('2026-11-23T00:00:00Z'), platform: 'google-aio' },
      { scan_week: null, platform: 'google-aio' },
      { scan_week: 'not-a-week', platform: 'google-aio' },
    ])).toBe('2026-11-23T00:00:00.000Z'.slice(0, 10))
  })

  it('is null for a brand that was never measured on it', () => {
    expect(aioCutoverWeek([{ scan_week: '2026-11-16', platform: 'gpt-4o' }])).toBeNull()
    expect(aioCutoverWeek([])).toBeNull()
  })

  it('counts a week of declines as the boundary: the platform was in the sample', () => {
    // Declined rows carry the same platform key, so a first week where Google showed
    // nothing at all still changed the sample.
    expect(aioCutoverWeek([{ scan_week: '2026-11-30', platform: 'google-aio' }])).toBe('2026-11-30')
  })
})

describe('crossesAioCutover', () => {
  it('is true when either compared week is the boundary', () => {
    expect(crossesAioCutover('2026-11-30', '2026-11-30', '2026-11-23')).toBe(true)
    expect(crossesAioCutover('2026-11-30', '2026-11-23', '2026-11-30')).toBe(true)
  })

  it('is false for settled weeks, and when there is no boundary at all', () => {
    expect(crossesAioCutover('2026-11-30', '2026-12-07', '2026-12-14')).toBe(false)
    expect(crossesAioCutover(null, '2026-12-07', '2026-12-14')).toBe(false)
    expect(crossesAioCutover('2026-11-30', null, undefined)).toBe(false)
  })
})
