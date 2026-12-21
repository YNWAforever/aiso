import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'

vi.mock('server-only', () => ({}))
const mocks = vi.hoisted(() => ({ auth: vi.fn(), load: vi.fn(), project: vi.fn(), sql: vi.fn(), roi: vi.fn(), pulse: vi.fn() }))
vi.mock('@/lib/workspace/load-owned-pulse', () => ({ loadOwnedPulse: mocks.pulse }))
const answerRead = vi.hoisted(() => vi.fn())
vi.mock('@/lib/pulse/answer-evidence', () => ({ readAnswerEvidence: answerRead }))
vi.mock('@/lib/auth', () => ({ requireAuth: mocks.auth }))
vi.mock('@/lib/workspace/load-owned-workspace', () => ({ loadOwnedWorkspace: mocks.load }))
vi.mock('@/lib/view-models/workspace-home', () => ({ buildWorkspaceHome: mocks.project }))
vi.mock('@/lib/db', () => ({ db: () => mocks.sql }))
vi.mock('@/lib/localTrust/store', () => ({ getLocalTrustProfile: vi.fn(), getOrCreateLocalTrustSnapshot: mocks.roi }))
vi.mock('next/navigation', () => ({ redirect: (href: string) => { throw new Error(`REDIRECT:${href}`) }, notFound: () => { throw new Error('NOT_FOUND') } }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
import { BrandHomeScreen } from '@/components/workspace/BrandHomeScreen'
import { BrandRoiScreen } from '@/components/workspace/BrandRoiScreen'
import DashboardPage from '@/app/[lang]/dashboard/[clientId]/page'
import { GuidedBrandHome } from '@/components/operating/GuidedBrandHome'

afterEach(() => vi.unstubAllEnvs())
const profile = { id: 'profile-a', account_id: 'account-a', accounts: { plan: 'free' } }
const render = (search = {}) => BrandHomeScreen({ params: Promise.resolve({ lang: 'en', clientId: 'client-a' }), searchParams: Promise.resolve(search) })
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '0')
  mocks.auth.mockResolvedValue(profile)
  mocks.load.mockResolvedValue({ client: {} })
  mocks.project.mockReturnValue({ client: { id: 'client-a' } })
  mocks.sql.mockResolvedValue([])
  mocks.pulse.mockResolvedValue(null)
})

it.each(['0', '1'])('requests first-answer facts only when pulse_first_answer is %s', async activation => {
  vi.stubEnv('FEATURE_PULSE_FIRST_ANSWER', activation)
  const page = await render()
  expect(page.type).toBe(GuidedBrandHome)
  expect(mocks.load.mock.calls[0][0].withActivation).toBe(activation === '1' ? true : undefined)
})
it('loads saved work only after authentication', async () => {
  const page = await render({ scanId: 'selected-scan' })
  expect(page.type).toBe(GuidedBrandHome)
  expect(mocks.load).toHaveBeenCalledExactlyOnceWith({ clientId: 'client-a', profile, scanId: 'selected-scan', withTaskCount: true, withSavedWork: true })
  expect(mocks.auth.mock.invocationCallOrder[0]).toBeLessThan(mocks.load.mock.invocationCallOrder[0]!)
  expect(mocks.sql).not.toHaveBeenCalled()
  expect(mocks.roi).not.toHaveBeenCalled()
})
it('defaults to the independently authenticated read-only home and preserves selected scan', async () => {
  const page = await render({ scanId: 'selected-scan' })
  expect(mocks.auth).toHaveBeenCalledWith('en')
  expect(mocks.load).toHaveBeenCalledWith({ clientId: 'client-a', profile, scanId: 'selected-scan', withTaskCount: true, withSavedWork: true })
  expect(page.props.workspace.client.id).toBe('client-a')
  expect(mocks.sql).not.toHaveBeenCalled()
  expect(mocks.roi).not.toHaveBeenCalled()
})
it('passes the explicit paused collection state to Home', async () => {
  vi.stubEnv('PULSE_COLLECTION_PAUSED', '1')
  const page = await render()
  expect(page.props.collectionPaused).toBe(true)
  vi.stubEnv('PULSE_COLLECTION_PAUSED', '0')
  const home = await render()
  expect(home.props.collectionPaused).toBe(false)
})
it('keeps brand Home reachable when Assistant is enabled', async () => {
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
  expect((await render()).type).toBe(GuidedBrandHome)
  expect(mocks.auth).toHaveBeenCalledWith('en')
  expect(mocks.load).toHaveBeenCalled()
  expect(mocks.sql).not.toHaveBeenCalled()
})
it('authenticates before loading Home with Assistant enabled', async () => {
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
