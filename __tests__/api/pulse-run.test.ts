import { readFile } from 'node:fs/promises'

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/**
 * Ported from the 491-line __tests__/api/pulse-flow.test.ts the fencing commit
 * deleted (`git show 71abd27^:__tests__/api/pulse-flow.test.ts`). Only the
 * `/api/pulse/run` block survives — onboard, summary and missed are still fenced
 * and still asserted by __tests__/api/fenced-routes.test.ts.
 *
 * The cases the original could not have: the two platform-vocabulary boundaries,
 * the chunk cursor, the once-only rollup, and 5xx-on-failed-write. The original
 * asserted `citations` was a number while the inserts producing it were all
 * violating a CHECK, which is the failure mode these replace.
 */

const CRON_SECRET = 'test-cron-secret-0123'

type Call = { text: string; params: unknown[] }

const calls: Call[] = []
let clientRow: Record<string, unknown> | null
let promptRows: Array<Record<string, unknown>>
let failOn: RegExp | null
let lookupError: RegExp | null

const mockSql = vi.fn((strings: TemplateStringsArray, ...params: unknown[]) => {
  const text = strings.join('?')
  calls.push({ text, params })

  if (lookupError && lookupError.test(text)) return Promise.reject(new Error('boom'))
  if (failOn && failOn.test(text)) return Promise.reject(new Error('write failed'))

  if (/insert into pulse_legacy_aio_dispatch|update pulse_legacy_aio_dispatch/i.test(text)) return Promise.resolve([{token:'fixture-token'}])
  if (/insert into grounded_search_reservations/i.test(text)) {
    const count = Number(params.at(-3) ?? 1)
    return Promise.resolve(Array.from({ length: count }, (_, index) => ({ id: `reservation-${index}` })))
  }
  if (/as used/i.test(text)) return Promise.resolve([{used:0}])
  if (/from clients c/i.test(text)) return Promise.resolve(clientRow ? [clientRow] : [])
  if (/from prompt_bank/i.test(text)) return Promise.resolve(promptRows.map(prompt => ({ language: 'en', market: 'HK', ...prompt })))
  if (/as scan_week/i.test(text)) return Promise.resolve([{ scan_week: '2026-08-03' }])
  if (/insert into pulse_weekly_summary/i.test(text)) {
    return Promise.resolve([{ scan_week: '2026-08-03', platform: 'gemini-flash' },
      { scan_week: '2026-08-03', platform: null }])
  }
  if (/insert into pulse_metrics/i.test(text)) return Promise.resolve([{id:'metric'}])
  return Promise.resolve([])
})
Object.assign(mockSql,{transaction:(queries:Promise<unknown>[])=>Promise.all(queries)})

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({ db: () => mockSql }))

// PLATFORM_KEYS stays real — lib/pulse/platforms.ts validates against it, and a
// stubbed list would let a bad translation pass.
const llm = vi.hoisted(() => ({
  callMultiPlatform: vi.fn(),
  callOpenRouter: vi.fn(),
}))
const ledger = vi.hoisted(() => ({runPulseChunk:vi.fn()}))
vi.mock('@/lib/pulse/runs/service',()=>ledger)
// The separate Google collector records a confirmed no-overview observation in these chat fixtures.
vi.mock('@/lib/pulse/aio', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/pulse/aio')>(),
  aiOverviewCollectorConfig: () => ({ login: 'fixture', credential: 'fixture', locationCode: 2344, languageCode: 'zh-TW' }),
  collectAiOverview: async () => ({ kind: 'absent' as const }),
}))
vi.mock('@/lib/openrouter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/openrouter')>()),
  ...llm,
}))

import { POST } from '@/app/api/pulse/run/route'

it('T05 keeps all fifteen expected items when every provider fails', async () => {
  vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
  llm.callMultiPlatform.mockResolvedValue([])
  const response = await post({ clientId: 'client-1' })
  const result = await response.json()
  expect(result.coverage).toMatchObject({ expected: 15, succeeded: 0 })
  expect(ledger.runPulseChunk.mock.calls[0][0]).toEqual({accountId:'account-1',clientId:'client-1'})
  expect(ledger.runPulseChunk.mock.calls[0][1].platforms).toHaveLength(5)
  vi.unstubAllEnvs()
})

function post(body: unknown, secret: string | null = CRON_SECRET) {
  return POST(new Request('http://localhost/api/pulse/run', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: {
      'Content-Type': 'application/json',
      ...(secret === null ? {} : { 'x-cron-secret': secret }),
    },
  }) as never)
}

function account(plan: string, extra: Record<string, unknown> = {}) {
  return {
    brand_name: 'AcmeCo',
    account_id:'account-1',
    industry: 'technology',
    competitors: ['CompetitorX'],
    plan,
    status: 'active',
    stripe_subscription_id: 'sub_1',
    trial_ends_at: null,
    override_plan: null,
    override_expires_at: null,
    ...extra,
  }
}

// Answer rows only. A declined AI Overview writes an observation row in the same
// table (migration 111) that carries no answer; counting it as an answer write would
// make every assertion below depend on how many overviews Google happened to show.
const inserts = (table: string) => calls.filter(c => new RegExp(`insert into ${table}`, 'i').test(c.text)
  // Answer rows only: a declined AI Overview writes an observation row in the same
  // table (migration 111) that carries no answer. Only pulse_metrics gets that filter —
  // the weekly rollup also names the column, and it is still an insert to count.
  && !(table === 'pulse_metrics' && /insert into pulse_metrics\s*\([^)]*collection_outcome/i.test(c.text)))

beforeEach(() => {
  process.env.CRON_SECRET = CRON_SECRET
  vi.stubEnv('FEATURE_PULSE_ATTEMPTS','0')
  ledger.runPulseChunk.mockReset().mockResolvedValue({coverage:{expected:15,succeeded:0,pending:15},nextCursor:0,outcome:'partial'})
  calls.length = 0
  failOn = null
  lookupError = null
  clientRow = account('pro')
  promptRows = [
    { id: 'p1', question: 'What is AcmeCo?', category: 'brand_query' },
    { id: 'p2', question: 'AcmeCo vs competitors?', category: 'brand_query' },
    { id: 'p3', question: 'Best AI SEO tools?', category: 'category_query' },
  ]
  llm.callMultiPlatform.mockReset()
  llm.callOpenRouter.mockReset()
  llm.callMultiPlatform.mockResolvedValue([
    { platform: 'gemini-flash', answer: 'AcmeCo is great. See https://acme.co/about for details.' },
  ])
  // Analysis is the real implementation; this is the model behind it.
  llm.callOpenRouter.mockResolvedValue(JSON.stringify({
    brand_mentioned: true, sentiment: 'positive', mention_position: 0,
    competitors_mentioned: ['CompetitorX'],
  }))
})

afterEach(() => {
  vi.unstubAllEnvs()
  process.env.CRON_SECRET = CRON_SECRET
})

describe('POST /api/pulse/run — authentication', () => {
  it('returns 401 without a cron secret header', async () => {
    const res = await post({ clientId: 'client-1' }, null)

    expect(res.status).toBe(401)
    expect(calls).toHaveLength(0)
  })

  it('returns 401 with the wrong cron secret', async () => {
    const res = await post({ clientId: 'client-1' }, 'wrong')

    expect(res.status).toBe(401)
    expect(llm.callMultiPlatform).not.toHaveBeenCalled()
  })

  it('refuses to run at all when CRON_SECRET is unset', async () => {
    // The pre-fence guard compared an undefined env var against a header and
    // failed closed only because a missing header reads as null. This makes the
    // misconfiguration itself the error.
    delete process.env.CRON_SECRET
    const res = await post({ clientId: 'client-1' }, 'anything')

    expect(res.status).toBe(500)
    expect(calls).toHaveLength(0)
  })

  it('refuses a CRON_SECRET too short to be worth guessing against', async () => {
    process.env.CRON_SECRET = 'short'
    const res = await post({ clientId: 'client-1' }, 'short')

    expect(res.status).toBe(500)
  })
})

describe('POST /api/pulse/run — request validation', () => {
  it('returns 400 for a body that is not a JSON object', async () => {
    expect((await post('not json')).status).toBe(400)
    expect((await post(['array'])).status).toBe(400)
  })

  it('returns 400 when clientId is missing or not a string', async () => {
    expect((await post({})).status).toBe(400)
    expect((await post({ clientId: 42 })).status).toBe(400)
    expect(llm.callMultiPlatform).not.toHaveBeenCalled()
  })

  it('returns 404 when no client matches', async () => {
    clientRow = null
    const res = await post({ clientId: 'nope' })

    expect(res.status).toBe(404)
  })

  it('returns 503, not 404, when the ownership lookup itself fails', async () => {
    // A database incident must never read as "no such client".
    lookupError = /from clients c/i
    const res = await post({ clientId: 'client-1' })

    expect(res.status).toBe(503)
  })
})

describe('POST /api/pulse/run — entitlement', () => {
  it('refuses a plan that grants no platforms, before any LLM spend', async () => {
    clientRow = account('free')
    const res = await post({ clientId: 'client-1' })

    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ error: 'PLAN_HAS_NO_PLATFORMS' })
    expect(llm.callMultiPlatform).not.toHaveBeenCalled()
    expect(inserts('pulse_metrics')).toHaveLength(0)
  })

  it('refuses a cancelled account even though its plan column still says pro', async () => {
    // resolveCommercialEntitlement, not getPlanFeatures: the latter reads the
    // plan string and would grant all five platforms to a dead subscription.
    clientRow = account('pro', { status: 'cancelled' })
    const res = await post({ clientId: 'client-1' })

    expect(res.status).toBe(403)
  })

  it('queries only the platforms basic grants', async () => {
    clientRow = account('basic')
    await post({ clientId: 'client-1' })

    expect(llm.callMultiPlatform).toHaveBeenCalled()
    for (const call of llm.callMultiPlatform.mock.calls) {
      expect(call[2]).toEqual(['gemini-flash'])
    }
  })

  it('translates entitlement keys into runtime keys instead of passing them through', async () => {
    // platform_access is ['gemini', ...]; callMultiPlatform filters on
    // 'gemini-flash'. Passing the raw list selects nothing and the run silently
    // does no work while still reporting 200.
    clientRow = account('pro')
    await post({ clientId: 'client-1' })

    const only = llm.callMultiPlatform.mock.calls[0][2] as string[]
    // Google AI Overviews has no OpenRouter model, so it is collected separately and
    // must never reach this fan-out; the other four are models.
    expect(only).toHaveLength(4)
    expect(only).not.toContain('google-aio')
    expect(only).not.toContain('gemini')
    expect(only).toContain('gemini-flash')
  })

  it('records a declined overview once and treats it as observed on the next chunk', async () => {
    clientRow = account('pro')
    await post({ clientId: 'client-1', limit: 1 })

    // One observation, guarded so a retried chunk cannot stack duplicates and
    // inflate the coverage counters.
    // The outcome is literal SQL, not a bound value: find the row by it.
    const declined = calls.filter(c => /insert into pulse_metrics\([^)]*collection_outcome/i.test(c.text))
    expect(declined).toHaveLength(1)
    expect(declined[0]!.text).toMatch(/not exists/)
    // No answer, and the outcome is fixed in the statement rather than passed in.
    expect(declined[0]!.text).toMatch(/null,\s*'declined'/)
    expect(declined[0]!.params).toContain('google-aio')

    // The saved-answer read counts it as observed, so the prompt is not re-billed.
    const saved = calls.find(c => /raw_answer ~ /.test(c.text))!
    expect(saved.text).toContain("collection_outcome = 'declined'")
  })
})

describe('POST /api/pulse/run — writes', () => {
  it('writes one pulse_metrics row per prompt × platform, all for the requested client', async () => {
    llm.callMultiPlatform.mockResolvedValue([
      { platform: 'gemini-flash', answer: 'AcmeCo is great.' },
      { platform: 'gpt-4o', answer: 'CompetitorX leads, though AcmeCo is growing.' },
    ])
    await post({ clientId: 'client-1' })

    const rows = inserts('pulse_metrics')
    expect(rows).toHaveLength(6)
    for (const row of rows) expect(row.params[0]).toBe('client-1')
  })

  it('persists classified analysis but drops competitors absent from the saved answer', async () => {
    // competitors_mentioned is the column the live dashboard Missed table reads;
    // the pre-fence producer never populated it.
    await post({ clientId: 'client-1' })

    const [row] = inserts('pulse_metrics')
    expect(row.params).not.toContainEqual(['CompetitorX'])
    expect(row.params).toContain('classified')
    expect(row.params).toContain('positive')
  })

  it('degrades to the naive analysis instead of losing the row when the model fails', async () => {
    llm.callOpenRouter.mockRejectedValue(new Error('rate limited'))
    const res = await post({ clientId: 'client-1' })

    expect(res.status).toBe(200)
    const rows = inserts('pulse_metrics')
    expect(rows).toHaveLength(3)
    expect(rows[0].params[5]).toBeNull()
    expect(rows[0].params).toContain('unknown')
    expect(rows[0].params).toContain('fallback')
  })

  it('logs citations using the vocabulary the ai_citation_log CHECK allows', async () => {
    const migration = await readFile(
      new URL('../../supabase/migrations/012_aiso_v3.sql', import.meta.url), 'utf8',
    )
    const check = migration.match(/platform\s+text not null check \(platform in\s*\(([^)]*)\)/i)
    const allowed = new Set([...check![1].matchAll(/'([^']+)'/g)].map(m => m[1]))

    await post({ clientId: 'client-1' })

    const rows = inserts('ai_citation_log')
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      // The 5th parameter is `platform`; 'gemini-flash' would violate the CHECK.
      expect(allowed.has(row.params[4] as string)).toBe(true)
      expect(row.params[4]).toBe('gemini')
    }
  })

  it('counts only the citations it actually wrote', async () => {
    await post({ clientId: 'client-1' })
    const json = await (await post({ clientId: 'client-1' })).json()

    expect(json.citations).toBe(inserts('ai_citation_log').length / 2)
  })

  it('skips citation logging for a platform with no allowed key', async () => {
    llm.callMultiPlatform.mockResolvedValue([
      { platform: 'some-future-model', answer: 'See https://acme.co/about.' },
    ])
    const res = await post({ clientId: 'client-1' })

    expect(res.status).toBe(200)
    expect(inserts('ai_citation_log')).toHaveLength(0)
    // The metric row is still written — only the constrained table is skipped.
    expect(inserts('pulse_metrics')).toHaveLength(3)
  })

  it('preserves successful legacy rows and serializes scoped append on retry', async () => {
    // pulse_metrics has no unique key and total_queries is a count over its
    // rows, so reprocessing a prompt would inflate sov_score — the number the
    // whole feature reports. With a scheduler driving this, reprocessing is
    // routine rather than exceptional.
    await post({ clientId: 'client-1', limit: 1 })

    // A successful stored answer is never deleted. The only delete allowed is
    // of a blank legacy row, which the guarded insert would otherwise join
    // rather than replace — two rows for one prompt × platform × week.
    const deletes = calls.filter(c => /delete from pulse_metrics/i.test(c.text))
    expect(deletes.length).toBeGreaterThan(0)
    for (const d of deletes) {
      expect(d.text).toContain("raw_answer is null or raw_answer !~ '[^[:space:]]'")
      expect(d.text).toContain('run_item_id is null')
      expect(d.text).toContain('c.account_id =')
      expect(d.params).toContain('account-1')
    }
    const delIndex = calls.findIndex(c => /from clients where id = \? and account_id = \? for update/i.test(c.text))
    const insIndex = calls.findIndex(c => /insert into pulse_metrics/i.test(c.text) && !/insert into pulse_metrics\s*\([^)]*collection_outcome/i.test(c.text))
    expect(delIndex).toBeLessThan(insIndex)
    expect(calls[delIndex].params).toEqual(['client-1','account-1'])
  })

  it('checks the one legacy prompt/model/week before appending', async () => {
    await post({ clientId: 'client-1', limit: 1 })
    const [del] = inserts('pulse_metrics')

    expect(del.text).toMatch(/prompt_id =/)
    expect(del.text).toMatch(/scan_week =/)
    expect(del.text).toMatch(/platform =/)
    expect(del.text).toMatch(/not exists/)
  })

  it('returns 5xx rather than a success carrying counts it never persisted', async () => {
    failOn = /insert into pulse_metrics/i
    const res = await post({ clientId: 'client-1' })

    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ cursor: 0 })
  })
})

describe('POST /api/pulse/run — provider failure', () => {
  // A total provider outage (key revoked, credits exhausted, every model down)
  // used to look like a healthy chunk: each prompt's rows were deleted, nothing
  // was written, and the route still answered 200 with processed > 0. The
  // driver then chained to the chain limit, re-picking the same client.
  it('answers non-2xx when no prompt in the chunk got any response', async () => {
    llm.callMultiPlatform.mockResolvedValue([])
    const res = await post({ clientId: 'client-1' })

    expect(res.status).toBe(502)
    expect(await res.json()).toMatchObject({ error: 'NO_PROVIDER_RESPONSES', cursor: 0 })
  })

  it('treats a thrown provider call the same way', async () => {
    llm.callMultiPlatform.mockRejectedValue(new Error('provider down'))
    const res = await post({ clientId: 'client-1' })

    expect(res.status).toBe(502)
  })

  it('never deletes a prompt\'s existing rows when it got no new answer', async () => {
    llm.callMultiPlatform.mockResolvedValue([])
    await post({ clientId: 'client-1' })

    expect(calls.filter(c => /delete from pulse_metrics/i.test(c.text))).toHaveLength(0)
    expect(inserts('pulse_metrics')).toHaveLength(0)
    expect(inserts('pulse_weekly_summary')).toHaveLength(0)
  })

  it('keeps the rows of the one prompt that failed and reports it', async () => {
    llm.callMultiPlatform
      .mockResolvedValueOnce([{ platform: 'gemini-flash', answer: 'AcmeCo is great.' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ platform: 'gemini-flash', answer: 'AcmeCo is fine.' }])
    const res = await post({ clientId: 'client-1' })

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ failedPrompts: 1 })
    const deletedPrompts = calls
      .filter(c => /delete from pulse_metrics/i.test(c.text))
      .map(c => c.params[1])
    expect(deletedPrompts).toEqual(['p1', 'p3'])
  })
})

describe('POST /api/pulse/run — execution budget', () => {
  it('analyses the platform responses concurrently, not one after another', async () => {
    // A call-count assertion passes whether these run in series or in parallel.
    // Only the peak number in flight at once tells them apart: sequential peaks
    // at 1, concurrent peaks at the number of platforms.
    llm.callMultiPlatform.mockResolvedValue(
      ['gemini-flash', 'gpt-4o', 'claude-haiku', 'perplexity-sonar', 'perplexity-sonar-pro']
        .map(platform => ({ platform, answer: 'AcmeCo is great.' })),
    )
    let inFlight = 0
    let peak = 0
    llm.callOpenRouter.mockImplementation(async () => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await new Promise(resolve => setTimeout(resolve, 0))
      inFlight -= 1
      return JSON.stringify({
        brand_mentioned: true, sentiment: 'positive',
        mention_position: 0, competitors_mentioned: [],
      })
    })

    await post({ clientId: 'client-1', limit: 1 })

    expect(peak).toBe(5)
  })

  it('defaults to a chunk that fits the maxDuration vercel.json grants', async () => {
    // 3 x ~13s ≈ 40s against a 60s budget. Raising this without raising
    // maxDuration reintroduces the timeout it was lowered to avoid.
    promptRows = Array.from({ length: 20 }, (_, i) => (
      { id: `p${i}`, question: `q${i}`, category: 'brand_query' }
    ))
    const res = await post({ clientId: 'client-1' })

    expect((await res.json()).processed).toBe(3)
  })
})

describe('POST /api/pulse/run — chunking', () => {
  it('processes a bounded slice and reports where to resume', async () => {
    const res = await post({ clientId: 'client-1', limit: 2 })

    expect(await res.json()).toMatchObject({ processed: 2, nextCursor: 2 })
  })

  it('resumes from the cursor and finishes the bank', async () => {
    const res = await post({ clientId: 'client-1', cursor: 2, limit: 2 })
    const json = await res.json()

    expect(json).toMatchObject({ processed: 1, nextCursor: null })
    expect(llm.callMultiPlatform.mock.calls[0][0]).toEqual([
      { role: 'system', content: 'Answer in en. Market context: HK.' },
      { role: 'user', content: 'Best AI SEO tools?' },
    ])
  })

  it('does not roll up a partial week', async () => {
    await post({ clientId: 'client-1', limit: 2 })

    expect(inserts('pulse_weekly_summary')).toHaveLength(0)
  })

  it('rolls up exactly once, on the chunk that exhausts the bank', async () => {
    await post({ clientId: 'client-1', cursor: 2, limit: 2 })

    expect(inserts('pulse_weekly_summary')).toHaveLength(1)
  })

  it('clamps an oversized chunk instead of processing the whole bank', async () => {
    promptRows = Array.from({ length: 40 }, (_, i) => (
      { id: `p${i}`, question: `q${i}`, category: 'brand_query' }
    ))
    const res = await post({ clientId: 'client-1', limit: 999 })

    expect((await res.json()).processed).toBe(12)
  })

  it('ignores a nonsense cursor or limit rather than failing the run', async () => {
    const res = await post({ clientId: 'client-1', cursor: 'abc', limit: -5 })

    expect(res.status).toBe(200)
    expect((await res.json()).processed).toBe(3)
  })

  it('returns 500 when the rollup fails, not a 200 with a null summary', async () => {
    failOn = /insert into pulse_weekly_summary/i
    const res = await post({ clientId: 'client-1' })

    expect(res.status).toBe(500)
  })
})

describe('POST /api/pulse/run — scan_week', () => {
  it('takes the week boundary from the database, not from JS', async () => {
    // date_trunc runs in the session timezone while toISOString() is UTC; a run
    // near midnight would otherwise write metrics into one week and roll up
    // another.
    await post({ clientId: 'client-1' })

    expect(calls.some(c => /date_trunc\('week', now\(\) at time zone 'UTC'\)::date as scan_week/.test(c.text)))
      .toBe(true)
  })

  it('writes metrics and the rollup against the same week', async () => {
    const json = await (await post({ clientId: 'client-1' })).json()

    expect(json.scanWeek).toBe('2026-08-03')
    expect(inserts('pulse_metrics')[0].params).toContain('2026-08-03')
    expect(inserts('pulse_weekly_summary')[0].params).toContain('2026-08-03')
  })

  it('reads the week once per run rather than per prompt', async () => {
    await post({ clientId: 'client-1' })

    expect(calls.filter(c => /as scan_week/.test(c.text))).toHaveLength(1)
  })
})

describe('POST /api/pulse/run — web search (062)', () => {
  afterEach(() => { vi.unstubAllEnvs() })
  const answer = (overrides: Record<string, unknown> = {}) => [{
    platform: 'gemini-flash', answer: 'See https://other.example/page for more.', providerCitations: null, grounding: 'none', ...overrides,
  }]

  it('asks without web search while FEATURE_PULSE_GROUNDING is off', async () => {
    llm.callMultiPlatform.mockResolvedValue(answer())
    await post({ clientId: 'client-1', limit: 1 })
    // The fan-out is OpenRouter models only: the AI Overview lookup is not an
    // argument of this call any more, it is a separate collector.
    expect(llm.callMultiPlatform.mock.calls.at(-1)?.[4]).toEqual({ webSearch: false })
    expect(calls.some(c => /pulse_item_attempts/.test(c.text))).toBe(false)
  })

  it('asks with web search when the flag is on and the weekly cap allows, counting per account', async () => {
    vi.stubEnv('FEATURE_PULSE_GROUNDING', '1')
    llm.callMultiPlatform.mockResolvedValue(answer({ grounding: 'web' }))
    await post({ clientId: 'client-1', limit: 1 })
    expect(llm.callMultiPlatform.mock.calls.at(-1)?.[4]).toEqual({ webSearch: true })
    const usage = calls.find(c => /grounding = 'web'/.test(c.text))!
    expect(usage.params).toContain('account-1')
  })

  it('stores provider citations and grounding, and logs the provider citations rather than text links', async () => {
    llm.callMultiPlatform.mockResolvedValue(answer({ grounding: 'web', providerCitations: [{ url: 'https://hsbc.com.hk/rates', title: 'HSBC' }] }))
    await post({ clientId: 'client-1', limit: 1 })
    const metric = inserts('pulse_metrics')[0]
    expect(metric.params).toEqual(expect.arrayContaining([JSON.stringify([{ url: 'https://hsbc.com.hk/rates', title: 'HSBC' }]), 'web']))
    const logged = calls.filter(c => /insert into ai_citation_log/i.test(c.text))
    expect(logged.map(c => c.params)).toEqual([expect.arrayContaining(['https://hsbc.com.hk/rates', 'provider'])])
  })

  it('falls back to text links, marked as extracted, when the provider returned no citations', async () => {
    llm.callMultiPlatform.mockResolvedValue(answer())
    await post({ clientId: 'client-1', limit: 1 })
    const logged = calls.filter(c => /insert into ai_citation_log/i.test(c.text))
    expect(logged.map(c => c.params)).toEqual([expect.arrayContaining(['https://other.example/page', 'extracted'])])
  })
})

describe('POST /api/pulse/run — answer length', () => {
  // Production, 2026-10-10: at 500 tokens every Gemini 3.8 Flash answer (a
  // reasoning model) and some sourced answers were cut off and discarded.
  // Week 2026-10-05: at 1500 Gemini still ran out in 5 of 8 answers, so it alone gets 4000.
  it('asks each platform for answers of up to its limit: 1500, or 4000 for Gemini', async () => {
    llm.callMultiPlatform.mockResolvedValue([])
    await post({ clientId: 'client-1', limit: 1 })
    const limit = llm.callMultiPlatform.mock.calls.at(-1)?.[1] as (platform: string) => number
    for (const platform of ['perplexity-sonar', 'perplexity-sonar-pro', 'gpt-4o', 'claude-haiku']) expect(limit(platform)).toBe(1500)
    expect(limit('gemini-flash')).toBe(4000)
  })
})
