import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import type { WorkspaceHome } from '@/lib/view-models/workspace-home'

vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}))
vi.mock('@/components/ui/illustration', () => ({ Illustration: () => <div data-testid="illustration" /> }))
vi.mock('@/components/dashboard/today/TodayAsk', () => ({ TodayAsk: () => <form data-testid="today-ask" /> }))
vi.mock('@/components/reports/MonthlyReportEntry', () => ({ MonthlyReportEntry: () => <div data-testid="monthly-entry" /> }))
vi.mock('@/components/dashboard/overview/OverviewStats', () => ({ OverviewStats: () => <div data-testid="overview-stats" /> }))
vi.mock('@/components/dashboard/overview/ScoreTrend', () => ({ ScoreTrend: () => <div data-testid="score-trend" /> }))
vi.mock('@/components/PillarScoreCards', () => ({ PillarScoreCards: () => <div data-testid="pillars" /> }))
vi.mock('@/components/pulse/RunProgress', () => ({ RunProgress: () => <div data-testid="run-progress" /> }))

import { BrandToday } from '@/components/dashboard/today/BrandToday'

function home(overrides: Partial<WorkspaceHome> = {}): WorkspaceHome {
  return {
    client: { id: 'c1', brand_name: 'Example Brand', domain: 'example.com' },
    priorities: { state: 'ready', priorities: [], primaryAction: null, needsEvidence: [], observedFindings: 0 },
    siteHealth: { state: 'ready', observedAt: '2026-11-01T00:00:00Z', freshness: 'unknown', data: { scanId: 's1', domain: 'example.com', score: 66, grade: 'C', pillarScores: null } },
    history: { state: 'empty', data: null, observedAt: null, freshness: 'unknown' },
    visibility: { state: 'ready', observedAt: '2026-11-02T00:00:00Z', freshness: 'unknown', data: { sovScore: 32.44, brandMentions: 3, totalQueries: 10, platformCount: 2 } as NonNullable<WorkspaceHome['visibility']['data']> },
    recommendations: { state: 'empty', data: null, observedAt: null, freshness: 'unknown', generated: true },
    nextStep: { href: '/en/dashboard/c1?step=scan', labelKey: 'scan' },
    ...overrides,
  } as WorkspaceHome
}

const render = async (props: Parameters<typeof BrandToday>[0]) => renderToStaticMarkup(await BrandToday(props))

describe('BrandToday', () => {
  it('shows one primary action, the ask composer and exactly three numbers', async () => {
    const html = await render({ workspace: home(), lang: 'en', chatEnabled: true, clientReportsOnline: true })
    expect(html).toContain('Example Brand')
    expect(html).toContain('actionCaption')
    // The recommended action is a link; its caption/cta come from the workspace copy.
    expect(html).toContain('href="/en/dashboard/c1?step=scan"')
    expect(html).toContain('data-testid="today-ask"')
    // Exactly three metric links, all inside the metrics section.
    const start = html.indexOf('aria-label="eyebrow"')
    const metrics = html.slice(start, html.indexOf('</section>', start))
    expect((metrics.match(/<a /g) ?? []).length).toBe(3)
    // Everything else is disclosed, not competing.
    expect(html).toContain('<details')
    expect(html).toContain('<summary')
    expect(html).toContain('detailsIntro')
  })

  it('labels the onboarding handoff as a first task and shows the path', async () => {
    const workspace = home({
      nextStep: { kind: 'confirm_prompts', labelKey: 'configure', href: '/__locale__/dashboard/c1/prompts' },
      gettingStarted: { done: 1, steps: [{ key: 'brand', state: 'done' }, { key: 'scan', state: 'current' }, { key: 'fixes', state: 'todo' }, { key: 'questions', state: 'todo' }] },
    })
    const html = await render({ workspace, lang: 'en', chatEnabled: false, clientReportsOnline: true })
    expect(html).toContain('firstTask.caption')
    expect(html).not.toContain('actionCaption')
    expect(html).toContain('firstTask.why.questions')
    expect(html).toContain('firstTask.path.questions')
    expect(html).toContain('firstTask.path.baseline')
    expect(html).toContain('aria-current="step"')
  })

  it('shows the honest note for a first change without pretending a baseline exists', async () => {
    const workspace = home({
      nextStep: { kind: 'confirm_prompts', labelKey: 'configure', href: '/__locale__/dashboard/c1/prompts' },
      priorities: { state: 'ready', priorities: [], primaryAction: { checkKey: 'c1_robots', bucket: 'core', assessment: 'fail', pointsAtStake: 6 }, needsEvidence: [], observedFindings: 1 },
      gettingStarted: { done: 2, steps: [{ key: 'brand', state: 'done' }, { key: 'scan', state: 'done' }, { key: 'fixes', state: 'current' }, { key: 'questions', state: 'todo' }] },
    })
    const html = await render({ workspace, lang: 'en', chatEnabled: false, clientReportsOnline: true })
    expect(html).toContain('firstTask.caption')
    expect(html).toContain('firstTask.firstChangeNote')
    expect(html).not.toContain('firstTask.pathLabel')
  })

  it.each([[true, '/en/dashboard/c1/month/report'], [false, '/en/dashboard/c1/reports?kind=monthly']] as const)('links the report shortcut to the monthly destination for entitlement %s', async (clientReportsOnline, href) => {
    const html = await render({ workspace: home(), lang: 'en', chatEnabled: true, clientReportsOnline })
    const reportLink = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/g)?.find(link => link.includes('skills.report'))
    expect(reportLink).toContain(`href="${href}"`)
  })

  it('hides the composer when Chat is not enabled and marks the account home', async () => {
    const html = await render({ workspace: home(), lang: 'en', chatEnabled: false, clientReportsOnline: true, accountHome: true })
    expect(html).not.toContain('today-ask')
    expect(html).toContain('oneBrandEyebrow')
  })

  it('puts the saved discussion for this task back on the card', async () => {
    const html = await render({
      workspace: home(), lang: 'en', chatEnabled: true, clientReportsOnline: true,
      savedDiscussion: { state: 'ready', thread: { id: '22222222-2222-4222-8222-222222222222', title: 'Why the brand was missed', updatedAt: '2026-11-15T00:00:00Z', turnCount: 2, outcomeExcerpt: 'Saved answer excerpt', skill: 'visibility_now', visibility: 'private', mine: true } },
    })
    expect(html).toContain('savedDiscussion.label')
    expect(html).toContain('Why the brand was missed')
    expect(html).toContain('Saved answer excerpt')
    expect(html).toContain('href="/en/dashboard/c1/studio?thread=22222222-2222-4222-8222-222222222222"')
    expect(html).not.toContain('savedDiscussion.unavailable')
  })

  it('shows the stored result on the Fix card instead of a generic discussion label', async () => {
    const html = await render({
      workspace: home({
        nextStep: { kind: 'monitoring_status', href: '/en/dashboard/c1?step=monitor', labelKey: 'start' },
        priorities: { state: 'ready', priorities: [], primaryAction: { checkKey: 'c1_robots', bucket: 'core', assessment: 'fail', pointsAtStake: 6 }, needsEvidence: [], observedFindings: 1 },
      }),
      lang: 'en', chatEnabled: true, clientReportsOnline: true,
      savedDiscussion: { state: 'ready', thread: { id: '22222222-2222-4222-8222-222222222222', title: 'Robots fix notes', updatedAt: '2026-11-15T00:00:00Z', turnCount: 2, outcomeExcerpt: 'Saved answer excerpt', skill: 'improve_page', visibility: 'private', mine: true } },
    })
    expect(html).toContain('savedDiscussion.recorded')
    expect(html).toContain('Saved answer excerpt')
    expect(html).not.toContain('savedDiscussion.label')
  })

  it('names a failed saved-discussion read instead of showing an empty card', async () => {
    const html = await render({ workspace: home(), lang: 'en', chatEnabled: true, clientReportsOnline: true, savedDiscussion: { state: 'unavailable' } })
    expect(html).toContain('savedDiscussion.unavailable')
    expect(html).not.toContain('/studio?thread=')
  })

  it('is wired into the brand page only behind the SME flag, before WorkspaceHome', () => {
    const page = readFileSync(join(process.cwd(), 'app/[lang]/dashboard/[clientId]/page.tsx'), 'utf8')
    expect(page).toContain('isSmeCopilotUiEnabled({ clientId, accountId: profile.account_id })')
    expect(page.indexOf('<BrandToday')).toBeGreaterThan(-1)
    expect(page.indexOf('<BrandToday')).toBeLessThan(page.indexOf('<WorkspaceHome'))
    expect(page).toContain('!smeCopilot && STUDIO_DEFAULT_HOME')
  })
  it('offers adding another brand on the one-brand account home only when a control is given', async () => {
    const control = <span data-testid="add-brand">add</span>
    expect(await render({ workspace: home(), lang: 'en', chatEnabled: false, clientReportsOnline: true, accountHome: true, creationControl: control })).toContain('data-testid="add-brand"')
    // No capacity, or a brand's own Today, shows no control.
    expect(await render({ workspace: home(), lang: 'en', chatEnabled: false, clientReportsOnline: true, accountHome: true })).not.toContain('add-brand')
    expect(await render({ workspace: home(), lang: 'en', chatEnabled: false, clientReportsOnline: true, creationControl: control })).not.toContain('add-brand')
  })
})
