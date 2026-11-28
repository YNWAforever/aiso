import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const persistence = vi.hoisted(() => ({ commit: vi.fn(async () => 'committed' as const) }))
vi.mock('@/lib/pulse/runs/store', async original => ({
  ...await original<typeof import('@/lib/pulse/runs/store')>(),
  commitAttempt: persistence.commit,
  recordClassification: vi.fn(),
}))

import { processLeasedItem } from '@/lib/pulse/runs/service'
import { AIO_MODEL } from '@/lib/pulse/aio'
import type { LeasedItem } from '@/lib/pulse/runs/schema'

const item = (): LeasedItem => ({
  accountId: 'account', clientId: 'client', id: 'item-1', runId: 'run-1', scanWeek: '2026-11-23',
  token: 'token', fence: 1, attempt: 1, attemptId: 'attempt-1',
  platform: 'google-aio', model: AIO_MODEL,
  snapshot: { question: '灣仔酒店邊間最好？', language: 'zh-HK', market: 'HK', category: 'brand_query' },
  brand: { name: 'Hopewell Hotel', competitors: [], industry: null },
})
const serp = (items: unknown[], status = 200) => new Response(JSON.stringify({
  status_code: 20000, tasks: [{ status_code: 20000, result: [{ items }] }],
}), { status })

beforeEach(() => {
  persistence.commit.mockClear()
  vi.stubEnv('DATAFORSEO_LOGIN', 'acct@example.test')
  vi.stubEnv('DATAFORSEO_PASSWORD', 'credential')
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('a Google AI Overview item', () => {
  it('records a shown overview as an answer with its sources', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => serp([
      { type: 'ai_overview', text: 'Hopewell Hotel 是灣仔的五星級酒店。', references: [{ url: 'https://hopewellhotel.com/', title: 'Hopewell Hotel' }] },
    ])))
    expect(await processLeasedItem(item(), Date.now() + 45_000)).toBe('committed')
    expect(persistence.commit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      kind: 'succeeded',
      evidence: expect.objectContaining({ answer: 'Hopewell Hotel 是灣仔的五星級酒店。', actualModel: AIO_MODEL }),
    }))
  })

  it('records no overview as an absence, never as an answer or a failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => serp([{ type: 'organic' }])))
    await processLeasedItem(item(), Date.now() + 45_000)
    expect(persistence.commit).toHaveBeenCalledWith(expect.anything(), { kind: 'absent' })
  })

  it('blocks without credentials instead of reporting an absence', async () => {
    vi.stubEnv('DATAFORSEO_PASSWORD', '')
    const fetchImpl = vi.fn()
    vi.stubGlobal('fetch', fetchImpl)
    await processLeasedItem(item(), Date.now() + 45_000)
    expect(persistence.commit).toHaveBeenCalledWith(expect.anything(), { kind: 'blocked', errorCode: 'PROVIDER_NOT_CONFIGURED' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('retries a refused request as unavailable rather than absent', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })))
    await processLeasedItem(item(), Date.now() + 45_000)
    expect(persistence.commit).toHaveBeenCalledWith(expect.anything(), { kind: 'failed', errorCode: 'AI_OVERVIEW_UNAVAILABLE' })
  })

  it('blocks an unpayable account instead of retrying it three times', async () => {
    // Retrying cannot fill the balance, and a blocked item is terminal: retries
    // would burn the run and dress an empty account up as a provider outage.
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ status_code: 40203, status_message: 'Not enough money on the balance' }),
      { status: 402, headers: { 'Content-Type': 'application/json' } },
    )))
    await processLeasedItem(item(), Date.now() + 45_000)
    expect(persistence.commit).toHaveBeenCalledWith(expect.anything(), { kind: 'blocked', errorCode: 'PROVIDER_BALANCE_LOW' })
  })
})
