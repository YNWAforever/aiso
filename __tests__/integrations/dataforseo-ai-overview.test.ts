import { describe, expect, it, vi } from 'vitest'
import {
  aiOverviewConfig,
  checkCredentials,
  fetchAiOverview,
  namesMentioned,
  parseAiOverview,
} from '@/lib/integrations/dataforseo/ai-overview'

const ok = (items: unknown[]) => ({ status_code:20000, tasks: [{ status_code: 20000, result: [{ items }] }] })

describe('parseAiOverview', () => {
  it('reads the overview text and de-duplicated http(s) references', () => {
    const result = parseAiOverview(ok([
      { type: 'organic', title: 'x', url: 'https://x.test' },
      {
        type: 'ai_overview',
        items: [
          { type: 'ai_overview_element', title: '最佳選擇', text: 'AcmeCo 及 RivalCorp 都提供服務。', references: [{ url: 'https://acme.test/a', domain: 'acme.test', title: 'Acme' }] },
        ],
        references: [
          { url: 'https://acme.test/a', domain: 'acme.test' },
          { url: 'javascript:alert(1)' },
          { url: 'https://rival.test/b', domain: 'rival.test', title: 'Rival' },
        ],
      },
    ]))
    expect(result).toEqual({
      status: 'present',
      text: '最佳選擇\nAcmeCo 及 RivalCorp 都提供服務。',
      references: [
        { url: 'https://acme.test/a', domain: 'acme.test', title: null },
        { url: 'https://rival.test/b', domain: 'rival.test', title: 'Rival' },
      ],
    })
  })

  it('prefers the overview markdown when present', () => {
    const result = parseAiOverview(ok([{ type: 'ai_overview', markdown: '**AcmeCo** leads.', items: [{ text: 'ignored' }] }]))
    expect(result).toMatchObject({ status: 'present', text: '**AcmeCo** leads.' })
  })

  it('records a completed search containing only non-overview items as absent', () => {
    expect(parseAiOverview(ok([{type:'organic'}]))).toEqual({ status:'absent' })
  })

  it.each([
    ok([]),ok([null]),ok([{}]),ok([{type:'  '}]),ok([{type:'unknown_serp_block'}]),ok([{type:'ai_overview',items:[],asynchronous_ai_overview:true}]),
    {status_code:20000,tasks:[{status_code:20000,result:null}]},
    {status_code:20000,tasks:[{status_code:20000,result:[{items:[{type:'organic'}],items_count:2}]}]},
    {status_code:20000,tasks:[{status_code:20000,result:[{items:[{type:'organic'}],item_types:['organic','ai_overview']}]}]},
    {tasks:ok([{type:'organic'}]).tasks},{status_code:20000,tasks:[...ok([]).tasks,...ok([]).tasks]},
  ])('rejects an incomplete or malformed result %#', payload => {
    expect(parseAiOverview(payload)).toMatchObject({ status:'failed',reason:'unparseable' })
  })

  it('treats a task error or an unexpected shape as a failure, never an answer', () => {
    expect(parseAiOverview({ status_code:20000,tasks: [{ status_code: 40501 }] })).toEqual({ status: 'failed', reason: 'task', code: 40501 })
    expect(parseAiOverview(null)).toEqual({ status: 'failed', reason: 'unparseable' })
    expect(parseAiOverview({ tasks: [] })).toEqual({ status: 'failed', reason: 'unparseable' })
  })
})

describe('fetchAiOverview', () => {
  const config = { login: 'l', credential: 'c', locationCode: 2344, languageCode: 'zh-TW' }

  it('sends one task with async AI overviews on, for the Hong Kong market', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(ok([{ type: 'ai_overview', text: 'AcmeCo' }]))))
    const result = await fetchAiOverview('最好的 AI SEO 工具', config, fetchImpl as never)
    expect(result.status).toBe('present')
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    // DataForSEO v3 wants a top-level array of tasks; `tasks` is only the response envelope.
    expect(JSON.parse(String(init.body))).toEqual([{ keyword: '最好的 AI SEO 工具', location_code: 2344, language_code: 'zh-TW', depth: 10, load_async_ai_overview: true }])
  })

  it('makes no request without credentials and reports each failure kind', async () => {
    const fetchImpl = vi.fn()
    expect(await fetchAiOverview('q', null, fetchImpl as never)).toEqual({ status: 'failed', reason: 'credentials_missing' })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(await fetchAiOverview('q', config, (async () => { throw new Error('x') }) as never)).toEqual({ status: 'failed', reason: 'transport' })
    expect(await fetchAiOverview('q', config, (async () => new Response('', { status: 402 })) as never)).toEqual({ status: 'failed', reason: 'http', code: 402, httpStatus:402 })
  })
})

describe('credential preflight', () => {
  const config = { login: 'acct@example.test', credential: 'synthetic-credential', locationCode: 2344, languageCode: 'zh-TW' }
  const account = (over: Record<string, unknown> = {}) => ({
    status_code: 20000, status_message: 'Ok.',
    tasks: [{ status_code: 20000, result: [{ login: 'acct@example.test', money: { balance: 12.5 }, ...over }] }],
  })

  it('costs nothing and confirms the account on a working pair', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(Response.json(account()))
    expect(await checkCredentials(config, fetchImpl as never)).toEqual({ ok: true, login: 'acct@example.test', balance: 12.5 })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe('https://api.dataforseo.com/v3/appendix/user_data')
    // The pair travels in a Basic header; the password itself is never in the URL.
    expect(init.headers.Authorization).toMatch(/^Basic /)
    expect(String(url)).not.toContain(config.credential)
  })

  it('reports a refused pair with the vendor code instead of pretending to measure', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      status_code: 40100, status_message: 'You are not authorized to access this resource.',
    }), { status: 401 }))
    expect(await checkCredentials(config, fetchImpl as never)).toMatchObject({ ok: false, status: 401, code: 40100 })
  })

  it('distinguishes a transport failure and missing credentials from a rejected pair', async () => {
    expect(await checkCredentials(config, (async () => { throw new Error('x') }) as never)).toEqual({ ok: false, status: null, code: null, message: 'transport' })
    const fetchImpl = vi.fn()
    expect(await checkCredentials(null, fetchImpl as never)).toEqual({ ok: false, status: null, code: null, message: 'credentials_missing' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('leaves the balance unknown rather than inventing one', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(Response.json(account({money:{}})))
    expect(await checkCredentials(config, fetchImpl as never)).toEqual({ ok: true, login: config.login, balance: null })
  })
})

describe('config and mentions', () => {
  it('needs both credentials and defaults to Hong Kong / zh-TW', () => {
    expect(aiOverviewConfig({ DATAFORSEO_LOGIN: 'l' })).toBeNull()
    expect(aiOverviewConfig({ DATAFORSEO_LOGIN: 'l', DATAFORSEO_PASSWORD: 'c' })).toEqual({ login: 'l', credential: 'c', locationCode: 2344, languageCode: 'zh-TW' })
  })

  it('accepts a pasted Basic credential only when it decodes to the same login', () => {
    const blob = (user: string, secret: string) => Buffer.from(`${user}:${secret}`).toString('base64')
    // The common copy-paste mistake: the whole header value instead of just the password.
    expect(aiOverviewConfig({ DATAFORSEO_LOGIN: 'a@b.test', DATAFORSEO_PASSWORD: blob('a@b.test', 's3cret') }))
      .toMatchObject({ login: 'a@b.test', credential: 's3cret' })
    // A blob for a different login is not rewritten into a credential for this one.
    expect(aiOverviewConfig({ DATAFORSEO_LOGIN: 'a@b.test', DATAFORSEO_PASSWORD: blob('other@b.test', 's3cret') }))
      .toMatchObject({ login: 'a@b.test', credential: blob('other@b.test', 's3cret') })
  })

  it('finds names case-insensitively and ignores blanks', () => {
    expect(namesMentioned('acmeco and RIVALCORP', ['AcmeCo', 'RivalCorp', 'Other', ' '])).toEqual(['AcmeCo', 'RivalCorp'])
  })

  it('does not count a brand whose domain appears only in a citation, image or bare URL', () => {
    const md = 'Useful advice [[1]](https://acmeco.com/article) ![logo](https://acmeco.com/l.png) see https://rivalcorp.com'
    expect(namesMentioned(md, ['AcmeCo', 'RivalCorp'])).toEqual([])
    expect(namesMentioned('Try [AcmeCo](https://x.test) first', ['AcmeCo'])).toEqual(['AcmeCo'])
  })

  it('stores readable text from markdown without link destinations', () => {
    const result = parseAiOverview(ok([{ type: 'ai_overview', markdown: 'Pick [AcmeCo](https://acmeco.com) [[1]](https://src.test)' }]))
    expect(result).toMatchObject({ status: 'present', text: 'Pick AcmeCo [1]' })
  })
})
