import { getMessages, getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { ReportBuilder } from '@/components/reports/ReportBuilder'
import { requireAuth } from '@/lib/auth'
import { parseClientReportSnapshot } from '@/lib/reports/client-dto'
import { workspaceReportDto } from '@/lib/reports/service'
import {
  listClientReportVersions,
  loadOwnedClientReport,
} from '@/lib/reports/store'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { serveGuidedMigration } from '@/lib/operating-loop/server-redirect'

export default async function EditClientReportPage({
  params,
  canonical = false,
}: {
  params: Promise<{ lang: string; clientId: string; reportId: string }>
  canonical?: boolean
}) {
  const { lang, clientId, reportId } = await params
  const locale = lang === 'zh-HK' ? 'zh-HK' : 'en'
  const t = await getTranslations('reports')
  const profile = await requireAuth(locale)
  if (!canonical) await serveGuidedMigration(locale, clientId, 'reports', [reportId], {}, { accountId: profile.account_id })
  const entitlement = resolveCommercialEntitlement(profile.accounts)
  if (!entitlement.features.client_reports_online) notFound()

  const report = await loadOwnedClientReport({
    accountId: profile.account_id,
    clientId,
    reportId,
  })
  if (!report) notFound()

  const versions = await listClientReportVersions({
    accountId: profile.account_id,
    clientId,
    reportId,
  })
  const latest = versions.find(version => version.id === report.latest_version_id)
  const latestSnapshot = parseClientReportSnapshot(latest?.snapshot)
  if (!latest?.source_scan_id || !latestSnapshot || latestSnapshot.locale !== latest.locale) notFound()

  const reportDto = workspaceReportDto(report, versions)
  const messages = latest.locale !== locale ? await getMessages({ locale: latest.locale }) : null
  const previewMessages = messages ? {
    reports: messages.reports,
    reportPage: messages.reportPage,
    checks: messages.checks,
    visuals: messages.visuals,
  } : undefined

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 print:max-w-none print:p-0">
      <div className="mb-6 print:hidden">
        <p className="text-sm font-medium text-primary">{latestSnapshot.client.name}</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">{t('edit_title')}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{t('edit_body')}</p>
      </div>
      <ReportBuilder
        lang={locale}
        clientId={clientId}
        scanId={latest.source_scan_id}
        initialReport={reportDto}
        initialSnapshot={latestSnapshot}
        previewMessages={previewMessages}
        initialReviewArtifact={{
          versionId: latest.id,
          versionNumber: latest.version_number,
          snapshot: latestSnapshot,
        }}
      />
    </main>
  )
}
