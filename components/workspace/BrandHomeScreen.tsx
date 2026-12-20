import { notFound, redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { LoadError } from '@/components/dashboard/states/LoadError'
import { WorkspaceHome } from '@/components/dashboard/WorkspaceHome'
import { BrandToday } from '@/components/dashboard/today/BrandToday'
import { GuidedBrandHome } from '@/components/operating/GuidedBrandHome'
import { requireAuth } from '@/lib/auth'
import { isConversationStudioEnabled, isFeatureEnabled, isGuidedOperatingLoopEnabled, isSmeCopilotUiEnabled } from '@/lib/flags'
import { STUDIO_DEFAULT_HOME } from '@/lib/dashboard-nav'
import { loadOwnedWorkspace } from '@/lib/workspace/load-owned-workspace'
import { buildWorkspaceHome } from '@/lib/view-models/workspace-home'
import { buildTodayView } from '@/lib/view-models/today'
import { loadSavedTaskThread, type SavedTaskRead } from '@/lib/conversation-studio/saved-task'
import { readCurrentMonthReportEntry } from '@/lib/monthly-report/store'
import { resolveCommercialEntitlement } from '@/lib/tier'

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
  const guided = isGuidedOperatingLoopEnabled({ clientId, accountId: profile.account_id })
  const smeCopilot = isSmeCopilotUiEnabled({ clientId, accountId: profile.account_id })
  // The Studio default-home redirect lands on the canonical Assistant route
  // directly so brand Home is never a two-hop legacy chain.
  if (!smeCopilot && STUDIO_DEFAULT_HOME && isConversationStudioEnabled(clientId)) {
    redirect(`/${lang}/dashboard/${encodeURIComponent(clientId)}/assistant`)
  }

  let owned
  try {
    owned = await loadOwnedWorkspace({
      clientId, profile, scanId, withTaskCount: true,
      ...(smeCopilot ? { withSavedWork: true } : {}),
      ...(smeCopilot && isFeatureEnabled('pulse_first_answer') ? { withActivation: true } : {}),
    })
  } catch {
    return <LoadError title={t('workspace_load_error_title')} body={t('workspace_load_error_body')} retryHref={`/${lang}/dashboard/${clientId}`} backHref={`/${lang}/dashboard`} />
  }
  if (!owned) notFound()
  // This month's deliverable, when one exists. Best-effort: a report read must
  // never turn the workspace home into an error page.
  const monthlyReport = features.client_reports_online ? await readCurrentMonthReportEntry(profile.account_id, clientId) : null
  const workspace = buildWorkspaceHome(owned, monthlyReport)
  if (guided) {
    return <GuidedBrandHome workspace={workspace} lang={lang} clientReportsOnline={features.client_reports_online} canEditPrompts={features.edit_prompts} />
  }
  if (smeCopilot) {
    const chatEnabled = isConversationStudioEnabled(clientId)
    let savedDiscussion: SavedTaskRead | null = null
    if (chatEnabled) {
      const today = buildTodayView(workspace, { lang, client_reports_online: features.client_reports_online })
      if (today.chatTask) savedDiscussion = await loadSavedTaskThread({ accountId: profile.account_id, profileId: profile.id, clientId, task: today.chatTask })
    }
    return <BrandToday
      workspace={workspace}
      lang={lang}
      chatEnabled={chatEnabled}
      clientReportsOnline={features.client_reports_online}
      canEditPrompts={features.edit_prompts}
      savedDiscussion={savedDiscussion}
    />
  }
  return <WorkspaceHome workspace={workspace} lang={lang} />
}
