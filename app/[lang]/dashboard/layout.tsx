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
import { conversationStudioNavEnabled, isConversationStudioEnabled, isFeatureEnabled, isSmeCopilotUiEnabled } from '@/lib/flags'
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
  const profile = await requireAuth(lang, (await headers()).get(AUTH_RETURN_TO_HEADER) ?? undefined)
  const trial = getTrialStatus(profile.accounts)
  const entitlement = resolveCommercialEntitlement(profile.accounts)
  // A rollout allowlist narrows the pilot to specific brands; while it is active
  // the sidebar must not advertise a door that redirects other brands back home.
  const conversationStudio = conversationStudioNavEnabled()
  // The approved SME copilot IA (2026-11-12): five destinations and an account
  // menu. Evaluated on the server and passed down; client components never read
  // FEATURE_* env vars.
  const smeCopilot = isSmeCopilotUiEnabled()
  const guided = isFeatureEnabled('guided_operating_loop')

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

  return (
    <ToastProvider>
      <SessionRefresh />
      <DashboardChrome conversationStudio={conversationStudio} smeCopilot={smeCopilot} guided={guided}
      sectionTabs={guided ? <OperatingSectionTabs lang={lang} brands={brands} features={entitlement.features} /> : undefined}
      banner={entitlement.source === 'trial' && trial.isTrial && !trial.isExpired && (
        <TrialBanner daysRemaining={trial.daysRemaining} lang={lang} />
      )}
      sidebar={<DashboardSidebar profile={profile} entitlement={entitlement} conversationStudio={conversationStudio} smeCopilot={smeCopilot} guided={guided} guidedBrands={brands}
        singleBrandId={brands?.length === 1 ? brands[0]?.id : undefined} />}
      topbar={<TopBar lang={lang} brands={brands} unreadCount={unreadCount} features={entitlement.features} conversationStudio={conversationStudio} smeCopilot={smeCopilot} guided={guided}
        guidedAssistantBrands={guided ? (brands ?? []).filter(brand => isConversationStudioEnabled(brand.id)).map(brand => brand.id) : undefined}
        profile={{ displayName: profile.display_name ?? null, email: profile.email ?? null, isAdmin: profile.is_admin === true, plan: entitlement.plan }} />}>
        {children}
      </DashboardChrome>
    </ToastProvider>
  )
}
