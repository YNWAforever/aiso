import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { StudioConnections, type StudioDriveNotice } from '@/components/dashboard/StudioSecondaryViews'
import { requireStudioBrand, loadStudioConnection } from '@/lib/conversation-studio/secondary'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { isFeatureEnabled } from '@/lib/flags'
import { WeeklyConnection } from '@/components/enterprise/WeeklyReview'
import { weeklyEnabled } from '@/lib/integrations/weekly-review/policy'
import { guidedAssistantHref } from '@/lib/operating-loop/links'
import { GuidedAssistantPanelOpened } from '@/components/operating/GuidedBeacons'

type SearchParams = Record<string, string | string[] | undefined>

function driveNotice(search: SearchParams): StudioDriveNotice | undefined {
  if (search.drive === 'connected') return 'connected'
  if (search.drive === 'error') return search.reason === 'scope_missing' ? 'scope' : 'failed'
  return undefined
}

export default async function AssistantConnectionsPage({
  params, searchParams,
}: {
  params: Promise<{ lang: string; clientId: string }>
  searchParams?: Promise<SearchParams>
}) {
  const { lang: requestedLang, clientId } = await params
  const lang = requestedLang === 'zh-HK' ? 'zh-HK' : 'en'
  const search = (await searchParams) ?? {}
  const { profile } = await requireStudioBrand(lang, clientId)
  const gscAccess = !isFeatureEnabled('search_console') ? 'disabled'
    : resolveCommercialEntitlement(profile.accounts).features.search_console ? 'available' : 'plan'
  const t = await getTranslations({ locale: lang, namespace: 'operatingLoop' })
  return (
    <main className="as-page space-y-6">
      <GuidedAssistantPanelOpened locale={lang} panel="connections" />
      <Link href={guidedAssistantHref(lang, clientId)} className="inline-flex min-h-11 items-center text-sm font-semibold text-primary-accessible underline underline-offset-4">
        {t('assistantDock.backToAssistant')}
      </Link>
      <h1 className="text-2xl font-black tracking-tight text-foreground sm:text-3xl">{t('assistantDock.connections')}</h1>
      {weeklyEnabled() && resolveCommercialEntitlement(profile.accounts).features.enterprise_workflows &&
        <WeeklyConnection key={clientId} clientId={clientId} />}
      <StudioConnections
        gscAccess={gscAccess}
        clientId={clientId}
        connection={await loadStudioConnection(profile, clientId)}
        driveNotice={driveNotice(search)}
        showTabs={false}
        embedded
      />
    </main>
  )
}
