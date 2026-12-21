import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { ReportDocument } from '@/components/reports/ReportDocument'
import { OnePageReportBody } from '@/components/reports/OnePageReport'
import { CombinedReportDocument } from '@/components/reports/CombinedReport'
import { MonthlyReportDocument } from '@/components/monthly-report/MonthlyReportDocument'
import { ExecutiveReportBody } from '@/components/enterprise/ExecutiveReportBody'
import { sampleReportSnapshot } from '@/lib/reports/sample'
import { reportPrintLayout } from '@/lib/view-models/report-page'
import type { ClientReportSnapshotV1 } from '@/lib/reports/types'
import type { CombinedReportData } from '@/lib/reports/combined'
import type { PublicMonthlyReport } from '@/lib/monthly-report/public'
import type { MonthlyReportCopy } from '@/components/monthly-report/MonthlyReportBody'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

vi.mock('server-only', () => ({}))

type Locale = 'en' | 'zh-HK'
type Mode = 'preview' | 'public' | 'print'
const LOCALES: Locale[] = ['en', 'zh-HK']
const MODES: Mode[] = ['preview', 'public', 'print']
const ACTION_LABEL = 'Open monthly report'
const XSS = '<script>alert(1)</script>'
const ESCAPED_XSS = '&lt;script&gt;alert(1)&lt;/script&gt;'

function messagesFor(locale: Locale) {
  return locale === 'zh-HK' ? zh : en
}

function render(node: React.ReactNode, locale: Locale) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messagesFor(locale)} timeZone="UTC">{node}</NextIntlClientProvider>,
  )
}

function expectDocumentChrome(html: string, locale: Locale, mode: Mode, title: string) {
  const messages = (locale === 'zh-HK' ? zh : en)
  expect(html).toContain(`data-report-document="${mode}"`)
  expect(html).toContain(`lang="${locale}"`)
  expect(html.match(/<h1\b/g)).toHaveLength(1)
  expect(html).toContain(title)
  // Exactly one print control, owned by ReportDocument.
  expect(html.split(messages.reportPage.download_pdf)).toHaveLength(2)
  // No raw HTML from any customer/agency text.
  expect(html).not.toContain(XSS)
  expect(html).toContain(ESCAPED_XSS)
  if (mode === 'public') {
    expect(html).not.toContain(messages.operatingLoop.reports.backToReports)
    expect(html).not.toContain(ACTION_LABEL)
  } else {
    expect(html).toContain(messages.operatingLoop.reports.backToReports)
    expect(html).toContain(ACTION_LABEL)
  }
}

function monthlyCopy(locale: Locale): MonthlyReportCopy {
  const m = (locale === 'zh-HK' ? zh : en).monthlyReport
  return {
    delivered: m.delivered, verifiedLive: m.verified_live, selfReported: m.self_reported, none: m.none,
    aioCoverage: m.aio_coverage, aioNoSearches: m.aio_no_searches,
    visibility: m.visibility, visibilityPending: m.visibility_pending,
    visibilityOpening: m.visibility_opening, visibilityClosing: m.visibility_closing,
    visibilityChange: m.visibility_change, visibilityVerdict: m.visibility_verdict,
    visibilityRising: m.visibility_rising, visibilityFalling: m.visibility_falling,
    visibilityPlatform: m.visibility_platform, visibilityRuleNote: m.visibility_rule_note,
    search: m.search, before: m.before, searchCoverage: m.search_coverage,
    endOfMonth: m.end_of_month, clicks: m.clicks, impressions: m.impressions, notConnected: m.not_connected,
    notRecorded: m.not_recorded, nextMonth: m.next_month,
  }
}

const monthlyReport = (locale: Locale) => ({
  snapshotSchemaVersion: 2, kind: 'monthly', locale, month: '2026-11', period: { start: '2026-11-01', end: '2026-11-30' },
  branding: { agencyName: 'Acme Agency', primaryColor: '#123ABC', contactLabel: 'Contact us' },
  client: { name: `Bakery ${XSS}`, domain: 'bakery.example' },
  delivered: { verifiedLive: [], selfReported: [] },
  visibility: { state: 'not_enough_data', reason: 'no_pulse_data' },
  search: {
    opening: { state: 'none', from: '2026-11-01', through: '2026-11-30' },
    closing: { state: 'none', from: '2026-11-01', through: '2026-11-30' },
  },
  nextMonth: { openWorkItems: [] },
  executiveSummary: `Narrative ${XSS}`,
  builtAt: '2026-12-01T00:00:00.000Z',
}) as unknown as PublicMonthlyReport

const combinedReport = {
  client: { name: `Sino ${XSS}`, domain: 'sino.example' },
  branding: null,
  scan: { state: 'none' },
  pulse: { state: 'none' },
  activeQuestions: 0,
  generatedAt: '2026-11-18T02:00:00.000Z',
} as unknown as CombinedReportData

const executiveReport = {
  version: 'executive-report.v1', locale: 'en', generatedAt: '2026-10-26T00:00:00Z',
  window: { start: '2026-10-01', end: '2026-10-25' },
  client: { name: `Customer ${XSS}`, domain: 'customer.example' },
  branding: { name: 'Portal', companyName: 'Acme Agency', primaryColor: '#AABBCC', logoUrl: null, locale: 'en' },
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

function renderType(type: 'scan' | 'monthly' | 'combined' | 'executive', locale: Locale, mode: Mode) {
  const m = (locale === 'zh-HK' ? zh : en)
  const common = {
    mode,
    returnHref: `/${locale}/dashboard/reports`,
    actions: [{ label: ACTION_LABEL, href: `/${locale}/dashboard/reports/monthly/client-1` }],
  } as const
  if (type === 'scan') {
    const snapshot: ClientReportSnapshotV1 = sampleReportSnapshot(locale, {
      agency: 'Acme Agency', brand: `Harbour ${XSS}`, summary: `Summary ${XSS}`, method: 'Method text',
    })
    return render(
      <ReportDocument
        {...common}
        locale={locale}
        reportType="scan"
        telemetry={false}
        printable
        printZoom={reportPrintLayout(snapshot).zoom}
        title={m.reportPage.meta_title}
        brand={{ name: snapshot.client.name, domain: snapshot.client.domain }}
        preparedBy={{ name: snapshot.branding.agencyName }}
        evidenceAt={snapshot.evidence.evidenceTimestamp}
        publishedAt="2026-09-02T00:00:00.000Z"
        state={mode === 'public' ? 'published' : 'draft'}
      >
        <OnePageReportBody snapshot={snapshot} />
      </ReportDocument>,
      locale,
    )
  }
  if (type === 'monthly') {
    return render(
      <MonthlyReportDocument
        report={monthlyReport(locale)}
        publishedAt="2026-12-02T00:00:00.000Z"
        publishedLabel={m.monthlyReport.published}
        title={m.monthlyReport.title}
        copy={monthlyCopy(locale)}
        logoProxyUrl={null}
        contactProxyUrl={null}
        state={mode === 'public' ? 'published' : 'draft'}
        telemetry={false}
        {...common}
      />,
      locale,
    )
  }
  if (type === 'combined') {
    return render(
      <CombinedReportDocument report={combinedReport} clientId="client-1" locale={locale} telemetry={false} {...common} />,
      locale,
    )
  }
  return render(
    <ReportDocument
      {...common}
      locale={locale}
      reportType="executive"
      telemetry={false}
      title={m.enterpriseOS.executive}
      brand={{ name: `Customer ${XSS}`, domain: 'customer.example' }}
      preparedBy={{ name: 'Acme Agency' }}
      periodLabel="2026-10-01 — 2026-10-25"
      state="approved"
    >
      <ExecutiveReportBody snapshot={executiveReport as never} lang={locale} />
    </ReportDocument>,
    locale,
  )
}

afterAll(() => {
  const directory = process.env.AISO_REPORT_HTML_DIR
  if (!directory) return
  mkdirSync(directory, { recursive: true })
  for (const locale of LOCALES) {
    for (const type of ['scan', 'monthly', 'combined', 'executive'] as const) {
      writeFileSync(join(directory, `${locale}-document-${type}.html`), renderType(type, locale, 'print'), 'utf8')
    }
  }
})

describe('ReportDocument sole-renderer convergence', () => {
  for (const locale of LOCALES) {
    for (const mode of MODES) {
      it(`scan report · ${locale} · ${mode}: one title, one print control, escaped content, public read-only`, () => {
        const messages = locale === 'zh-HK' ? zh : en
        expectDocumentChrome(renderType('scan', locale, mode), locale, mode, messages.reportPage.meta_title)
      })
      it(`monthly report · ${locale} · ${mode}: one title, one print control, escaped content, public read-only`, () => {
        const messages = locale === 'zh-HK' ? zh : en
        expectDocumentChrome(renderType('monthly', locale, mode), locale, mode, messages.monthlyReport.title)
      })
      it(`combined report · ${locale} · ${mode}: one title, one print control, escaped content, public read-only`, () => {
        const messages = locale === 'zh-HK' ? zh : en
        expectDocumentChrome(renderType('combined', locale, mode), locale, mode, messages.combinedReport.title)
      })
      it(`executive report · ${locale} · ${mode}: one title, one print control, escaped content, public read-only`, () => {
        const messages = locale === 'zh-HK' ? zh : en
        expectDocumentChrome(renderType('executive', locale, mode), locale, mode, messages.enterpriseOS.executive)
      })
    }
  }

  it('applies the scan print zoom to the whole document only when asked', () => {
    const body = (mode: Mode) => {
      const snapshot = sampleReportSnapshot('en', { agency: 'A', brand: 'B', summary: 'S', method: 'M' })
      return render(
        <ReportDocument locale="en" mode={mode} title="Client report" brand={{ name: 'B', domain: 'b.example' }} state="published" printZoom={reportPrintLayout(snapshot).zoom}>
          <OnePageReportBody snapshot={snapshot} />
        </ReportDocument>,
        'en',
      )
    }
    expect(body('print')).toContain('--print-zoom')
    expect(body('print')).toContain('@page { size: A4; margin: 12mm; }')
    expect(render(<ReportDocument locale="en" mode="print" title="Doc" brand={{ name: 'B' }} state="ready" />, 'en')).not.toContain('--print-zoom')
  })
})

describe('ReportDocument chrome ownership', () => {
  it('renders prepared-by identity, published/evidence meta and ignores unsafe accent colors', () => {
    const html = render(
      <ReportDocument
        locale="en"
        mode="print"
        title="Quarterly report"
        brand={{ name: 'Harbour Books', domain: 'harbour.example' }}
        preparedBy={{ name: 'Acme Agency', logoUrl: 'https://evil.example/logo.png', contact: { label: 'Contact us', href: 'javascript:alert(1)' } }}
        publishedAt="2026-09-02T00:00:00.000Z"
        evidenceAt="2026-09-01T00:00:00.000Z"
        state="ready"
        accentColor="not-a-color"
      />,
      'en',
    )
    expect(html).toContain(en.operatingLoop.reports.preparedBy.replace('{agency}', 'Acme Agency'))
    expect(html).toContain('Harbour Books')
    expect(html).toContain('harbour.example')
    expect(html).toContain('Evidence captured')
    expect(html).toContain('Published')
    expect(html).not.toContain('evil.example')
    expect(html).not.toContain('javascript:alert(1)')
    expect(html).not.toContain('not-a-color')
  })

  it('renders safe same-origin logo and contact proxies and an approved accent', () => {
    const html = render(
      <ReportDocument
        locale="en"
        mode="public"
        title="Client report"
        brand={{ name: 'Harbour Books', domain: 'harbour.example' }}
        preparedBy={{ name: 'Acme Agency', logoUrl: '/api/client-reports/r/logo', contact: { label: 'Contact us', href: '/api/client-reports/r/contact' } }}
        state="published"
        accentColor="#123ABC"
      />,
      'en',
    )
    expect(html).toContain('src="/api/client-reports/r/logo"')
    expect(html).toContain('href="/api/client-reports/r/contact"')
    expect(html).toContain('>Contact us<')
    expect(html).toContain('#123ABC')
  })
})
