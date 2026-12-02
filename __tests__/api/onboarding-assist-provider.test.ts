import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { POST } from '@/app/api/onboarding/assist/route'
import { INDUSTRY_CODES } from '@/lib/onboarding/industry'

const { fetchPage } = vi.hoisted(() => ({ fetchPage: vi.fn() }))
vi.mock('@/lib/auth', () => ({ getProfile: async () => ({ account_id: 'tenant-a' }) }))
vi.mock('@/lib/onboarding/assistant-limit', () => ({
  ASSISTANT_LIMIT: 5,
  consumeAssistantLimit: async () => ({ allowed: true, remaining: 4, resetAt: 2_000_000_000 }),
}))
// Keep the real fetch policy, generator and route. Replace DNS and network transport.
vi.mock('@/lib/security/public-url', async original => {
  const actual = await original<typeof import('@/lib/security/public-url')>()
  return {
    ...actual,
    createPublicUrlFetcher: (options?: Parameters<typeof actual.createPublicUrlFetcher>[0]) => actual.createPublicUrlFetcher({
      ...options,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      requestImpl: (url, init) => fetchPage(url.href, init),
    }),
  }
})

const pageText = 'Example Workshop teaches design. Design lessons for adults.'
const value = {
  brandName: 'Example Workshop', description: 'Design lessons for adults.', industry: null,
  evidence: [
    { field: 'brandName', quote: 'Example Workshop' },
    { field: 'description', quote: 'Design lessons for adults.' },
  ],
}
async function post(language = 'zh-HK', url = 'https://example.com/') {
  return POST(new NextRequest('http://localhost/api/onboarding/assist', {
    method: 'POST', body: JSON.stringify({ url, language, market: 'HK' }),
  }))
}
function completion(content: unknown = value) {
  return new Response(JSON.stringify({
    id: 'gen-fixture', model: 'anthropic/claude-haiku-4.5',
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }],
  }))
}
beforeEach(() => {
  fetchPage.mockReset()
  vi.stubEnv('OPENROUTER_API_KEY', 'synthetic-provider-secret')
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  fetchPage.mockResolvedValue(new Response(`<html><body>${pageText}</body></html>`, {
    headers: { 'content-type': 'text/html' },
  }))
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

describe('onboarding assistant provider request', () => {
  it('uses the canonical OpenRouter Haiku model', async () => {
    const request = vi.fn().mockResolvedValue(completion())
    vi.stubGlobal('fetch', request)
    expect((await post()).status).toBe(200)
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({
      model: 'anthropic/claude-haiku-4.5', max_tokens: 1550,
      provider: { require_parameters: true },
      response_format: { type: 'json_schema', json_schema: { name: 'brand_draft', strict: true } },
    })
  })

  it('sends a schema compatible with Anthropic structured outputs', async () => {
    const request = vi.fn().mockResolvedValue(completion())
    vi.stubGlobal('fetch', request)
    await post()
    const payload = JSON.parse(request.mock.calls[0][1].body)
    // These constraints are rejected by the upstream grammar compiler with 400.
    // Their bounds remain enforced by validateBrandEvidence on the server.
    const schema = JSON.stringify(payload.response_format.json_schema.schema)
    for (const keyword of ['minLength', 'maxLength', 'maxItems']) expect(schema).not.toContain(`"${keyword}"`)
    expect(payload.response_format.json_schema.schema.properties.industry).toEqual({
      anyOf: [
        { type: 'string', enum: [...INDUSTRY_CODES] },
        { type: 'null' },
      ],
    })
    // Competitor proposals are part of the contract but are never evidence.
    expect(payload.response_format.json_schema.schema.required).toContain('competitors')
    expect(payload.response_format.json_schema.schema.properties.competitors.items.required).toEqual(['name', 'domain'])
    expect(JSON.parse(payload.messages[1].content)).toEqual({ language: 'zh-HK', market: 'HK', source: 'https://example.com/', pageText })
  })

  it.each(['en', 'zh-HK'])('returns a reviewable evidence-backed draft (%s)', async language => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(completion()))
    const response = await post(language)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toMatchObject({ ...value, domain: 'example.com', language, market: 'HK', reviewRequired: true })
  })

  it.each([
    ['/default.aspx', '課程及專業培訓', '提供課程及專業培訓。'],
    ['/about_us.aspx', '提供多元化的社區教育服務。', '提供多元化的社區教育服務。'],
  ])('reads the selected CICE page %s when the site root contains only an HTML redirect', async (path, quote, description) => {
    const source = `https://www.cice.edu.hk${path}`
    fetchPage.mockImplementation(async (url: string) => new Response(url === source
      ? `<title>CICE 明愛社區書院</title><body><nav>關於我們　學生服務　聯絡我們</nav><p>${quote}</p></body>`
      : '<meta http-equiv="refresh" content="0; URL=default.aspx" />', { headers: { 'content-type': 'text/html' } }))
    const evidence = [{ field: 'brandName', quote: '明愛社區書院' }, { field: 'description', quote }]
    const model = vi.fn().mockResolvedValue(completion({ brandName: '明愛社區書院', description, industry: null, evidence }))
    vi.stubGlobal('fetch', model)

    const response = await post('zh-HK', `${source}?tracking=fixture#about`)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ domain: 'www.cice.edu.hk', sourceUrl: source, brandName: '明愛社區書院', description, evidence })
    expect(fetchPage).toHaveBeenLastCalledWith(source, expect.any(Object))
    expect(model).toHaveBeenCalledTimes(1)
    expect(JSON.parse(JSON.parse(model.mock.calls[0][1].body).messages[1].content)).toMatchObject({ source, pageText: expect.stringContaining(quote) })
  })

  it('follows CICE’s immediate HTML redirect when given the bare domain', async () => {
    const root = 'https://www.cice.edu.hk/'
    fetchPage.mockImplementation(async (url: string) => new Response(url === root
      ? '<html><head><meta http-equiv="refresh" content="0; URL=default.aspx" /></head><body></body></html>'
      : '<title>CICE 明愛社區書院</title><body>關於我們　學生服務　課程及專業培訓</body>',
    { headers: { 'content-type': 'text/html' } }))
    const model = vi.fn().mockResolvedValue(completion({ brandName: '明愛社區書院', description: '', industry: null,
      evidence: [{ field: 'brandName', quote: '明愛社區書院' }] }))
    vi.stubGlobal('fetch', model)

    const response = await post('zh-HK', 'www.cice.edu.hk')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ domain: 'www.cice.edu.hk', sourceUrl: root, brandName: '明愛社區書院' })
    expect(fetchPage.mock.calls.map(([url]) => url)).toEqual([root, `${root}default.aspx`])
    expect(model).toHaveBeenCalledTimes(1)
  })

  it.each([
    '0; url=https://other.example/about',
    '0; url=/account?invite=fixture',
    '0; url=/#top',
    '5; url=/landing',
  ])('keeps the manual draft for an unsupported HTML redirect (%s)', async content => {
    fetchPage.mockResolvedValue(new Response(`<head><meta http-equiv="refresh" content="${content}"></head>`, {
      headers: { 'content-type': 'text/html' },
    }))
    const model = vi.fn()
    vi.stubGlobal('fetch', model)
    const response = await post()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ brandName: '', description: '', evidence: [], reviewRequired: true })
    expect(fetchPage).toHaveBeenCalledTimes(1)
    expect(model).not.toHaveBeenCalled()
  })

  it('keeps the selected source when it already has readable text', async () => {
    fetchPage.mockResolvedValue(new Response(`<head><meta http-equiv="refresh" content="0; url=/landing"></head><body>${pageText}</body>`, {
      headers: { 'content-type': 'text/html' },
    }))
    const model = vi.fn().mockResolvedValue(completion())
    vi.stubGlobal('fetch', model)
    const response = await post()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ brandName: value.brandName, evidence: value.evidence })
    expect(fetchPage).toHaveBeenCalledTimes(1)
    expect(model).toHaveBeenCalledTimes(1)
  })

  it('uses the same redirect limit for HTTP and HTML redirects', async () => {
    fetchPage.mockImplementation(async (url: string) => {
      const path = new URL(url).pathname
      if (path === '/') return new Response(null, { status: 302, headers: { location: '/legacy/start' } })
      const next = path.endsWith('/start') ? 'again' : 'start'
      return new Response(`<head><meta http-equiv="refresh" content="0; url=${next}"></head>`, { headers: { 'content-type': 'text/html' } })
    })
    const model = vi.fn()
    vi.stubGlobal('fetch', model)
    const response = await post()
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'ASSISTANT_UNAVAILABLE' })
    expect(fetchPage.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(['/', '/legacy/start', '/legacy/again', '/legacy/start'])
    expect(model).not.toHaveBeenCalled()
  })

  it('keeps evidence bounds after removing upstream schema constraints', async () => {
    fetchPage.mockResolvedValue(new Response(`<html><body>${pageText} ${'x'.repeat(241)}</body></html>`, {
      headers: { 'content-type': 'text/html' },
    }))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(completion({ ...value, evidence: [
      { field: 'industry', quote: '' }, { field: 'industry', quote: 'x'.repeat(241) },
      ...Array.from({ length: 9 }, (_, i) => ({ field: 'brandName', quote: pageText.slice(0, 10 + i) })),
    ] })))
    const response = await post()
    const draft = await response.json()
    expect(draft.evidence).toHaveLength(6)
    expect(draft.evidence.every((item: { quote: string }) => item.quote.length > 0 && item.quote.length <= 240)).toBe(true)
    expect(draft.description).toBe('')
    expect(draft.industry).toBeNull()
  })

  it('returns only the safe error when the real provider boundary fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: {
      code: 400, message: 'Provider returned error', metadata: { raw: `synthetic-provider-secret ${pageText}` },
    } }), { status: 400 })))
    const response = await post()
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'ASSISTANT_UNAVAILABLE' })
    expect(response.headers.get('cache-control')).toBe('no-store')
  })
})
