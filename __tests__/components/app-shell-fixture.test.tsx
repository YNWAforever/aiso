import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import type { ReactElement } from 'react'
import { afterAll, describe, expect, it, vi } from 'vitest'

const nav = vi.hoisted(() => ({
  params: { lang: 'en' } as { lang: string; clientId?: string },
  step: null as string | null,
  pathname: '/en/dashboard',
}))
vi.mock('next/navigation', () => ({
  useParams: () => nav.params,
  useSearchParams: () => new URLSearchParams(nav.step ? { step: nav.step } : {}),
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({ db: () => vi.fn() }))

import { DashboardSidebar } from '@/components/dashboard/DashboardSidebar'
import { TopBar } from '@/components/dashboard/shell/TopBar'
import { DashboardChrome } from '@/components/dashboard/shell/DashboardChrome'
import { OperatingSectionTabs } from '@/components/dashboard/shell/OperatingSectionTabs'
import { TaskList } from '@/components/tasks/TaskList'
import { PageHeader } from '@/components/ui/page-header'
import { MonitorSignals } from '@/components/pulse/MonitorSignals'
import { ShareOfVoiceBenchmark } from '@/components/pulse/ShareOfVoiceBenchmark'
import { buildCompetitorComparison, type CompetitorEvidence } from '@/lib/pulse/competitor-evidence'
import { buildCanonicalShareOfVoice } from '@/lib/pulse/share-of-voice'
import { alertVerdict, type AlertWeek } from '@/lib/pulse/weekly-visibility'
import type { PulseView } from '@/lib/view-models/pulse'
import { monitorView } from '../../tests/fixtures/monitor'
import type { TaskRow } from '@/lib/tasks/status'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { renderWithIntl } from '@/__tests__/helpers/intl'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

// Offline presentation fixtures for tests/e2e/app-shell.spec.ts: the real
// sidebar, top bar and task list, server-rendered with the real catalogue.
// Never an authenticated route bypass.

const CLIENT = '11111111-1111-4111-8111-111111111111'
const entitlement = resolveCommercialEntitlement({
  plan: 'pro', status: 'active', stripe_subscription_id: 'sub_fixture',
  trial_ends_at: null, override_plan: null, override_expires_at: null,
} as never)
const brands = [
  { id: CLIENT, name: 'Example Brand', domain: 'example.com' },
  { id: '22222222-2222-4222-8222-222222222222', name: 'Second Brand', domain: 'second.example' },
]
const tasks: TaskRow[] = [
  { id: 'a1', title: 'Publish an llms.txt file', checkKey: 'c2', status: 'in_review', versionNumber: 2, updatedAt: '2026-10-20T08:00:00.000Z' },
  { id: 'a2', title: 'Add FAQ structured data to the pricing page', checkKey: 'c8', status: 'changes_requested', versionNumber: 1, updatedAt: '2026-10-19T08:00:00.000Z' },
  { id: 'a3', title: 'Name the founders on the About page', checkKey: null, status: 'approved', versionNumber: 3, updatedAt: '2026-10-18T08:00:00.000Z' },
  { id: 'a4', title: 'Allow AI crawlers in robots.txt', checkKey: 'c1', status: 'delivered', versionNumber: 1, updatedAt: '2026-10-17T08:00:00.000Z' },
  { id: 'a5', title: 'Answer the top buyer question on the home page', checkKey: null, status: 'draft', versionNumber: null, updatedAt: '2026-10-16T08:00:00.000Z' },
]
const ACCEPTANCE_WEEK = '2026-10-12'
const ACCEPTANCE_NOW = new Date('2026-10-23T00:00:00Z')
const morganStanley = { key: 'competitor:morgan stanley', label: 'Morgan Stanley', kind: 'competitor' } as const
const citi = { key: 'other:citi', label: 'Citi', kind: 'other' } as const
const acceptanceEvidence: CompetitorEvidence = {
  brandName: 'Example Brand',
  configured: [
    { key: 'competitor:morgan stanley', label: 'Morgan Stanley' },
    { key: 'competitor:hsbc', label: 'HSBC' },
  ],
  weeks: [ACCEPTANCE_WEEK],
  ambiguous: true,
  answers: [
    { observationId: 'acceptance-1', week: ACCEPTANCE_WEEK, platform: 'gpt-4o', promptId: 'prompt-1', question: 'Which bank?', brandMentioned: true, competitors: [morganStanley], ambiguous: false },
    { observationId: 'acceptance-2', week: ACCEPTANCE_WEEK, platform: 'gemini-flash', promptId: 'prompt-1', question: 'Which bank?', brandMentioned: false, competitors: [morganStanley, citi], ambiguous: false },
    { observationId: 'acceptance-3', week: ACCEPTANCE_WEEK, platform: 'claude-haiku', promptId: 'prompt-1', question: 'Which bank?', brandMentioned: false, competitors: [], ambiguous: true },
  ],
}

function acceptanceMonitorView(evidence: CompetitorEvidence): PulseView {
  const base = monitorView(ACCEPTANCE_WEEK)
  const weeks = [...evidence.weeks].sort().reverse()
  const latestWeek = weeks[0] ?? ACCEPTANCE_WEEK
  const latestAnswers = evidence.answers.filter(answer => answer.week === latestWeek)
  const share = (answers: CompetitorEvidence['answers']) => answers.length
    ? Math.round((1000 * answers.filter(answer => answer.brandMentioned).length) / answers.length) / 10
    : null
  const latest: AlertWeek = {
    week: latestWeek,
    score: share(latestAnswers),
    aioFirstWeek: null,
    evidence: {
      provenance: 'ledger', expected: latestAnswers.length, settled: latestAnswers.length,
      recorded: latestAnswers.length, answered: latestAnswers.length, noOverview: 0,
      classified: latestAnswers.length, mentioned: latestAnswers.filter(answer => answer.brandMentioned).length,
      state: 'complete', ledgerMismatch: false, sample: 'acceptance', sampleSize: latestAnswers.length,
    },
  }
  const platforms = [...new Set(evidence.answers.map(answer => answer.platform))].sort()
  return {
    ...base,
    client: { ...base.client, id: 'client-a', brand_name: evidence.brandName },
    observations: {
      ...base.observations,
      state: 'complete',
      latestWeek,
      series: [null, ...platforms].map(platform => ({
        platform,
        points: weeks.map(week => ({
          week,
          sov: share(evidence.answers.filter(answer => answer.week === week && (platform === null || answer.platform === platform))),
        })),
      })),
    },
    competitors: { state: 'ready', data: buildCompetitorComparison(evidence) },
    weekly: { latest, previous: null, cutoverWeek: null, verdict: alertVerdict({ latest, previous: null }) },
  }
}

function competitorTrustPage(lang: string) {
  const copy = lang === 'en' ? en : zh
  return shell(lang, `/${lang}/dashboard/client-a`, 'client-a',
    <main className="mx-auto w-full min-w-0 max-w-4xl px-4 py-8 sm:px-6">
      <h1 className="mb-5 text-2xl font-bold">{copy.dashboard.step_monitor_title}</h1>
      <MonitorSignals view={acceptanceMonitorView(acceptanceEvidence)} lang={lang} now={ACCEPTANCE_NOW} />
      <ShareOfVoiceBenchmark
        state="ok"
        view={buildCanonicalShareOfVoice(acceptanceEvidence)}
        copy={copy.shareOfVoice}
        lang={lang}
        clientId="client-a"
      />
    </main>)
}

function shell(lang: string, pathname: string, clientId: string | undefined, content: ReactElement, singleBrandToday = false) {
  nav.params = clientId ? { lang, clientId } : { lang }
  nav.pathname = pathname
  nav.step = null
  const visibleBrands = singleBrandToday ? brands.slice(0, 1) : brands
  return renderWithIntl(
    <DashboardChrome
      sectionTabs={<OperatingSectionTabs lang={lang} brands={visibleBrands} features={entitlement.features} />}
      sidebar={<DashboardSidebar entitlement={entitlement} brands={visibleBrands} />}
      topbar={<TopBar lang={lang} brands={visibleBrands} unreadCount={2} features={entitlement.features} />}
    >{content}</DashboardChrome>,
    lang,
  )
}

function tasksPage(lang: string, list: TaskRow[] | null) {
  const copy = (lang === 'en' ? en : zh).dashboard.tasks
  return shell(lang, `/${lang}/dashboard/${CLIENT}/tasks`, CLIENT,
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 sm:px-6">
      <PageHeader title={copy.title} description={copy.subtitle} />
      <TaskList lang={lang} clientId={CLIENT} tasks={list} limited={false} />
    </main>)
}

const STATES = {
  tasks: (lang: string) => tasksPage(lang, tasks),
  'tasks-empty': (lang: string) => tasksPage(lang, []),
  'tasks-unavailable': (lang: string) => tasksPage(lang, null),
  monitor: (lang: string) => shell(lang, `/${lang}/dashboard/${CLIENT}`, CLIENT,
    <main className="mx-auto w-full min-w-0 max-w-4xl px-4 py-8 sm:px-6"><h1 className="mb-5 text-2xl font-bold">{(lang === 'en' ? en : zh).dashboard.step_monitor_title}</h1><MonitorSignals view={monitorView('2026-09-28')} lang={lang} now={new Date('2026-10-23T00:00:00Z')} /></main>),
  'competitor-trust': competitorTrustPage,
  'single-brand-today': (lang: string) => shell(lang, `/${lang}/dashboard`, undefined, <main><h1>Example Brand</h1></main>, true),
  portfolio: (lang: string) => shell(lang, `/${lang}/dashboard`, undefined, <main className="px-4 py-8"><h1>{(lang === 'en' ? en : zh).dashboard.shell.brands}</h1></main>),
} as const

describe('app shell fixtures', () => {
  it.each(['en', 'zh-HK'])('renders the shell around the task list in %s', lang => {
    const html = STATES.tasks(lang)
    const copy = (lang === 'en' ? en : zh).dashboard
    expect(html).toContain(copy.operating.actions)
    expect(html).toContain(copy.tasks.status.delivered)
    expect(html).toContain('aria-label="Breadcrumb"'.replace('Breadcrumb', (lang === 'en' ? en : zh).ui.breadcrumbs))
  })

  it.each(['en', 'zh-HK'])('renders canonical competitor numbers with actual copy in %s', lang => {
    expect(new Set(acceptanceEvidence.answers.map(answer => `${answer.week}:${answer.platform}:${answer.promptId}`)).size).toBe(3)
    const html = STATES['competitor-trust'](lang)
    const messages = lang === 'en' ? en : zh
    const scope = messages.pulseView.signals.competitors.scope
      .replace('{answers}', '3').replace('{from}', ACCEPTANCE_WEEK).replace('{to}', ACCEPTANCE_WEEK)
    const mentions = messages.shareOfVoice.mentions_value
      .replace('{mentions}', '2').replace('{answers}', '3')
    const zero = messages.shareOfVoice.mentions_value
      .replace('{mentions}', '0').replace('{answers}', '3')
    expect(html).toContain(messages.shareOfVoice.ambiguous)
    expect(html).toContain(messages.shareOfVoice.other)
    expect(html).toContain('Morgan Stanley')
    expect(html).toContain('HSBC')
    expect(html).toContain(scope)
    expect(html).toContain(mentions)
    expect(html).toContain(zero)
    expect(html).not.toContain('pulseView.signals.competitors.scope')
    expect(html).not.toContain('shareOfVoice.ambiguous')
    const barsStart = html.indexOf('data-testid="competitor-bars"')
    const bars = html.slice(barsStart, html.indexOf('</ul>', barsStart))
    expect(bars).toContain('Morgan Stanley')
    expect(bars).toContain('Citi')
    expect(bars).not.toContain('HSBC')
    expect(bars).toContain(messages.shareOfVoice.other)
    for (const label of [
      messages.shareOfVoice.week.replace('{week}', ACCEPTANCE_WEEK),
      messages.shareOfVoice.by_platform,
      messages.shareOfVoice.by_question,
    ]) expect(html).toContain(`role="region" aria-label="${label}" tabindex="0"`)
  })

  it.each(['en', 'zh-HK'])('keeps the multi-week Monitor caption independent of the latest-week benchmark cell in %s', lang => {
    const weeks = ['2026-10-12', '2026-10-05', '2026-09-21']
    const answerWeeks = ['2026-09-21', '2026-10-05', '2026-10-12']
    const evidence: CompetitorEvidence = {
      ...acceptanceEvidence,
      weeks,
      answers: acceptanceEvidence.answers.map((answer, index) => ({
        ...answer,
        observationId: `multi-${index + 1}`,
        week: answerWeeks[index],
      })),
    }
    const messages = lang === 'en' ? en : zh
    const scope = messages.pulseView.signals.competitors.scope
      .replace('{answers}', '3').replace('{from}', '2026-09-21').replace('{to}', '2026-10-12')
    const html = renderWithIntl(<MonitorSignals view={acceptanceMonitorView(evidence)} lang={lang} now={ACCEPTANCE_NOW} />, lang)
    expect(html).toContain(scope)
    const benchmark = buildCanonicalShareOfVoice(evidence)
    expect(benchmark.subjects.find(subject => subject.label === 'Morgan Stanley')?.cells['2026-10-12']['*'])
      .toEqual({ mentions: 0, answers: 1, share: 0 })
  })

  it.each(['en', 'zh-HK'])('keeps the flag-off monitor fixture on the legacy comparison shape in %s', lang => {
    const html = STATES.monitor(lang)
    const messages = lang === 'en' ? en : zh
    expect(html).toContain(messages.pulseView.signals.competitors.caption)
    expect(html).not.toContain(messages.shareOfVoice.ambiguous)
    expect(html).not.toContain(messages.shareOfVoice.other)
    expect(html).not.toContain(messages.shareOfVoice.manage)
    expect(html).not.toContain(`/${lang}/dashboard/client-a/competitors`)
    expect(html).not.toContain('competitor-trust')
  })
})

afterAll(async () => {
  const directory = process.env.AISO_SHELL_HTML_DIR
  if (!directory) return
  mkdirSync(directory, { recursive: true })
  for (const lang of ['en', 'zh-HK']) {
    for (const [state, render] of Object.entries(STATES)) writeFileSync(join(directory, `${lang}-${state}.html`), render(lang), 'utf8')
  }
  await build({
    configFile: false, envDir: false, oxc: { jsx: { development: false } },
    resolve: { alias: {
      'next/navigation': resolve('tests/fixtures/dashboard-navigation.ts'),
      'next/link': resolve('tests/fixtures/fixture-link.tsx'),
      '@': resolve('.'),
    } },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      outDir: resolve(directory), emptyOutDir: false,
      lib: { entry: resolve('tests/fixtures/dashboard-journey.tsx'), name: 'DashboardJourney', formats: ['iife'], fileName: () => 'journey.js' },
    },
  })
})
