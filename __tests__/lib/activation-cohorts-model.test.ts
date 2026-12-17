import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  cohortRates,
  decodeActivationCohorts,
  type ActivationCohort,
  type ActivationCohortsResponse,
} from '@/lib/admin/activation-cohorts-model'

const ROW_KEYS = [
  'week', 'brands', 'usefulWithin7d', 'medianHours', 'noStart', 'matureRuns',
  'maturingRuns', 'completed', 'allAbsent', 'pending', 'partial', 'failed',
  'blocked', 'unknown',
] as const
const PAGE_KEYS = ['view', 'observedAt', 'rows'] as const
const WEEKS = [
  '2026-11-30', '2026-11-23', '2026-11-16', '2026-11-09',
  '2026-11-02', '2026-10-26', '2026-10-19', '2026-10-12', '2026-10-05',
] as const

function cohort(week: string, patch: Partial<ActivationCohort> = {}): ActivationCohort {
  return {
    week,
    brands: 4,
    usefulWithin7d: 2,
    medianHours: 2,
    noStart: 1,
    matureRuns: 2,
    maturingRuns: 1,
    completed: 1,
    allAbsent: 1,
    pending: 0,
    partial: 1,
    failed: 0,
    blocked: 0,
    unknown: 0,
    ...patch,
  }
}

const validRow = cohort('2026-11-30')
const measuredZero = cohort('2026-11-23', {
  usefulWithin7d: 0,
  medianHours: null,
  noStart: 4,
  matureRuns: 0,
  maturingRuns: 0,
  completed: 0,
  allAbsent: 0,
  pending: 0,
  partial: 0,
  failed: 0,
  blocked: 0,
  unknown: 0,
})
const emptyBrands = cohort('2026-11-16', {
  brands: 0,
  usefulWithin7d: 0,
  medianHours: null,
  noStart: 0,
  matureRuns: 0,
  maturingRuns: 0,
  completed: 0,
  allAbsent: 0,
  pending: 0,
  partial: 0,
  failed: 0,
  blocked: 0,
  unknown: 0,
})
const unknownRow = cohort('2026-11-09', {
  brands: 2,
  usefulWithin7d: 1,
  medianHours: 3,
  noStart: 0,
  matureRuns: 2,
  maturingRuns: 0,
  completed: 1,
  allAbsent: 0,
  pending: 0,
  partial: 0,
  failed: 0,
  blocked: 0,
  unknown: 1,
})
const maturingOnly = cohort('2026-11-02', {
  brands: 2,
  usefulWithin7d: 0,
  medianHours: null,
  noStart: 0,
  matureRuns: 0,
  maturingRuns: 2,
  completed: 0,
  allAbsent: 0,
  pending: 0,
  partial: 0,
  failed: 0,
  blocked: 0,
  unknown: 0,
})
const valid: ActivationCohortsResponse = {
  view: 'activation-cohorts',
  observedAt: '2026-12-14T00:00:00.000Z',
  rows: [validRow, measuredZero],
}

function page(
  rows: readonly unknown[],
  patch: Record<string, unknown> = {},
): Record<string, unknown> {
  return { view: 'activation-cohorts', observedAt: valid.observedAt, rows, ...patch }
}

describe('activation cohorts model', () => {
  it('decodes exact cohort rows and computes truthful rates', () => {
    expect(Object.keys(valid)).toEqual([...PAGE_KEYS])
    expect(Object.keys(validRow)).toEqual([...ROW_KEYS])
    expect(decodeActivationCohorts(valid)).toEqual(valid)
    expect(decodeActivationCohorts(page([]))).toEqual({
      view: 'activation-cohorts',
      observedAt: valid.observedAt,
      rows: [],
    })
    expect(decodeActivationCohorts(page(WEEKS.slice(0, 8).map(week => cohort(week))))).toEqual(
      page(WEEKS.slice(0, 8).map(week => cohort(week))),
    )

    expect(cohortRates(validRow)).toEqual({ firstUseful: 0.5, noStart: 0.25, completion: 0.5 })
    expect(cohortRates(measuredZero)).toEqual({ firstUseful: 0, noStart: 1, completion: null })
    expect(cohortRates(emptyBrands)).toEqual({ firstUseful: null, noStart: null, completion: null })
    expect(cohortRates(unknownRow)).toEqual({ firstUseful: 0.5, noStart: 0, completion: null })
    expect(cohortRates(maturingOnly)).toEqual({ firstUseful: 0, noStart: 0, completion: null })

    const withUnknown = decodeActivationCohorts(page([unknownRow]))
    expect(withUnknown).toEqual(page([unknownRow]))
    expect(withUnknown?.rows[0]).toEqual(unknownRow)
    expect(cohortRates(withUnknown!.rows[0]).completion).toBeNull()

    const withMaturing = decodeActivationCohorts(page([maturingOnly]))
    expect(withMaturing).toEqual(page([maturingOnly]))
    expect(cohortRates(withMaturing!.rows[0])).toEqual({ firstUseful: 0, noStart: 0, completion: null })

    const clonedRow = (rowPatch: Record<string, unknown> = {}, pagePatch: Record<string, unknown> = {}) =>
      page([{ ...validRow, ...rowPatch }], pagePatch)
    const protoRow = {
      ...validRow,
    } as Record<string, unknown>
    Object.defineProperty(protoRow, '__proto__', { value: { polluted: true }, enumerable: true, configurable: true, writable: true })
    const missingMedian: Record<string, unknown> = { ...validRow }
    delete missingMedian.medianHours
    const bad: unknown[] = [
      page([validRow], { view: 'activation' }),
      page([validRow], { view: 'activation-health' }),
      page([validRow], { observedAt: '2026-12-14T00:00:00Z' }),
      page([validRow], { observedAt: '2026-12-14T08:00:00.000+08:00' }),
      page([validRow], { observedAt: '2026-12-14T00:00:00.000z' }),
      page([validRow], { observedAt: '2026-12-14 00:00:00.000Z' }),
      page([validRow], { observedAt: '2026-12-14T00:00:00.0000Z' }),
      page([validRow], { observedAt: 1765670400000 }),
      page([validRow], { observedAt: null }),
      page([validRow], { observedAt: 'not-a-date' }),
      { view: 'activation-cohorts', observedAt: valid.observedAt, rows: { 0: validRow } },
      { view: 'activation-cohorts', observedAt: valid.observedAt, rows: null },
      page(WEEKS.map(week => cohort(week))),
      page([cohort('2026-11-23'), cohort('2026-11-30')]),
      page([validRow, { ...validRow }]),
      page([cohort('2026-12-01')]),
      page([cohort('2026-11-31')]),
      page([cohort('2026-11-30T00:00:00.000Z')]),
      page([missingMedian]),
      { view: 'activation-cohorts', observedAt: valid.observedAt },
      clonedRow({}, { extra: true }),
      clonedRow({}, { stack: 'trace' }),
      clonedRow({ hint: 'nope' }),
      clonedRow({ raw_answer: 'secret' }),
      clonedRow({ error: 'boom' }),
      clonedRow({ clientId: '11111111-1111-4111-8111-111111111111' }),
      page([protoRow as unknown as ActivationCohort]),
      clonedRow({ brands: -1, noStart: -1, matureRuns: 0, maturingRuns: 0 }),
      clonedRow({ brands: 1.5, noStart: 0.5, matureRuns: 1, maturingRuns: 0 }),
      clonedRow({
        brands: Number.MAX_SAFE_INTEGER + 1,
        usefulWithin7d: 0,
        noStart: Number.MAX_SAFE_INTEGER + 1,
        matureRuns: 0,
        maturingRuns: 0,
      }),
      clonedRow({ usefulWithin7d: 5 }),
      clonedRow({ noStart: 0, matureRuns: 2, maturingRuns: 0 }),
      clonedRow({ completed: 2, partial: 1, allAbsent: 1 }),
      clonedRow({ allAbsent: 2 }),
      clonedRow({ medianHours: 168 }),
      clonedRow({ medianHours: 168.0 }),
      clonedRow({ medianHours: -0.1 }),
      clonedRow({ medianHours: 200 }),
      clonedRow({ medianHours: Number.POSITIVE_INFINITY }),
      clonedRow({ medianHours: Number.NaN }),
      clonedRow({ medianHours: '2' }),
      clonedRow({ usefulWithin7d: 0, medianHours: 2 }),
      clonedRow({ medianHours: null }),
      page([emptyBrands]),
    ]
    for (const payload of bad) {
      expect(decodeActivationCohorts(payload)).toBeNull()
    }

    const source = readFileSync(resolve(process.cwd(), 'lib/admin/activation-cohorts-model.ts'), 'utf8')
    expect(source).not.toMatch(/import ['"]server-only['"]/)
    expect(source).not.toMatch(/from ['"]@\/lib\/db['"]/)
    expect(source).not.toMatch(/from ['"]@\/lib\/auth(?:-client)?['"]/)
    expect(source).not.toMatch(/from ['"]node:crypto['"]/)
    expect(source).not.toMatch(/\bfetch\s*\(/)
  })
})

