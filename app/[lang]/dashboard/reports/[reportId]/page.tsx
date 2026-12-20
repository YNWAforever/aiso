import { notFound } from 'next/navigation'
import EditClientReportPage from '@/app/[lang]/dashboard/[clientId]/reports/[reportId]/page'
import { requireAuth } from '@/lib/auth'
import { loadOwnedClientReport } from '@/lib/reports/store'
import { listOwnedBrands } from '@/lib/workspace/list-owned-brands'
import { isUuid } from '@/lib/operating-loop/links'

export const dynamic = 'force-dynamic'

export default async function GuidedReportDetailPage({
  params,
}: {
  params: Promise<{ lang: string; reportId: string }>
}) {
  const { lang: requestedLang, reportId } = await params
  const lang = requestedLang === 'zh-HK' ? 'zh-HK' : 'en'
  if (!isUuid(reportId)) notFound()
  const profile = await requireAuth(lang)
  const brands = await listOwnedBrands(profile.account_id).catch(() => [])
  for (const brand of brands) {
    const report = await loadOwnedClientReport({
      accountId: profile.account_id,
      clientId: brand.id,
      reportId,
    }).catch(() => null)
    if (report) {
      return EditClientReportPage({
        params: Promise.resolve({ lang, clientId: brand.id, reportId }),
        canonical: true,
      })
    }
  }
  notFound()
}
