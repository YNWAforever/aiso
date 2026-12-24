import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { LoadError } from '@/components/dashboard/states/LoadError'
import { GuidedBrandHome } from '@/components/operating/GuidedBrandHome'
import { requireAuth } from '@/lib/auth'
import { isFeatureEnabled } from '@/lib/flags'
import { isLifecycleInAppMasterEnabled } from '@/lib/lifecycle/in-app'
import { loadOwnedWorkspace } from '@/lib/workspace/load-owned-workspace'
import { buildWorkspaceHome } from '@/lib/view-models/workspace-home'
import { readCurrentMonthReportEntry } from '@/lib/monthly-report/store'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { isPulseCollectionPaused } from '@/lib/pulse/collection-status'

/** Canonical Brand Home (`/[lang]/dashboard/[clientId]`). */
export async function BrandHomeScreen({ params, searchParams }: {
  params: Promise<{ lang: string; clientId: string }>
  searchParams?: Promise<{ scanId?: string | string[] }>
}) {
  const { lang, clientId } = await params
  const rawSearch = (await searchParams) ?? {}
  const scanId = typeof rawSearch.scanId === 'string' ? rawSearch.scanId : undefined
  const profile = await requireAuth(lang)
  const t = await getTranslations('dashboard')
  const entitlement = resolveCommercialEntitlement(profile.accounts)
  const { features } = entitlement
  let owned
  try {
    owned = await loadOwnedWorkspace({
      clientId, profile, scanId, withTaskCount: true,
      withSavedWork: true,
      ...(isFeatureEnabled('pulse_first_answer') ? { withActivation: true } : {}),
    })
  } catch {
    return <LoadError title={t('workspace_load_error_title')} body={t('workspace_load_error_body')} retryHref={`/${lang}/dashboard/${clientId}`} backHref={`/${lang}/dashboard`} />
  }
  if (!owned) notFound()
  // This month's deliverable, when one exists. Best-effort: a report read must
  // never turn the workspace home into an error page.
  const monthlyReport = features.client_reports_online ? await readCurrentMonthReportEntry(profile.account_id, clientId) : null
  const workspace = buildWorkspaceHome(owned, monthlyReport)
  return <GuidedBrandHome
    key={profile.id}
    workspace={workspace}
    lang={lang}
    clientReportsOnline={features.client_reports_online}
    canEditPrompts={features.edit_prompts}
    collectionPaused={isPulseCollectionPaused()}
    weeklyFocusEnabled={isLifecycleInAppMasterEnabled()}
  />
}
