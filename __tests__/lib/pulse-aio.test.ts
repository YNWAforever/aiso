import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { AIO_MODEL, AIO_PLATFORM, aiOverviewCollectorConfig, collectAiOverview } from '@/lib/pulse/aio'

const config = { login: 'acct@example.test', credential: 'credential', locationCode: 2344, languageCode: 'zh-TW' }
const overview = (items: unknown[]) => ({
  status_code: 20000,
  tasks: [{ status_code: 20000, result: [{ items }] }],
})
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

describe('collectAiOverview', () => {
  it('reports a present overview as titled evidence with its sources', async () => {
    const result = await collectAiOverview('灣仔酒店邊間最好？', config, (async () => response(overview([
      { type: 'ai_overview', text: 'Hopewell Hotel 是灣仔的選擇之一。', references: [
        { url: 'https://hopewellhotel.com/rooms', title: 'Hopewell Hotel' },
      ] },
    ]))) as unknown as typeof fetch)

    expect(result).toMatchObject({
      kind: 'present',
      evidence: {
        answer: 'Hopewell Hotel 是灣仔的選擇之一。',
        actualModel: AIO_MODEL,
        httpStatus: 200,
        grounding: 'native',
        providerCitations: [{ url: 'https://hopewellhotel.com/rooms', title: 'Hopewell Hotel' }],
      },
    })
  })

  it('reports an absent overview as its own outcome, never as an answer', async () => {
    // The distinction that matters: there was nothing to mention the brand in, so
    // this must not reach share of voice as "answered, brand not mentioned".
    const result = await collectAiOverview('q', config, (async () => response(overview([{ type: 'organic' }]))) as unknown as typeof fetch)
    expect(result).toMatchObject({kind:'absent',receipt:{httpStatus:200,searchEvidence:{aioContext:{locationCode:2344,languageCode:'zh-TW'}}}})
  })

  it.each([
    ['a rejected credential', 401, { status_code: 40100 }],
    ['a task-level refusal', 200, { status_code: 20000, tasks: [{ status_code: 40101, result: null }] }],
  ])('reports %s as unavailable, not absent', async (_label, status, body) => {
    const result = await collectAiOverview('q', config, (async () => response(body, status)) as unknown as typeof fetch)
    expect(result.kind).toBe('unavailable')
  })

  it('makes no request without credentials, so a misconfigured account cannot read as "no overview"', async () => {
    const fetchImpl = vi.fn()
    expect(await collectAiOverview('q', null, fetchImpl as unknown as typeof fetch)).toEqual({ kind: 'unavailable', reason: 'credentials_missing' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('exposes the runtime key and the ledger identifier the producers use', () => {
    expect(AIO_PLATFORM).toBe('google-aio')
    expect(AIO_MODEL).toBe('dataforseo-google-aio')
    expect(aiOverviewCollectorConfig({ DATAFORSEO_LOGIN: 'a', DATAFORSEO_PASSWORD: 'b' })).toMatchObject({ login: 'a', credential: 'b' })
    expect(aiOverviewCollectorConfig({})).toBeNull()
  })
})
