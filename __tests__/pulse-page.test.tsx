import { afterEach, beforeEach, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
const mocks = vi.hoisted(() => ({ auth: vi.fn(), load: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireAuth: mocks.auth }))
vi.mock('@/lib/workspace/load-owned-pulse', () => ({ loadOwnedPulse: mocks.load }))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND') } }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
import MonitorPage from '@/app/[lang]/dashboard/[clientId]/monitor/page'
import { MonitorStep } from '@/components/dashboard/MonitorStep'
const run = () => MonitorPage({ params: Promise.resolve({ lang: 'en', clientId: 'client-a' }), searchParams: Promise.resolve({}) })
beforeEach(() => {
  vi.clearAllMocks()
  mocks.auth.mockResolvedValue({ account_id: 'account-a', accounts: null })
  mocks.load.mockResolvedValue(null)
})
afterEach(() => vi.unstubAllEnvs())
it('requires auth before Pulse reads', async () => {
  mocks.auth.mockRejectedValue(new Error('SIGN_IN'))
  await expect(run()).rejects.toThrow('SIGN_IN')
  expect(mocks.load).not.toHaveBeenCalled()
})
it('maps an ownership miss to 404', async () => {
  await expect(run()).rejects.toThrow('NOT_FOUND')
  expect(mocks.load).toHaveBeenCalledWith({ clientId: 'client-a', profile: { account_id: 'account-a', accounts: null }, withSignals: true })
})
it('shows a load failure instead of 404 or empty on lookup outage', async () => {
  mocks.load.mockRejectedValue(new Error('SECRET DB'))
  const page = await run()
  expect(JSON.stringify(page)).toContain('workspace_load_error_title')
  expect(JSON.stringify(page)).not.toContain('SECRET DB')
})

it('passes the explicit paused collection state to Monitor without changing its data view', async () => {
  vi.stubEnv('PULSE_COLLECTION_PAUSED', '1')
  mocks.load.mockResolvedValue({
    client: { id: 'client-a', brand_name: 'Example Brand' },
    observations: { status: 'ok', data: [] },
    missed: { status: 'ok', data: [] },
    prompts: { status: 'ok', data: [] },
  })
  const page = await run()
  expect(page.props.children.type).toBe(MonitorStep)
  expect(page.props.children.props.collectionPaused).toBe(true)
  vi.stubEnv('PULSE_COLLECTION_PAUSED', '0')
  const defaultPage = await run()
  expect(defaultPage.props.children.props.collectionPaused).toBe(false)
})
