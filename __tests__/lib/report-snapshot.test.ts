import { buildScanEvidence, CHECK_VERSIONS, describeEvidenceUrl } from '@/lib/scan-evidence'
import { describe, expect, it } from 'vitest'
import { parseClientReportSnapshot } from '@/lib/reports/client-dto'
import historical from '../fixtures/scan-c19-20261010.json'
import {
  buildClientReportSnapshot,
  replaceExecutiveSummary,
  type ClientReportSnapshotInput,
} from '@/lib/reports/snapshot'

const collectedEvidence=buildScanEvidence({requestedUrl:'https://example.com',evaluatedUrl:'https://example.com',industry:null,region:null,sitemapSource:null,checks:{},observations:[{check:'page',collection:'complete',httpStatus:200,target:{origin:'https://example.com'},provenance:'validated-fetch'}]})
function completeEvidence(verdicts: Record<string, 'fail' | 'warn'> = {}) {
  return buildScanEvidence({
    requestedUrl: 'https://example.com', evaluatedUrl: 'https://example.com', industry: 'technology', region: 'global', sitemapSource: 'fetched',
    checks: Object.fromEntries(Object.keys(CHECK_VERSIONS).map(key => [key, { collection: 'complete', assessment: verdicts[key] ?? 'pass' }])),
    observations: [{ check: 'page', collection: 'complete', httpStatus: 200, target: describeEvidenceUrl('https://example.com') }],
  })
}
const comparableEvidence = completeEvidence()
const input: ClientReportSnapshotInput = {
  locale: 'en',
  branding: {
    agencyName: 'Fimmick', logoUrl: 'https://cdn.example/logo.svg', primaryColor: '#123456',
    contactLabel: 'Contact us', contactUrl: 'https://example.com/contact',
  },
  client: { name: 'Example Client', domain: 'www.Example.com' },
  currentScan: {
    accountId: 'account-secret', domain: 'www.Example.com', createdAt: '2026-07-20T12:00:00.000Z',
    score: 72, grade: 'B', results: { evidence:collectedEvidence, c1_robots: { status: 'pass' }, c2_llms_txt: { status: 'warn' } },
  },
  previousScan: null,
  recommendations: [
    { key: 'robots', title: 'Fix robots', rationale: 'Allow AI crawlers.', expectedImpact: 'high', nextStep: 'Update robots.txt' },
    { key: 'robots-copy', title: 'Fix robots', rationale: 'Allow AI crawlers.', expectedImpact: 'medium', nextStep: 'Update robots.txt' },
    { key: 'llms', title: 'Add llms.txt', rationale: 'Make guidance explicit.', expectedImpact: 'high', nextStep: 'Publish llms.txt' },
  ],
}

describe('client report snapshot', () => {
  it('reads the historical inferred C19 report snapshot verbatim', () => {
    const before = JSON.stringify(historical.report)
    const snapshot = parseClientReportSnapshot(historical.report)
    expect(JSON.stringify(snapshot)).toBe(before)
    expect(snapshot?.score.current).toBe(96.5)
    expect(snapshot?.checks?.c19_topical_authority).toBe('unknown')
  })

  it('describes a complete root-page baseline without inventing an identity limitation', () => {
    const snapshot = buildClientReportSnapshot({ ...input, currentScan: { ...input.currentScan, results: { evidence: comparableEvidence } } })
    expect(snapshot.methodology).toContain('complete')
    expect(snapshot.methodology).toContain('No earlier scan')
    expect(snapshot.methodology).not.toContain('origin-only identity')
  })
  it('discloses the actual method or scope mismatch for complete root-page evidence', () => {
    const otherScope = buildScanEvidence({ requestedUrl: 'https://example.com', evaluatedUrl: 'https://example.com', industry: 'finance', region: 'global', sitemapSource: 'fetched', checks: Object.fromEntries(Object.keys(CHECK_VERSIONS).map(key => [key, { collection: 'complete', assessment: 'pass' }])), observations: [{ check: 'page', collection: 'complete', httpStatus: 200, target: describeEvidenceUrl('https://example.com') }] })
    const snapshot = buildClientReportSnapshot({ ...input, currentScan: { ...input.currentScan, results: { evidence: comparableEvidence } }, previousScan: { ...input.currentScan, createdAt: '2026-07-19T12:00:00.000Z', results: { evidence: otherScope } } })
    expect(snapshot.score.comparisonState).toBe('not_comparable')
    expect(snapshot.methodology).toContain('different methods or scope')
    expect(snapshot.methodology).not.toContain('origin-only identity')
  })
  it.each(['en', 'zh-HK'] as const)('does not compare partial origin-only scans or invent regression fixes in %s', locale => {
    const redactedEvidence = buildScanEvidence({ requestedUrl: 'https://example.com/page', evaluatedUrl: 'https://example.com/page', industry: 'technology', region: 'global', sitemapSource: 'fetched', checks: {}, observations: [{ check: 'page', collection: 'complete', httpStatus: 200, target: describeEvidenceUrl('https://example.com/page') }] })
    const snapshot = buildClientReportSnapshot({ ...input, locale, recommendations: [], currentScan: { ...input.currentScan, results: { evidence: redactedEvidence } }, previousScan: {
      ...input.currentScan, score: 75, createdAt: '2026-07-19T12:00:00.000Z',
      results: { evidence: redactedEvidence, c1_robots: { status: 'fail' }, c2_llms_txt: { status: 'pass' } },
    } })
    expect(snapshot.score).toEqual({ current: 72, grade: 'B', comparisonState: 'not_comparable' })
    expect(snapshot.changes).toEqual([])
    expect(snapshot.priorityFixes.some(fix => /regression|regressed/i.test(fix.title + fix.rationale))).toBe(false)
    expect(snapshot.executiveSummary).toContain(locale === 'en' ? 'not comparable' : '不具可比性')
    expect(snapshot.methodology).toContain(locale === 'en' ? 'origin-only' : '網站來源')
    expect(snapshot.methodology).toContain(locale === 'en' ? 'partial' : '部分')
  })
  it('uses schema version one and produces deterministic JSON-safe output', () => {
    const first = buildClientReportSnapshot(input)
    const second = buildClientReportSnapshot(input)

    expect(first.snapshotSchemaVersion).toBe(1)
    expect(first).toEqual(second)
    expect(first.branding).not.toHaveProperty('attribution')
    expect(JSON.stringify(first)).not.toMatch(/AISO/i)
  })

  it('omits comparison fields for a baseline and includes only supported evidence in English', () => {
    const snapshot = buildClientReportSnapshot(input)

    expect(snapshot.score).toEqual({ current: 72, grade: 'B', comparisonState: 'baseline' })
    expect(snapshot.executiveSummary).toContain('baseline')
    expect(snapshot.executiveSummary).not.toMatch(/revenue|ranking|traffic|citation|competitor|AI platform/i)
  })

  it('computes a signed score delta and deterministic zh-HK summary for comparable scans', () => {
    const snapshot = buildClientReportSnapshot({
      ...input,
      locale: 'zh-HK',
      currentScan: { ...input.currentScan, results: { evidence: comparableEvidence, c1_robots: { status: 'pass' }, c2_llms_txt: { status: 'warn' } } },
      previousScan: {
        ...input.currentScan,
        createdAt: '2026-07-19T12:00:00.000Z',
        score: 65,
        results: { evidence: completeEvidence({ c1_robots: 'fail', c2_llms_txt: 'warn' }) },
      },
    })

    expect(snapshot.score).toEqual({
      current: 72, grade: 'B', comparisonState: 'comparable', previous: 65, delta: 7,
      previousScanDate: '2026-07-19T12:00:00.000Z',
    })
    expect(snapshot.executiveSummary).toContain('目前分數')
    expect(snapshot.executiveSummary).not.toMatch(/收入|排名|流量|競爭對手|AI 平台/)
  })

  it('orders fixes ahead of regressions, failures, and warnings; deduplicates equivalent fixes; and caps at five', () => {
    const snapshot = buildClientReportSnapshot({
      ...input,
      currentScan: { ...input.currentScan, results: { evidence: completeEvidence({ c1_robots: 'fail', c2_llms_txt: 'warn' }) } },
      previousScan: { ...input.currentScan, createdAt: '2026-07-19T12:00:00.000Z', score: 75, results: { evidence:comparableEvidence, c1_robots: { status: 'pass' }, c2_llms_txt: { status: 'pass' } } },
      recommendations: Array.from({ length: 7 }, (_, index) => ({
        key: `fix-${index}`, title: index < 2 ? 'Fix robots' : `Fix ${index}`,
        rationale: index < 2 ? 'Allow AI crawlers.' : `Rationale ${index}`,
        expectedImpact: 'high' as const, nextStep: index < 2 ? 'Update robots.txt' : `Do ${index}`,
      })),
    })

    expect(snapshot.priorityFixes).toHaveLength(5)
    expect(snapshot.priorityFixes.filter(fix => fix.title === 'Fix robots')).toHaveLength(1)
    expect(snapshot.changes.filter(change => change.kind === 'regressed').map(change => change.key)).toEqual(['c1_robots', 'c2_llms_txt'])
  })

  it('includes GEO regressions and baseline fixes for confirmed GEO failures', () => {
    const results = { evidence: completeEvidence({ c20_chunkability: 'fail' }) }
    const currentScan = { ...input.currentScan, score: 95, results }
    const previousScan = { ...currentScan, createdAt: '2026-07-19T12:00:00.000Z', score: 100, results: { evidence: comparableEvidence } }
    const report = buildClientReportSnapshot({ ...input, currentScan, previousScan, recommendations: [] })
    expect(report.changes).toContainEqual({ key: 'c20_chunkability', label: 'Chunkability', kind: 'regressed' })
    expect(report.priorityFixes[0]).toMatchObject({ key: 'c20_chunkability', title: 'Address regression: Chunkability' })
    const baseline = buildClientReportSnapshot({ ...input, currentScan, recommendations: [] })
    expect(baseline.priorityFixes[0]).toMatchObject({ key: 'c20_chunkability', expectedImpact: 'high' })
  })

  it('withholds fallback fixes when a failed lookup has an unverified verdict', () => {
    const results = { evidence: collectedEvidence, c2_llms_txt: { status: 'fail', diagnostic: { collection: 'failed' } } }
    const report = buildClientReportSnapshot({ ...input, currentScan: { ...input.currentScan, results }, recommendations: [] })
    expect(report.checks?.c2_llms_txt).toBe('unknown')
    expect(report.priorityFixes).toEqual([])
  })

  it('does not carry account, raw scan, model, prompt, assignee, or HTML fields into the public snapshot', () => {
    const snapshot = buildClientReportSnapshot({
      ...input,
      currentScan: { ...input.currentScan, results: { evidence:collectedEvidence, c1_robots: { status: 'pass', raw: '<b>secret</b>' }, prompt: 'secret', model: 'model', assignee: 'person' } },
    }) as unknown as Record<string, unknown>

    const serialized = JSON.stringify(snapshot)
    expect(serialized).not.toMatch(/account-secret|prompt|model|assignee|<b>secret<\/b>/i)
  })


  it('renders truthful zh-HK summary text at runtime', () => {
    const snapshot = buildClientReportSnapshot({ ...input, locale: 'zh-HK', currentScan: {
      ...input.currentScan, results: {
        evidence: comparableEvidence,
        c18_factual_density_data: { uniquenessStatus: 'observed', uniquenessScore: 90, qualityScore: 90 },
        c19_topical_authority: { status: 'pass', message: 'topical_authority_pass', diagnostic: { collection: 'complete' } },
      },
    } })
    expect(Object.values(snapshot.checks!).filter(status => status === 'pass')).toHaveLength(20)

    expect(snapshot.executiveSummary).toBe('本次掃描的基準分數為 72 分，可供日後比較。')
  })

  it.each([
    ['observed', { status: 'pass', message: 'topical_authority_pass', diagnostic: { collection: 'complete' } }, 'pass', 20],
    ['inferred', { status: 'pass', message: 'topical_authority_pass', diagnostic: { collection: 'partial', reason: 'inferred-only' } }, 'unknown', 19],
    ['unavailable', { status: 'pass', message: 'topical_authority_pass', diagnostic: { collection: 'complete', reason: 'provider-fallback' } }, 'unknown', 19],
    ['legacy', { status: 'pass', message: 'topical_authority_pass' }, 'unknown', 19],
    ['missing', undefined, 'unknown', 19],
  ] as const)('applies the observed C19 rule to new reports without rewriting saved scores: %s', (_name, c19, expectedC19, expectedPasses) => {
    const results = {
      evidence: comparableEvidence,
      c18_factual_density_data: { uniquenessStatus: 'observed', uniquenessScore: 90, qualityScore: 90 },
      c19_topical_authority: c19,
    }
    const before = structuredClone(results)
    const snapshot = buildClientReportSnapshot({ ...input, currentScan: { ...input.currentScan, results } })
    expect(snapshot.checks?.c19_topical_authority).toBe(expectedC19)
    expect(Object.values(snapshot.checks!).filter(status => status === 'pass')).toHaveLength(expectedPasses)
    expect(snapshot.score).toEqual({ current: 72, grade: 'B', comparisonState: 'baseline' })
    expect(results).toEqual(before)
  })

  it.each([
    { client: { ...input.client, domain: 'other.example' } },
    { previousScan: { ...input.currentScan, accountId: 'other-account', createdAt: '2026-07-19T12:00:00.000Z' } },
    { previousScan: { ...input.currentScan, domain: 'other.example', createdAt: '2026-07-19T12:00:00.000Z' } },
    { previousScan: { ...input.currentScan, createdAt: '2026-07-20T12:00:00.000Z' } },
    { previousScan: { ...input.currentScan, createdAt: '2026-07-21T12:00:00.000Z' } },
    { currentScan: { ...input.currentScan, createdAt: '2026/07/20' } },
  ])('rejects mismatched account, domain, chronology, and non-ISO scan evidence', overrides => {
    expect(() => buildClientReportSnapshot({ ...input, ...overrides })).toThrow()
  })

  it('deduplicates recommendation, regression, and failure fixes for the same reportable check', () => {
    const snapshot = buildClientReportSnapshot({
      ...input,
      currentScan: { ...input.currentScan, results: { evidence:collectedEvidence, c1_robots: { status: 'fail' } } },
      previousScan: { ...input.currentScan, createdAt: '2026-07-19T12:00:00.000Z', results: { evidence:collectedEvidence, c1_robots: { status: 'pass' } } },
      recommendations: [{ key: 'c1_robots', title: 'Address robots access', rationale: 'The check requires attention.', expectedImpact: 'high', nextStep: 'Update robots access.' }],
    })

    expect(snapshot.priorityFixes.filter(fix => fix.key.includes('c1_robots'))).toHaveLength(1)
  })

  it('allows only a normalized 40-1200 character edited summary', () => {
    const snapshot = buildClientReportSnapshot(input)
    const edited = replaceExecutiveSummary(snapshot, `  ${'Clear evidence-based summary. '.repeat(2)}  `)

    expect(edited.executiveSummary).toBe('Clear evidence-based summary. Clear evidence-based summary.')
    expect(() => replaceExecutiveSummary(snapshot, 'too short')).toThrow()
    expect(() => replaceExecutiveSummary(snapshot, `${'x'.repeat(40)}\u0001`)).toThrow()
    expect(() => replaceExecutiveSummary(snapshot, `${'x'.repeat(40)}\u0080`)).toThrow()
    expect(() => replaceExecutiveSummary(snapshot, `${'x'.repeat(40)}\u009f`)).toThrow()
  })
})

it('UC05 refuses a new scored export over recorded failed collection',()=>{
 const evidence=buildScanEvidence({requestedUrl:'https://example.com',evaluatedUrl:'https://example.com',industry:null,region:null,sitemapSource:'unknown',checks:{},observations:[{check:'page',collection:'failed',httpStatus:503,target:{origin:'https://example.com'}}]})
 expect(()=>buildClientReportSnapshot({...input,currentScan:{...input.currentScan,results:{...input.currentScan.results as Record<string,unknown>,evidence}}})).toThrow(/collection/i)
})

it('new scored exports refuse unknown current and previous collection',()=>{expect(()=>buildClientReportSnapshot({...input,currentScan:{...input.currentScan,results:{c1_robots:{status:'pass'}}}})).toThrow(/Unverified collection/);expect(()=>buildClientReportSnapshot({...input,previousScan:{...input.currentScan,createdAt:'2026-07-19T12:00:00.000Z',results:{c1_robots:{status:'pass'}}}})).toThrow(/Unverified collection/)})
