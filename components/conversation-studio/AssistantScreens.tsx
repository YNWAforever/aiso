import { notFound, redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { requireAuth } from '@/lib/auth'
import { db } from '@/lib/db'
import { isConversationStudioEnabled, isFeatureEnabled, isSmeCopilotUiEnabled, isStudioMcpEnabled } from '@/lib/flags'
import { requireStudioBrand } from '@/lib/conversation-studio/secondary'
import { StudioImprovementStart } from '@/components/dashboard/StudioImprovementStart'
import { ConversationStudio } from '@/components/dashboard/ConversationStudio'
import { StudioThreads, StudioDocuments, StudioTools } from '@/components/dashboard/StudioSecondaryViews'
import { StudioWeeklyView } from '@/components/dashboard/StudioOverviewViews'
import { loadStudioEvidence } from '@/lib/conversation-studio/evidence'
import { loadStudioOpportunities } from '@/lib/conversation-studio/opportunities'
import { loadStudioLiveUsage, studioLiveCap } from '@/lib/conversation-studio/live-quota'
import { runtimePlatformsFor } from '@/lib/pulse/platforms'
import { modelVariantsFor } from '@/lib/openrouter'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { loadBinding, loadPanelData } from '@/lib/integrations/search-console/store'
import { deriveOwnerState } from '@/lib/integrations/search-console/state'
import { loadStudioAttachCandidates, loadStudioDocuments as loadInspectorDocuments } from '@/lib/conversation-studio/inspector'
import type { StudioInspectorReads } from '@/lib/conversation-studio/types'
import type { StudioAttachCandidate } from '@/lib/conversation-studio/live-types'
import { bindingMatchesDomain } from '@/lib/integrations/search-console/binding'
import type { StudioSourceStatus } from '@/lib/conversation-studio/home'
import { loadImprovementHome } from '@/lib/conversation-studio/improvement-starts'
import { readStudioAsk, readStudioTask } from '@/lib/conversation-studio/task-handoff'
import { loadStudioOutputs } from '@/lib/conversation-studio/secondary'
import { loadStudioWeeks } from '@/lib/conversation-studio/overview'
import { isStudioWeekDate } from '@/lib/conversation-studio/weekly-view'
import { isStudioMcpConfigured } from '@/lib/conversation-studio/mcp/token'

/**
 * Canonical Assistant screens. Extracted from the legacy Studio pages so the
 * canonical `/assistant` route no longer imports another page module; the
 * legacy `/studio/*` URLs are redirect-only adapters in front of these.
 */
export async function AssistantChatScreen({ params, searchParams }: {
  params: Promise<{ lang: string; clientId: string }>
  searchParams: Promise<{ ask?: string; task?: string; thread?: string }>
}) {
  const { lang, clientId } = await params
  // Action cards carry one question and the task it is about. Both only prefill;
  // the user still presses Send, so quota and writes keep their existing path.
  const { ask, task, thread } = await searchParams
  // A discussion link renders its loading state, not Studio home, until the client opens it.
  const linkedThread = typeof thread === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(thread)
  const initialDraft = readStudioAsk(ask)
  const initialTask = readStudioTask(task)
  const profile = await requireAuth(lang)
  if (!isConversationStudioEnabled(clientId)) redirect(`/${lang}/dashboard/${encodeURIComponent(clientId)}`)
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(clientId)) notFound()

  let brands
  let evidence
  let opportunities
  try {
    // Establish ownership before loading saved, account-scoped evidence.
    brands = await db()`select id, brand_name, status, domain from clients where id = ${clientId} and account_id = ${profile.account_id}`
    if (brands[0]) {
      evidence = await loadStudioEvidence(profile.account_id, clientId)
      opportunities = await loadStudioOpportunities(clientId, lang)
    }
  } catch {
    const t = await getTranslations('conversationStudio')
    const nav = await getTranslations('dashboard')
    return <main className="mx-auto w-full max-w-3xl space-y-4 p-6">
      {/* Name the area as the sidebar does: "Chat" in the copilot IA. */}
      <h1 className="text-2xl font-bold">{isSmeCopilotUiEnabled({ clientId, accountId: profile.account_id }) ? nav('nav_chat') : t('title')}</h1>
      <p role="alert">{t('loadError')}</p>
      {brands?.[0]?.status === 'active' && brands[0].domain && <StudioImprovementStart lang={lang} clientId={clientId}
        home={await loadImprovementHome({ accountId: profile.account_id, clientId }, String(brands[0].domain),
          isFeatureEnabled('search_console') && resolveCommercialEntitlement(profile.accounts).features.search_console)} />}
      <a href={`/${lang}/dashboard/${encodeURIComponent(clientId)}/assistant`} className="inline-flex min-h-11 items-center rounded-lg border border-border px-4 underline">{t('retry')}</a>
    </main>
  }
  const brand = brands[0]
  // R3 A1: not this account's brand. A platform admin may still open it as a
  // staff view under a live grant; anyone else gets the same 404 as a missing brand.
  if (!brand && profile.is_admin === true) return staffStudio(lang, clientId)
  if (!brand || !evidence || opportunities === null) notFound()
  const inspector: StudioInspectorReads = { documents: null, searchConsole: null }
  try { inspector.documents = await loadInspectorDocuments(clientId) } catch { /* Failed reads stay pending verification. */ }
  // Metadata only. Full entry bodies stay server-side until an explicit Send.
  let attachCandidates: StudioAttachCandidate[] | null = null
  try {
    attachCandidates = await loadStudioAttachCandidates({ accountId: profile.account_id, clientId, actorId: profile.id })
  } catch { /* Failed read stays unavailable rather than pretending there are none. */ }
  let sourceStatus: StudioSourceStatus = 'unavailable'
  if (isFeatureEnabled('search_console') && resolveCommercialEntitlement(profile.accounts).features.search_console) {
    try {
      // Saved binding and sync metadata after ownership. No Google query or sync.
      const binding = await loadBinding(profile.account_id, clientId)
      sourceStatus = !binding || binding.connectionStatus === 'revoked' ? 'unbound'
        : binding.connectionStatus === 'needs_reconnect' ? 'reconnect'
        : bindingMatchesDomain(binding, binding.currentDomain) ? 'bound' : 'rebind'
      if (sourceStatus === 'unbound') inspector.searchConsole = { kind: 'unbound' }
      else if (binding) {
        // Existing saved ledger/metrics reader only; no Google client or sync.
        const panel = await loadPanelData(profile.account_id, clientId)
        inspector.searchConsole = deriveOwnerState({
          bound: true, entitled: true, connectionStatus: binding.connectionStatus,
          domainMatches: bindingMatchesDomain(binding, binding.currentDomain), boundAt: binding.boundAt,
          latest: panel.latest, lastGoodDataThrough: panel.lastGoodDataThrough,
        })
      }
    } catch { /* Unknown stays unknown; a failed read is never an unbound claim. */ }
  }
  // Brand changes remount the studio, clearing all page-local conversation state.
  // Streaming is only advertised when its own flag is on; the answer route
  // re-checks the flag, so the client can never negotiate a stream without it.
  const liveEnabled = isFeatureEnabled('conversation_studio_live')
  // Read-only quota projection so the composer can show what is left and offer
  // saved-only answers instead of blocking the member when the week is used up.
  const liveUsage = liveEnabled ? await loadStudioLiveUsage(profile.account_id, clientId) : null
  const live = liveEnabled ? {
    // Only platforms a chat turn can actually run. Google AI Overviews answers
    // search queries, not chat turns, so it is translated but cannot be picked here.
    platforms: modelVariantsFor(runtimePlatformsFor(resolveCommercialEntitlement(profile.accounts).features.platform_access)).map(variant => variant.platform),
    cap: studioLiveCap(),
    streaming: isFeatureEnabled('studio_streaming'),
    ...(liveUsage ? { remaining: liveUsage.remaining, week: liveUsage.week } : {}),
  } : undefined
  const improvementHome = brand.status === 'active' && brand.domain
    ? await loadImprovementHome({ accountId: profile.account_id, clientId }, String(brand.domain), sourceStatus === 'bound')
    : undefined
  return <ConversationStudio key={clientId} clientId={clientId} linkedThread={linkedThread} improvementHome={improvementHome} brandName={brand.brand_name} evidence={evidence} opportunities={opportunities} live={live} sourceStatus={sourceStatus} inspector={inspector} attachCandidates={attachCandidates} initialDraft={initialDraft} initialTask={initialTask} smeCopilot={isSmeCopilotUiEnabled({ clientId, accountId: profile.account_id })} brandDomain={brand.domain ?? null} features={resolveCommercialEntitlement(profile.accounts).features} searchConsoleOffered={isFeatureEnabled('search_console') && Boolean(resolveCommercialEntitlement(profile.accounts).features.search_console)} />
}

/**
 * Staff view (R3): saved evidence of the brand's own account, only under that
 * account's live grant. No LIVE answer, no provider or Google read, no attach.
 * The gate re-resolves the brand with the grant and 404s anything without one.
 */
async function staffStudio(lang: string, clientId: string) {
  const gate = await requireStudioBrand(lang, clientId, { allowStaff: true })
  let evidence
  try { evidence = await loadStudioEvidence(gate.accountId, clientId) } catch { evidence = null }
  if (!evidence) {
    const t = await getTranslations('conversationStudio')
    return <main className="mx-auto w-full max-w-3xl space-y-4 p-6"><h1 className="text-2xl font-bold">{t('title')}</h1><p role="alert">{t('loadError')}</p></main>
  }
  return <ConversationStudio key={clientId} clientId={clientId} brandName={gate.brand.name} evidence={evidence} staffView />
}

export async function AssistantThreadsScreen({ params }: { params: Promise<{ lang: string; clientId: string }> }) {
  const { lang, clientId } = await params
  // A staff view exists only under a live grant, and its threads are saved there (A2b).
  await requireStudioBrand(lang, clientId, { allowStaff: true })
  return <StudioThreads clientId={clientId} showTabs={false} />
}

export async function AssistantWeeklyScreen({ params, searchParams }: {
  params: Promise<{ lang: string; clientId: string }>
  searchParams?: Promise<{ week?: string | string[] }>
}) {
  const { lang, clientId } = await params
  const { accountId, staff, profile } = await requireStudioBrand(lang, clientId, { allowStaff: true })
  const { week } = (await searchParams) ?? {}
  if (week !== undefined && !isStudioWeekDate(week)) notFound()
  const selectedWeek = week ?? null
  const weeks = await loadStudioWeeks(accountId, clientId, selectedWeek)
  return <StudioWeeklyView clientId={clientId} weeks={weeks} selectedWeek={selectedWeek} staffView={staff} reportsRequirePro={!staff && !resolveCommercialEntitlement(profile.accounts).features.client_reports_online} showTabs={false} />
}

export async function AssistantDocumentsScreen({ params }: { params: Promise<{ lang: string; clientId: string }> }) {
  const { lang, clientId } = await params
  await requireStudioBrand(lang, clientId)
  const [documents, outputs] = await Promise.all([
    loadInspectorDocuments(clientId).catch(() => null), loadStudioOutputs(clientId),
  ])
  return <StudioDocuments clientId={clientId} documents={documents} outputs={outputs} showTabs={false} />
}

export async function AssistantToolsScreen({ params }: { params: Promise<{ lang: string; clientId: string }> }) {
  const { lang, clientId } = await params
  const { profile } = await requireStudioBrand(lang, clientId)
  // The assistant card only exists when the internal MCP is enabled for this brand
  // and its signing secret is configured; otherwise it would advertise a dead door.
  const mcpEnabled = isStudioMcpEnabled(clientId) && isStudioMcpConfigured()
  return <StudioTools clientId={clientId} features={resolveCommercialEntitlement(profile.accounts).features} admin={Boolean(profile.is_admin)} mcpEnabled={mcpEnabled} showTabs={false} />
}

