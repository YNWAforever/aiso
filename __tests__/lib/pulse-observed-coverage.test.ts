import { describe, expect, it } from 'vitest'
import { projectObservedSummary } from '@/lib/pulse/observed-summary'

/**
 * A declined AI Overview is observed but not answered (migration 111). Before it was
 * counted, a week with 6 overviews out of 10 read "partial" forever because the ledger
 * expected ten items and only six produced answers.
 */

const week = '2026-11-23'
const row = (over: Record<string, unknown> = {}) => ({
  scan_week: week, platform: null,
  expected_items: 10, succeeded_items: 6, absent_items: 4, failed_items: 0, blocked_items: 0,
  pending_items: 0, running_items: 0,
  // 6 answered + 4 declined rows: `observed_queries` counts observations, not answers.
  observed_queries: 10, collected_queries: 6, declined_queries: 4,
  successful_queries: 6, observed_brand_mentions: 3,
  total_queries: 6, brand_mentions: 3, successful_platform_count: 5,
  ...over,
})

describe('a week whose platform answered some questions', () => {
  it('is complete when every item is answered or declined', () => {
    const result = projectObservedSummary([row()])
    expect(result.state).toBe('complete')
    expect(result.coverage).toMatchObject({ expected: 10, collected: 6, declined: 4, collectionRate: 1 })
    // The answer rates stay answered-only: six answers, three mentions.
    expect(result.coverage?.mentionRate).toBe(0.5)
    expect(result.kpi).toMatchObject({ brandMentions: 3, totalQueries: 6 })
  })

  it('is still partial while items are outstanding', () => {
    const result = projectObservedSummary([row({ succeeded_items: 4, absent_items: 2, pending_items: 4, observed_queries: 6, collected_queries: 4, declined_queries: 2 })])
    expect(result.state).toBe('partial')
  })

  it('reports no share at all when every question was declined', () => {
    const result = projectObservedSummary([row({ succeeded_items: 0, absent_items: 10, observed_queries: 10, collected_queries: 0, declined_queries: 10, successful_queries: 0, observed_brand_mentions: 0, total_queries: 0, brand_mentions: 0 })])
    // Complete — the platform was asked — but nothing was answered, so there is no
    // share to report rather than a zero.
    expect(result.state).toBe('complete')
    expect(result.coverage).toMatchObject({ collected: 0, declined: 10, mentionRate: null })
    expect(result.kpi).toBeNull()
  })

  it('never lets declines exceed what was observed', () => {
    const result = projectObservedSummary([row({ observed_queries: 6, collected_queries: 6, declined_queries: 4 })])
    expect(result.coverage).toBeNull()
  })

  it('keeps legacy weeks honest: a decline is measured, not an invented denominator', () => {
    const result = projectObservedSummary([row({ expected_items: null, succeeded_items: null, absent_items: null, pending_items: null, running_items: null, failed_items: null, blocked_items: null, observed_queries: 10, collected_queries: 6, declined_queries: 4 })])
    expect(result.coverage).toMatchObject({ expected: null, provenance: 'legacy', collected: 6, declined: 4 })
    expect(result.state).toBe('complete')
  })
})
