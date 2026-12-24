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
import { isConversationStudioEnabled } from '@/lib/flags'
import { isLifecycleInAppMasterEnabled } from '@/lib/lifecycle/in-app'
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

  // Assistant is a capability-gated entry in the one shell. A brand allow-list
  // narrows availability; guided presentation is no longer a prerequisite for it.
  const assistantBrands = (brands ?? [])
    .filter(brand => isConversationStudioEnabled(brand.id))
    .map(brand => brand.id)

  return (
    <ToastProvider>
      <SessionRefresh />
      <DashboardChrome
        banner={entitlement.source === 'trial' && trial.isTrial && !trial.isExpired && (
          <TrialBanner daysRemaining={trial.daysRemaining} lang={lang} />
        )}
        sectionTabs={<OperatingSectionTabs lang={lang} brands={brands} features={entitlement.features} />}
        sidebar={<DashboardSidebar entitlement={entitlement} brands={brands} />}
        topbar={<TopBar
          key={profile.id}
          lang={lang}
          brands={brands}
          unreadCount={unreadCount}
          weeklyFocusEnabled={isLifecycleInAppMasterEnabled()}
          features={entitlement.features}
          assistantBrands={assistantBrands}
          profile={{ displayName: profile.display_name ?? null, email: profile.email ?? null, isAdmin: profile.is_admin === true, plan: entitlement.plan }}
        />}
      >
        {children}
      </DashboardChrome>
    </ToastProvider>
  )
}
