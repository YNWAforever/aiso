import { describe, expect, it } from 'vitest'
import { project, recommend } from '@/lib/integrations/weekly-review/project'

function evaluate(change: Partial<ReturnType<typeof snapshot>['visibility']>) {
  const data = snapshot()
  Object.assign(data.visibility, change)
  const result = project(data, controls, '2026-12-20', 'HKD', 2)
  if (typeof result === 'string') return result
  return { ...result.visibility, action: recommend(result.visibility).action }
}

const snapshot = () => ({
  outcomes: {
    search: { clicks: 480, impressions: 12000, days: 7, through: '2026-12-20' },
    analyticsByCurrency: [{ sessions: 1200, conversions: 36, revenue_minor: 1830000, currency: 'HKD', events: 14 }],
  },
  visibility: { provenance: 'accepted-provider-ledger', classified: 30, unknown: 2, observations: 32, availableObservations: 32, answerPresence: 0.6 as number | null },
})
const controls = {
  clicks: 480, impressions: 12000, searchDays: 7, sessions: 1200, conversions: 36,
  revenue: 1830000, events: 14, cells: 14, mapped: 14, currencyMatches: true,
}
describe('approved weekly evidence', () => {
  it('distinguishes unavailable classification from zero and never invents a missing mention', () => {
    expect(evaluate({ classified: 0, unknown: 32, answerPresence: null })).toMatchObject({ present: null, action: 'CHECK_CLASSIFICATION' })
    expect(evaluate({ answerPresence: 0 })).toMatchObject({ present: 0, action: 'REVIEW_UNMENTIONED_ANSWERS' })
    expect(evaluate({ answerPresence: 1 })).toMatchObject({ present: 30, action: 'REVIEW_CITATION_EVIDENCE' })
    expect(evaluate({ availableObservations: 550, observations: 500, unknown: 470 })).toMatchObject({ action: 'CHECK_SAMPLE' })
  })
  it.each([
    { unknown: 3 }, { classified: 0, unknown: 32 }, { observations: 501, unknown: 471, availableObservations: 501 },
    { answerPresence: 0.999 }, { answerPresence: null }, { availableObservations: 31 }, { classified: -1 },
    { answerPresence: 2 }, { unknown: 0.5 }, { provenance: 'untrusted' },
  ])('holds invalid visibility %j', change => {
    expect(evaluate(change)).toBe('visibilityGap')
  })
  it.each([
    [{ events: 13 }, 'incomplete'], [{ cells: 13 }, 'incomplete'], [{ mapped: 13 }, 'incomplete'],
    [{ revenue: null }, 'incomplete'], [{ conversions: 37 }, 'incomplete'], [{ currencyMatches: false }, 'currency'],
    [{ searchDays: 6 }, 'searchGap'], [{ clicks: null }, 'searchGap'], [{ impressions: 12001 }, 'searchGap'],
  ] as const)('requires reconciled daily controls %j', (change, reason) => {
    expect(project(snapshot(), { ...controls, ...change }, '2026-12-20', 'HKD', 2)).toBe(reason)
  })
  it('rejects multiple currency buckets and a shifted through date', () => {
    const data = snapshot()
    data.outcomes.analyticsByCurrency.push({ ...data.outcomes.analyticsByCurrency[0], currency: 'USD' })
    expect(project(data, controls, '2026-12-20', 'HKD', 2)).toBe('currency')
    expect(project(data, controls, '2026-12-19', 'HKD', 2)).toBe('searchGap')
  })
  it('keeps business totals private and recommends inspecting exactly the other twelve answers', () => {
    const result = project(snapshot(), controls, '2026-12-20', 'HKD', 2)
    expect(result).toEqual({
      clicks: 480, impressions: 12000, sessions: 1200, conversions: 36,
      visibility: { present: 18, classified: 30, unknown: 2, included: 32, available: 32 },
    })
    if (typeof result !== 'string') expect(recommend(result.visibility)).toEqual({
      action: 'REVIEW_UNMENTIONED_ANSWERS', evidence: ['visibility'], owner: 'search_editor',
    })
  })
})
