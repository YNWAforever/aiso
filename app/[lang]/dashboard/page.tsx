import { cookies } from 'next/headers'
import { getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { requireAuth } from '@/lib/auth'
import { loadOwnedPortfolio } from '@/lib/workspace/load-owned-portfolio'
import { loadOwnedWorkspace } from '@/lib/workspace/load-owned-workspace'
import { buildPortfolio } from '@/lib/view-models/portfolio'
import { buildWorkspaceHome } from '@/lib/view-models/workspace-home'
import { buildTodayView } from '@/lib/view-models/today'
import { loadSavedTaskThread, type SavedTaskRead } from '@/lib/conversation-studio/saved-task'
import { readCurrentMonthReportEntry } from '@/lib/monthly-report/store'
import { buildActivationProgress } from '@/lib/view-models/activation-progress'
import { readActivation } from '@/lib/telemetry/activation'
import { CLAIM_INTENT_COOKIE, verifyScanClaimIntent } from '@/lib/security/scan-claim-intent'
import { PortfolioView } from '@/components/dashboard/PortfolioView'
import { AddBrandWizard } from '@/components/dashboard/AddBrandWizard'
import { BrandToday } from '@/components/dashboard/today/BrandToday'
import { LoadError } from '@/components/dashboard/states/LoadError'
import { isConversationStudioEnabled, isFeatureEnabled, isGuidedOperatingLoopEnabled, isSmeCopilotUiEnabled } from '@/lib/flags'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { readOperatingPickerDestination } from '@/lib/operating-nav'

/**
 * The scan this visitor ran before signing up, if the signed intent is still
 * valid. Read, never consumed: single-use consumption belongs to the claim
 * itself, and spending it to render a link would leave the link unable to claim.
 */
async function pendingClaimScanId(): Promise<string | null> {
  const token = (await cookies()).get(CLAIM_INTENT_COOKIE)?.value
  if (!token) return null
  return verifyScanClaimIntent(token)?.scanId ?? null
}

export default async function DashboardPage({ params, searchParams }: {
  params: Promise<{ lang: string }>
  searchParams?: Promise<{ view?: string | string[]; scan?: string | string[]; destination?: string | string[] }>
}) {
  const {lang} = await params
  const profile = await requireAuth(lang)
  const t = await getTranslations({locale:lang,namespace:'portfolio'})
  let owned
  try {
    owned = await loadOwnedPortfolio({profile})
  } catch {
    return <LoadError title={t('loadErrorTitle')} body={t('loadErrorBody')} retryHref={`/${lang}/dashboard`} />
  }
  const portfolio = buildPortfolio(owned)
  const creationControl = portfolio.capacity.state === 'known' && portfolio.capacity.canCreate === true ? <AddBrandWizard lang={lang}/> : null
  // SME copilot IA: an owner with one brand lands on that brand's Today instead
  // of a portfolio wall of one card. Two or more brands keep the portfolio.
  // Loads happen before any JSX so a failed read renders an error, never a
  // half-built tree (react-hooks/error-boundaries).
  const {view, scan, destination} = await searchParams ?? {}
  const showBrandList = (Array.isArray(view) ? view[0] : view) === 'brands'
  const guidedScopeInput = { accountId: profile.account_id, ownedClientIds: portfolio.clients.map(client => client.id) }
  const guided = isGuidedOperatingLoopEnabled(guidedScopeInput)
  if (guided && portfolio.clients.length === 1 && !showBrandList) {
    redirect(`/${lang}/dashboard/${encodeURIComponent(portfolio.clients[0]!.id)}`)
  }
  if (isSmeCopilotUiEnabled(guidedScopeInput) && portfolio.clients.length === 1 && !showBrandList) {
    const client = portfolio.clients[0]!
    const entitlement = resolveCommercialEntitlement(profile.accounts)
    const todayT = await getTranslations({ locale: lang, namespace: 'today' })
    let workspace: ReturnType<typeof buildWorkspaceHome> | null = null
    try {
      const owned = await loadOwnedWorkspace({
        clientId: client.id, profile, scanId: undefined, withTaskCount: true, withSavedWork: true,
        ...(isFeatureEnabled('pulse_first_answer') ? { withActivation: true } : {}),
      })
      if (owned) {
        const monthlyReport = entitlement.features.client_reports_online ? await readCurrentMonthReportEntry(profile.account_id, client.id) : null
        workspace = buildWorkspaceHome(owned, monthlyReport)
      }
    } catch {
      return <LoadError title={todayT('loadError')} body={todayT('loadErrorBody')} retryHref={`/${lang}/dashboard`} />
    }
    if (workspace) {
      const chatEnabled = isConversationStudioEnabled(client.id)
      let savedDiscussion: SavedTaskRead | null = null
      if (chatEnabled) {
        const today = buildTodayView(workspace, { lang, client_reports_online: entitlement.features.client_reports_online })
        if (today.chatTask) savedDiscussion = await loadSavedTaskThread({ accountId: profile.account_id, profileId: profile.id, clientId: client.id, task: today.chatTask })
      }
      return <BrandToday
        workspace={workspace}
        lang={lang}
        chatEnabled={chatEnabled}
        clientReportsOnline={entitlement.features.client_reports_online}
        canEditPrompts={entitlement.features.edit_prompts}
        savedDiscussion={savedDiscussion}
        accountHome
        creationControl={creationControl}
      />
    }
  }
  const activation = await readActivation(profile.account_id).catch(() => null)
  const savedScanId = portfolio.capacity.count === 0 && typeof scan === 'string'
    ? portfolio.history.data?.find(entry => entry.id === scan)?.id
    : undefined
  return <PortfolioView portfolio={portfolio} lang={lang} creationControl={creationControl}
    activation={buildActivationProgress(activation)} firstRunScanId={savedScanId ?? await pendingClaimScanId()}
    destination={guided && view === 'brands' ? readOperatingPickerDestination(destination) : undefined}/>
}
