import { describe, expect, it } from 'vitest'
import { isPulseCollectionPaused } from '@/lib/pulse/collection-status'

describe('isPulseCollectionPaused', () => {
  it.each([undefined, '', '0', 'true', '1 ', '1\n'])('is false for %s', value => {
    expect(isPulseCollectionPaused({ PULSE_COLLECTION_PAUSED: value })).toBe(false)
  })

  it('is true only for the exact value 1', () => {
    expect(isPulseCollectionPaused({ PULSE_COLLECTION_PAUSED: '1' })).toBe(true)
    expect(isPulseCollectionPaused({})).toBe(false)
  })
})
