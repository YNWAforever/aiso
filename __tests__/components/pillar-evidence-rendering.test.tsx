import { describe, expect, it } from 'vitest'
import { PillarScoreCards } from '@/components/PillarScoreCards'
import { ScanEvidencePanel } from '@/components/result/ScanEvidencePanel'
import type { OwnedResultEvidence } from '@/lib/result-evidence'
import { renderWithIntl } from '../helpers/intl'
import { PILLAR_SCORE_VERSION } from '@/lib/pillar-scores'

const metrics = { earned: 0, maximum: 50, coverage: 0, checks: 11, covered: 0, passing: 0, warnings: 0, failing: 0 }
const snapshot = (state: 'insufficient_evidence' | 'provisional' | 'scored', score: number | null, coverage: number) => ({
  methodologyVersion: '2026-09-05.v2',
  ...Object.fromEntries(['seo', 'aeo', 'geo'].map(key => [key, { ...metrics, state, score, coverage }])),
})

describe('pillar evidence rendering', () => {
  it('suppresses numeric scores and progress bars when evidence is absent', () => {
    const html = renderWithIntl(<PillarScoreCards results={{}} />)
    expect(html).toContain('Insufficient evidence')
    expect(html).not.toContain('role="progressbar"')
    expect(html).not.toContain('/100')
    expect(html).toContain('Weighted coverage: 0%')
    expect(html).toContain('2026-09-05.v2')
    expect(html).toContain('Recalculated')
  })
  it('labels provisional and scored snapshots and preserves a measured zero', () => {
    const provisional = renderWithIntl(<PillarScoreCards results={{ pillarScores: snapshot('provisional', 0, 0.7) }} />)
    expect(provisional).toContain('Provisional')
    expect(provisional).toContain('aria-valuenow="0"')
    expect(provisional).toContain('Weighted coverage: 70%')
    const scored = renderWithIntl(<PillarScoreCards results={{ pillarScores: snapshot('scored', 0, 0.9) }} locale="zh-HK" />, 'zh-HK')
    expect(scored).toContain('已評分')
  })
  it('labels immutable historical snapshots separately', () => {
    const legacy = { methodologyVersion: '2026-08-30.v1', ...Object.fromEntries(['seo','aeo','geo'].map(key => [key, { ...metrics, score: 42 }])) }
    const html = renderWithIntl(<PillarScoreCards results={{ pillarScores: legacy }} />)
    expect(html).toContain('Historical stored score')
    expect(html).not.toContain('Recalculated')
  })

  it.each([
    ['legacy', undefined],
    ['inferred', { collection: 'partial', reason: 'inferred-only' }],
  ] as const)('does not count a %s C19 pass on a stored GEO card while preserving its score and snapshot', (_name, diagnostic) => {
    const stored = {
      methodologyVersion: PILLAR_SCORE_VERSION,
      seo: { earned: 0, maximum: 50, coverage: 0, checks: 11, covered: 0, passing: 0, warnings: 0, failing: 0, state: 'insufficient_evidence' as const, score: null },
      aeo: { earned: 0, maximum: 50, coverage: 0, checks: 9, covered: 0, passing: 0, warnings: 0, failing: 0, state: 'insufficient_evidence' as const, score: null },
      geo: { earned: 7, maximum: 30, coverage: 1, checks: 6, covered: 6, passing: 1, warnings: 0, failing: 5, state: 'scored' as const, score: 23 },
    }
    const results = {
      pillarScores: stored,
      c19_topical_authority: { status: 'pass', message: 'topical_authority_pass', ...(diagnostic ? { diagnostic } : {}) },
      c20_chunkability: { status: 'fail', message: 'chunks_missing' },
    }
    const before = structuredClone(results)
    for (const [locale, expected] of [['en', '0 pass ·'], ['zh-HK', '0 通過 ·']] as const) {
      const html = renderWithIntl(<PillarScoreCards results={results} />, locale)
      const geo = html.match(/<article[^>]*data-pillar="geo"[\s\S]*?<\/article>/)?.[0] ?? ''
      expect(geo).toContain(expected)
      expect(geo).toContain('>23<span')
      expect(html).toContain(locale === 'en' ? 'Stored scan diagnostic' : '已儲存的掃描診斷')
    }
    expect(results).toEqual(before)
    expect(stored.geo).toMatchObject({ passing: 1, score: 23 })
  })

  it('keeps a stored GEO pass from another check when evidence shows C19 was not covered', () => {
    const stored = {
      methodologyVersion: PILLAR_SCORE_VERSION,
      seo: { earned: 0, maximum: 50, coverage: 0, checks: 11, covered: 0, passing: 0, warnings: 0, failing: 0, state: 'insufficient_evidence' as const, score: null },
      aeo: { earned: 0, maximum: 50, coverage: 0, checks: 9, covered: 0, passing: 0, warnings: 0, failing: 0, state: 'insufficient_evidence' as const, score: null },
      geo: { earned: 7, maximum: 30, coverage: 7 / 30, checks: 6, covered: 1, passing: 1, warnings: 0, failing: 0, state: 'insufficient_evidence' as const, score: null },
    }
    const results = {
      pillarScores: stored,
      evidence: { checks: {
        c19_topical_authority: { collection: 'partial', applicability: 'applicable', assessment: 'pass' },
        c20_chunkability: { collection: 'complete', applicability: 'applicable', assessment: 'pass' },
      } },
      c19_topical_authority: { status: 'pass', message: 'topical_authority_pass', diagnostic: { collection: 'partial', reason: 'inferred-only' } },
      c20_chunkability: { status: 'pass', message: 'chunks_good' },
    }
    const html = renderWithIntl(<PillarScoreCards results={results} />)
    const geo = html.match(/<article[^>]*data-pillar="geo"[\s\S]*?<\/article>/)?.[0] ?? ''
    expect(geo).toContain('1 pass ·')
  })

  it('keeps a verified observed C19 pass on the stored GEO card', () => {
    const stored = {
      methodologyVersion: PILLAR_SCORE_VERSION,
      seo: { earned: 0, maximum: 50, coverage: 0, checks: 11, covered: 0, passing: 0, warnings: 0, failing: 0, state: 'insufficient_evidence' as const, score: null },
      aeo: { earned: 0, maximum: 50, coverage: 0, checks: 9, covered: 0, passing: 0, warnings: 0, failing: 0, state: 'insufficient_evidence' as const, score: null },
      geo: { earned: 7, maximum: 30, coverage: 1, checks: 6, covered: 6, passing: 1, warnings: 0, failing: 5, state: 'scored' as const, score: 23 },
    }
    const results = {
      pillarScores: stored,
      evidence: { checks: {
        c19_topical_authority: { collection: 'complete', applicability: 'applicable', assessment: 'pass' },
      } },
      c19_topical_authority: { status: 'pass', message: 'topical_authority_pass', diagnostic: { collection: 'complete' } },
      c20_chunkability: { status: 'fail', message: 'chunks_missing' },
    }
    const before = structuredClone(results)
    for (const [locale, expected] of [['en', '1 pass ·'], ['zh-HK', '1 通過 ·']] as const) {
      const html = renderWithIntl(<PillarScoreCards results={results} />, locale)
      const geo = html.match(/<article[^>]*data-pillar="geo"[\s\S]*?<\/article>/)?.[0] ?? ''
      expect(geo).toContain(expected)
      expect(geo).toContain('>23<span')
    }
    expect(results).toEqual(before)
  })
})

describe('owned evidence panel', () => {
  const evidence = { collection: 'partial', completedPages: 1, collectedAt: '2026-09-05T00:00:00Z', limited: true, scannerVersion: 'scanner-v1', methodologyVersion: 'method-v1', checks: [{ key: 'c1_robots', collection: 'failed', assessment: 'not-verifiable' }], pillarInputs: {} } as OwnedResultEvidence
  it('renders collection limits without implying a comparable improvement', () => {
    const html = renderWithIntl(<ScanEvidencePanel evidence={evidence} />)
    expect(html).toContain('Partial')
    expect(html).toContain('Not verifiable')
    expect(html).toContain('origin-only')
    expect(html).toContain('No comparable improvement claim')
    expect(html).toContain('scanner-v1')
  })
  it('renders missing timestamps as unknown', () => {
    const html = renderWithIntl(<ScanEvidencePanel evidence={{ ...evidence, collectedAt: null }} />)
    expect(html).toContain('Unknown')
    expect(html).not.toContain('<time')
  })
  it('localizes unknown collection and unavailable historic evidence', () => {
    const html = renderWithIntl(<ScanEvidencePanel evidence={null} />, 'zh-HK')
    expect(html).toContain('未有可核實的採集證據')
    expect(html).not.toContain('0%')
  })
})
