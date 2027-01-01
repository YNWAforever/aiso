import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { ReportDocument } from '@/components/reports/ReportDocument'
import { EnterpriseWorkspace } from '@/components/enterprise/EnterpriseWorkspace'
import { ExecutiveReportBody } from '@/components/enterprise/ExecutiveReportBody'
import { WeeklyConnection, WeeklyReview } from '@/components/enterprise/WeeklyReview'
import { weeklyEnabled, weeklyPeriod } from '@/lib/integrations/weekly-review/policy'
import type { Release } from '@/lib/integrations/weekly-review/types'
import { requireAuth } from '@/lib/auth'
import { db } from '@/lib/db'
import { isConversationStudioEnabled, isFeatureEnabled } from '@/lib/flags'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { loadOwnedWorkspace } from '@/lib/workspace/load-owned-workspace'
import { UUID } from '@/lib/outcome-integrations/input'
import { readEnterpriseArtifact } from '@/lib/enterprise/store'
import type { ExecutiveSnapshot } from '@/lib/enterprise/reports'
import { guidedAssistantConnectionsHref, guidedExecutiveReportHref, guidedReportsHref } from '@/lib/operating-loop/links'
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
  if (!isFeatureEnabled('enterprise_os') || !await loadOwnedWorkspace({ clientId, profile })) notFound()
  const copy = lang === 'zh-HK' ? zhHK : en
  if (!resolveCommercialEntitlement(profile.accounts).features.enterprise_workflows) {
    return <p className="p-8">{copy.enterpriseOS.locked}</p>
  }
  const query = await searchParams
  const reportParam = typeof query.report === 'string' ? query.report : undefined
  if (reportParam && !UUID.test(reportParam)) notFound()
  let selected: ExecutiveSnapshot | null = null
  let release: Release | null = null
  if (reportParam) {
    const report = await readEnterpriseArtifact({ accountId: profile.account_id, clientId }, reportParam)
    if (!report || report.kind !== 'executive_report') notFound()
    selected = report.payload as ExecutiveSnapshot
    if (weeklyEnabled() && report.decision === 'approved') {
      release = { artifactId: String(report.id), hash: String(report.content_hash) }
    }
  }
  const t = await getTranslations({ locale: lang, namespace: 'operatingLoop' })
  const [brand] = await db()`select brand_name, domain from clients where id = ${clientId} and account_id = ${profile.account_id} limit 1`
  const brandName = typeof brand?.brand_name === 'string' ? brand.brand_name : clientId
  const brandDomain = typeof brand?.domain === 'string' ? brand.domain : undefined
  const weekly = weeklyEnabled()
  const hasConnections = weekly && isConversationStudioEnabled(clientId)
  const permissionsHref = hasConnections ? guidedAssistantConnectionsHref(lang, clientId)
    : guidedExecutiveReportHref(lang, clientId) + '#weekly-access'
  return (
    <main className="mx-auto w-full min-w-0 max-w-6xl space-y-5 break-words px-4 py-8 sm:px-6 print:p-0">
      {release && <WeeklyReview key={release.artifactId} clientId={clientId} release={release} permissionsHref={permissionsHref} />}
      {selected && reportParam ? (
        <ReportDocument
          locale={lang}
          mode="print"
          reportType="executive"
          title={t('reports.rows.executiveTitle', { brand: brandName })}
          brand={{ name: brandName, domain: brandDomain }}
          preparedBy={{ name: selected.branding.companyName, logoUrl: selected.branding.logoUrl }}
          periodLabel={reportParam.slice(0, 8)}
          state="ready"
          accentColor={selected.branding.primaryColor}
          returnHref={guidedExecutiveReportHref(lang, clientId)}
        >
          <ExecutiveReportBody snapshot={selected} lang={lang} visibilityId={release ? 'weekly-evidence' : undefined} />
        </ReportDocument>
      ) : (
        <>
          <div className="print:hidden">
            <Link href={guidedReportsHref(lang, { brand: clientId })} className="inline-flex min-h-11 items-center text-sm font-semibold text-primary-accessible underline underline-offset-4">
              {t('reports.backToReports')}
            </Link>
          </div>
          {weekly && (hasConnections ?
            <Link className="inline-flex min-h-11 items-center text-sm font-semibold text-primary-accessible underline print:hidden"
              href={permissionsHref}>{copy.weeklyReview.connection}</Link> :
            <div id="weekly-access" className="print:hidden"><WeeklyConnection key={clientId} clientId={clientId} /></div>
          )}
          <EnterpriseWorkspace clientId={clientId} lang={lang} selectedReport={selected}
            weeklyWindow={weekly ? weeklyPeriod(new Date()) : undefined} />
        </>
      )}
    </main>
  )
}
