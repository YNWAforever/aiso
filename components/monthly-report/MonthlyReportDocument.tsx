import { ReportDocument } from '@/components/reports/ReportDocument'
import { MonthlyReportBody, type MonthlyReportCopy } from './MonthlyReportBody'
import type { PublicMonthlyReport as Report } from '@/lib/monthly-report/public'
import type { ActionLink } from '@/lib/operating-loop/contracts'
import type { ReportDocumentState } from '@/lib/operating-loop/reports'

/**
 * The client-facing monthly report document: the agency's name, logo and
 * colour, the brand and month, published state and the report body all render
 * through the single `ReportDocument` chrome. Only the public copy
 * (lib/monthly-report/public.ts) reaches this component, and logo and contact
 * links are same-origin proxy URLs that re-verify the link — raw branding
 * destinations never leave the server.
 */
export function MonthlyReportDocument({
  report, publishedAt, title, publishedLabel, copy, logoProxyUrl, contactProxyUrl, state,
  mode = 'public', telemetry = false, returnHref, actions,
}: {
  report: Report
  publishedAt: string | null
  publishedLabel: string
  title: string
  copy: MonthlyReportCopy
  logoProxyUrl: string | null
  contactProxyUrl: string | null
  state: ReportDocumentState
  mode?: 'public' | 'preview' | 'print'
  telemetry?: boolean
  returnHref?: string
  actions?: readonly ActionLink[]
}) {
  const lang = report.locale
  const month = new Intl.DateTimeFormat(lang, { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${report.month}-01T00:00:00Z`))
  // A review link shows the report before it is published; "Published <date>"
  // would be false there, so the header only carries the month.
  const published = publishedAt
    ? new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Hong_Kong' }).format(new Date(publishedAt))
    : null
  return (
    <ReportDocument
      locale={lang}
      mode={mode}
      reportType="monthly"
      telemetry={telemetry}
      title={title}
      brand={{ name: report.client.name, domain: report.client.domain }}
      preparedBy={{
        name: report.branding.agencyName,
        logoUrl: logoProxyUrl,
        contact: report.branding.contactLabel && contactProxyUrl ? { label: report.branding.contactLabel, href: contactProxyUrl } : null,
      }}
      periodLabel={month}
      meta={published ? [`${publishedLabel} ${published}`] : undefined}
      state={state}
      accentColor={report.branding.primaryColor}
      returnHref={returnHref}
      actions={actions}
    >
      <MonthlyReportBody snapshot={report} lang={lang} copy={copy} />
    </ReportDocument>
  )
}
