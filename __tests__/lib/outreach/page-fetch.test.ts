import { describe, expect, it, vi } from 'vitest'
import { readCitedPage } from '@/lib/outreach/page-fetch'
import { createPublicUrlFetcher, PublicUrlError } from '@/lib/security/public-url'
import type { RobotsVerdict } from '@/lib/outreach/robots'

const URL_ = 'https://example.com/best-tools'

function html(body: string, title = 'Best tools') {
  return `<html><head><title>${title}</title></head><body>${body}</body></html>`
}

function setup(opts: {
  verdict?: RobotsVerdict
  res?: Response
  err?: unknown
}) {
  const fetcher = vi.fn(async () => {
    if (opts.err) throw opts.err
    return opts.res ?? new Response(html('<h1>Top picks</h1><p>hello</p>'), { headers: { 'content-type': 'text/html; charset=utf-8' } })
  })
  const robots = vi.fn(async () => opts.verdict ?? 'allowed')
  const deps = { fetcher, robots, robotsCache: new Map() }
  return { fetcher, robots, deps }
}

describe('readCitedPage', () => {
  it('reads an html page with the title first', async () => {
    const { deps } = setup({})
    const r = await readCitedPage(URL_, deps)
    expect(r).toMatchObject({ outcome: 'read', title: 'Best tools' })
    if (r.outcome === 'read') expect(r.text.startsWith('Best tools')).toBe(true)
  })

  it('cuts text to 12,000 chars', async () => {
    const { deps } = setup({ res: new Response(html('<p>' + 'word '.repeat(10_000) + '</p>'), { headers: { 'content-type': 'text/html' } }) })
    const r = await readCitedPage(URL_, deps)
    expect(r.outcome).toBe('read')
    if (r.outcome === 'read') expect(r.text.length).toBeLessThanOrEqual(12_000)
  })

  it('never fetches a robots-disallowed page', async () => {
    const { deps, fetcher } = setup({ verdict: 'disallowed' })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'disallowed' })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('defers on unreadable robots.txt without fetching the page', async () => {
    const { deps, fetcher } = setup({ verdict: 'unreadable' })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'error', deferred: true })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('sends the AISO-Outreach user agent', async () => {
    const { deps, fetcher } = setup({})
    await readCitedPage(URL_, deps)
    const init = (fetcher.mock.calls[0] as unknown as [string, RequestInit])[1]
    const ua = new Headers(init.headers).get('user-agent')
    expect(ua).toMatch(/^AISO-Outreach\/1\.0 \(\+https?:\/\/.+\)$/)
  })

  it.each([401, 403])('maps %i to blocked', async (status) => {
    const { deps } = setup({ res: new Response('no', { status }) })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'blocked' })
  })

  it('maps a password form to login', async () => {
    const { deps } = setup({ res: new Response(html('<form><input type="password"></form>'), { headers: { 'content-type': 'text/html' } }) })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'login' })
  })

  it('maps a login title to login', async () => {
    const { deps } = setup({ res: new Response(html('<p>x</p>', 'Sign in to continue'), { headers: { 'content-type': 'text/html' } }) })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'login' })
  })

  it('maps a login h1 to login', async () => {
    const { deps } = setup({ res: new Response(html('<h1>Log in</h1>'), { headers: { 'content-type': 'text/html' } }) })
    expect(await readCitedPage(URL_, deps)).toEqual({ outcome: 'login' })
  })

  it('maps a non-html content type to not_html', async () => {
    const { deps } = setup({ res: new Response('%PDF', { headers: { 'content-type': 'application/pdf' } }) })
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

  it('maps anything else to error', async () => {
    expect(await readCitedPage(URL_, setup({ err: new Error('boom') }).deps)).toEqual({ outcome: 'error' })
    expect(await readCitedPage(URL_, setup({ res: new Response('x', { status: 500 }) }).deps)).toEqual({ outcome: 'error' })
  })
})

// Ruling R6: a cited link that redirects elsewhere must respect the final URL's robots.txt.
describe('readCitedPage after a redirect', () => {
  const page = () => new Response(html('<h1>Top picks</h1><p>hello</p>'), { headers: { 'content-type': 'text/html' } })
  function redirectingFetcher(finalUrl: string) {
    return createPublicUrlFetcher({
      exposeFinalUrl: true,
      lookup: async () => [{ address: '93.184.216.34', family: 4 as const }],
      fetchImpl: async (input) => {
        const url = String(input)
        if (url === URL_) return new Response(null, { status: 301, headers: { location: finalUrl } })
        return page()
      },
    })
  }
  const verdicts = (byHost: Record<string, RobotsVerdict>) =>
    vi.fn(async (url: string) => byHost[new URL(url).host] ?? 'allowed')

  it('exposes the final URL on the response only when the fetcher opts in', async () => {
    const res = await redirectingFetcher('https://other.example/landing')(URL_)
    expect(res.url).toBe('https://other.example/landing')
    const plain = createPublicUrlFetcher({
      lookup: async () => [{ address: '93.184.216.34', family: 4 as const }],
      fetchImpl: async (input) => (String(input) === URL_ ? new Response(null, { status: 301, headers: { location: 'https://other.example/landing' } }) : page()),
    })
    expect((await plain(URL_)).url).toBe('')
  })

  it('records disallowed, keeping no text, when the redirect target host disallows', async () => {
    const robots = verdicts({ 'other.example': 'disallowed' })
    const r = await readCitedPage(URL_, { fetcher: redirectingFetcher('https://other.example/landing'), robots, robotsCache: new Map() })
    expect(r).toEqual({ outcome: 'disallowed' })
    expect(robots.mock.calls.map(([u]) => u)).toEqual([URL_, 'https://other.example/landing'])
  })

  it('defers when the redirect target host has an unreadable robots.txt', async () => {
    const robots = verdicts({ 'other.example': 'unreadable' })
    const r = await readCitedPage(URL_, { fetcher: redirectingFetcher('https://other.example/landing'), robots, robotsCache: new Map() })
    expect(r).toEqual({ outcome: 'error', deferred: true })
  })

  it('reads the page when the redirect target allows it', async () => {
    const robots = verdicts({})
    const r = await readCitedPage(URL_, { fetcher: redirectingFetcher('https://other.example/landing'), robots, robotsCache: new Map() })
    expect(r.outcome).toBe('read')
  })

  it('also checks a same-host redirect to a disallowed path', async () => {
    const robots = vi.fn(async (url: string) => (new URL(url).pathname === '/private' ? 'disallowed' : 'allowed') as RobotsVerdict)
    const r = await readCitedPage(URL_, { fetcher: redirectingFetcher('https://example.com/private'), robots, robotsCache: new Map() })
    expect(r).toEqual({ outcome: 'disallowed' })
  })

  it('uses whatever final URL the fetcher reports', async () => {
    const res = page()
    Object.defineProperty(res, 'url', { value: 'https://elsewhere.example/x' })
    const robots = verdicts({ 'elsewhere.example': 'disallowed' })
    const r = await readCitedPage(URL_, { fetcher: vi.fn(async () => res), robots, robotsCache: new Map() })
    expect(r).toEqual({ outcome: 'disallowed' })
  })
})
