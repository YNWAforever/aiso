import { resolveCommercialEntitlement } from '@/lib/tier'
import { notFound } from 'next/navigation'
import { isStudioWeekDate } from '@/lib/conversation-studio/weekly-view'
import { StudioWeeklyView } from '@/components/dashboard/StudioOverviewViews'
import { requireStudioBrand } from '@/lib/conversation-studio/secondary'
import { loadStudioWeeks } from '@/lib/conversation-studio/overview'
import { isSmeCopilotUiEnabled } from '@/lib/flags'
import { serveGuidedMigration } from '@/lib/operating-loop/server-redirect'

export default async function StudioWeeklyPage({ params, searchParams, assistant = false }: PageProps<'/[lang]/dashboard/[clientId]/studio/weekly'> & { assistant?: boolean }) {
  const { lang, clientId } = await params
  const { accountId, staff, profile } = await requireStudioBrand(lang, clientId, { allowStaff: true })
  if (!assistant) await serveGuidedMigration(lang === 'zh-HK' ? 'zh-HK' : 'en', clientId, 'studio', ['weekly'], (await searchParams) as Record<string, string | string[] | undefined>, { accountId })
  const { week } = await searchParams
  if (week !== undefined && !isStudioWeekDate(week)) notFound()
  const selectedWeek = week ?? null
  const weeks = await loadStudioWeeks(accountId, clientId, selectedWeek)
  return <StudioWeeklyView clientId={clientId} weeks={weeks} selectedWeek={selectedWeek} staffView={staff} reportsRequirePro={!staff && !resolveCommercialEntitlement(profile.accounts).features.client_reports_online} showTabs={!assistant && !staff && isSmeCopilotUiEnabled({ clientId, accountId })} />
}
