import { describe, it, expect, vi, beforeEach } from 'vitest'
import { checkTopicalAuthority } from '@/lib/checks/topicalAuthority'
import { callOpenRouter } from '@/lib/openrouter'
import { planSiteSample } from '@/lib/site-audit-sample'
import { topicalAuthorityState } from '@/lib/topical-authority-evidence'
import { C19_ORIGIN, C19_URLS, C19_HOMEPAGE, C19_MODEL_CLUSTERS, c19Page } from '../fixtures/c19-site'

// Previously unmocked, so this file made a real OpenRouter call on every run —
// slow, flaky, and billable.
vi.mock('@/lib/openrouter', () => ({ callOpenRouter: vi.fn() }))

const openRouter = vi.mocked(callOpenRouter)
const URLS = [
  'https://example.com/seo/guide',
  'https://example.com/seo/tools',
  'https://example.com/about',
]

beforeEach(() => {
  openRouter.mockReset()
  openRouter.mockResolvedValue('[]')
})

describe('checkTopicalAuthority', () => {
  it('does not turn a linked single-segment URL into an orphan claim while preserving the current subscore', async () => {
    const sample = planSiteSample({
      origin: 'https://catalog.example',
      sitemapUrls: [
        'https://catalog.example/products/red',
        'https://catalog.example/products/blue',
        'https://catalog.example/contact',
      ],
      homepageLinks: ['/contact'],
    })
    expect(sample.state).toBe('planned')
    if (sample.state !== 'planned') throw new Error('expected sample')
    expect(sample.pages.find(page => page.url === 'https://catalog.example/contact')?.sources)
      .toEqual(['sitemap', 'homepage_link'])
    expect(sample.inventory).toMatchObject({ uniqueEligible: 4, omitted: 1 })

    const baseline = await checkTopicalAuthority([
      'https://catalog.example/products/red',
      'https://catalog.example/products/blue',
    ], 'client-123', 'technology')
    const result = await checkTopicalAuthority([
      'https://catalog.example/products/red',
      'https://catalog.example/products/blue',
      'https://catalog.example/contact',
    ], 'client-123', 'technology')

    expect(result.diagnostic).toEqual({ collection: 'partial', reason: 'inferred-only' })
    expect(baseline.geoDetails?.topicalCoverageScore).toBe(20)
    expect(baseline.status).toBe(result.status)
    expect(result.geoDetails?.topicalCoverageScore).toBe(18)
    expect(result.geoDetails).not.toHaveProperty('hasOrphanPages')
    expect(topicalAuthorityState(result)).toBe('inferred')
  })

  it('records zero inferred clusters without an unsupported orphan count', async () => {
    const result = await checkTopicalAuthority(URLS, 'client-123', 'technology')
    expect(result.geoDetails).toMatchObject({ topicalCoverageScore: 18, totalClusters: 0 })
    expect(result.geoDetails).not.toHaveProperty('hasOrphanPages')
    expect(topicalAuthorityState(result)).toBe('inferred')
  })

  it('returns warn for an empty sitemap', async () => {
    const r = await checkTopicalAuthority([], 'client-123', 'technology')

    expect(r.status).toBe('warn')
    expect(r.message).toBe('topical_authority_no_sitemap')
    expect(topicalAuthorityState(r)).toBe('unavailable')
    expect(openRouter).not.toHaveBeenCalled()
  })

  it('returns a detectedClusters array for a usable sitemap', async () => {
    const r = await checkTopicalAuthority(URLS, 'client-123', 'technology')

    expect(r.geoDetails).toHaveProperty('detectedClusters')
    expect(Array.isArray(r.geoDetails?.detectedClusters)).toBe(true)
  })

  it.each([
    ['a bare string', 'https://example.com/x'],
    ['undefined', undefined],
    ['an object', {}],
  ])('degrades rather than throwing when handed %s', async (_label, input) => {
    // The regression: the route cast the request body straight to string[], so
    // a bare string reached .filter() here and threw a TypeError, which the
    // route reported as its own 'check_error' — a message a check must never
    // produce.
    const r = await checkTopicalAuthority(input, 'client-123', 'technology')

    expect(r.status).toBe('warn')
    expect(r.message).toBe('topical_authority_no_sitemap')
  })

  it('does not spend an LLM call on unusable input', async () => {
    // The call used to happen before the throw, so malformed input still cost
    // money on a route anonymous callers can reach.
    await checkTopicalAuthority('https://example.com/x', 'client-123', 'technology')

    expect(openRouter).not.toHaveBeenCalled()
  })

  it('marks the URL groups as untrusted data in the prompt', async () => {
    await checkTopicalAuthority(URLS, 'client-123', 'technology')

    const messages = openRouter.mock.calls[0][0].messages
    expect(messages[0].role).toBe('system')
    expect(messages[0].content).toMatch(/untrusted/i)
  })

  it('bounds the LLM call with a timeout', async () => {
    await checkTopicalAuthority(URLS, 'client-123', 'technology')

    expect(openRouter.mock.calls[0][0].signal).toBeInstanceOf(AbortSignal)
  })

  it('coerces and truncates a hostile model response instead of storing it raw', async () => {
    // Whatever comes back is persisted into scans.results JSONB and rendered.
    openRouter.mockResolvedValue(JSON.stringify([
      {
        topic: '<img src=x onerror=alert(1)>'.padEnd(500, '!'),
        pillarPageUrl: 42,
        pillarPageWordCount: 'not-a-number',
        clusterArticles: 'not-an-array',
        interlinkCount: null,
        completenessScore: 70,
        unexpectedKey: 'dropped',
      },
      ...Array.from({ length: 9 }, () => ({ topic: 'filler' })),
    ]))

    const r = await checkTopicalAuthority(URLS, 'client-123', 'technology')
    const clusters = r.geoDetails!.detectedClusters

    expect(clusters).toHaveLength(5)
    const [first] = clusters
    expect(first.topic.length).toBeLessThanOrEqual(300)
    expect(first).not.toHaveProperty('unexpectedKey')
    expect(first.pillarPageUrl).toBe('')
    expect(first.pillarPageWordCount).toBe(0)
    expect(first.clusterArticles).toEqual([])
    expect(first.interlinkCount).toBe(0)
    expect(first.completenessScore).toBe(70)
  })

  it('keeps at most three articles per cluster', async () => {
    // Enforced here rather than trusted to the prompt: the article lists are
    // what overflowed the reply, and a limit only the prompt states is a hint.
    const articles = Array.from({ length: 10 }, (_, k) => ({ url: `https://example.com/seo/${k}`, title: `T${k}` }))
    openRouter.mockResolvedValue(JSON.stringify({ clusters: [{ topic: 'seo', clusterArticles: articles, completenessScore: 60 }] }))

    const r = await checkTopicalAuthority(URLS, 'client-123', 'technology')

    expect(r.geoDetails!.detectedClusters[0].clusterArticles).toHaveLength(3)
  })

  it('leaves the reply room to finish', async () => {
    // Regression: at 600 tokens the first live run was cut off mid-JSON
    // (finishReason 'length', completionTokens 600), the parse failed, and the
    // check reported 0 clusters for a site with a full sitemap. Five clusters of
    // three articles come to roughly 800 tokens.
    await checkTopicalAuthority(URLS, 'client-123', 'technology')

    expect(openRouter.mock.calls[0][0].maxTokens).toBeGreaterThanOrEqual(1500)
  })

  it('survives a model response that is not JSON at all', async () => {
    openRouter.mockResolvedValue('I cannot help with that.')

    const r = await checkTopicalAuthority(URLS, 'client-123', 'technology')

    expect(r.geoDetails?.detectedClusters).toEqual([])
  })
})

describe('checkTopicalAuthority — URLs that reveal no structure', () => {
  // Only URLs with at least two path segments are grouped. A flat site
  // (/post-slug) or a sitemap index (/sitemap-1.xml) left the model with
  // `URL groups: {}` and the industry keywords — free to invent clusters, each
  // worth 15 points.
  it('does not ask the model to cluster nothing', async () => {
    const flat = ['https://example.com/one', 'https://example.com/two', 'https://example.com/sitemap-posts.xml']
    const r = await checkTopicalAuthority(flat, 'client-123', 'technology')

    expect(openRouter).not.toHaveBeenCalled()
    expect(r.message).toBe('topical_authority_unstructured')
    expect(r.diagnostic).toEqual({ collection: 'unsupported', reason: 'no-input' })
    expect(r.geoDetails).not.toHaveProperty('hasOrphanPages')
    expect(topicalAuthorityState(r)).toBe('unavailable')
  })
})

describe('checkTopicalAuthority — provider failure', () => {
  // Clusters come only from the model. When it fails, "0 clusters detected" was
  // shown to the customer as a real finding and scored 0/7 — our outage
  // presented as their content gap.
  it.each([
    ['a thrown call', () => openRouter.mockRejectedValue(new Error('provider down'))],
    ['a reply that is not JSON', () => openRouter.mockResolvedValue('I cannot help with that.')],
  ])('reports %s as unavailable rather than as a finding', async (_label, arrange) => {
    arrange()
    const r = await checkTopicalAuthority(URLS, 'client-123', 'technology')

    expect(r.message).toBe('topical_authority_unavailable')
    expect(r.diagnostic).toEqual({ collection: 'failed', reason: 'provider-fallback' })
    expect(r.details ?? '').not.toMatch(/clusters detected/)
    expect(r.geoDetails).not.toHaveProperty('hasOrphanPages')
    expect(topicalAuthorityState(r)).toBe('unavailable')
  })
})

describe('topicalAuthorityState', () => {
  it.each([
    ['observed', { message: 'topical_authority_pass', diagnostic: { collection: 'complete' } }],
    ['inferred', { message: 'topical_authority_fail', diagnostic: { collection: 'partial', reason: 'inferred-only' } }],
    ['inferred', { message: 'topical_authority_warn', diagnostic: { collection: 'complete', reason: 'inferred-only' } }],
    ['unavailable', { message: 'topical_authority_unavailable', diagnostic: { collection: 'failed', reason: 'provider-fallback' } }],
    ['unavailable', { message: 'topical_authority_pass', diagnostic: { collection: 'complete', reason: 'provider-fallback' } }],
    ['unavailable', { message: 'topical_authority_pass', diagnostic: { reason: 'inferred-only' } }],
    ['legacy', { message: 'topical_authority_pass' }],
    ['legacy', null],
  ] as const)('separates %s evidence', (state, value) => {
    expect(topicalAuthorityState(value)).toBe(state)
  })
})

describe('checkTopicalAuthority sampled pages', () => {
  it.each([
    [3, 'pass', 60],
    [1, 'warn', 30],
    [0, 'fail', 0],
  ] as const)('reports %i observed clusters as %s', async (linkedTopics, status, score) => {
    const result = await checkTopicalAuthority(C19_URLS, '', 'technology', {
      baseUrl: C19_ORIGIN,
      homepageHtml: C19_HOMEPAGE,
      fetcher: async url => c19Page(url, linkedTopics),
    })

    expect(result).toMatchObject({
      status, diagnostic: { collection: 'complete' },
      details: `${linkedTopics} link-supported clusters across 6 sampled pages`,
      geoDetails: { totalClusters: linkedTopics, topicalCoverageScore: score },
    })
    expect(topicalAuthorityState(result)).toBe('observed')
    expect(openRouter).not.toHaveBeenCalled()
  })

  it.each(['403', 'timeout'] as const)('preserves the inferred-only fallback when every sampled page returns %s', async mode => {
    openRouter.mockResolvedValue(C19_MODEL_CLUSTERS)
    const result = await checkTopicalAuthority(C19_URLS, '', 'technology', {
      baseUrl: C19_ORIGIN,
      fetcher: async () => {
        if (mode === 'timeout') throw new DOMException('Timed out', 'TimeoutError')
        return new Response(null, { status: 403 })
      },
    })

    expect(result).toMatchObject({ status: 'pass', diagnostic: { collection: 'partial', reason: 'inferred-only' } })
    expect(topicalAuthorityState(result)).toBe('inferred')
    expect(openRouter).toHaveBeenCalledOnce()
  })

  it('reports unavailable when both observation and URL inference fail', async () => {
    openRouter.mockRejectedValue(new Error('provider unavailable'))
    const result = await checkTopicalAuthority(C19_URLS, '', 'technology', {
      baseUrl: C19_ORIGIN, fetcher: async () => new Response(null, { status: 403 }),
    })

    expect(result).toMatchObject({
      message: 'topical_authority_unavailable', diagnostic: { collection: 'failed', reason: 'provider-fallback' },
    })
    expect(topicalAuthorityState(result)).toBe('unavailable')
  })

  it('falls back when only two linked pages return usable HTML', async () => {
    const result = await checkTopicalAuthority(C19_URLS, '', 'technology', {
      baseUrl: C19_ORIGIN,
      fetcher: async url => url.pathname.startsWith('/orchids')
        ? c19Page(url)
        : new Response('{"error":"unavailable"}', { headers: { 'Content-Type': 'application/json' } }),
    })
    expect(result.diagnostic).toEqual({ collection: 'partial', reason: 'inferred-only' })
    expect(topicalAuthorityState(result)).toBe('inferred')
  })

  it('ignores five model clusters when sampled pages have shared headings but no interlinks', async () => {
    openRouter.mockResolvedValue(C19_MODEL_CLUSTERS)
    const result = await checkTopicalAuthority(C19_URLS, '', 'technology', {
      baseUrl: C19_ORIGIN,
      homepageHtml: C19_HOMEPAGE,
      fetcher: async url => new Response((await c19Page(url).text()).replace(/<a[^>]*>.*?<\/a>/g, ''), {
        headers: { 'Content-Type': 'text/html' },
      }),
    })

    expect(result).toMatchObject({ status: 'fail', diagnostic: { collection: 'complete' }, geoDetails: { totalClusters: 0 } })
    expect(topicalAuthorityState(result)).toBe('observed')
    expect(openRouter).not.toHaveBeenCalled()
  })
})
