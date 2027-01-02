import { describe, expect, it, vi } from 'vitest'
import { buildPublicResultSummary, canViewFullResult } from '@/lib/result-access'
import { buildScanEvidence } from '@/lib/scan-evidence'
import * as checkPriority from '@/lib/view-models/check-priority'

const scan = {
  id: 'scan-1',
  account_id: null,
  domain: 'example.com',
  score: 62,
  grade: 'C',
  industry: 'technology',
  region: 'HK',
  created_at: '2026-07-16T00:00:00.000Z',
  results: {
    evidence: buildScanEvidence({ requestedUrl: 'https://example.com', evaluatedUrl: 'https://example.com', industry: 'technology', region: 'HK', sitemapSource: 'fetched',
      observations: [{check:'page',collection:'complete',httpStatus:200,target:{origin:'https://example.com'}}], checks: { c2_llms_txt: { assessment: 'fail', collection: 'complete' } } }),
    c1_robots: { status: 'pass', message: 'robots_ai_allowed', details: 'private raw evidence' },
    c2_llms_txt: { status: 'fail', message: 'llms_txt_missing', details: 'private remediation detail' },
    c3_bot_access: { status: 'pass', message: 'bots_all_accessible' },
    c4_structured_data: { status: 'pass', message: 'structured_data_found' },
    c5_extractability: { status: 'pass', message: 'extractability_good' },
  },
} as const

describe('result access', () => {
  it('marks a historical failed page collection as unscorable', () => {
    const evidence=buildScanEvidence({requestedUrl:'https://example.com',evaluatedUrl:'https://example.com',industry:null,region:null,sitemapSource:'unknown',checks:{},
      observations:[{check:'page',collection:'failed',httpStatus:503,target:{origin:'https://example.com'}}]})
    for (const storedScore of [62, null]) {
      expect(buildPublicResultSummary({ ...scan, score: storedScore, results: { ...scan.results, evidence } })).toMatchObject({
        collectionFailed: true, score: null, grade: null,
        teaser: { projectedScore: null, projectedGrade: null, headlineStat: { type: 'evidence_needed' } },
      })
    }
  })
  it('unlocks only for the owning account', () => {
    expect(canViewFullResult('account-1', 'account-1')).toBe(true)
    expect(canViewFullResult('account-1', 'account-2')).toBe(false)
    expect(canViewFullResult(null, 'account-1')).toBe(false)
    expect(canViewFullResult('account-1', null)).toBe(false)
  })

  it('returns a teaser without the full results object', () => {
    const summary = buildPublicResultSummary(scan)
    expect(summary.domain).toBe('example.com')
    expect(summary.score).toBe(62)
    expect(summary.topIssueKey).toBe('c2_llms_txt')
    expect(summary.topIssueStatus).toBe('fail')
    expect(summary).not.toHaveProperty('results')
    expect(JSON.stringify(summary)).not.toContain('private remediation detail')
  })

  it('carries per-check verdicts from collection evidence only, without messages or details', () => {
    const summary = buildPublicResultSummary(scan)
    // c2 has complete evidence; the others have stored statuses but no evidence, so they stay unknown.
    expect(summary.checks.c2_llms_txt).toBe('fail')
    expect(summary.checks.c1_robots).toBe('unknown')
    expect(Object.keys(summary.checks)).toHaveLength(20)
    expect(new Set(Object.values(summary.checks))).toEqual(new Set(['fail', 'unknown']))
    const serialized = JSON.stringify(summary.checks)
    for (const leak of ['llms_txt_missing', 'robots_ai_allowed', 'private']) expect(serialized).not.toContain(leak)
  })

  it('keeps an observed C19 pass and marks an inferred pass not-verifiable in confirmed check inputs', () => {
    const evidence = buildScanEvidence({
      requestedUrl: 'https://example.com', evaluatedUrl: 'https://example.com',
      industry: 'technology', region: 'HK', sitemapSource: 'fetched',
      observations: scan.results.evidence.observations,
      checks: { c19_topical_authority: { assessment: 'pass', collection: 'complete' } },
    })
    const topical = { status: 'pass', message: 'topical_authority_pass' } as const
    const confirmed = vi.spyOn(checkPriority, 'resolveCheckPriorities')
    try {
      const observed = buildPublicResultSummary({ ...scan, results: {
        ...scan.results, evidence, c19_topical_authority: { ...topical, diagnostic: { collection: 'complete' } },
      } })
      expect(confirmed.mock.calls[0][0].c19_topical_authority).toMatchObject({
        applicability: 'applicable', assessment: 'pass',
      })
      expect(observed.checks.c19_topical_authority).toBe('pass')

      confirmed.mockClear()
      const inferred = buildPublicResultSummary({ ...scan, results: {
        ...scan.results, evidence,
        c19_topical_authority: { ...topical, diagnostic: { collection: 'partial', reason: 'inferred-only' } },
      } })
      expect(confirmed.mock.calls[0][0].c19_topical_authority).toMatchObject({
        applicability: 'not-verifiable', assessment: 'not-verifiable',
      })
      expect(inferred.checks.c19_topical_authority).toBe('unknown')
    } finally {
      confirmed.mockRestore()
    }
  })
})
