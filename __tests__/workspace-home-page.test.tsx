import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { buildScanEvidence } from '@/lib/scan-evidence'
vi.mock('server-only', () => ({}))
const mocks = vi.hoisted(() => ({ auth: vi.fn(), load: vi.fn(), project: vi.fn(), sql: vi.fn(), roi: vi.fn(), pulse: vi.fn(), today: vi.fn(), savedTask: vi.fn() }))
vi.mock('@/lib/workspace/load-owned-pulse', () => ({ loadOwnedPulse: mocks.pulse }))
const answerRead = vi.hoisted(() => vi.fn())
vi.mock('@/lib/pulse/answer-evidence', () => ({ readAnswerEvidence: answerRead }))
vi.mock('@/lib/auth', () => ({ requireAuth: mocks.auth }))
vi.mock('@/lib/workspace/load-owned-workspace', () => ({ loadOwnedWorkspace: mocks.load }))
vi.mock('@/lib/view-models/workspace-home', () => ({ buildWorkspaceHome: mocks.project }))
vi.mock('@/lib/view-models/today', () => ({ buildTodayView: mocks.today }))
vi.mock('@/lib/conversation-studio/saved-task', () => ({ loadSavedTaskThread: mocks.savedTask }))
vi.mock('@/lib/db', () => ({ db: () => mocks.sql }))
vi.mock('@/lib/localTrust/store', () => ({ getLocalTrustProfile: vi.fn(), getOrCreateLocalTrustSnapshot: mocks.roi }))
vi.mock('next/navigation', () => ({ redirect: (href: string) => { throw new Error(`REDIRECT:${href}`) }, notFound: () => { throw new Error('NOT_FOUND') } }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
vi.mock('@/components/dashboard/WorkspaceHome', () => ({ WorkspaceHome: () => null }))
import { ImproveStep } from '@/components/dashboard/ImproveStep'
import { ResultsStep } from '@/components/dashboard/ResultsStep'
import type { ReactElement } from 'react'
import Page from '@/app/[lang]/dashboard/[clientId]/page'
import { WhatAiSaysPage } from '@/components/dashboard/sme/WhatAiSaysPage'
import { WorkspaceHome } from '@/components/dashboard/WorkspaceHome'
import { BrandToday } from '@/components/dashboard/today/BrandToday'
import { currentScanWeek } from '@/lib/pulse/schedule'
import type { PulseView } from '@/lib/view-models/pulse'
afterEach(() => vi.unstubAllEnvs())
const profile = { id: 'profile-a', account_id: 'account-a', accounts: { plan: 'free' } }
const render = (search = {}) => Page({ params: Promise.resolve({ lang: 'en', clientId: 'client-a' }), searchParams: Promise.resolve(search) })
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '0'); mocks.auth.mockResolvedValue(profile); mocks.load.mockResolvedValue({ client: {} }); mocks.project.mockReturnValue({ client: { id: 'client-a' } }); mocks.today.mockReturnValue({ chatTask: null }); mocks.savedTask.mockResolvedValue({ state: 'empty' }); mocks.sql.mockResolvedValue([]); mocks.pulse.mockResolvedValue(null) })
it.each([['1', '1'], ['1', '0'], ['0', '1']])('requests first-answer facts only with SME %s and first answer %s', async (sme, activation) => {
  vi.stubEnv('FEATURE_SME_COPILOT_UI', sme)
  vi.stubEnv('FEATURE_PULSE_FIRST_ANSWER', activation)
  const page = await render({ step: 'home' })
  if (sme === '1' && activation === '1') expect(page.props.canEditPrompts).toBe(false)
  expect(mocks.load.mock.calls[0][0].withActivation).toBe(sme === '1' && activation === '1' ? true : undefined)
})
it.each(['0', '1'])('opts in to saved work only for authenticated SME home flag %s', async flag => {
  vi.stubEnv('FEATURE_SME_COPILOT_UI', flag)
  const page = await render({ step: 'home', scanId: 'selected-scan' })
  expect(page.type).toBe(flag === '1' ? BrandToday : WorkspaceHome)
  expect(mocks.load).toHaveBeenCalledExactlyOnceWith({ clientId: 'client-a', profile, scanId: 'selected-scan', withTaskCount: true, ...(flag === '1' ? { withSavedWork: true } : {}) })
  expect(mocks.auth.mock.invocationCallOrder[0]).toBeLessThan(mocks.load.mock.invocationCallOrder[0]!)
  expect(mocks.sql).not.toHaveBeenCalled()
  expect(mocks.roi).not.toHaveBeenCalled()
})
it('keeps explicit home on WorkspaceHome when the flag is off', async () => {
  expect((await render({ step: 'home' })).type).toBe(WorkspaceHome)
})
it('loads the saved discussion for the same task the SME home hands to Chat', async () => {
  vi.stubEnv('FEATURE_SME_COPILOT_UI', '1')
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
  mocks.today.mockReturnValue({ chatTask: 'pulse' })
  mocks.savedTask.mockResolvedValue({ state: 'ready', thread: { id: 'thread-a', title: 'Saved answer', updatedAt: '2026-11-17T00:00:00Z', turnCount: 1, outcomeExcerpt: null, skill: 'visibility_now', visibility: 'private', mine: true } })
  const page = await render({ step: 'home' })
  expect(mocks.savedTask).toHaveBeenCalledExactlyOnceWith({ accountId: 'account-a', profileId: 'profile-a', clientId: 'client-a', task: 'pulse' })
  expect(page.props.savedDiscussion).toMatchObject({ state: 'ready', thread: { id: 'thread-a' } })
})
it('does not read a saved discussion when the card hands no task to Chat', async () => {
  vi.stubEnv('FEATURE_SME_COPILOT_UI', '1')
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
  const page = await render({ step: 'home' })
  expect(mocks.today).toHaveBeenCalledWith({ client: { id: 'client-a' } }, { lang: 'en', client_reports_online: false })
  expect(mocks.savedTask).not.toHaveBeenCalled()
  expect(page.props.savedDiscussion).toBeNull()
})
it('defaults to the independently authenticated read-only home and preserves selected scan', async () => {
  const page = await render({ scanId: 'selected-scan' })
  expect(mocks.auth).toHaveBeenCalledWith('en')
  expect(mocks.load).toHaveBeenCalledWith({ clientId: 'client-a', profile, scanId: 'selected-scan', withTaskCount: true })
  expect(page.props.workspace.client.id).toBe('client-a')
  expect(mocks.sql).not.toHaveBeenCalled()
  expect(mocks.roi).not.toHaveBeenCalled()
})
it.each([{}, { step: 'home' }, { step: '' }])('lands a bare or home brand entry in Studio when the flag is on %o', async search => {
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
  await expect(render(search)).rejects.toThrow('REDIRECT:/en/dashboard/client-a/studio')
  expect(mocks.auth).toHaveBeenCalledWith('en')
  expect(mocks.load).not.toHaveBeenCalled()
  expect(mocks.sql).not.toHaveBeenCalled()
})
it('keeps WorkspaceHome reachable through the overview alias when the flag is on', async () => {
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
  expect((await render({ step: 'overview' })).type).toBe(WorkspaceHome)
  expect(mocks.load).toHaveBeenCalledWith({ clientId: 'client-a', profile, scanId: undefined, withTaskCount: true })
})
it.each(['scan', 'results', 'improve', 'roi', 'monitor'])('never redirects explicit %s routing when the flag is on', async step => {
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
  await expect(render({ step })).rejects.toThrow('NOT_FOUND')
})
it('authenticates before the Studio default redirect', async () => {
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
  mocks.auth.mockRejectedValueOnce(new Error('AUTH_REDIRECT'))
  await expect(render()).rejects.toThrow('AUTH_REDIRECT')
  expect(mocks.load).not.toHaveBeenCalled()
  expect(mocks.sql).not.toHaveBeenCalled()
})
it('stops before owned data lookup when auth fails', async () => {
  mocks.auth.mockRejectedValueOnce(new Error('AUTH_REDIRECT'))
  await expect(render()).rejects.toThrow('AUTH_REDIRECT')
  expect(mocks.load).not.toHaveBeenCalled()
})
it('retains owned missing versus whole-page load failure', async () => {
  mocks.load.mockResolvedValueOnce(null)
  await expect(render()).rejects.toThrow('NOT_FOUND')
  mocks.load.mockRejectedValueOnce(new Error('private-database-details'))
  const page = await render()
  expect(JSON.stringify(page)).toContain('workspace_load_error_title')
  expect(JSON.stringify(page)).not.toContain('private-database-details')
})
it.each(['scan', 'results', 'improve', 'roi'])('preserves explicit legacy %s routing', async step => {
  await expect(render({ step })).rejects.toThrow('NOT_FOUND')
  expect(mocks.load).not.toHaveBeenCalled()
  expect(mocks.sql).toHaveBeenCalled()
})
it('provides a home navigation entry without removing explicit legacy links', () => {
  const source = readFileSync('components/dashboard/DashboardSidebar.tsx', 'utf8')
  // Overview is the brand's home step; a URL without ?step= lands on it.
  const navSource = readFileSync('lib/dashboard-nav.ts', 'utf8')
  expect(navSource).toContain("conversationStudio ? `${brand}?step=overview` : `${brand}?step=home`")
  expect(source).toContain("?? 'home'")
  expect(source).toContain('md:w-60')
  expect(source).toContain('id="dashboard-sidebar"')
})

it('keeps mobile navigation in a scrollable drawer controlled from the top bar', () => {
  const source = readFileSync('components/dashboard/DashboardSidebar.tsx', 'utf8')
  const topbar = readFileSync('components/dashboard/shell/TopBar.tsx', 'utf8')
  expect(source).toContain('fixed inset-y-0 left-0')
  expect(source).toContain('overflow-y-auto')
  expect(source).toContain('md:hidden')
  expect(topbar).toContain('aria-expanded={mobileNavOpen}')
  expect(topbar).toContain('aria-controls="dashboard-sidebar"')
})

function findImprove(node: unknown): ReactElement<{ recommendations: {platform:string}[]; progress: unknown[]; competitors: unknown[]; scanChoices?: unknown[] }> | undefined {
  if (!node || typeof node !== 'object') return undefined
  if (Array.isArray(node)) return node.map(findImprove).find(Boolean)
  const element = node as ReactElement<{ children?: unknown }>
  if (element.type === ImproveStep) return element as ReturnType<typeof findImprove>
  return findImprove(element.props?.children)
}
function findElements(node: unknown, type: string): ReactElement<{ children?: unknown }>[] {
  if (!node || typeof node !== 'object') return []
  if (Array.isArray(node)) return node.flatMap(item => findElements(item, type))
  const element = node as ReactElement<{ children?: unknown }>
  const here = element.type === type ? [element] : []
  return [...here, ...findElements(element.props?.children, type)]
}
it.each([
  ['free', 0, 0, 0], ['basic', 1, 0, 0], ['pro', 2, 1, 0],
] as const)('gates direct improve client props for %s at the server boundary', async (plan, recCount, progressCount, compCount) => {
  mocks.auth.mockResolvedValue({ account_id:'account-a', accounts:{plan,status:'active',stripe_subscription_id:'sub'} })
  const queries: string[] = []
  mocks.sql.mockImplementation(async (strings: TemplateStringsArray) => {
    const query = strings.join('?'); queries.push(query)
    if (query.includes('from clients')) return [{id:'client-a',brand_name:'Example',domain:'example.com'}]
    if (query.includes('agent_recommendations')) return [{platform:'gemini'}, {platform:'gpt4o'}]
    if (query.includes('agent_progress')) return [{platform:'openai'}]
    if (query.includes('agent_competitors')) return [{platform:'openai'}]
    if (query.includes('from scans')) return [{id:'scan-a',results:{},created_at:'2026-09-05'}]
    return []
  })
  const improve = findImprove(await render({step:'improve'}))!
  expect(improve).toBeDefined()
  expect(improve.props.recommendations).toHaveLength(recCount)
  expect(improve.props.progress).toHaveLength(progressCount)
  expect(improve.props.competitors).toHaveLength(compCount)
  expect(queries.some(query => query.includes('agent_recommendations'))).toBe(recCount > 0)
  expect(queries.some(query => query.includes('agent_progress'))).toBe(progressCount > 0)
  expect(queries.some(query => query.includes('agent_competitors'))).toBe(false)
})

it('gives improve one main landmark and one page h1', async () => {
  const evidence = buildScanEvidence({
    requestedUrl: 'https://example.com', evaluatedUrl: 'https://example.com', industry: 'technology', region: 'HK', sitemapSource: null,
    checks: { c1_robots: { assessment: 'fail', collection: 'complete' } },
    observations: [{ collection: 'complete', target: { origin: 'https://example.com' }, httpStatus: 200, check: 'page' }],
    collectedAt: '2026-09-05T00:00:00.000Z',
  })
  mocks.sql.mockImplementation(async (strings: TemplateStringsArray) => {
    const query = strings.join('?')
    if (query.includes('from clients')) return [{id:'client-a',brand_name:'Example',domain:'example.com'}]
    if (query.includes('from scans')) return [{id:'scan-a',results:{evidence},created_at:'2026-09-05',account_id:'account-a',url:'https://example.com',domain:'example.com',score:30,grade:'C'}]
    return []
  })
  const page = await render({step:'improve'})
  expect(page.type).toBe('main')
  const headings = findElements(page, 'h1')
  expect(headings).toHaveLength(1)
  expect(headings[0]!.props.children).toBe('step_improve_title')
})

it.each(['0','1'])('uses a saved-answer heading only in SME monitoring mode %s', async flag => {
  vi.stubEnv('FEATURE_SME_COPILOT_UI', flag)
  mocks.pulse.mockResolvedValue({ client: { id: 'client-a', brand_name: 'Example' }, observations: { status: 'ok', data: [] }, missed: { status: 'ok', data: [] }, prompts: { status: 'ok', data: [] } })
  const page = await render({ step: 'monitor' })
  expect(page.type).toBe(WhatAiSaysPage)
  expect(page.props.title).toBe(flag === '1' ? 'step_monitor_sme_title' : 'step_monitor_title')
  expect(mocks.pulse).toHaveBeenCalledWith({ clientId: 'client-a', profile, withSignals: true })
  expect(mocks.sql).not.toHaveBeenCalled()
})

it.each(['off', 'review', 'verified', 'unavailable'])('keeps current visibility honest on Monitor when answer evidence is %s', async state => {
  const week = currentScanWeek()
  vi.stubEnv('FEATURE_SME_COPILOT_UI', '1')
  vi.stubEnv('FEATURE_PULSE_FIRST_ANSWER', state === 'off' ? '0' : '1')
  const row = { scan_week: week, run_id: 'canonical', observed_queries: 1, collected_queries: 1, successful_queries: 1,
    observed_brand_mentions: 0, successful_platform_count: 1, classified_items: 1, expected_items: 1, succeeded_items: 1 }
  mocks.pulse.mockResolvedValue({ client: { id: 'client-a', brand_name: 'Example' },
    observations: { status: 'ok', data: [{ ...row, platform: null }, { ...row, platform: 'gemini' }] },
    missed: { status: 'ok', data: [] }, prompts: { status: 'ok', data: [] } })
  if (state === 'unavailable') answerRead.mockRejectedValueOnce(new Error('database unavailable'))
  else answerRead.mockResolvedValue({ current: state === 'verified' ? { runId: 'canonical', week } : null })
  const page = await render({ step: 'monitor' })
  const view = (page.props.children as ReactElement<{ view: PulseView }>).props.view
  if (state === 'off') expect(answerRead).not.toHaveBeenCalled()
  else expect(answerRead).toHaveBeenCalledExactlyOnceWith({ clientId: 'client-a', accountId: 'account-a' }, week)
  const rate = state === 'off' || state === 'verified' ? 0 : null
  expect(view.observations.latestKpi?.sovScore ?? null).toBe(rate)
  for (const series of view.observations.series) expect(series.points[0].sov).toBe(rate)
})
it('routes explicit monitor through the owned Pulse loader before legacy reads', async () => {
  await expect(render({step:'monitor'})).rejects.toThrow('NOT_FOUND')
  expect(mocks.pulse).toHaveBeenCalledWith({clientId:'client-a',profile,withSignals:true})
  expect(mocks.load).not.toHaveBeenCalled()
  expect(mocks.sql).not.toHaveBeenCalled()
  expect(mocks.roi).not.toHaveBeenCalled()
})

function findResults(node: unknown): ReactElement<{ scan: { score: unknown } }> | undefined {
  if (!node || typeof node !== 'object') return undefined
  if (Array.isArray(node)) return node.map(findResults).find(Boolean)
  const element = node as ReactElement<{ children?: unknown }>
  if (element.type === ResultsStep) return element as ReturnType<typeof findResults>
  return findResults(element.props?.children)
}
function texts(node: unknown): string[] {
  if (typeof node === 'string') return [node]
  if (!node || typeof node !== 'object') return []
  if (Array.isArray(node)) return node.flatMap(texts)
  return texts((node as ReactElement<{ children?: unknown }>).props?.children)
}
function stubScanScore(score: unknown) {
  const evidence = buildScanEvidence({ requestedUrl: 'https://example.com', evaluatedUrl: 'https://example.com', industry: null, region: null, sitemapSource: 'unknown', checks: {}, observations: [{ check: 'page', collection: 'complete', httpStatus: 200, target: { origin: 'https://example.com' } }] })
  mocks.sql.mockImplementation(async (strings: TemplateStringsArray) => {
    const query = strings.join('?')
    if (query.includes('from clients')) return [{id:'client-a',brand_name:'Example',domain:'example.com'}]
    if (query.includes('from scans')) return [{id:'scan-a',score,grade:'F',domain:'example.com',results:{evidence},created_at:'2026-09-11'}]
    return []
  })
}
// Neon returns numeric(5,2) as a string. formatScanScore rejects anything but a
// finite number, so a raw "18.00" crashed the whole results step with a 500.
it('hands the results step a numeric score when Neon returns numeric as a string', async () => {
  stubScanScore('18.00')
  const results = findResults(await render({step:'results'}))
  expect(results?.props.scan.score).toBe(18)
})
it('shows unavailable collection status rather than crashing for an owned scan with no stored score', async () => {
  stubScanScore(null)
  const page = await render({step:'results'})
  expect(findResults(page)).toBeUndefined()
  expect(texts(page)).toContain('scanUnknown')
})
it('puts this month\'s saved report on the workspace home when the plan includes online reports', async () => {
  const { hongKongMonthKey } = await import('@/lib/brand-month/period')
  mocks.auth.mockResolvedValue({ account_id: 'account-a', accounts: { plan: 'pro', status: 'active', stripe_subscription_id: 'sub_1' } })
  const month = hongKongMonthKey(new Date())
  mocks.sql.mockResolvedValue([{ report_id: 'r1', status: 'draft', public_slug: 'p'.repeat(32), share_version: 1,
    published_at: null, month: `${month}-01`, version_number: 2, locale: 'en', published_version_number: null, published_locale: null }])
  await render({ step: 'home' })
  expect(mocks.project).toHaveBeenCalledWith(expect.anything(), { month, status: 'draft', versionNumber: 2 })
})
it('does not read monthly reports for a plan without online reports', async () => {
  await render({ step: 'home' })
  expect(mocks.sql).not.toHaveBeenCalled()
  expect(mocks.project).toHaveBeenCalledWith(expect.anything(), null)
})
