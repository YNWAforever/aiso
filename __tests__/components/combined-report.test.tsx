import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { CombinedReportDocument } from '@/components/reports/CombinedReport'
import type { CombinedReportData } from '@/lib/reports/combined'
import { buildCombinedScanView } from '@/lib/reports/combined-view'
import { buildScanEvidence } from '@/lib/scan-evidence'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const historicalOrphan = { hasOrphanPages: 987 }
const report: CombinedReportData = {
  client: { name: 'Sino Group', domain: 'sino.com' },
  branding: null,
  activeQuestions: 4,
  generatedAt: '2026-11-18T02:00:00.000Z',
  scan: {
    state: 'recorded',
    scanId: 'scan-1',
    score: 48,
    grade: 'F',
    scannedAt: '2026-11-17T15:03:59.776Z',
    collectionFailed: false,
    counts: { pass: 2, warn: 1, fail: 1, unknown: 16, notApplicable: 0, total: 20 },
    potentialScore: 52.5,
    buckets: [
      { key: 'core', earned: 20, max: 45 },
      { key: 'extended', earned: 12, max: 30 },
      { key: 'geo', earned: 8, max: 25 },
    ],
    checks: [
      { key: 'c1_robots', status: 'fail', bucket: 'core', weight: 10, finding: 'robots_ai_blocked', action: 'Check the intended crawler policies.' },
      { key: 'c2_llms_txt', status: 'pass', bucket: 'core', weight: 8 },
      { key: 'c3_bot_access', status: 'warn', bucket: 'core', weight: 9, finding: 'bots_partially_blocked', action: 'Review your CDN rules.' },
    ],
    issues: [{ key: 'c1_robots', status: 'fail', title: 'Review crawler rules', nextStep: 'Check the intended crawler policies.', points: 10 }],
    geo: {
      c17: { qualityScore: 10, citationsPerThousandWords: 147.1, totalLinks: 5, externalLinks: 5, authorityBreakdown: { tier1: 0, tier2: 0, tier3: 0, other: 1 } },
      c18: { qualityScore: 21.5, numberDensity: 0, namedEntityDensity: 23.5, dateReferences: 0, uniquenessScore: 15, uniquenessStatus: 'observed', hasComparativeData: false, hasTimeSeriesData: false },
      c19: { topicalCoverageScore: 93, totalClusters: 5, ...historicalOrphan },
      c19State: 'observed',
      c20: { totalChunks: 0, avgChunkLength: 0, optimalChunkRatio: 0, hasFaqStyle: false },
    },
    trustSignals: { version: '2026-10-10.v1', signals: [{ key: 'author', status: 'fail' }, { key: 'https', status: 'pass' }] },
  },
  pulse: {
    state: 'recorded',
    week: '2026-11-10',
    answers: 6,
    brandMentions: 3,
    brandShare: 50,
    change: 4.2,
    platforms: [{ key: 'gpt-4o', answers: 3, mentions: 2, share: 66.7 }],
    prompts: [{ question: 'What should I eat?', answers: 6, brandMentions: 3 }],
    competitors: [{ label: 'Rival', mentions: 2, share: 33.3 }],
  },
}

function render(data: CombinedReportData, locale: 'en' | 'zh-HK' = 'en') {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : zh} timeZone="Asia/Hong_Kong">
      <CombinedReportDocument report={data} clientId="client-1" locale={locale} mode="print" />
    </NextIntlClientProvider>,
  )
}

describe('CombinedReportDocument', () => {
  it.each([
    ['en', 'Some saved mentions use a name shared by more than one competitor. They are not assigned to either competitor.'],
    ['zh-HK', '部分已儲存的提及使用了多於一名競爭對手的共用名稱，因此未計入任何一方。'],
  ] as const)('shows the shared ambiguity note once in %s when ambiguity was encountered', (locale, note) => {
    if (report.pulse.state !== 'recorded') throw new Error('expected Pulse fixture')
    const html = render({ ...report, pulse: { ...report.pulse, ambiguous: true } }, locale)
    expect(html.split(note)).toHaveLength(2)
    expect(render({ ...report, pulse: { ...report.pulse, ambiguous: false } }, locale)).not.toContain(note)
    expect(render(report, locale)).not.toContain(note)
  })

  it('renders the scan and Pulse sections on one printable report without AISO', () => {
    const html = render(report)
    expect((html.match(/<h1/g) ?? [])).toHaveLength(1)
    expect(html).toContain('Scan + Pulse report')
    expect(html).toContain('Sino Group')
    expect(html).toContain('Website scan')
    expect(html).toContain('Score 48 / 100')
    expect(html).toContain('Score after the three priority fixes: 52.5 / 100')
    expect(html).toContain('data-testid="check-heatmap"')
    expect(html).toContain('Review crawler rules')
    expect(html).toContain('All 20 checks')
    expect(html).toContain('AI bots are blocked')
    expect(html).toContain('GEO detail')
    expect(html).toContain('Citation Density &amp; Authority')
    expect(html).toContain('Trust and E-E-A-T signals')
    expect(html).not.toMatch(/orphan/i)
    expect(html).not.toContain('987')
    expect(html).toContain('Pulse baseline')
    expect(html).toContain('ChatGPT')
    expect(html).toContain('Rival')
    expect(html).toContain('4.2 points vs the previous week')
    expect(html).toContain('What should I eat?')
    expect(html).not.toMatch(/AISO/i)
  })

  it.each(['en', 'zh-HK'] as const)('labels inferred topical coverage and suppresses historical orphan values in %s', locale => {
    if (report.scan.state !== 'recorded') throw new Error('expected scan fixture')
    const html = render({
      ...report,
      scan: {
        ...report.scan,
        geo: {
          ...report.scan.geo,
          c19: { topicalCoverageScore: 18, totalClusters: 0, ...historicalOrphan },
          c19State: 'inferred',
        },
      },
    }, locale)
    const labels = locale === 'en' ? en.geoDetail : zh.geoDetail
    expect(html).toContain(labels.c19Inferred)
    expect(html).toContain(labels.coverageEstimate)
    expect(html).toContain(locale === 'en' ? 'Inferred topic clusters' : '推論主題群組')
    expect(html).toContain('>0</dd>')
    expect(html).not.toMatch(/orphan|孤立頁面/i)
    expect(html).not.toContain('987')
    expect(html).not.toContain(labels.c19Unavailable)
  })

  it.each(['en', 'zh-HK'] as const)('qualifies the print check row and drops historical topical detail in %s', locale => {
    const results = {
      evidence: buildScanEvidence({
        requestedUrl: 'https://catalog.example', evaluatedUrl: 'https://catalog.example',
        industry: null, region: null, sitemapSource: 'fetched',
        checks: { c19_topical_authority: { assessment: 'fail', collection: 'partial' } },
        observations: [{ check: 'page', collection: 'complete', httpStatus: 200, target: { origin: 'https://catalog.example' } }],
      }),
      c19_topical_authority: {
        status: 'fail', message: 'topical_authority_fail', details: '0 clusters detected',
        diagnostic: { collection: 'partial', reason: 'inferred-only' },
      },
      c19_topical_authority_data: { topicalCoverageScore: 18, totalClusters: 0, ...historicalOrphan },
    }
    const before = JSON.stringify(results)
    const scan = buildCombinedScanView({
      id: 'scan-1', domain: 'catalog.example', createdAt: report.generatedAt,
      score: 48, grade: 'F', accountId: 'account-1', results,
    }, locale)
    if (scan.state !== 'recorded') throw new Error('expected scan fixture')
    const messages = locale === 'en' ? en : zh
    const html = render({ ...report, scan }, locale)
    expect(html).toContain(messages.checkItem.topicalInferred.replace('{message}', messages.checks.topical_authority_fail))
    expect(html).not.toMatch(/0 clusters detected|orphan|孤立頁面|987/i)
    expect(JSON.stringify(scan)).not.toContain(results.c19_topical_authority.details)
    expect(JSON.stringify(results)).toBe(before)
  })

  it.each(['en', 'zh-HK'] as const)('keeps a legacy topical record unverifiable and free of orphan claims in %s', locale => {
    if (report.scan.state !== 'recorded') throw new Error('expected scan fixture')
    const html = render({
      ...report,
      scan: { ...report.scan, geo: { ...report.scan.geo, c19State: undefined, c19: { topicalCoverageScore: 20, totalClusters: 1, ...historicalOrphan } } },
    }, locale)
    const labels = locale === 'en' ? en.geoDetail : zh.geoDetail
    expect(html).toContain(labels.c19Legacy)
    expect(html).not.toContain(labels.coverageScore)
    expect(html).not.toMatch(/orphan|孤立頁面/i)
    expect(html).not.toContain('987')
  })

  it.each(['en', 'zh-HK'] as const)('renders measured ratios and distinguishes unavailable GEO evidence in %s', locale => {
    if (report.scan.state !== 'recorded') throw new Error('expected scan fixture')
    const geo = {
      c18: { qualityScore: 53, uniquenessScore: 50, numberDensity: 7 },
      c19: { topicalCoverageScore: 0, totalClusters: 0 },
      c19State: 'unavailable' as const,
      c20: { optimalChunkRatio: 1 },
    }
    const html = render({ ...report, scan: { ...report.scan, geo } }, locale)
    const labels = locale === 'en' ? en.geoDetail : zh.geoDetail
    expect(html).toContain('>100%</dd>')
    expect(html).toContain(labels.c18Legacy)
    expect(html).toContain(labels.numberDensity)
    expect(html).not.toMatch(/(?:50|53)\/100/)
    expect(html).toContain(labels.c19Unavailable)
    expect(html).not.toContain(labels.coverageScore)
    expect(html).not.toContain((locale === 'en' ? en : zh).combinedReport.geo_clusters)
  })

  it('shows explicit empty states instead of zeros when data is absent', () => {
    const html = render({
      ...report,
      scan: { state: 'none' },
      pulse: { state: 'none' },
      activeQuestions: 0,
    })
    expect(html).toContain('No saved website scan yet.')
    expect(html).toContain('No completed Pulse baseline yet.')
    expect(html).not.toContain('data-testid="check-heatmap"')
    expect(html).not.toContain('Mention rate')
  })

  it('renders in Traditional Chinese without AISO', () => {
    const html = render(report, 'zh-HK')
    expect(html).toContain('掃描 + Pulse 報告')
    expect(html).toContain('網站掃描')
    expect(html).toContain('Pulse 基準')
    expect(html).not.toMatch(/AISO/i)
  })
})
