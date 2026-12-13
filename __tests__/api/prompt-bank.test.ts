import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type Call = { text: string; params: unknown[] }

const calls: Call[] = []
let ownedRows: unknown[]
let promptRows: unknown[]
let writeRows: unknown[]
let failOn: RegExp | null

const mockSql = Object.assign(vi.fn((strings: TemplateStringsArray, ...params: unknown[]) => {
  const text = strings.join('?')
  calls.push({ text, params })
  if (failOn && failOn.test(text)) return Promise.reject(new Error('boom'))
  // Dispatch on the leading verb, not on table names: `delete from prompt_bank`
  // and the POST pre-check's `from clients` both mention more than one table.
  if (!/^\s*select/i.test(text)) return Promise.resolve(writeRows)
  if (/from clients\b/i.test(text)) return Promise.resolve(ownedRows)
  return Promise.resolve(promptRows)
}),{transaction:async(queries:Promise<unknown[]>[])=>Promise.all(queries)})

vi.mock('@/lib/db', () => ({ db: () => mockSql }))
vi.mock('@/lib/auth', () => ({ getProfile: vi.fn() }))
vi.mock('@/lib/tier', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/tier')>()
  return { ...actual, resolveCommercialEntitlement: vi.fn(actual.resolveCommercialEntitlement) }
})

import { GET, POST } from '@/app/api/dashboard/clients/[clientId]/prompts/route'
import { PATCH, DELETE } from '@/app/api/dashboard/clients/[clientId]/prompts/[promptId]/route'
import { getProfile } from '@/lib/auth'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { MAX_PROMPTS } from '@/lib/pulse/limits'

function account(plan: string, overrides: Record<string, unknown> = {}) {
  return {
    id: 'u1',
    account_id: 'acc-1',
    accounts: { plan, status: 'active', stripe_subscription_id: 'sub_1', ...overrides },
  }
}

const clientParams = { params: Promise.resolve({ clientId: 'client-1' }) }
const itemParams = { params: Promise.resolve({ clientId: 'client-1', promptId: 'prompt-1' }) }

const get = () => GET(new Request('http://localhost'), clientParams)
const post = (body: unknown = { category: 'brand_query', question: 'What is AcmeCo?', language: 'en' }) =>
  POST(new Request('http://localhost', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }), clientParams)
const patch = (body: unknown = { question: 'Updated?' }) =>
  PATCH(new Request('http://localhost', {
    method: 'PATCH',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }), itemParams)
const del = () => DELETE(new Request('http://localhost', { method: 'DELETE' }), itemParams)

const PROMPT = {
  id: 'prompt-1', client_id: 'client-1', category: 'brand_query',
  question: 'What is AcmeCo?', language: 'en', is_active: true,
  created_at: '2026-08-01T00:00:00Z',
}

beforeEach(() => {
  calls.length = 0
  failOn = null
  ownedRows = [{ id: 'client-1', prompt_count: 3 }]
  promptRows = [PROMPT]
  writeRows = [PROMPT]
  vi.mocked(getProfile).mockReset()
  vi.mocked(getProfile).mockResolvedValue(account('pro') as never)
})

// Every write route shares one guard, so the contract is asserted against all
// three rather than only where it happens to be exercised.
const WRITES = [
  { name: 'POST', call: () => post() },
  { name: 'PATCH', call: () => patch() },
  { name: 'DELETE', call: () => del() },
] as const

describe('question bank gating', () => {
  it.each([...WRITES, { name: 'GET', call: get }])(
    '$name returns 401 and touches nothing when unauthenticated',
    async ({ call }) => {
      vi.mocked(getProfile).mockResolvedValue(null as never)
      const res = await call()

      expect(res.status).toBe(401)
      expect(calls).toHaveLength(0)
    },
  )

  // The regression test for the hole this restoration closes: pre-fence, POST
  // gated on edit_prompts while PATCH and DELETE gated on nothing, so a Basic
  // user could not add a question but could rewrite or delete every one.
  it.each(WRITES)('$name refuses a plan without edit_prompts, before any query', async ({ call }) => {
    for (const plan of ['free', 'basic']) {
      calls.length = 0
      vi.mocked(getProfile).mockResolvedValue(account(plan) as never)
      const res = await call()

      expect(res.status, `${plan} must be refused`).toBe(403)
      expect(await res.json()).toMatchObject({ error: 'UPGRADE_REQUIRED', feature: 'edit_prompts' })
      // Zero queries is what proves entitlement runs before ownership — an
      // unentitled caller cannot probe which client ids exist on their account.
      expect(calls).toHaveLength(0)
    }
  })

  it.each(WRITES)('$name refuses a cancelled account still carrying plan=pro', async ({ call }) => {
    vi.mocked(getProfile).mockResolvedValue(account('pro', { status: 'cancelled' }) as never)

    expect((await call()).status).toBe(403)
  })

  it('GET is allowed on basic — reading your own questions is not the paid capability', async () => {
    vi.mocked(getProfile).mockResolvedValue(account('basic') as never)

    expect((await get()).status).toBe(200)
  })
})

describe('GET /prompts', () => {
  it('scopes the ownership lookup by both client and account', async () => {
    await get()

    expect(calls[0].params).toEqual(['client-1', 'acc-1'])
  })

  it('returns 404 for a brand on another account', async () => {
    ownedRows = []
    const res = await get()

    expect(res.status).toBe(404)
    expect(calls.some(c => /from prompt_bank/i.test(c.text))).toBe(false)
  })

  it('returns 503, not 404, when the ownership lookup itself fails', async () => {
    failOn = /from clients/i
    expect((await get()).status).toBe(503)
  })

  it('returns 503 when the prompt list fails', async () => {
    failOn = /from prompt_bank/i
    expect((await get()).status).toBe(503)
  })

  it('breaks created_at ties on id so ordering is stable between requests', async () => {
    // Every row an onboarding writes shares one created_at (transaction time),
    // so without the tiebreak intra-category order varies per request.
    await get()
    const list = calls.find(c => /from prompt_bank/i.test(c.text))!

    expect(list.text).toMatch(/order by p.category, p.created_at, p.id/)
    expect(list.params).toContain('acc-1')
  })

  it('returns the prompts', async () => {
    const res = await get()

    expect(await res.json()).toEqual({ prompts: [PROMPT] })
  })
})

describe('POST /prompts', () => {
  it('zh_hk_prompt_round_trips_context into both stored columns', async () => {
    await post({ category: 'brand_query', question: '中文問題？', language: 'zh-HK', market: 'HK' })
    const insert = calls.find(c => /insert into prompt_bank/i.test(c.text))!
    expect(insert.text).toMatch(/language, market/)
    expect(insert.params).toContain('HK')
  })
  it.each([{ language: 'fr' }, { language: 'zh-TW' }, { market: 'invented' }, { market: 42 }])('rejects invalid context %j', context => {
    return post({ category: 'brand_query', question: 'q', language: 'en', ...context }).then(res => expect(res.status).toBe(400))
  })
  it('rejects a category outside the vocabulary before writing anything', async () => {
    // The exact payload the editor's add-row used to send.
    const res = await post({ category: 'Brand Queries', question: 'What is AcmeCo?' })

    expect(res.status).toBe(400)
    expect(calls).toHaveLength(0)
  })

  it.each([
    ['missing question', { category: 'brand_query' }],
    ['blank question', { category: 'brand_query', question: '   ' }],
    ['oversized question', { category: 'brand_query', question: 'x'.repeat(501) }],
    ['missing category', { question: 'What is AcmeCo?' }],
  ])('returns 400 for %s', async (_label, body) => {
    expect((await post(body)).status).toBe(400)
    expect(calls).toHaveLength(0)
  })

  it('returns 400 for a body that is not a JSON object', async () => {
    expect((await post('not json')).status).toBe(400)
    expect((await post(['array'])).status).toBe(400)
  })

  it('returns 404 for another account\'s brand and writes nothing', async () => {
    ownedRows = []
    const res = await post()

    expect(res.status).toBe(404)
    expect(calls.some(c => /insert into prompt_bank/i.test(c.text))).toBe(false)
  })

  it('refuses at the cap rather than accepting a question that will never be scanned', async () => {
    // Past MAX_PROMPTS the weekly run silently scans an arbitrary id-ordered
    // subset, so a 201 here would be a lie.
    ownedRows = [{ id: 'client-1', prompt_count: MAX_PROMPTS }]
    const res = await post()

    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ error: 'PROMPT_LIMIT_REACHED', max: MAX_PROMPTS })
    expect(calls.some(c => /insert into prompt_bank/i.test(c.text))).toBe(false)
  })

  it('carries tenancy inside the insert, not only in the pre-check', async () => {
    await post()
    const insert = calls.find(c => /insert into prompt_bank/i.test(c.text))!

    expect(insert.text).toMatch(/account_id/)
    expect(insert.params).toContain('acc-1')
  })

  it('takes client_id from the path, never from the body', async () => {
    await post({ category: 'brand_query', question: 'q', language: 'en', client_id: 'client-evil' })
    const insert = calls.find(c => /insert into prompt_bank/i.test(c.text))!

    expect(insert.params).not.toContain('client-evil')
    expect(insert.params).toContain('client-1')
  })

  it('returns 201 with the created prompt', async () => {
    const res = await post()

    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ prompt: PROMPT })
  })

  it('saves a question paused, and says so, once the brand runs the active budget', async () => {
    writeRows = [{ ...PROMPT, is_active: false }]
    const res = await post()
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ prompt: { ...PROMPT, is_active: false }, activeLimitReached: true, activeLimit: 10 })
    const insert = calls.find(c => /insert into prompt_bank/i.test(c.text))!
    expect(insert.text).toMatch(/p\.is_active and p\.purpose = \?\) < \?/)
    expect(insert.params).toContain(10)
  })

  it('returns 500 rather than a success over a failed insert', async () => {
    failOn = /insert into prompt_bank/i
    expect((await post()).status).toBe(500)
  })
})

describe('PATCH /prompts/[promptId]', () => {
  it('accepts context-only correction without rewriting the question', async () => {
    expect((await patch({ language: 'zh-HK', market: 'HK' })).status).toBe(200)
    expect(calls[1].params).toContain('zh-HK')
    expect(calls[1].params).toContain('HK')
  })
  it('returns 400 when no updatable field is present, before any query', async () => {
    // Expressed in JS rather than SQL: `where $1 is not null` triggers "could
    // not determine data type of parameter", and would 404 a bad request.
    expect((await patch({})).status).toBe(400)
    expect((await patch({ category: 'brand_query' })).status).toBe(400)
    expect(calls).toHaveLength(0)
  })

  it.each([
    ['blank', { question: '  ' }],
    ['oversized', { question: 'x'.repeat(501) }],
  ])('returns 400 for a %s question', async (_label, body) => {
    expect((await patch(body)).status).toBe(400)
    expect(calls).toHaveLength(0)
  })

  it('sends only question and is_active to the statement', async () => {
    await patch({ question: 'Updated?', is_active: false, category: 'pain_point', id: 'other' })

    // The two nulls after the market are the absent outreach shape (its set and its guard).
    expect(calls[1].params).toEqual(['Updated?', false, false, 'en', false, null, null, 'prompt-1', 'client-1', 'acc-1', null, false, false, false, 10, 10])
  })

  it('scopes the update by prompt, client and account in one statement', async () => {
    await patch()

    expect(calls).toHaveLength(2)
    expect(calls[0].text).toMatch(/for no key update/)
    expect(calls[1].text).toMatch(/update prompt_bank p/i)
    expect(calls[1].text).toMatch(/from clients c/i)
    expect(calls[1].text).toMatch(/c\.account_id =/)
    // Both predicates matter: c.account_id alone would let a prompt be reached
    // through any of the account's brands, and p.client_id alone would let it
    // be reached from another account entirely.
    expect(calls[1].text).toMatch(/p\.client_id =/)
    expect(calls[1].text).toMatch(/c\.id = p\.client_id/)
  })

  it('never selects the joined client columns back', async () => {
    // prompt_bank and clients share `id` and `created_at`, and the Neon driver
    // builds rows with Object.fromEntries — duplicate names overwrite, last
    // wins, and the joined relation comes second. A bare `returning *` would
    // hand back prompt.id = <clientId>, and the next PATCH would 404 against an
    // id that never existed.
    await patch()

    expect(calls[1].text).toMatch(/returning p\./)
    expect(calls[1].text).not.toMatch(/returning\s+\*/)
  })

  it('returns 404 when the statement matches no row', async () => {
    writeRows = []
    expect((await patch()).status).toBe(404)
  })

  it('refuses switching a question on past the active budget with 409, not 404', async () => {
    writeRows = []
    promptRows = [{ id: 'prompt-1' }]
    const res = await patch({ is_active: true })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'ACTIVE_LIMIT_REACHED', max: 10 })
    expect(calls[1].text).toMatch(/b\.purpose = p\.purpose\)\s+< case/)
    expect(calls[2].text).toMatch(/c\.account_id = \?/)
    expect(calls[2].params).toContain('acc-1')
  })

  it('still answers 404 for an activation of a prompt that is not the caller\'s', async () => {
    writeRows = []
    promptRows = []
    expect((await patch({ is_active: true })).status).toBe(404)
  })

  it('returns 500 when the update throws', async () => {
    failOn = /update prompt_bank/i
    expect((await patch()).status).toBe(500)
  })
})

describe('DELETE /prompts/[promptId]', () => {
  it('scopes the delete by prompt, client and account in one statement', async () => {
    await del()

    expect(calls).toHaveLength(2)
    expect(calls[0].text).toMatch(/for no key update/)
    expect(calls[1].text).toMatch(/delete from prompt_bank p/i)
    expect(calls[1].text).toMatch(/using clients c/i)
    expect(calls[1].text).toMatch(/c\.account_id =/)
    expect(calls[1].text).toMatch(/p\.client_id =/)
    expect(calls[1].text).toMatch(/c\.id = p\.client_id/)
    expect(calls[1].params).toEqual(['prompt-1', 'client-1', 'acc-1'])
  })

  it('returns 404 when the statement matches no row', async () => {
    writeRows = []
    expect((await del()).status).toBe(404)
  })

  it('returns 204 on success', async () => {
    expect((await del()).status).toBe(204)
  })

  it('returns 500 when the delete throws', async () => {
    failOn = /delete from prompt_bank/i
    expect((await del()).status).toBe(500)
  })
})

describe('buying questions (purpose = outreach)', () => {
  const outreachBody = { category: 'category_query', question: 'Best CRM for HK SMEs?', language: 'en', purpose: 'outreach', outreachShape: 'best_for' }
  const insertOf = () => calls.find(c => /insert into prompt_bank/i.test(c.text))!

  afterEach(() => { vi.unstubAllEnvs() })

  it('counts the active budget per purpose, so ten monitor questions never pause an outreach add', async () => {
    vi.stubEnv('FEATURE_CITATION_OUTREACH', '1')
    const res = await post(outreachBody)
    expect(res.status).toBe(201)
    const insert = insertOf()
    expect(insert.text).toMatch(/p\.is_active and p\.purpose = \?\) < \?/)
    expect(insert.params).toContain('outreach')
    expect(insert.params).toContain('best_for')
    // the total (50) count stays purpose-blind
    expect(insert.text).toMatch(/where p\.client_id=c\.id\)<\?/)
  })

  it('saves the eleventh outreach question paused and says so', async () => {
    vi.stubEnv('FEATURE_CITATION_OUTREACH', '1')
    writeRows = [{ ...PROMPT, is_active: false }]
    const res = await post(outreachBody)
    expect(res.status).toBe(201)
    expect(await res.json()).toMatchObject({ activeLimitReached: true, activeLimit: 10 })
  })

  it('answers 403 CITATION_OUTREACH_UNAVAILABLE with the flag off, before any query', async () => {
    const res = await post(outreachBody)
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ error: 'CITATION_OUTREACH_UNAVAILABLE' })
    expect(calls).toHaveLength(0)
  })

  it('answers 403 CITATION_OUTREACH_UNAVAILABLE on a plan without citation_outreach', async () => {
    vi.stubEnv('FEATURE_CITATION_OUTREACH', '1')
    const real = vi.mocked(resolveCommercialEntitlement).getMockImplementation()!
    vi.mocked(resolveCommercialEntitlement).mockImplementationOnce(a => {
      const e = real(a)
      return { ...e, features: { ...e.features, citation_outreach: false } }
    })
    const res = await post(outreachBody)
    expect(await res.json()).toMatchObject({ error: 'CITATION_OUTREACH_UNAVAILABLE' })
    expect(res.status).toBe(403)
    expect(calls.some(c => /insert into prompt_bank/i.test(c.text))).toBe(false)
  })

  it.each([
    [{ ...outreachBody, outreachShape: undefined }, 'SHAPE_REQUIRED'],
    [{ ...outreachBody, purpose: 'monitor' }, 'SHAPE_NOT_ALLOWED'],
    [{ ...outreachBody, purpose: 'x' }, 'INVALID_PURPOSE'],
  ])('rejects %j with 400 %s', async (body, code) => {
    vi.stubEnv('FEATURE_CITATION_OUTREACH', '1')
    const res = await post(body)
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: code })
    expect(calls).toHaveLength(0)
  })

  it('a monitor add keeps writing purpose monitor and no shape, flag off', async () => {
    const res = await post()
    expect(res.status).toBe(201)
    expect(insertOf().params).toContain('monitor')
    expect(insertOf().params).not.toContain('outreach')
  })

  it('toggling an outreach question on is refused with 409 at its own cap', async () => {
    vi.stubEnv('FEATURE_CITATION_OUTREACH', '1')
    writeRows = []
    promptRows = [{ id: 'prompt-1', purpose: 'outreach' }]
    const res = await patch({ is_active: true })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'ACTIVE_LIMIT_REACHED', max: 10 })
    const update = calls.find(c => /update prompt_bank/i.test(c.text))!
    expect(update.text).toMatch(/b\.purpose = p\.purpose/)
  })

  describe('PATCH edit of a buying question (I6)', () => {
    it('updates the text and the shape in one write, guarded to outreach rows', async () => {
      writeRows = [{ ...PROMPT, purpose: 'outreach', outreach_shape: 'versus', question: 'Acme vs Rival?' }]
      const res = await patch({ question: 'Acme vs Rival?', outreachShape: 'versus' })
      expect(res.status).toBe(200)
      expect((await res.json()).prompt).toMatchObject({ outreach_shape: 'versus' })
      const update = calls.find(c => /update prompt_bank/i.test(c.text))!
      expect(update.text).toMatch(/outreach_shape = coalesce\(\?::text, p\.outreach_shape\)/)
      expect(update.text).toMatch(/\?::text is null or p\.purpose = 'outreach'/)
      expect(update.params).toContain('versus')
    })

    it('accepts a shape-only edit', async () => {
      writeRows = [{ ...PROMPT, purpose: 'outreach', outreach_shape: 'alternatives' }]
      expect((await patch({ outreachShape: 'alternatives' })).status).toBe(200)
    })

    it.each([['nonsense'], [null], [42]])('refuses an invalid shape %j with 400 before any write', async shape => {
      const res = await patch({ outreachShape: shape })
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'INVALID_OUTREACH_SHAPE' })
      expect(calls.find(c => /update prompt_bank/i.test(c.text))).toBeUndefined()
    })

    it('refuses a shape on a monitor question with 400, not 404', async () => {
      writeRows = []
      promptRows = [{ id: 'prompt-1', purpose: 'monitor' }]
      const res = await patch({ outreachShape: 'best_for' })
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'SHAPE_NOT_ALLOWED' })
    })

    it('still 404s a shape edit of a prompt that is not ours', async () => {
      writeRows = []
      promptRows = []
      expect((await patch({ outreachShape: 'best_for' })).status).toBe(404)
    })
  })

  describe('PATCH activation of an outreach question', () => {
    const withoutOutreach = () => {
      const real = vi.mocked(resolveCommercialEntitlement).getMockImplementation()!
      vi.mocked(resolveCommercialEntitlement).mockImplementation(a => {
        const e = real(a)
        return { ...e, features: { ...e.features, citation_outreach: false } }
      })
      return real
    }
    afterEach(() => {
      vi.mocked(resolveCommercialEntitlement).mockReset()
    })

    it('refuses to activate on a plan without citation_outreach, 403, before the cap', async () => {
      vi.stubEnv('FEATURE_CITATION_OUTREACH', '1')
      const real = withoutOutreach()
      writeRows = []
      promptRows = [{ id: 'prompt-1', purpose: 'outreach' }]
      const res = await patch({ is_active: true })
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: 'CITATION_OUTREACH_UNAVAILABLE' })
      vi.mocked(resolveCommercialEntitlement).mockImplementation(real)
    })

    it('refuses to activate with the flag off, 403', async () => {
      writeRows = []
      promptRows = [{ id: 'prompt-1', purpose: 'outreach' }]
      const res = await patch({ is_active: true })
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: 'CITATION_OUTREACH_UNAVAILABLE' })
    })

    it('guards the write itself, so a refused activation writes nothing', async () => {
      await patch({ is_active: true })
      const update = calls.find(c => /update prompt_bank/i.test(c.text))!
      expect(update.text).toMatch(/p\.purpose <> 'outreach' or \?::boolean/)
    })

    it('still pauses an outreach question on a plan without citation_outreach', async () => {
      withoutOutreach()
      writeRows = [{ ...PROMPT, is_active: false, purpose: 'outreach' }]
      const res = await patch({ is_active: false })
      expect(res.status).toBe(200)
    })
  })
})
