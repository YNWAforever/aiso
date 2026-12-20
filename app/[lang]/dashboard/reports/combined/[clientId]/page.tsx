import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { ReportDocument } from '@/components/reports/ReportDocument'
import { CombinedReport } from '@/components/reports/CombinedReport'
import { requireAuth } from '@/lib/auth'
import { isGuidedOperatingLoopEnabled, isGuidedRolloutRestricted } from '@/lib/flags'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { loadCombinedReport } from '@/lib/reports/combined'
import { guidedMonthlyReportHref, guidedReportsHref, hongKongMonthKey } from '@/lib/operating-loop/links'

export const dynamic = 'force-dynamic'

export default async function GuidedCombinedReportPage({
  params,
}: {
  params: Promise<{ lang: string; clientId: string }>
}) {
  const { lang: requestedLang, clientId } = await params
  const lang = requestedLang === 'zh-HK' ? 'zh-HK' : 'en'
  const t = await getTranslations({ locale: lang, namespace: 'combinedReport' })
  const docT = await getTranslations({ locale: lang, namespace: 'operatingLoop' })
  const profile = await requireAuth(lang)
  const guided = isGuidedOperatingLoopEnabled({ clientId, accountId: profile.account_id })
  if (!guided && isGuidedRolloutRestricted()) {
    redirect(`/${lang}/report/${encodeURIComponent(clientId)}/combined`)
  }
  const entitlement = resolveCommercialEntitlement(profile.accounts)
  if (!entitlement.features.client_reports_online) {
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold tracking-tight">{t('upgrade_title')}</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{t('upgrade_body')}</p>
        <Link href={`/${lang}/pricing`} className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground">
          {t('upgrade_cta')}
        </Link>
      </main>
    )
  }
  const report = await loadCombinedReport({ accountId: profile.account_id, clientId, locale: lang })
  if (!report) notFound()
  return (
    <main className="mx-auto min-h-dvh w-full overflow-x-clip bg-background px-4 py-6 text-foreground sm:px-6 sm:py-10 print:min-h-0 print:bg-white print:p-0">
      <ReportDocument
        locale={lang}
        mode="print"
        reportType="combined"
        telemetry={guided}
        title={t('title')}
        brand={{ name: report.client.name, domain: report.client.domain ?? null }}
        state="ready"
        returnHref={guidedReportsHref(lang, { brand: clientId })}
        actions={[{
          label: docT('reports.actions.monthly'),
          href: guidedMonthlyReportHref(lang, clientId, hongKongMonthKey()),
        }]}
      >
        <CombinedReport report={report} clientId={clientId} embedded />
      </ReportDocument>
    </main>
  )
}
