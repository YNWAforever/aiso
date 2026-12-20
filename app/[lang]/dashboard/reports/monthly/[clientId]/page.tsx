import { BrandMonthScreen } from '@/components/workspace/BrandMonthScreen'
import { MonthlyReportScreen } from '@/components/workspace/MonthlyReportScreen'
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
  if (raw.view === 'report') {
    return <MonthlyReportScreen
      params={Promise.resolve({ lang, clientId })}
      searchParams={Promise.resolve({ m: monthParam })}
    />
  }
  return <BrandMonthScreen
    params={Promise.resolve({ lang, clientId })}
    searchParams={Promise.resolve({ m: monthParam })}
  />
}
