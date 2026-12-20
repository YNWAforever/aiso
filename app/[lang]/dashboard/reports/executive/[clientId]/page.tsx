import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { ReportDocument } from '@/components/reports/ReportDocument'
import { EnterpriseWorkspace } from '@/components/enterprise/EnterpriseWorkspace'
import { ExecutiveReportBody } from '@/components/enterprise/ExecutiveReportBody'
import { requireAuth } from '@/lib/auth'
import { db } from '@/lib/db'
import { isFeatureEnabled, isGuidedOperatingLoopEnabled, isGuidedRolloutRestricted } from '@/lib/flags'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { loadOwnedWorkspace } from '@/lib/workspace/load-owned-workspace'
import { UUID } from '@/lib/outcome-integrations/input'
import { readEnterpriseArtifact } from '@/lib/enterprise/store'
import type { ExecutiveSnapshot } from '@/lib/enterprise/reports'
import { guidedExecutiveReportHref, guidedReportsHref } from '@/lib/operating-loop/links'
import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'

export const dynamic = 'force-dynamic'

export default async function GuidedExecutiveReportPage({
  params, searchParams,
}: {
  params: Promise<{ lang: string; clientId: string }>
  searchParams: Promise<{ report?: string | string[] }>
}) {
  const { lang: requestedLang, clientId } = await params
  const lang = requestedLang === 'zh-HK' ? 'zh-HK' : 'en'
  const profile = await requireAuth(lang)
  const guided = isGuidedOperatingLoopEnabled({ clientId, accountId: profile.account_id })
  if (!guided && isGuidedRolloutRestricted()) {
    redirect(`/${lang}/dashboard/${encodeURIComponent(clientId)}/enterprise`)
  }
  if (!isFeatureEnabled('enterprise_os') || !await loadOwnedWorkspace({ clientId, profile })) notFound()
  const copy = lang === 'zh-HK' ? zhHK : en
  if (!resolveCommercialEntitlement(profile.accounts).features.enterprise_workflows) {
    return <p className="p-8">{copy.enterpriseOS.locked}</p>
  }
  const query = await searchParams
  const reportParam = typeof query.report === 'string' ? query.report : undefined
  if (reportParam && !UUID.test(reportParam)) notFound()
  let selected: ExecutiveSnapshot | null = null
  if (reportParam) {
    const report = await readEnterpriseArtifact({ accountId: profile.account_id, clientId }, reportParam)
    if (!report || report.kind !== 'executive_report') notFound()
    selected = report.payload as ExecutiveSnapshot
  }
  const t = await getTranslations({ locale: lang, namespace: 'operatingLoop' })
  const [brand] = await db()`select brand_name, domain from clients where id = ${clientId} and account_id = ${profile.account_id} limit 1`
  const brandName = typeof brand?.brand_name === 'string' ? brand.brand_name : clientId
  const brandDomain = typeof brand?.domain === 'string' ? brand.domain : undefined
  return (
    <main className="mx-auto w-full min-w-0 max-w-6xl space-y-5 break-words px-4 py-8 sm:px-6 print:p-0">
      {selected && reportParam ? (
        <ReportDocument
          locale={lang}
          mode="print"
          reportType="executive"
          telemetry={guided}
          title={t('reports.rows.executiveTitle', { brand: brandName })}
          brand={{ name: brandName, domain: brandDomain }}
          preparedBy={{ name: selected.branding.companyName, logoUrl: selected.branding.logoUrl }}
          periodLabel={reportParam.slice(0, 8)}
          state="ready"
          accentColor={selected.branding.primaryColor}
          returnHref={guidedExecutiveReportHref(lang, clientId)}
        >
          <ExecutiveReportBody snapshot={selected} lang={lang} />
        </ReportDocument>
      ) : (
        <>
          <div className="print:hidden">
            <Link href={guidedReportsHref(lang, { brand: clientId })} className="inline-flex min-h-11 items-center text-sm font-semibold text-primary-accessible underline underline-offset-4">
              {t('reports.backToReports')}
            </Link>
          </div>
          <EnterpriseWorkspace clientId={clientId} lang={lang} selectedReport={selected} />
        </>
      )}
    </main>
  )
}
