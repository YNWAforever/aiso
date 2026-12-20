'use client'

import { NextIntlClientProvider, useMessages, useTranslations, type AbstractIntlMessages } from 'next-intl'
import type { ClientReportSnapshotV1 } from '@/lib/reports/types'
import { reportPrintLayout } from '@/lib/view-models/report-page'
import { ReportDocument } from './ReportDocument'
import { OnePageReportBody } from './OnePageReport'

export { accessibleReportPrimaryColor, contrastRatio, reportInitialsForeground } from '@/lib/reports/colors'

const CLIENT_REPORT_PROXY = '/api/client-reports/'

function proxyPath(value: string | null | undefined): string | null {
  return value && value.startsWith(CLIENT_REPORT_PROXY) && !value.startsWith('//') ? value : null
}

function PreviewDocument({ snapshot, logoProxyUrl, contactProxyUrl, printable }: {
  snapshot: ClientReportSnapshotV1
  logoProxyUrl?: string | null
  contactProxyUrl?: string | null
  printable: boolean
}) {
  const page = useTranslations('reportPage')
  const print = reportPrintLayout(snapshot)
  const logo = proxyPath(logoProxyUrl)
  const contactHref = proxyPath(contactProxyUrl)
  return (
    <ReportDocument
      locale={snapshot.locale}
      mode="preview"
      reportType="scan"
      telemetry={false}
      printable={printable}
      printZoom={print.zoom}
      title={page('meta_title')}
      brand={{ name: snapshot.client.name, domain: snapshot.client.domain }}
      preparedBy={{
        name: snapshot.branding.agencyName,
        logoUrl: logo,
        contact: snapshot.branding.contactLabel && contactHref ? { label: snapshot.branding.contactLabel, href: contactHref } : null,
      }}
      evidenceAt={snapshot.evidence.evidenceTimestamp}
      state="draft"
    >
      <OnePageReportBody snapshot={snapshot} />
    </ReportDocument>
  )
}

/**
 * The dashboard's review of a saved version: the scan report body inside the
 * one `ReportDocument` chrome. `printable` lets the builder show the document's
 * single print control; isolated previews omit it.
 */
export function ReportPreview({
  snapshot,
  logoProxyUrl,
  contactProxyUrl,
  messages,
  printable = false,
}: {
  snapshot: ClientReportSnapshotV1
  logoProxyUrl?: string | null
  contactProxyUrl?: string | null
  messages?: AbstractIntlMessages
  printable?: boolean
}) {
  const outer = useMessages()
  const preview = (
    <PreviewDocument snapshot={snapshot} logoProxyUrl={logoProxyUrl} contactProxyUrl={contactProxyUrl} printable={printable} />
  )
  return messages
    ? <NextIntlClientProvider locale={snapshot.locale} messages={{ ...outer, ...messages }}>{preview}</NextIntlClientProvider>
    : preview
}
