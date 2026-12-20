import { createRoot } from 'react-dom/client'
import { NextIntlClientProvider } from 'next-intl'
import { PortfolioView } from '@/components/dashboard/PortfolioView'
import { DashboardChrome } from '@/components/dashboard/shell/DashboardChrome'
import { DashboardSidebar } from '@/components/dashboard/DashboardSidebar'
import { TopBar } from '@/components/dashboard/shell/TopBar'
import { ScanStep } from '@/components/dashboard/ScanStep'
import { SettingsView } from '@/components/dashboard/SettingsView'
import { OperatingSectionTabs } from '@/components/dashboard/shell/OperatingSectionTabs'
import { GuidedBrandHome } from '@/components/operating/GuidedBrandHome'
import { GuidedActions } from '@/components/operating/GuidedActions'
import { VisibilityView } from '@/components/pulse/VisibilityView'
import { VersionWorkspace } from '@/components/change-sets/VersionWorkspace'
import { readOperatingPickerDestination } from '@/lib/operating-nav'
import { readActionStatusFilter } from '@/lib/operating-loop/work'
import { readGuidedWorkView } from '@/lib/operating-loop/contracts'
import { resolveCommercialEntitlement } from '@/lib/tier'
import type { Portfolio } from '@/lib/view-models/portfolio'
import type { TaskRow } from '@/lib/tasks/status'
import type { WorkItem } from '@/lib/work-items/schema'
import type { VersionDetail } from '@/lib/change-sets/types'
import { portfolioFixture } from './portfolio'
import { monitorView } from './monitor'
import { workspaceHomeFixture } from './workspace-home'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const lang = location.pathname.startsWith('/zh-HK/') ? 'zh-HK' : 'en'
const messages = lang === 'en' ? en : zh
const entitlement = resolveCommercialEntitlement({ plan: 'pro', status: 'active', stripe_subscription_id: 'fixture' })
const base = portfolioFixture('ready')
const seed = base.clients[0]!
const names = [
  'Harbour Books • 海港書店', '永安國際設計與建築顧問有限公司', 'Northside Bakery', 'South Street Market',
  'Cliffside Cycles', 'Redwood Dental', 'Field & Finch', 'Juniper Travel', 'Central Optics', 'Orchard Furniture',
  'Quarry Bay Arts', 'West End Coffee', 'Island Florists', 'Clearwater Studio',
]
const states = ['ready', 'partial', 'pending', 'error', 'blocked', 'empty', 'failed', 'running', 'not_configured', 'complete'] as const
const clients: Portfolio['clients'] = names.map((name, index) => {
  const state = states[index] ?? 'complete'
  const measured = state === 'ready' || state === 'partial' || state === 'complete'
  return {
    ...seed, id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    brand_name: name, domain: index === 1 ? 'designpartners.example' : `${name.split(' ')[0]!.toLowerCase()}.example`,
    visibility: {
      state, freshness: 'unknown', observedAt: measured ? '2026-12-07' : null,
      data: measured ? { ...seed.visibility.data!, scanWeek: '2026-12-07', brandMentions: index % 4, sovScore: (index % 4) * 25 } : null,
    },
  }
})
const portfolio: Portfolio = { ...base, clients, capacity: { state: 'known', plan: 'pro', count: clients.length, limit: null, canCreate: true } }
const brands = clients.map(client => ({ id: client.id, name: client.brand_name, domain: client.domain }))
const brand = clients.find(client => location.pathname.split('/')[3] === client.id)
const params = new URLSearchParams(location.search)
const account = location.pathname.endsWith('/settings')
const accountView = params.get('view')

if (params.get('guided') === '1') sessionStorage.setItem('aiso-guided-fixture', '1')
const guided = sessionStorage.getItem('aiso-guided-fixture') === '1'

const WORK_ID = '44444444-4444-4444-8444-444444444444'
const DRAFT_ID = '66666666-6666-4666-8666-666666666666'
const REVIEW_ID = '55555555-5555-4555-8555-555555555555'
const DONE_ID = '77777777-7777-4777-8777-777777777777'

const evidenceBase = {
  kind: 'pulse-metric' as const,
  id: 'obs-1',
  promptId: null,
  question: 'Which bookshop should I visit?',
  platform: 'gpt-4o',
  scanWeek: '2026-12-07',
  recordedAt: '2026-12-08T00:00:00.000Z',
  result: 'success' as const,
  hasAnswer: true as const,
  brandMentioned: false as const,
  provenance: 'retained-pulse-metric' as const,
  limitations: [],
}

function draftFor(clientId: string, workId: string, title = 'Answer the top buyer question on the home page'): WorkItem {
  return {
    id: workId,
    clientId,
    status: 'draft',
    title,
    action: 'Add a short answer section to the home page.',
    notes: 'Saved draft notes.',
    locale: 'en',
    revision: 2,
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
    evidenceSnapshot: {
      schemaVersion: 1,
      source: { kind: 'pulse-metric', id: workId },
      ruleVersion: 'pulse-brand-absent.v1',
      evidence: { ...evidenceBase, answerDigest: 'a'.repeat(64) },
      limitations: [],
      titleKey: 'review-question-coverage',
      actionKey: 'review-question-coverage',
      args: { question: evidenceBase.question, platform: evidenceBase.platform },
      locale: 'en',
      initialTitle: title,
      initialAction: 'Add a short answer section to the home page.',
    },
  }
}

function versionFor(draft: WorkItem): VersionDetail {
  return {
    schemaVersion: 1,
    id: '55555555-5555-4555-8555-555555555555',
    workItemId: draft.id,
    versionNumber: 1,
    draftRevision: 1,
    title: draft.title,
    action: draft.action,
    notes: draft.notes,
    locale: 'en',
    evidenceSnapshot: draft.evidenceSnapshot,
    contentHash: 'c'.repeat(64),
    submittedBy: { profileId: '11111111-1111-4111-8111-111111111111', displayName: 'Fixture Owner', role: 'account_member' },
    submittedAt: '2026-12-09T12:00:00.000Z',
    decision: null,
    capabilities: { canDecide: true },
    validation: {
      policyVersion: 'change-set-review.v1',
      checks: [{ code: 'text', status: 'pass' }, { code: 'locale', status: 'pass' }, { code: 'evidence', status: 'pass' }, { code: 'content_size', status: 'pass' }],
    },
  }
}

const guidedTasks: TaskRow[] = [
  { id: WORK_ID, title: 'Answer the top buyer question on the home page', checkKey: 'c2_llms_txt', status: 'changes_requested', versionNumber: 1, updatedAt: '2026-12-10T08:00:00.000Z' },
  { id: DRAFT_ID, title: 'Answer the top buyer question on the home page', checkKey: null, status: 'draft', versionNumber: null, updatedAt: '2026-12-09T08:00:00.000Z' },
  { id: REVIEW_ID, title: 'Name the founders on the About page', checkKey: null, status: 'in_review', versionNumber: 2, updatedAt: '2026-12-08T08:00:00.000Z' },
  { id: DONE_ID, title: 'Allow AI crawlers in robots.txt', checkKey: 'c1_robots', status: 'delivered', versionNumber: 1, updatedAt: '2026-12-07T08:00:00.000Z', verification: { state: 'confirmed', checkedAt: '2026-12-07T12:00:00.000Z' } },
]
const suggestion = {
  key: 'fixture:suggestion',
  ruleVersion: 'pulse-brand-absent.v1' as const,
  source: { kind: 'pulse-metric' as const, id: '22222222-2222-4222-8222-222222222222' },
  fingerprint: 'f'.repeat(64),
  titleKey: 'review-question-coverage' as const,
  actionKey: 'review-question-coverage' as const,
  args: { question: evidenceBase.question, platform: evidenceBase.platform },
  evidence: { ...evidenceBase, limitations: [] },
  limitations: [],
  savedDraftId: null as string | null,
  savedState: 'unsaved' as const,
  saveAvailability: 'available' as const,
}

function guidedHome(client: Portfolio['clients'][number]) {
  const home = workspaceHomeFixture('ready', lang)
  const priority = { checkKey: 'c2_llms_txt' as const, bucket: 'core' as const, assessment: 'fail' as const, pointsAtStake: 8 }
  home.client = { id: client.id, brand_name: client.brand_name, domain: client.domain, industry: 'retail_ecommerce', status: 'active' }
  home.priorities = { state: 'ready', priorities: [priority], primaryAction: priority, needsEvidence: [], observedFindings: 1 }
  home.nextStep = { kind: 'review_results', labelKey: 'results', href: `/__locale__/dashboard/${client.id}/observations` }
  home.savedWork = {
    status: 'ok',
    data: [
      { id: WORK_ID, title: 'Answer the top buyer question on the home page', checkKey: 'c2_llms_txt', status: 'changes_requested', versionNumber: 1, updatedAt: '2026-12-10T08:00:00.000Z' },
      { id: REVIEW_ID, title: 'Name the founders on the About page', checkKey: null, status: 'in_review', versionNumber: 2, updatedAt: '2026-12-08T08:00:00.000Z' },
    ],
  }
  home.siteHealth = {
    state: 'ready', observedAt: '2026-12-09T10:00:00.000Z', freshness: 'unknown',
    data: { scanId: 'scan-a', domain: client.domain ?? '', score: 62, grade: 'C', displayState: 'scored', pillarScores: null },
  }
  home.visibility = {
    state: 'partial', observedAt: '2026-12-07T00:00:00.000Z', freshness: 'unknown', coverage: null,
    data: { scanWeek: '2026-12-07', brandMentions: 3, sovScore: 27.5, totalQueries: 11, platformCount: 2 } as NonNullable<typeof home.visibility.data>,
  }
  return home
}

function guidedMonitor(client: Portfolio['clients'][number]) {
  const view = monitorView('2026-12-07')
  view.client = { ...view.client, id: client.id, brand_name: client.brand_name }
  return <main className="mx-auto w-full min-w-0 max-w-6xl break-words px-4 py-8 sm:px-6">
    <h1 className="mb-6 text-2xl font-black tracking-tight text-foreground">{messages.dashboard.step_monitor_sme_title}</h1>
    <VisibilityView view={view} lang={lang} now={new Date('2026-12-08T00:00:00Z')} guided />
  </main>
}

function guidedWork(client: Portfolio['clients'][number], workId: string) {
  const draft = draftFor(client.id, workId)
  const version = versionFor(draft)
  const summary = { ...version, capabilities: { canDecide: true } }
  return <VersionWorkspace
    key={`${client.id}:${workId}`}
    clientId={client.id}
    workItemId={workId}
    initialDraft={draft}
    initial={{ versions: [summary], latestVersionId: version.id, nextCursor: null }}
    initialVersion={version}
    smeCopilot
    guided
    initialView={readGuidedWorkView(params.get('view'))}
    viewerProfileId="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    outcomeViewerKey="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    deliveryVerificationEnabled={false}
    answerRecheckEnabled={false}
  />
}

function guidedContent(client: Portfolio['clients'][number]) {
  const rest = location.pathname.split('/').filter(Boolean).slice(3)
  if (rest[0] === 'monitor') {
    if (!rest[1]) return guidedMonitor(client)
    const title = rest[1] === 'answers' ? messages.observations.smeTitle
      : rest[1] === 'competitors' ? messages.competitors.title
        : rest[1] === 'questions' ? messages.pulse.qb_title
          : messages.citations.title
    return <main className="mx-auto max-w-5xl space-y-4 px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-black tracking-tight text-foreground">{title}</h1>
      <p className="text-sm text-muted-foreground">{messages.operatingLoop.evidence.drawerDescription}</p>
    </main>
  }
  if (rest[0] === 'actions') {
    if (rest[1] === 'scan') {
      return <main className="mx-auto w-full max-w-3xl px-4 pb-10 sm:px-6">
        <header className="mb-6 pt-8">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{messages.dashboard.step_scan_title}</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{messages.dashboard.step_scan_body}</p>
        </header>
        <ScanStep lang={lang} clientId={client.id} client={client} scan={null} scanHistory={base.history.data ?? []} />
      </main>
    }
    if (rest[1] === 'scans') {
      return <main className="mx-auto max-w-3xl space-y-4 px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-black tracking-tight text-foreground">{messages.dashboard.step_results_title}</h1>
        <p className="text-sm text-muted-foreground">{messages.dashboard.step_results_body}</p>
        <p className="text-3xl font-black tabular-nums text-foreground">62 <span className="text-base font-bold text-muted-foreground">/ 100</span></p>
      </main>
    }
    if (rest[1]) return guidedWork(client, rest[1])
    const view = params.get('view') === 'opportunities' ? 'opportunities' : 'queue'
    return <main className="mx-auto w-full min-w-0 max-w-5xl space-y-6 break-words px-4 py-8 sm:px-6">
      <header>
        <h1 className="text-2xl font-black tracking-tight text-foreground sm:text-3xl">{messages.operatingLoop.actions.title}</h1>
        <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">{view === 'opportunities' ? messages.operatingLoop.actions.opportunitiesSubtitle : messages.operatingLoop.actions.subtitle}</p>
      </header>
      <GuidedActions
        lang={lang}
        clientId={client.id}
        tasks={guidedTasks}
        tasksUnavailable={false}
        suggestions={[suggestion]}
        suggestionsUnavailable={false}
        scans={[{ id: 'scan-a', domain: client.domain ?? '', score: 62, createdAt: '2026-12-07T00:00:00.000Z' }]}
        view={view}
        initialStatus={readActionStatusFilter(params.get('status'))}
      />
    </main>
  }
  if (rest[0] === 'entities' || rest[0] === 'sources' || rest[0] === 'assets') {
    return <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-bold text-foreground">{messages.dashboard.nav_brand_profile}</h1>
    </main>
  }
  return <GuidedBrandHome workspace={guidedHome(client)} lang={lang} clientReportsOnline={false} />
}

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale={lang} messages={messages} timeZone="UTC">
    <DashboardChrome
      smeCopilot conversationStudio guided={guided}
      sectionTabs={guided ? <OperatingSectionTabs lang={lang} brands={brands} features={entitlement.features} /> : undefined}
      sidebar={<DashboardSidebar smeCopilot conversationStudio guided={guided} guidedBrands={brands} entitlement={entitlement} profile={{ display_name: 'Fixture Owner' }} />}
      topbar={<TopBar lang={lang} brands={brands} unreadCount={0} features={entitlement.features} conversationStudio smeCopilot
        guided={guided} guidedAssistantBrands={[brand?.id ?? clients[1]!.id]}
        profile={{ displayName: 'Fixture Owner', email: null, plan: 'pro', isAdmin: false }} />}
    >
      {guided && account ? accountView === 'team' || accountView === 'integrations'
        ? <main className="mx-auto max-w-5xl p-6"><h1 className="text-2xl font-bold">{messages.dashboard.operating[accountView]}</h1></main>
        : <SettingsView lang={lang} plan="pro" status="active" hasStripe={false} heading={messages.dashboard.operating.account} />
      : guided && brand ? guidedContent(brand)
      : brand ? <main className="mx-auto w-full max-w-3xl space-y-5 px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold">{location.pathname.endsWith('/entities') ? messages.dashboard.nav_brand_profile : brand.brand_name}</h1>
        {params.get('step') === 'scan' && <ScanStep lang={lang} clientId={brand.id} client={brand} scan={null} scanHistory={base.history.data ?? []} />}
      </main> : <PortfolioView portfolio={portfolio} lang={lang} creationControl={null} activation={{ state: 'unavailable' }} firstRunScanId={null}
        destination={guided && params.get('view') === 'brands' ? readOperatingPickerDestination(params.get('destination')) : undefined} />}
    </DashboardChrome>
  </NextIntlClientProvider>,
)
