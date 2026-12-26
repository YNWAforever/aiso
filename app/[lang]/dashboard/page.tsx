import { cookies } from 'next/headers'
import { getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { requireAuth } from '@/lib/auth'
import { isFeatureEnabled } from '@/lib/flags'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { enterpriseRole } from '@/lib/enterprise/guard'
import { isLifecycleInAppMasterEnabled } from '@/lib/lifecycle/in-app'
import { loadOwnedPortfolio } from '@/lib/workspace/load-owned-portfolio'
import { buildPortfolio } from '@/lib/view-models/portfolio'
import { buildActivationProgress } from '@/lib/view-models/activation-progress'
import { readActivation } from '@/lib/telemetry/activation'
import { CLAIM_INTENT_COOKIE, verifyScanClaimIntent } from '@/lib/security/scan-claim-intent'
import { PortfolioView } from '@/components/dashboard/PortfolioView'
import { AddBrandWizard } from '@/components/dashboard/AddBrandWizard'
import { LoadError } from '@/components/dashboard/states/LoadError'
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
  if (portfolio.clients.length === 1 && !showBrandList) {
    redirect(`/${lang}/dashboard/${encodeURIComponent(portfolio.clients[0]!.id)}`)
  }
  const activation = await readActivation(profile.account_id).catch(() => null)
  const weeklyCustomersEnabled = isFeatureEnabled('weekly_review') && isFeatureEnabled('enterprise_os') &&
    resolveCommercialEntitlement(profile.accounts).features.enterprise_workflows &&
    await enterpriseRole(profile.account_id, profile.id).catch(() => null) === 'manager'
  const savedScanId = portfolio.capacity.count === 0 && typeof scan === 'string'
    ? portfolio.history.data?.find(entry => entry.id === scan)?.id
    : undefined
  return <PortfolioView key={profile.id} portfolio={portfolio} lang={lang} creationControl={creationControl}
    weeklyFocusEnabled={isLifecycleInAppMasterEnabled()}
    weeklyCustomersEnabled={weeklyCustomersEnabled}
    activation={buildActivationProgress(activation)} firstRunScanId={savedScanId ?? await pendingClaimScanId()}
    destination={view === 'brands' ? readOperatingPickerDestination(destination) : undefined}/>
}
