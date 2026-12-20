import { SessionRefresh } from '@/components/auth/SessionRefresh'
import { requireAuth } from '@/lib/auth'
import { headers } from 'next/headers'
import { AUTH_RETURN_TO_HEADER } from '@/lib/auth-return-to'
import { db } from '@/lib/db'
import { DashboardSidebar } from '@/components/dashboard/DashboardSidebar'
import { TrialBanner } from '@/components/dashboard/TrialBanner'
import { ToastProvider } from '@/components/ui/toast'
import { TopBar } from '@/components/dashboard/shell/TopBar'
import { listOwnedBrands, type OwnedBrand } from '@/lib/workspace/list-owned-brands'
import { getTrialStatus } from '@/lib/trial'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { conversationStudioNavEnabled, isConversationStudioEnabled, isFeatureEnabled, isGuidedOperatingLoopEnabled, isSmeCopilotUiEnabled } from '@/lib/flags'
import { guidedOperatingLoopAccess } from '@/lib/guided-rollout'
import { buildGuidedShellScope, dashboardBrandIdFromPath } from '@/lib/operating-loop/scope'
import { AISO_PATHNAME_HEADER } from '@/lib/operating-loop/scope-headers'
import { DashboardChrome } from '@/components/dashboard/shell/DashboardChrome'
import { OperatingSectionTabs } from '@/components/dashboard/shell/OperatingSectionTabs'

export default async function DashboardLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ lang: string }>
}) {
  const { lang } = await params
  const requestHeaders = await headers()
  const profile = await requireAuth(lang, requestHeaders.get(AUTH_RETURN_TO_HEADER) ?? undefined)
  const trial = getTrialStatus(profile.accounts)
  const entitlement = resolveCommercialEntitlement(profile.accounts)
  // A rollout allowlist narrows the pilot to specific brands; while it is active
  // the sidebar must not advertise a door that redirects other brands back home.
  const conversationStudio = conversationStudioNavEnabled()
  let unreadCount: number | null = null
  try {
    const rows = await db()`
      select count(*)::int as n from notifications
      where account_id = ${profile.account_id} and read = false
    `
    unreadCount = rows[0]?.n ?? null
  } catch (error) {
    // Keep a failed lookup distinct from a confirmed zero unread count.
    console.error('[dashboard] unread notification count failed:', error)
  }

  // Brand routes supply their own clientId. The single-brand Today at the account
  // root uses this same account-owned list for the sidebar, switcher and search.
  let brands: OwnedBrand[] | null = null
  try {
    brands = await listOwnedBrands(profile.account_id)
  } catch (error) {
    console.error('[dashboard] brand list failed:', error)
  }

  // Scoped rollout (Phase 4.0): resolve this request's presentation on the
  // server from the trusted pathname header and the account's own brands. The
  // same scope is passed to the client shell so soft navigation across a
  // mixed-brand account re-resolves identically instead of keeping a stale
  // guided/legacy mode.
  const ownedClientIds = brands?.map(brand => brand.id)
  const requestBrandId = dashboardBrandIdFromPath(requestHeaders.get(AISO_PATHNAME_HEADER) ?? '')
  const guidedScopeInput = { clientId: requestBrandId, accountId: profile.account_id, ownedClientIds }
  const smeCopilot = isSmeCopilotUiEnabled(guidedScopeInput)
  const guided = isGuidedOperatingLoopEnabled(guidedScopeInput)
  const guidedScope = buildGuidedShellScope({
    access: guidedOperatingLoopAccess({
      flag: process.env.FEATURE_GUIDED_OPERATING_LOOP,
      accounts: process.env.GUIDED_ROLLOUT_ACCOUNT_IDS,
      clients: process.env.GUIDED_ROLLOUT_CLIENT_IDS,
    }),
    accountId: profile.account_id,
    ownedClientIds,
    smeCopilotLegacy: isFeatureEnabled('sme_copilot_ui'),
  })
  const guidedAssistantBrands = (brands ?? [])
    .filter(brand => isConversationStudioEnabled(brand.id) && isGuidedOperatingLoopEnabled({ clientId: brand.id, accountId: profile.account_id }))
    .map(brand => brand.id)

  return (
    <ToastProvider>
      <SessionRefresh />
      <DashboardChrome conversationStudio={conversationStudio} smeCopilot={smeCopilot} guided={guided} guidedScope={guidedScope}
      sectionTabs={guided ? <OperatingSectionTabs lang={lang} brands={brands} features={entitlement.features} guidedScope={guidedScope} /> : undefined}
      banner={entitlement.source === 'trial' && trial.isTrial && !trial.isExpired && (
        <TrialBanner daysRemaining={trial.daysRemaining} lang={lang} />
      )}
      sidebar={<DashboardSidebar profile={profile} entitlement={entitlement} conversationStudio={conversationStudio} smeCopilot={smeCopilot} guided={guided} guidedScope={guidedScope} guidedBrands={brands}
        singleBrandId={brands?.length === 1 ? brands[0]?.id : undefined} />}
      topbar={<TopBar lang={lang} brands={brands} unreadCount={unreadCount} features={entitlement.features} conversationStudio={conversationStudio} smeCopilot={smeCopilot} guided={guided} guidedScope={guidedScope}
        guidedAssistantBrands={guidedAssistantBrands}
        profile={{ displayName: profile.display_name ?? null, email: profile.email ?? null, isAdmin: profile.is_admin === true, plan: entitlement.plan }} />}>
        {children}
      </DashboardChrome>
    </ToastProvider>
  )
}
