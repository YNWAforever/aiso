import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { StudioConnections, type StudioDriveNotice } from '@/components/dashboard/StudioSecondaryViews'
import { requireStudioBrand, loadStudioConnection } from '@/lib/conversation-studio/secondary'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { isFeatureEnabled, isGuidedOperatingLoopEnabled, isGuidedRolloutRestricted } from '@/lib/flags'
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
  const { accountId, profile } = await requireStudioBrand(lang, clientId)
  const guided = isGuidedOperatingLoopEnabled({ clientId, accountId })
  if (!guided && isGuidedRolloutRestricted()) {
    const legacyQuery = new URLSearchParams()
    if (search.drive === 'connected') legacyQuery.set('drive', 'connected')
    else if (search.drive === 'error') {
      legacyQuery.set('drive', 'error')
      if (search.reason === 'scope_missing') legacyQuery.set('reason', 'scope_missing')
    }
    redirect(`/${lang}/dashboard/${encodeURIComponent(clientId)}/studio/connections${legacyQuery.size ? `?${legacyQuery}` : ''}`)
  }
  const gscAccess = !isFeatureEnabled('search_console') ? 'disabled'
    : resolveCommercialEntitlement(profile.accounts).features.search_console ? 'available' : 'plan'
  const t = await getTranslations({ locale: lang, namespace: 'operatingLoop' })
  return (
    <main className="mx-auto w-full min-w-0 max-w-5xl space-y-4 break-words px-4 py-8 sm:px-6">
      {guided && <GuidedAssistantPanelOpened locale={lang} panel="connections" />}
      <Link href={guidedAssistantHref(lang, clientId)} className="inline-flex min-h-11 items-center text-sm font-semibold text-primary-accessible underline underline-offset-4">
        {t('assistantDock.backToAssistant')}
      </Link>
      <h1 className="text-2xl font-black tracking-tight text-foreground sm:text-3xl">{t('assistantDock.connections')}</h1>
      <StudioConnections
        gscAccess={gscAccess}
        clientId={clientId}
        connection={await loadStudioConnection(profile, clientId)}
        driveNotice={driveNotice(search)}
        showTabs={false}
      />
    </main>
  )
}
