import { describe, expect, it, vi } from 'vitest'
import { readCitedPage, type ReadCitedPageDeps } from '@/lib/outreach/page-fetch'
import { createPublicUrlFetcher, PublicUrlError, type BeforePublicRequest } from '@/lib/security/public-url'
import type { RobotsVerdict } from '@/lib/outreach/robots'
import { OUTREACH_MIN_PAGE_TEXT } from '@/lib/pulse/limits'

const URL_ = 'https://example.com/best-tools'
// Comfortably over OUTREACH_MIN_PAGE_TEXT of visible text.
const ARTICLE = '<h1>Top picks</h1><p>' + 'Rival Co and other tools reviewed in depth. '.repeat(8) + '</p>'

function html(body: string, title = 'Best tools') {
  return `<html><head><title>${title}</title></head><body>${body}</body></html>`
}
const htmlResponse = (body: string, title?: string) =>
  new Response(html(body, title), { headers: { 'content-type': 'text/html; charset=utf-8' } })

/**
 * A real createPublicUrlFetcher (so the per-hop hook really runs) over a fake transport.
 * `hops` maps a URL to the Location it redirects to.
 */
function setup(opts: {
  verdict?: RobotsVerdict | ((url: string) => RobotsVerdict)
  res?: () => Response
  err?: unknown
  hops?: Record<string, string>
} = {}) {
  const requested: string[] = []
  const fetchImpl = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
    const url = String(input)
    requested.push(url)
    if (opts.err) throw opts.err
    if (opts.hops?.[url]) return new Response(null, { status: 301, headers: { location: opts.hops[url] } })
    return opts.res ? opts.res() : htmlResponse(ARTICLE)
  })
  const robots = vi.fn(async (url: string) => {
    const v = opts.verdict ?? 'allowed'
    return typeof v === 'function' ? v(url) : v
  })
  const robotsFetcher = vi.fn()
  const deps: ReadCitedPageDeps = {
    fetcherFor: (beforeRequest: BeforePublicRequest) =>
      createPublicUrlFetcher({ beforeRequest, fetchImpl, lookup: async () => [{ address: '93.184.216.34', family: 4 as const }] }),
    robotsFetcher: robotsFetcher as never,
    robots,
    robotsCache: new Map(),
  }
  return { fetchImpl, robots, robotsFetcher, deps, requested }
}

describe('readCitedPage', () => {
  it('reads an html page with the title first', async () => {
    const { deps } = setup()
    const r = await readCitedPage(URL_, deps)
    expect(r).toMatchObject({ outcome: 'read', title: 'Best tools' })
    if (r.outcome === 'read') expect(r.text.startsWith('Best tools')).toBe(true)
  })

  it('cuts text to 12,000 chars', async () => {
    const { deps } = setup({ res: () => htmlResponse('<p>' + 'word '.repeat(10_000) + '</p>') })
    const r = await readCitedPage(URL_, deps)
    expect(r.outcome).toBe('read')
    if (r.outcome === 'read') expect(r.text.length).toBeLessThanOrEqual(12_000)
  })

  it('never fetches a robots-disallowed page', async () => {
    const { deps, fetchImpl } = setup({ verdict: 'disallowed' })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'disallowed' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('defers on unreadable robots.txt without fetching the page', async () => {
    const { deps, fetchImpl } = setup({ verdict: 'unreadable' })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'error', deferred: true })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('asks robots.txt through the robots fetcher and cache it was given', async () => {
    const { deps, robots, robotsFetcher } = setup()
    await readCitedPage(URL_, deps)
    expect(robots).toHaveBeenCalledWith(URL_, robotsFetcher, deps.robotsCache)
  })

  it('sends the AISO-Outreach user agent', async () => {
    const { deps, fetchImpl } = setup()
    await readCitedPage(URL_, deps)
    const init = fetchImpl.mock.calls[0][1] as RequestInit
    const ua = new Headers(init.headers).get('user-agent')
    expect(ua).toMatch(/^AISO-Outreach\/1\.0 \(\+https?:\/\/.+\)$/)
  })

  it.each([401, 403])('maps %i to blocked', async (status) => {
    const { deps } = setup({ res: () => new Response('no', { status }) })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'blocked' })
  })

  it('maps a password form to login', async () => {
    const { deps } = setup({ res: () => htmlResponse('<form><input type="password"></form>') })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'login' })
  })

  it('maps a login title to login', async () => {
    const { deps } = setup({ res: () => htmlResponse('<p>x</p>', 'Sign in to continue') })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'login' })
  })

  it('maps a login h1 to login', async () => {
    const { deps } = setup({ res: () => htmlResponse('<h1>Log in</h1>') })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'login' })
  })

  it('maps a non-html content type to not_html', async () => {
    const { deps } = setup({ res: () => new Response('%PDF', { headers: { 'content-type': 'application/pdf' } }) })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'not_html' })
  })

  it('maps the fetcher size error to too_large', async () => {
    const { deps } = setup({ err: new PublicUrlError('big', 'RESPONSE_TOO_LARGE') })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'too_large' })
  })

  it('maps abort and timeout to timeout', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' })
    expect(await readCitedPage(URL_, setup({ err: abort }).deps)).toEqual({ outcome: 'timeout' })
    const t = Object.assign(new Error('t'), { name: 'TimeoutError' })
    expect(await readCitedPage(URL_, setup({ err: t }).deps)).toEqual({ outcome: 'timeout' })
    expect(await readCitedPage(URL_, setup({ err: new Error('Public URL request timed out') }).deps)).toEqual({ outcome: 'timeout' })
  })

  it('bounds the page fetch by the caller timeout, reading a slow page as timeout', async () => {
    const { deps, fetchImpl } = setup()
    fetchImpl.mockImplementation((_input, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true })
    }))
    const started = Date.now()
    expect(await readCitedPage(URL_, { ...deps, timeoutMs: 30 })).toEqual({ outcome: 'timeout' })
    expect(Date.now() - started).toBeLessThan(5_000)
  })

  it('maps anything else to error', async () => {
    expect(await readCitedPage(URL_, setup({ err: new Error('boom') }).deps)).toEqual({ outcome: 'error' })
    expect(await readCitedPage(URL_, setup({ res: () => new Response('x', { status: 500 }) }).deps)).toEqual({ outcome: 'error' })
  })
})

// Ruling R10: an empty or script-rendered page has nothing to judge.
describe('readCitedPage on a page with almost no visible text', () => {
  it(`returns error with no text when visible text, excluding the title, is under ${OUTREACH_MIN_PAGE_TEXT} characters`, async () => {
    const shell = '<div id="root"></div><script>window.__APP__={}</script><noscript>Enable JavaScript</noscript>'
    const { deps } = setup({ res: () => htmlResponse(shell, 'A very long title that on its own would be plenty of characters to pass a careless length check '.repeat(3)) })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'error' })
  })

  it('reads a page whose visible text reaches the minimum', async () => {
    const { deps } = setup({ res: () => htmlResponse('<p>' + 'x'.repeat(OUTREACH_MIN_PAGE_TEXT) + '</p>', 'T') })
    expect((await readCitedPage(URL_, deps)).outcome).toBe('read')
  })

  it('is 200 characters', () => {
    expect(OUTREACH_MIN_PAGE_TEXT).toBe(200)
  })
})

// Ruling R6 revised: robots.txt is applied to every redirect hop BEFORE that hop is requested.
describe('readCitedPage across redirects', () => {
  const byHost = (map: Record<string, RobotsVerdict>) => (url: string) => map[new URL(url).host] ?? 'allowed'

  it('makes zero requests to a redirect target whose host disallows it', async () => {
    const { deps, requested, robots } = setup({ hops: { [URL_]: 'https://other.example/landing' }, verdict: byHost({ 'other.example': 'disallowed' }) })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'disallowed' })
    expect(requested).toEqual([URL_])
    expect(robots.mock.calls.map(([u]) => u)).toEqual([URL_, 'https://other.example/landing'])
  })

  it('catches a disallowed intermediate hop and never reaches the final page', async () => {
    const { deps, requested } = setup({
      hops: { [URL_]: 'https://mid.example/hop', 'https://mid.example/hop': 'https://final.example/page' },
      verdict: byHost({ 'mid.example': 'disallowed' }),
    })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'disallowed' })
    expect(requested).toEqual([URL_])
  })

  it('defers, requesting nothing more, when a redirect target has an unreadable robots.txt', async () => {
    const { deps, requested } = setup({ hops: { [URL_]: 'https://other.example/landing' }, verdict: byHost({ 'other.example': 'unreadable' }) })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'error', deferred: true })
    expect(requested).toEqual([URL_])
  })

  it('reads the page when every hop allows it', async () => {
    const { deps, requested } = setup({ hops: { [URL_]: 'https://other.example/landing' } })
    expect((await readCitedPage(URL_, deps)).outcome).toBe('read')
    expect(requested).toEqual([URL_, 'https://other.example/landing'])
  })

  it('also checks a same-host redirect to a disallowed path', async () => {
    const { deps, requested } = setup({
      hops: { [URL_]: 'https://example.com/private' },
      verdict: url => (new URL(url).pathname === '/private' ? 'disallowed' : 'allowed'),
    })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'disallowed' })
    expect(requested).toEqual([URL_])
  })
})

describe('readCitedPage link and email extraction', () => {
  const SITE = 'https://site.com/best'
  const page = () =>
    new Response(
      '<html lang="zh-HK"><head><title>Best</title></head><body><p>' +
        'word '.repeat(2600) +
        '</p><a href="/contact">聯絡我們</a><a href="mailto:Editor@Site.com?subject=x">Mail</a>' +
        '<footer>Tips: tips@site.com</footer></body></html>',
      { headers: { 'content-type': 'text/html' } },
    )

  it("returns links, emails, finalUrl and lang when extract is 'links'", async () => {
    const { deps } = setup({ res: page })
    const r = await readCitedPage(SITE, { ...deps, extract: 'links' })
    expect(r.outcome).toBe('read')
    if (r.outcome !== 'read' || !('links' in r)) throw new Error('expected links')
    expect(r.links).toContainEqual({ href: 'https://site.com/contact', text: '聯絡我們' })
    expect(r.emails).toEqual(['editor@site.com', 'tips@site.com'])
    expect(r.lang).toBe('zh-HK')
    expect(r.finalUrl).toBe(SITE)
  })

  it('leaves the default result unchanged', async () => {
    const { deps } = setup({ res: page })
    const r = await readCitedPage(SITE, deps)
    expect(Object.keys(r)).toEqual(['outcome', 'title', 'text'])
  })

  it('returns a short page with its address when extracting links, but errors without extract', async () => {
    const short = () => htmlResponse('<p>Contact us <a href="mailto:editor@x.com">editor@x.com</a></p>', 'Contact')
    const { deps } = setup({ res: short })
    const r = await readCitedPage(URL_, { ...deps, extract: 'links' })
    expect(r).toMatchObject({ outcome: 'read', title: 'Contact', emails: ['editor@x.com'] })
    const { deps: d2 } = setup({ res: short })
    expect(await readCitedPage(URL_, d2)).toEqual({ outcome: 'error' })
  })
})
