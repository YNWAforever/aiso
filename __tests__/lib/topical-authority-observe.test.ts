import { describe, expect, it, vi } from 'vitest'
import { createPublicUrlFetcher } from '@/lib/security/public-url'
import { observeTopicalAuthority } from '@/lib/topical-authority-observe'
import { C19_ORIGIN, C19_URLS } from '../fixtures/c19-site'

function html(body: string) {
  return new Response(body, { headers: { 'Content-Type': 'text/html' } })
}

describe('observeTopicalAuthority', () => {
  it('samples only unique same-origin HTTP URLs and caps the sample at eight overall and three per prefix', async () => {
    const fetcher = vi.fn(async (_url: URL) => html('<h1>Example</h1>'))
    const invalid = [
      'https://other.example/one', 'http://example.com/another', 'https://example.com:8443/no',
      'ftp://example.com/over-ftp', 'blob:https://example.com/ab', 'https://name@example.com/private',
      `${C19_ORIGIN}/${'a'.repeat(2048)}`,
    ]
    const eligible = ['/alpha/one', '/alpha/two', '/alpha/three', '/alpha/four', '/beta/one', '/beta/two',
      '/beta/three', '/gamma/one', '/gamma/two', '/gamma/three', '/delta/one']
    const result = await observeTopicalAuthority([
      ...invalid, `${C19_ORIGIN}/alpha/one#jump`, `${C19_ORIGIN}/alpha/one?tracking=1`,
      `${C19_ORIGIN}/alpha/one/`, ...eligible.map(path => C19_ORIGIN + path),
    ], {
      baseUrl: C19_ORIGIN, fetcher, maxPages: 99, maxPerPrefix: 99,
      homepageHtml: '<a href="//other.example/one">External</a><a href="javascript:void(0)">Invalid</a>',
    })
    const urls = fetcher.mock.calls.map(([url]) => url)
    expect(result).toMatchObject({ complete: true, sampledPageCount: 8 })
    expect(urls.map(url => url.href)).toEqual([
      '/alpha/one', '/alpha/two', '/beta/one', '/beta/two', '/gamma/one', '/gamma/two', '/alpha/three', '/beta/three',
    ].map(path => C19_ORIGIN + path))
  })

  it('refuses redirects before requesting another URL', async () => {
    const requestImpl = vi.fn(async (_url: URL) => new Response(null, {
      status: 302, headers: { location: 'https://elsewhere.example/outside' },
    }))
    const lookup = vi.fn(async () => [{ address: '93.184.216.34', family: 4 as const }])
    const fetcher = createPublicUrlFetcher({ lookup, requestImpl })
    const result = await observeTopicalAuthority(C19_URLS, { baseUrl: C19_ORIGIN, fetcher })

    expect(result).toEqual({ complete: false, sampledPageCount: 0, observedClusters: [] })
    expect(requestImpl.mock.calls.map(([url]) => url.href)).toEqual(C19_URLS)
    expect(lookup.mock.calls).toEqual(C19_URLS.map(() => ['example.com', expect.any(AbortSignal)]))
  })

  it('skips hidden and external links, uses homepage targets, and measures visible words and distinct directed links', async () => {
    const pages = new Map([
      ['/solar', '<h1>Solar power</h1><p>Bright panels</p><a href="/solar/cells#info">Cells</a><a href="/solar/cells">Details</a><script>hidden words</script>'],
      ['/solar/cells', '<title>Solar cells | Brand</title><h1>Photovoltaics</h1><p>Silicon cells</p><template><a href="/solar">Fake link</a></template>'],
      ['/solar/inverters', '<title>Solar inverters | Brand</title><h1>Inverters</h1><a hidden href="/solar">Hidden</a><a href="https://other.example/solar">Remote</a>'],
    ])
    const fetcher = vi.fn(async (url: URL) => html(pages.get(url.pathname)!))
    const result = await observeTopicalAuthority(
      ['/solar/cells', '/solar/inverters'].map(path => C19_ORIGIN + path),
      { baseUrl: C19_ORIGIN, homepageHtml: '<a href="/solar">Pillar</a>', fetcher },
    )

    expect(result).toEqual({
      complete: true, sampledPageCount: 3,
      observedClusters: [{
        topic: 'solar', pillarPageUrl: C19_ORIGIN + '/solar', pillarPageWordCount: 6,
        clusterArticles: [{ url: C19_ORIGIN + '/solar/cells', title: 'Solar cells | Brand', wordCount: 3 }],
        interlinkCount: 1, completenessScore: 50,
      }],
    })
  })

  it('does not treat relative links resolved through an external base as internal', async () => {
    const fetcher = async (url: URL) => html(
      `<base href="https://other.example"><h1>Orchids</h1>${url.pathname.endsWith('/handbook') ? '<a href="tutorial">Read more</a>' : ''}`,
    )
    const result = await observeTopicalAuthority(C19_URLS.slice(0, 3), { baseUrl: C19_ORIGIN, fetcher })
    expect(result).toEqual({ complete: true, sampledPageCount: 3, observedClusters: [] })
  })

  it('times out individual pages and continues with the remaining sample', async () => {
    const fetcher = vi.fn(async (url: URL) => C19_URLS.slice(0, 3).includes(url.href)
      ? new Promise<Response>(() => {})
      : html('<h1>Example</h1>'))
    const result = await observeTopicalAuthority(C19_URLS, {
      baseUrl: C19_ORIGIN, fetcher, pageTimeoutMs: 10, totalTimeoutMs: 1_000,
    })
    expect(fetcher).toHaveBeenCalledTimes(6)
    expect(result).toMatchObject({ complete: true, sampledPageCount: 3 })
  })

  it('stops starting requests at the total observation deadline', async () => {
    const fetcher = vi.fn(async (_url: URL, _init: RequestInit) => new Promise<Response>(() => {}))
    const result = await observeTopicalAuthority(C19_URLS, {
      baseUrl: C19_ORIGIN, fetcher, totalTimeoutMs: 10,
    })
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(fetcher.mock.calls.every(([, init]) => init.signal?.aborted)).toBe(true)
    expect(result).toMatchObject({ complete: false, sampledPageCount: 0 })
  })
})
