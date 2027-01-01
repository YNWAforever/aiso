import { afterEach, describe, expect, it, vi } from 'vitest'
import { SiteSamplePreview } from '@/components/operating/SiteSamplePreview'
import { renderWithIntl } from '../helpers/intl'
import catalog from '../fixtures/site-audit-sample.json'

afterEach(() => vi.unstubAllGlobals())

describe.each(['en', 'zh-HK'] as const)('owner site sample preview in %s', locale => {
  const english = locale === 'en'

  it('selects eight of thirteen and reports the provenance and exclusions without fetching', () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const html = renderWithIntl(<SiteSamplePreview {...catalog} />, locale)
    expect(html.match(/<li\b/g)).toHaveLength(8)
    expect(html).toContain(english
      ? '8 selected for review from 13 eligible URLs; 5 omitted.'
      : '從 13 個合資格網址中已選取作檢視 8 個；未選取 5 個。')
    expect(html).toContain(english ? 'No pages fetched' : '未有抓取任何頁面')
    expect(html).toContain(english ? 'sitemap · homepage link' : 'sitemap · 首頁連結')
    expect(html).toContain(english ? '12 entries examined' : '已檢查 12 項')
    expect(html).toContain(english ? '9 entries examined' : '已檢查 9 項')
    expect(html).toContain(english ? '2 malformed, 1 off-origin, 1 query-bearing, 1 asset' : '2 個格式錯誤、1 個非同源、1 個含查詢字串、1 個非頁面檔案')
    expect(html).toContain(english ? 'Duplicate references merged: 3.' : '已合併重複引用：3 個。')
    expect(html).toContain(english ? 'Excluded: 5' : '已排除 5 個')
    expect(html).toContain('print:hidden')
    expect(html).not.toMatch(/<a\b|href=|src=|other\.example|preview=|brochure\.PDF|mailto:/i)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('discloses truncation and refuses references beyond both 200-entry limits', () => {
    const origin = 'https://catalog.example'
    const sitemapUrls = [...Array(200).fill(`${origin}/products/one`), `${origin}/contact`]
    const homepageLinks = [...Array(200).fill('/about'), '/secret-extra']
    const html = renderWithIntl(<SiteSamplePreview origin={origin} sitemapUrls={sitemapUrls} homepageLinks={homepageLinks} />, locale)
    expect(html.match(/<li\b/g)).toHaveLength(2)
    expect(html.split(english ? 'Truncated — first 200 entries only' : '已截取 — 僅檢查首 200 項')).toHaveLength(3)
    expect(html).not.toMatch(/contact|secret-extra/)
  })

  it('does not replace absent hints with guessed pages or collectors', () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const absent = renderWithIntl(<SiteSamplePreview />, locale)
    expect(absent).toContain(english ? 'no usable site sampling inputs' : '沒有可用的網站抽樣資料')
    expect(absent).not.toContain('<li')
    const originOnly = renderWithIntl(<SiteSamplePreview origin="https://catalog.example" />, locale)
    expect(originOnly).toBe(absent)
    const oneSource = renderWithIntl(<SiteSamplePreview origin="https://catalog.example" sitemapUrls={['https://catalog.example/contact']} />, locale)
    expect(oneSource).toContain(english ? 'Not supplied' : '未提供')
    expect(oneSource.match(/<li\b/g)).toHaveLength(1)
    expect(oneSource).toContain(english ? '1 selected for review from 1 eligible' : '從 1 個合資格網址中已選取作檢視 1 個')
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    { sitemapUrls: [], homepageLinks: [] },
    { sitemapUrls: null, homepageLinks: 'wrong shape' },
    { sitemapUrls: ['https://away.example/page', 'https://catalog.example/app.js'], homepageLinks: ['#fragment', '/one?search=1'] },
  ])('offers a correction instead of the seeded homepage for %j', inputs => {
    const html = renderWithIntl(<SiteSamplePreview origin={catalog.origin} {...inputs} onSelect={vi.fn()} />, locale)
    expect(html).not.toMatch(/type="radio"|<li\b|away\.example|search=1|app\.js/)
    expect(html).toContain(english ? '0 selected for review from 0 eligible URLs; 0 omitted.' : '從 0 個合資格網址中已選取作檢視 0 個；未選取 0 個。')
    expect(html).toContain(english ? 'Add a page URL' : '請加入頁面網址')
  })

  it.each([
    { sitemapUrls: ['https://catalog.example/#top'] },
    { homepageLinks: ['/#top'] },
  ])('shows a real homepage only once without counting the seed as a duplicate: %j', inputs => {
    const html = renderWithIntl(<SiteSamplePreview origin={catalog.origin} {...inputs} onSelect={vi.fn()} />, locale)
    expect(html.match(/type="radio"/g)).toHaveLength(1)
    expect(html).toContain('https://catalog.example/')
    expect(html).not.toMatch(/#top|site origin|網站來源/)
    expect(html).toContain(english ? 'Duplicate references merged: 0.' : '已合併重複引用：0 個。')
  })

  it('keeps both supplied sources and never replaces the seed with a second page of one type', () => {
    const html = renderWithIntl(<SiteSamplePreview origin={catalog.origin}
      sitemapUrls={['https://catalog.example/products/two', 'https://catalog.example/products/one#top']}
      homepageLinks={['/products/two#bottom']} onSelect={vi.fn()} />, locale)
    expect(html.match(/type="radio"/g)).toHaveLength(1)
    expect(html).toContain(english ? '1 selected for review from 2 eligible URLs; 1 omitted.' : '從 2 個合資格網址中已選取作檢視 1 個；未選取 1 個。')
    expect(html).toContain('https://catalog.example/products/two')
    expect(html).not.toMatch(/products\/one|#bottom|#top|href=/)
    expect(html).toContain(english ? 'sitemap · homepage link' : 'sitemap · 首頁連結')
  })
})
