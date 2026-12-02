import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only',()=>({}))
const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  preview: vi.fn(),
  suggest: vi.fn(),
  repair: vi.fn(),
  access: vi.fn(),
  limit: vi.fn(),
  sql: vi.fn(),
}))
vi.mock('@/lib/entities/service', async (original) => ({
  ...(await original<typeof import('@/lib/entities/service')>()),
  loadAuthenticatedEntityPage: mocks.load,
}))
vi.mock('@/lib/entities/review-run', () => ({ readReviewRun: mocks.preview }))
vi.mock('@/lib/entities/suggest-names', () => ({ suggestNames: mocks.suggest }))
vi.mock('@/lib/pulse/runs/identity-repair', () => ({ reassessIdentity: mocks.repair }))
vi.mock('@/lib/pulse/runs/user-access', () => ({ authorizeUserPulse: mocks.access }))
vi.mock('@/lib/onboarding/assistant-limit', () => ({ consumeAssistantLimit: mocks.limit }))
vi.mock('@/lib/db', () => ({ db: () => mocks.sql }))
import { EntityServiceError } from '@/lib/entities/service'
import { GET, POST } from '@/app/api/dashboard/clients/[clientId]/mention-review/route'
const clientId = '11111111-1111-4111-8111-111111111111',
  runId = '22222222-2222-4222-8222-222222222222',
  observation = '33333333-3333-4333-8333-333333333333'
const context = { params: Promise.resolve({ clientId }) },
  scope = { clientId, accountId: 'owned' }
const post = (body: unknown) =>
  POST(new Request('https://app.test/api', { method: 'POST', body: JSON.stringify(body) }), context)
beforeEach(() => {
  vi.resetAllMocks()
  mocks.load.mockResolvedValue({ client: { account_id: 'owned' } })
  mocks.preview.mockResolvedValue({
    runId,
    runs: [],
    affected: [observation],
    answers: [{ answer: 'private answer', ready: true, verdict: { brandMentioned: false } }],
    identity: { revision: 2 },
    competitors: [],
  })
})
describe('brand mention settings API', () => {
  it('returns a scoped free preview and keeps raw answer text on the server', async () => {
    const response = await GET(new Request('https://app.test/api?run=' + runId), context)
    expect(await response.json()).toEqual({
      runId,
      runs: [],
      affected: [observation],
      revision: 2,
      mentioned: 0,
    })
    expect(mocks.preview).toHaveBeenCalledWith(scope, runId)
    expect(mocks.suggest).not.toHaveBeenCalled()
    expect(mocks.repair).not.toHaveBeenCalled()
  })
  it('checks ownership before previewing or generating', async () => {
    mocks.load.mockRejectedValue(new EntityServiceError('CLIENT_NOT_FOUND'))
    expect((await post({ action: 'suggest', lang: 'en', runId })).status).toBe(404)
    expect(mocks.limit).not.toHaveBeenCalled()
    expect(mocks.preview).not.toHaveBeenCalled()
  })
  it('limits AI suggestions before loading any source material', async () => {
    mocks.limit.mockResolvedValue({ allowed: false })
    expect((await post({ action: 'suggest', lang: 'zh-HK', runId })).status).toBe(429)
    expect(mocks.suggest).not.toHaveBeenCalled()
  })
  it('requires monitoring access and an explicit assessment request', async () => {
    mocks.access.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) })
    expect((await post({ action: 'reassess', runId, observation, revision: 2 })).status).toBe(403)
    expect(mocks.repair).not.toHaveBeenCalled()
  })
})
