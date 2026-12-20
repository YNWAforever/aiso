import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'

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
import { BrandHomeScreen } from '@/components/workspace/BrandHomeScreen'
import { BrandRoiScreen } from '@/components/workspace/BrandRoiScreen'
import DashboardPage from '@/app/[lang]/dashboard/[clientId]/page'
import { WorkspaceHome } from '@/components/dashboard/WorkspaceHome'
import { BrandToday } from '@/components/dashboard/today/BrandToday'

afterEach(() => vi.unstubAllEnvs())
const profile = { id: 'profile-a', account_id: 'account-a', accounts: { plan: 'free' } }
const render = (search = {}) => BrandHomeScreen({ params: Promise.resolve({ lang: 'en', clientId: 'client-a' }), searchParams: Promise.resolve(search) })
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '0')
  mocks.auth.mockResolvedValue(profile)
  mocks.load.mockResolvedValue({ client: {} })
  mocks.project.mockReturnValue({ client: { id: 'client-a' } })
  mocks.today.mockReturnValue({ chatTask: null })
  mocks.savedTask.mockResolvedValue({ state: 'empty' })
  mocks.sql.mockResolvedValue([])
  mocks.pulse.mockResolvedValue(null)
})

it.each([['1', '1'], ['1', '0'], ['0', '1']])('requests first-answer facts only with SME %s and first answer %s', async (sme, activation) => {
  vi.stubEnv('FEATURE_SME_COPILOT_UI', sme)
  vi.stubEnv('FEATURE_PULSE_FIRST_ANSWER', activation)
  const page = await render()
  if (sme === '1' && activation === '1') expect(page.props.canEditPrompts).toBe(false)
  expect(mocks.load.mock.calls[0][0].withActivation).toBe(sme === '1' && activation === '1' ? true : undefined)
})
it.each(['0', '1'])('opts in to saved work only for authenticated SME home flag %s', async flag => {
  vi.stubEnv('FEATURE_SME_COPILOT_UI', flag)
  const page = await render({ scanId: 'selected-scan' })
  expect(page.type).toBe(flag === '1' ? BrandToday : WorkspaceHome)
  expect(mocks.load).toHaveBeenCalledExactlyOnceWith({ clientId: 'client-a', profile, scanId: 'selected-scan', withTaskCount: true, ...(flag === '1' ? { withSavedWork: true } : {}) })
  expect(mocks.auth.mock.invocationCallOrder[0]).toBeLessThan(mocks.load.mock.invocationCallOrder[0]!)
  expect(mocks.sql).not.toHaveBeenCalled()
  expect(mocks.roi).not.toHaveBeenCalled()
})
it('lands a bare brand entry on WorkspaceHome when the flags are off', async () => {
  expect((await render()).type).toBe(WorkspaceHome)
})
it('loads the saved discussion for the same task the SME home hands to Chat', async () => {
  vi.stubEnv('FEATURE_SME_COPILOT_UI', '1')
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
  mocks.today.mockReturnValue({ chatTask: 'pulse' })
  mocks.savedTask.mockResolvedValue({ state: 'ready', thread: { id: 'thread-a', title: 'Saved answer', updatedAt: '2026-11-17T00:00:00Z', turnCount: 1, outcomeExcerpt: null, skill: 'visibility_now', visibility: 'private', mine: true } })
  const page = await render()
  expect(mocks.savedTask).toHaveBeenCalledExactlyOnceWith({ accountId: 'account-a', profileId: 'profile-a', clientId: 'client-a', task: 'pulse' })
  expect(page.props.savedDiscussion).toMatchObject({ state: 'ready', thread: { id: 'thread-a' } })
})
it('does not read a saved discussion when the card hands no task to Chat', async () => {
  vi.stubEnv('FEATURE_SME_COPILOT_UI', '1')
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
  const page = await render()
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
it('lands a bare brand entry in the canonical Assistant when Studio default-home applies', async () => {
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
  await expect(render()).rejects.toThrow('REDIRECT:/en/dashboard/client-a/assistant')
  expect(mocks.auth).toHaveBeenCalledWith('en')
  expect(mocks.load).not.toHaveBeenCalled()
  expect(mocks.sql).not.toHaveBeenCalled()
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

const BRAND = '11111111-1111-4111-8111-111111111111'
const dispatch = (search: Record<string, string | string[]>) => DashboardPage({
  params: Promise.resolve({ lang: 'en', clientId: BRAND }),
  searchParams: Promise.resolve(search),
})
it.each([
  ['home', `/en/dashboard/${BRAND}`],
  ['overview', `/en/dashboard/${BRAND}`],
  ['roi', `/en/dashboard/${BRAND}?view=roi`],
  ['monitor', `/en/dashboard/${BRAND}/monitor`],
  ['scan', `/en/dashboard/${BRAND}/actions/scan`],
  ['results', `/en/dashboard/${BRAND}/actions?view=opportunities`],
  ['improve', `/en/dashboard/${BRAND}/actions?view=opportunities`],
] as const)('redirects the legacy %s step alias to its canonical destination', async (step, target) => {
  const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
  await expect(dispatch({ step })).rejects.toThrow(`REDIRECT:${target}`)
  info.mockRestore()
})
it('serves the ROI section and Home screen from the canonical brand root', async () => {
  expect((await dispatch({ view: 'roi' })).type).toBe(BrandRoiScreen)
  expect((await dispatch({})).type).toBe(BrandHomeScreen)
})

it('provides a home navigation entry without removing explicit legacy links', () => {
  const source = readFileSync('components/dashboard/DashboardSidebar.tsx', 'utf8')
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
it("puts this month's saved report on the workspace home when the plan includes online reports", async () => {
  const { hongKongMonthKey } = await import('@/lib/brand-month/period')
  mocks.auth.mockResolvedValue({ account_id: 'account-a', accounts: { plan: 'pro', status: 'active', stripe_subscription_id: 'sub_1' } })
  const month = hongKongMonthKey(new Date())
  mocks.sql.mockResolvedValue([{ report_id: 'r1', status: 'draft', public_slug: 'p'.repeat(32), share_version: 1,
    published_at: null, month: `${month}-01`, version_number: 2, locale: 'en', published_version_number: null, published_locale: null }])
  await render()
  expect(mocks.project).toHaveBeenCalledWith(expect.anything(), { month, status: 'draft', versionNumber: 2 })
})
it('does not read monthly reports for a plan without online reports', async () => {
  await render()
  expect(mocks.sql).not.toHaveBeenCalled()
  expect(mocks.project).toHaveBeenCalledWith(expect.anything(), null)
})
