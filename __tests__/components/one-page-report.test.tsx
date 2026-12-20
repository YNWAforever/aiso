import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { ReportDocument } from '@/components/reports/ReportDocument'
import { OnePageReportBody } from '@/components/reports/OnePageReport'
import { CHECK_SLOTS } from '@/lib/result/view-model'
import { buildReportPage, reportFixView, reportPrintLayout } from '@/lib/view-models/report-page'
import type { ClientReportSnapshotV1 } from '@/lib/reports/types'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const snapshot: ClientReportSnapshotV1 = {
  snapshotSchemaVersion: 1,
  locale: 'en',
  branding: { agencyName: 'Acme Agency', logoUrl: null, primaryColor: '#123ABC', contactLabel: null, contactUrl: null },
  client: { name: 'Example Client', domain: 'example.com' },
  evidence: { scanDate: '2026-07-21T08:00:00.000Z', evidenceTimestamp: '2026-07-21T08:00:00.000Z' },
  score: { current: 72, grade: 'B', comparisonState: 'comparable', previous: 65, delta: 7, previousScanDate: '2026-07-01T08:00:00.000Z' },
  changes: [{ key: 'c1_robots', label: 'Robots access', kind: 'improved' }, { key: 'c8_sitemap', label: 'Sitemap', kind: 'regressed' }],
  priorityFixes: [
    { key: 'c2_llms_txt', title: 'Resolve failure: c2_llms_txt', rationale: 'The current scan reports a fail for this check.', expectedImpact: 'high', nextStep: 'Review c2_llms_txt and apply the recommended correction.' },
    { key: 'agency-1', title: 'Rewrite the services page', rationale: 'Clients ask about pricing.', expectedImpact: 'medium', nextStep: 'Draft a pricing section.' },
    { key: 'c8_sitemap', title: 'Address regression: Sitemap', rationale: 'This reportable check has regressed since the earlier scan.', expectedImpact: 'high', nextStep: 'Review and improve Sitemap.' },
    { key: 'c4_structured_data', title: 'Review warning: c4_structured_data', rationale: 'x', expectedImpact: 'medium', nextStep: 'y' },
  ],
  executiveSummary: 'The site improved by seven points since the last comparable scan.',
  methodology: 'Scores use checks captured in this scan.',
  checks: Object.fromEntries(CHECK_SLOTS.map((slot, index) => [slot.key, index % 4 === 0 ? 'fail' : index % 4 === 1 ? 'warn' : index % 4 === 2 ? 'pass' : 'not-applicable'])),
  trend: [
    { date: '2026-06-01T08:00:00.000Z', score: 60, comparable: true },
    { date: '2026-06-15T08:00:00.000Z', score: 58, comparable: false },
    { date: '2026-07-01T08:00:00.000Z', score: 65, comparable: true },
    { date: '2026-07-21T08:00:00.000Z', score: 72, comparable: true },
  ],
}

function render(node: React.ReactNode, locale: 'en' | 'zh-HK' = 'en') {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : zh} timeZone="UTC">{node}</NextIntlClientProvider>,
  )
}

function scanDocument(snapshotValue: ClientReportSnapshotV1, options: { mode?: 'print' | 'preview' | 'public'; publishedAt?: string; printable?: boolean } = {}) {
  const mode = options.mode ?? 'print'
  return (
    <ReportDocument
      locale={snapshotValue.locale}
      mode={mode}
      reportType="scan"
      telemetry={false}
      printable={options.printable ?? true}
      printZoom={reportPrintLayout(snapshotValue).zoom}
      title="Client report"
      brand={{ name: snapshotValue.client.name, domain: snapshotValue.client.domain }}
      preparedBy={{ name: snapshotValue.branding.agencyName }}
      publishedAt={options.publishedAt}
      evidenceAt={snapshotValue.evidence.evidenceTimestamp}
      state={mode === 'public' ? 'published' : 'draft'}
    >
      <OnePageReportBody snapshot={snapshotValue} />
    </ReportDocument>
  )
}

describe('report page view-model', () => {
  it('keeps three fixes and re-words only the scan-derived ones', () => {
    const view = buildReportPage(snapshot)
    expect(view.fixes.map(fix => fix.kind)).toEqual(['check', 'custom', 'check'])
    expect(view.fixes[2]).toMatchObject({ checkKey: 'c8_sitemap', reason: 'regressed' })
    // A title that only looks derived, on a key that is not a check, is the agency's own words.
    expect(reportFixView({ key: 'robots', title: 'Resolve failure: robots', rationale: 'r', expectedImpact: 'low', nextStep: 'n' }).kind).toBe('custom')
  })

  it('draws not-applicable as not checked and flags incomparable scans', () => {
    const view = buildReportPage(snapshot)
    expect(view.heatmap).toHaveLength(20)
    expect(view.heatmap!.some(tile => (tile.status as string) === 'not-applicable')).toBe(false)
    expect(view.hasIncomparableScans).toBe(true)
    expect(view.changeCounts).toEqual({ improved: 1, regressed: 1 })
  })
})

describe('OnePageReportBody inside ReportDocument', () => {
  it.each(['en', 'zh-HK'] as const)('displays a fractional score change to score precision in %s', locale => {
    const current = 80.3, previous = 80.1
    const score = { ...snapshot.score, current, previous, delta: current - previous }
    const html = render(scanDocument({ ...snapshot, locale, score }), locale)
    const messages = locale === 'en' ? en : zh
    expect(html).toContain(messages.reports.comparison_delta.replace('{delta}', '+0.2'))
    expect(html).not.toContain(String(score.delta))
  })
  it('renders the ring, trend, heatmap and top three fixes', () => {
    const html = render(scanDocument(snapshot, { publishedAt: '2026-07-22T08:00:00.000Z' }))
    expect(html).toContain('Score 72 out of 100, grade B')
    expect(html).toContain('4 scans, from 60 to 72')
    expect(html).toContain('stroke-dasharray="6 5"')
    expect(html).toContain('Dashed line')
    expect((html.match(/data-testid="check-heatmap"/g) ?? [])).toHaveLength(1)
    expect(html).toContain('llms.txt Present: the scan found this check failing.')
    expect(html).toContain('Rewrite the services page')
    expect(html).toContain('Sitemap Quality: worse than in the earlier scan.')
    expect(html).not.toContain('c2_llms_txt')
    expect(html).not.toContain('Structured Data: the scan found this check needs work')
    expect(html).toContain('1 check improved · 1 regressed')
    expect(html).toContain('Download PDF')
    expect(html).toContain('<h1')
    expect(html).not.toMatch(/AISO/i)
  })

  it.each(['en', 'zh-HK'] as const)('localizes native check titles and preserves recommendation text in %s', locale => {
    const messages = locale === 'en' ? en : zh
    const fix = { key: 'c11_faq', title: 'c11_faq', rationale: 'Answer service questions.', nextStep: 'Review the draft.', expectedImpact: 'medium' as const }
    const html = render(scanDocument({ ...snapshot, priorityFixes: [fix] }), locale)
    expect(html).toContain(`>${messages.checks.c11_faq}</h3>`)
    expect(html).toContain(fix.rationale)
    expect(html).toContain(fix.nextStep)
    expect(html).toContain(messages.reportPage.trend_comparable)
    expect(html).toContain(messages.reportPage.trend_comparison_note)
  })

  it('keeps a legacy stored attribution readable but never renders it', () => {
    const legacy = {
      ...snapshot,
      branding: { ...snapshot.branding, attribution: 'Powered by Fimmick AISO' },
    }
    const html = render(scanDocument(legacy as typeof snapshot))
    expect(html).not.toContain('Powered by Fimmick AISO')
    expect(html).not.toMatch(/AISO/i)
  })

  it('words the report in Traditional Chinese', () => {
    const html = render(scanDocument(snapshot), 'zh-HK')
    expect(html).toContain('首 3 項改善')
    expect(html).toContain('分數走勢')
    expect(html).toContain('所有檢查一覽')
    expect(html).not.toContain('Download PDF')
  })

  it('renders sections only — no h1, no print control and no state or brand chrome', () => {
    const html = render(<OnePageReportBody snapshot={snapshot} />)
    expect(html).not.toContain('<h1')
    expect(html).toContain('<h2')
    expect(html).not.toContain('Download PDF')
    expect(html).not.toContain('data-report-document')
    expect(html).not.toContain('data-testid="report-document"')
  })
})
