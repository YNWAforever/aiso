import { describe, expect, it } from 'vitest'
import {
  PILLAR_SCORE_VERSION,
  PILLAR_WEIGHTS,
  calculatePillarScores,
  isPillarScoreSnapshot,
  isPillarScoreStored,
  resolvePillarScores,
} from '@/lib/pillar-scores'

function resultsWithStatus(status: 'pass' | 'warn' | 'fail') {
  const keys = new Set(
    Object.values(PILLAR_WEIGHTS).flatMap(weights => Object.keys(weights)),
  )

  return Object.fromEntries(
    [...keys].map(key => [key, { status, message: `${key}_${status}` }]),
  )
}

function evidenceWithStatus(status: 'pass' | 'warn' | 'fail') {
  return Object.fromEntries(Object.keys(resultsWithStatus(status)).map(key => [key, {applicability: 'applicable', collection: 'complete', assessment: status}]))
}

describe('calculatePillarScores', () => {
  it('covers and counts an observed C19 pass but excludes an inferred pass from GEO', () => {
    const results = { c19_topical_authority: {
      status: 'pass', message: 'topical_authority_pass', diagnostic: { collection: 'complete' },
    } }
    const observation = { assessment: 'pass', applicability: 'applicable', collection: 'complete' }
    const scores = calculatePillarScores(results, { c19_topical_authority: observation })
    expect(scores.geo).toMatchObject({ earned: 7, covered: 1, passing: 1 })
    const inferred = { c19_topical_authority: {
      ...results.c19_topical_authority, diagnostic: { collection: 'partial', reason: 'inferred-only' },
    } }
    expect(calculatePillarScores(inferred, { c19_topical_authority: { ...observation, collection: 'partial' } }).geo)
      .toMatchObject({ earned: 0, covered: 0, passing: 0 })
  })

  it('normalises each independent pillar to 100 when every mapped check passes', () => {
    const scores = calculatePillarScores(resultsWithStatus('pass'), evidenceWithStatus('pass'))

    expect(scores.methodologyVersion).toBe(PILLAR_SCORE_VERSION)
    expect(scores.seo).toMatchObject({ score: 100, earned: 50, maximum: 50, checks: 11 })
    expect(scores.aeo).toMatchObject({ score: 100, earned: 50, maximum: 50, checks: 9 })
    expect(scores.geo).toMatchObject({ score: 100, earned: 30, maximum: 30, checks: 6 })
  })

  it('uses the existing warning rule of half credit', () => {
    const scores = calculatePillarScores(resultsWithStatus('warn'), evidenceWithStatus('warn'))

    expect(scores.seo).toMatchObject({ score: 50, earned: 25, warnings: 11 })
    expect(scores.aeo).toMatchObject({ score: 50, earned: 25, warnings: 9 })
    expect(scores.geo).toMatchObject({ score: 50, earned: 15, warnings: 6 })
  })

  it('excludes missing or malformed check results from coverage rather than scoring them as failures', () => {
    const scores = calculatePillarScores({
      c1_robots: { status: 'pass', message: 'ok' },
      c2_llms_txt: { status: 'unknown', message: 'invalid' },
    }, evidenceWithStatus('pass'))

    expect(scores.seo.score).toBeNull()
    expect(scores.seo.passing).toBe(1)
    expect(scores.seo.failing).toBe(0)
    expect(scores.seo.covered).toBe(1)
    expect(scores.seo.checks).toBe(11)
    expect(scores.seo.coverage).toBeCloseTo(12 / 50, 2)
    expect(scores.aeo.score).toBeNull()
    expect(scores.aeo.covered).toBe(0)
    expect(scores.geo.score).toBeNull()
    expect(scores.geo.covered).toBe(0)
  })
})

describe('resolvePillarScores', () => {
  it('calculates a snapshot for legacy scans that do not have one stored', () => {
    const results = resultsWithStatus('pass')

    expect(resolvePillarScores(results)).toEqual(calculatePillarScores(results))
  })

  it('preserves a valid stored snapshot and its historical methodology version', () => {
    const stored = {
      ...calculatePillarScores(resultsWithStatus('pass'), evidenceWithStatus('pass')),
      methodologyVersion: 'historical.v0',
    }

    expect(isPillarScoreSnapshot(stored)).toBe(true)
    expect(resolvePillarScores({ pillarScores: stored })).toBe(stored)
  })

  it('rejects malformed stored data and recalculates safely', () => {
    const results = {
      ...resultsWithStatus('pass'),
      pillarScores: { methodologyVersion: 'broken', seo: { score: 100 } },
    }

    const resolved = resolvePillarScores(results)
    expect(resolved.methodologyVersion).toBe(PILLAR_SCORE_VERSION)
    expect(resolved.seo.score).toBeNull()
  })

  it('reports whether the snapshot came from storage or was recalculated', () => {
    const results = resultsWithStatus('pass')
    const stored = calculatePillarScores(results)

    expect(isPillarScoreStored({ pillarScores: stored })).toBe(true)
    expect(isPillarScoreStored(results)).toBe(false)
    expect(isPillarScoreStored({ pillarScores: { methodologyVersion: 'broken' } })).toBe(false)
  })
})
