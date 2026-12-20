import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { ReportDocument } from '@/components/reports/ReportDocument'
import { ExecutiveReportBody } from '@/components/enterprise/ExecutiveReportBody'
import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'
vi.mock('server-only', () => ({}))

const snapshot = {
  version: 'executive-report.v1', locale: 'en', generatedAt: '2026-10-26T00:00:00Z',
  window: { start: '2026-10-01', end: '2026-10-25' },
  client: { name: '<script>Customer</script>', domain: 'example.com' },
  branding: { name: 'Portal', companyName: 'Agency', primaryColor: '#AABBCC', logoUrl: null, locale: 'en' },
  technical: { score: 80, collection: 'unknown', method: null, scope: 'unknown', recordedAt: '2026-10-25T00:00:00Z' },
  retrieval: { status: 'unavailable', reason: 'no-verified-log-connector' },
  outcomes: {
    search: { clicks: 12, impressions: 200, position: 3, days: 20, through: '2026-10-25' },
    analyticsByCurrency: [{ currency: 'HKD', sessions: 100, conversions: 4, revenue_minor: 500 }],
  },
  visibility: {
    observations: 5, availableObservations: 5, classified: 4, unknown: 1, answerPresence: 0.5, citationShare: 0.2,
    citationCoverage: 1, firstCitationPosition: 2, brandShareOfVoice: 0.4, competitorShareOfVoice: [], volatility: null,
    trustedSources: [], method: 'visibility-report.v1', provenance: 'accepted-provider-ledger', connectorReported: { observations: 0, runs: 0 },
  },
  limitations: [],
}

describe('bilingual executive portal', () => {
  it.each(['en', 'zh-HK'] as const)('renders one document shell and separates evidence safely in %s', lang => {
    const messages = lang === 'en' ? en : zhHK
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale={lang} messages={messages} timeZone="UTC">
        <ReportDocument
          locale={lang}
          mode="public"
          reportType="executive"
          telemetry={false}
          title={messages.enterpriseOS.executive}
          brand={{ name: snapshot.client.name, domain: snapshot.client.domain }}
          preparedBy={{ name: snapshot.branding.companyName }}
          state="approved"
        >
          <ExecutiveReportBody snapshot={snapshot as never} lang={lang} />
        </ReportDocument>
      </NextIntlClientProvider>,
    )
    expect(html).toContain('data-report-document="public"')
    expect(html.match(/<h1\b/g)).toHaveLength(1)
    expect(html).toContain('&lt;script&gt;Customer&lt;/script&gt;')
    expect(html).not.toContain('<script>')
    expect(html).toContain(lang === 'en' ? 'Technical readiness' : '技術準備度')
    expect(html).toContain(lang === 'en' ? 'Observed retrieval' : '已觀察檢索')
    expect(html).toContain(lang === 'en' ? 'Observed outcomes' : '已觀察成效')
    expect(html).toContain('HKD')
    expect(html.split(messages.reportPage.download_pdf)).toHaveLength(2)
  })
})
