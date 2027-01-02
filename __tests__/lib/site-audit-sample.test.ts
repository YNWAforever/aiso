import { describe, expect, it } from 'vitest'
import { MAX_SITE_SAMPLE_INPUTS_PER_SOURCE, planSiteSample } from '@/lib/site-audit-sample'
import catalog from '../fixtures/site-audit-sample.json'

const origin = 'https://catalog.example'

function planned(input: Parameters<typeof planSiteSample>[0]) {
  const result = planSiteSample(input)
  if (result.state !== 'planned') throw new Error(`Expected a sample plan, got ${result.reason}`)
  return result
}

describe('offline representative site sample', () => {
  it('samples a fabricated catalogue across page types using the supplied inventories', () => {
    const before = JSON.stringify(catalog)
    const plan = planned(catalog)
    expect(plan).toMatchObject({ method: 'representative-url-path.v1', origin, maxPages: 8 })
    expect(plan.pages).toEqual([
      { url: `${origin}/`, pageType: 'homepage', sources: ['origin', 'sitemap', 'homepage_link'] },
      { url: `${origin}/products/seasonal/aurora`, pageType: 'product', sources: ['sitemap', 'homepage_link'] },
      { url: `${origin}/zh-HK/services/install`, pageType: 'service', sources: ['sitemap', 'homepage_link'] },
      { url: `${origin}/products`, pageType: 'category', sources: ['homepage_link'] },
      { url: `${origin}/resources/seasonal-guide`, pageType: 'article', sources: ['sitemap'] },
      { url: `${origin}/about`, pageType: 'company', sources: ['homepage_link'] },
      { url: `${origin}/help`, pageType: 'support', sources: ['homepage_link'] },
      { url: `${origin}/special-offer`, pageType: 'other', sources: ['sitemap'] },
    ])
    expect(plan.inventory).toMatchObject({
      sitemap: { state: 'examined', inspected: 12 },
      homepageLinks: { state: 'examined', inspected: 9 },
      rejected: { invalid: 2, offOrigin: 1, query: 1, asset: 1 },
      duplicateReferences: 4,
      uniqueEligible: 13,
      omitted: 5,
      eligibleByType: { homepage: 1, product: 2, service: 1, category: 2, article: 1, company: 3, support: 2, other: 1 },
    })
    expect(JSON.stringify(catalog)).toBe(before)
  })

  it('produces the same plan when both complete input lists are reordered', () => {
    expect(planSiteSample({
      ...catalog,
      sitemapUrls: [...catalog.sitemapUrls].reverse(),
      homepageLinks: [...catalog.homepageLinks].reverse(),
    })).toEqual(planSiteSample(catalog))
  })

  it('counts all eligible URLs even when a smaller budget excludes page types', () => {
    const plan = planned({ ...catalog, maxPages: 2 })
    expect(plan.pages.map(page => page.pageType)).toEqual(['homepage', 'product'])
    expect(plan.inventory).toMatchObject({ uniqueEligible: 13, omitted: 11, eligibleByType: { support: 2 } })
  })

  it('keeps a seeded homepage only and distinguishes missing, invalid and empty lists', () => {
    let plan = planned({ origin })
    expect(plan.pages).toEqual([{ url: `${origin}/`, pageType: 'homepage', sources: ['origin'] }])
    expect(plan.inventory).toMatchObject({
      sitemap: { state: 'not_supplied', inspected: 0 },
      homepageLinks: { state: 'not_supplied', inspected: 0 },
      uniqueEligible: 1, omitted: 0,
    })
    plan = planned({ origin, sitemapUrls: 'https://catalog.example/contact', homepageLinks: [] })
    expect(plan.inventory).toMatchObject({
      sitemap: { state: 'invalid', inspected: 0 },
      homepageLinks: { state: 'examined', inspected: 0 },
    })
  })

  it('selects shallow, then lexically first paths when discovery provenance ties', () => {
    const plan = planned({ origin, homepageLinks: [
      '/products/alpha/deep', '/products/Zulu', '/products/alpha', '/products/longer-name',
    ] })
    expect(plan.pages[1]?.url).toBe(`${origin}/products/Zulu`)
  })

  it('deduplicates only the normalized URL and not slash, case or encoded-path aliases', () => {
    const plan = planned({ origin, homepageLinks: [
      '/products/item#first', 'https://CATALOG.example:443/products/item#second', '/products/item/',
      '/products/Item', '/products/%69tem', '/products/group/../item',
    ] })
    expect(plan.inventory).toMatchObject({ duplicateReferences: 2, uniqueEligible: 5, eligibleByType: { product: 4 } })
    expect(plan.pages[1]?.url).toBe(`${origin}/products/%69tem`)
  })

  it('does not treat a locale root or an incidental keyword as proof of a page type', () => {
    const plan = planned({ origin, homepageLinks: ['/zh-HK/', '/support/privacy#versions', '/editorial/service-story'] })
    expect(plan.pages.map(page => page.pageType)).toEqual(['homepage', 'support', 'other'])
    expect(plan.inventory.eligibleByType).toMatchObject({ homepage: 1, support: 1, other: 2, service: 0 })
  })

  it('rejects credentialed, malformed, asset, query and off-origin hints without returning them', () => {
    const plan = planned({
      origin,
      sitemapUrls: ['/blog/relative-sitemap-entry', 'https://catalog.example/public/report.json'],
      homepageLinks: [
        'https://fabricated-user@catalog.example/products/private',
        'https://@catalog.example/products/empty-userinfo',
        'https://catalog.example/products/list?',
        '/products/list?token=fabricated-query-secret',
        'http://catalog.example/products/wrong-scheme',
        'https://catalog.example:8443/products/wrong-port',
        '/wp-content/image.svg',
        'https://catalog.example\\wrong-path',
        'javascript:throw%20new%20Error()',
        '//catalog.example/company/ambiguous-origin',
        'https:///catalog.example/company/repaired',
        'https://catalog.example/with\ncontrol',
        'x'.repeat(2050),
        null,
        '#anchor-only',
      ],
    })
    expect(plan.pages).toEqual([{ url: `${origin}/`, pageType: 'homepage', sources: ['origin'] }])
    expect(plan.inventory.rejected).toEqual({ invalid: 11, offOrigin: 2, query: 2, asset: 2 })
    const text = JSON.stringify(plan)
    expect(text).not.toContain('fabricated-user')
    expect(text).not.toContain('fabricated-query-secret')
    expect(text).not.toContain('wrong-port')
  })

  it('caps each list independently and never reads the suffix outside the cap', () => {
    const sitemapUrls = Array.from({ length: MAX_SITE_SAMPLE_INPUTS_PER_SOURCE }, (_, index) =>
      `${origin}/products/product-${index}`)
    const homepageLinks = Array.from({ length: MAX_SITE_SAMPLE_INPUTS_PER_SOURCE }, (_, index) =>
      `/blog/article-${index}`)
    for (const list of [sitemapUrls, homepageLinks]) {
      Object.defineProperty(list, MAX_SITE_SAMPLE_INPUTS_PER_SOURCE, { get: () => { throw new Error('Read past input cap') } })
    }
    const plan = planned({ origin, sitemapUrls, homepageLinks })
    expect(plan.inventory).toMatchObject({
      sitemap: { state: 'truncated', inspected: MAX_SITE_SAMPLE_INPUTS_PER_SOURCE },
      homepageLinks: { state: 'truncated', inspected: MAX_SITE_SAMPLE_INPUTS_PER_SOURCE },
      uniqueEligible: 2 * MAX_SITE_SAMPLE_INPUTS_PER_SOURCE + 1,
    })
    expect(plan.pages.map(page => page.pageType)).toEqual(['homepage', 'product', 'article'])
  })

  it('rejects raw control characters, broken escapes and oversized serialized URLs before sampling', () => {
    const plan = planned({ origin, homepageLinks: [
      '/products/fabricated\u0000', '/products/fabricated%4', `/products/${'魚'.repeat(250)}`, '/products/fish%20oil',
    ] })
    expect(plan.inventory.rejected.invalid).toBe(3)
    expect(plan.pages[1]?.url).toBe(`${origin}/products/fish%20oil`)
  })

  it.each([
    'catalog.example', 'https:///catalog.example', 'https://catalog.example/shop',
    'https://catalog.example/accidental/..', 'https://catalog.example/?',
    'https://catalog.example/#anchor', 'https://@catalog.example',
    'https://catalog.example\\w', 'https://catalog.example\u0000', 'ftp://catalog.example',
  ])('refuses an invalid origin without inspecting supplied pages: %s', invalidOrigin => {
    const input = {
      origin: invalidOrigin,
      get sitemapUrls() { throw new Error('Read candidates for invalid site') },
    }
    expect(planSiteSample(input)).toEqual({ state: 'invalid', reason: 'invalid_origin' })
  })

  it.each([0, 9, -1, 1.5, Number.NaN])('refuses an invalid page budget: %s', maxPages => {
    expect(planSiteSample({ origin, maxPages })).toEqual({ state: 'invalid', reason: 'invalid_page_limit' })
  })
})
