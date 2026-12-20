import { redirect } from 'next/navigation'
import BrandMonthPage from '@/app/[lang]/dashboard/[clientId]/month/page'
import MonthlyReportPage from '@/app/[lang]/dashboard/[clientId]/month/report/page'
import { requireAuth } from '@/lib/auth'
import { isGuidedOperatingLoopEnabled, isGuidedRolloutRestricted } from '@/lib/flags'
import { hongKongMonthKey, isMonthKey } from '@/lib/operating-loop/links'

export const dynamic = 'force-dynamic'

export default async function GuidedMonthlyReportPage({
  params, searchParams,
}: {
  params: Promise<{ lang: string; clientId: string }>
  searchParams?: Promise<{ m?: string | string[]; view?: string | string[] }>
}) {
  const { lang: requestedLang, clientId } = await params
  const lang = requestedLang === 'zh-HK' ? 'zh-HK' : 'en'
  const raw = (await searchParams) ?? {}
  const monthParam = typeof raw.m === 'string' && isMonthKey(raw.m) ? raw.m : hongKongMonthKey()
  const profile = await requireAuth(lang)
  if (isGuidedRolloutRestricted() && !isGuidedOperatingLoopEnabled({ clientId, accountId: profile.account_id })) {
    redirect(`/${lang}/dashboard/${encodeURIComponent(clientId)}/month${raw.view === 'report' ? '/report' : ''}?m=${monthParam}`)
  }
  if (raw.view === 'report') {
    return MonthlyReportPage({
      params: Promise.resolve({ lang, clientId }),
      searchParams: Promise.resolve({ m: monthParam }),
      canonical: true,
    })
  }
  return BrandMonthPage({
    params: Promise.resolve({ lang, clientId }),
    searchParams: Promise.resolve({ m: monthParam }),
    canonical: true,
  })
}
