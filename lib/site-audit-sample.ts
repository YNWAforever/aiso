export const MAX_SITE_SAMPLE_INPUTS_PER_SOURCE = 200
const MAX_URL_LENGTH = 2048
const pageTypes = ['homepage', 'product', 'service', 'category', 'article', 'company', 'support', 'other'] as const
type PageType = typeof pageTypes[number]
type Source = 'origin' | 'sitemap' | 'homepage_link'
type InventorySource = Exclude<Source, 'origin'>
type Rejection = 'invalid' | 'offOrigin' | 'query' | 'asset'
type InventoryStatus = {
  state: 'not_supplied' | 'invalid' | 'examined' | 'truncated'
  inspected: number
}

type SampleInput = {
  origin: string
  sitemapUrls?: unknown
  homepageLinks?: unknown
  maxPages?: number
}

type SamplePage = {
  url: string
  pageType: PageType
  sources: Source[]
}

type Candidate = SamplePage & { depth: number }

type SampleResult =
  | { state: 'invalid'; reason: 'invalid_origin' | 'invalid_page_limit' }
  | {
      state: 'planned'
      method: 'representative-url-path.v1'
      origin: string
      maxPages: number
      pages: SamplePage[]
      inventory: {
        sitemap: InventoryStatus
        homepageLinks: InventoryStatus
        rejected: Record<Rejection, number>
        duplicateReferences: number
        uniqueEligible: number
        omitted: number
        eligibleByType: Record<PageType, number>
      }
    }

const localePrefixes = new Set(['en', 'en-hk', 'zh-hk', 'zh-hant'])
const pathSections: ReadonlyMap<string, PageType> = new Map([
  ['products', 'product'], ['product', 'product'],
  ['services', 'service'], ['service', 'service'],
  ['categories', 'category'], ['category', 'category'], ['collections', 'category'], ['collection', 'category'],
  ['articles', 'article'], ['blog', 'article'], ['news', 'article'], ['resources', 'article'], ['guides', 'article'],
  ['about', 'company'], ['about-us', 'company'], ['contact', 'company'], ['contact-us', 'company'], ['locations', 'company'],
  ['support', 'support'], ['help', 'support'], ['help-center', 'support'], ['faq', 'support'],
  ['legal', 'support'], ['privacy', 'support'], ['privacy-policy', 'support'], ['terms', 'support'],
  ['terms-of-service', 'support'], ['returns', 'support'], ['shipping', 'support'],
])
const nonPageExtension = /\.(?:css|js|mjs|json|xml|rss|txt|pdf|zip|gz|svg|ico|png|jpe?g|gif|webp|avif|woff2?|mp3|mp4|webm)$/i
const invalidEscape = /%(?![\da-f]{2})/i

function hasAsciiControl(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code < 32 || code === 127) return true
  }
  return false
}

function parseOrigin(value: string): URL | null {
  if (typeof value !== 'string' || value.length > MAX_URL_LENGTH || hasAsciiControl(value)) return null
  const trimmed = value.trim()
  if (!/^https?:\/\/[^/?#@\\\s]+\/?$/i.test(trimmed)) return null
  try {
    const url = new URL(trimmed)
    return url.href.length <= MAX_URL_LENGTH ? url : null
  } catch {
    return null
  }
}

function readReference(value: unknown, base: URL, source: InventorySource | 'suggestion'): { url: URL } | { reason: Rejection } {
  if (typeof value !== 'string' || value.length > MAX_URL_LENGTH || hasAsciiControl(value)) return { reason: 'invalid' }
  const reference = value.trim().split('#', 1)[0]
  if (!reference || /[\\\s]/.test(reference) || invalidEscape.test(reference)) return { reason: 'invalid' }

  const absolute = /^[a-z][a-z\d+.-]*:/i.test(reference)
  if (absolute) {
    const authority = /^https?:\/\/([^/?#]+)/i.exec(reference)?.[1]
    if (!authority || authority.includes('@')) return { reason: 'invalid' }
  } else if (source !== 'homepage_link' || reference.startsWith('//')) {
    return { reason: 'invalid' }
  }

  try {
    const url = new URL(reference, base)
    if (url.origin !== base.origin) return { reason: 'offOrigin' }
    if (reference.includes('?')) return { reason: 'query' }
    if (url.href.length > MAX_URL_LENGTH) return { reason: 'invalid' }
    if (nonPageExtension.test(url.pathname)) return { reason: 'asset' }
    return { url }
  } catch {
    return { reason: 'invalid' }
  }
}

export function normalizeReviewOrigin(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const base = parseOrigin(value)
  if (!base || /%|:\/?$/.test(value.trim()) || base.hostname.split('.').includes('')) return null
  return base.origin
}

export function normalizeSuggestedPage(origin: string, input: string): string | null {
  const site = normalizeReviewOrigin(origin)
  if (!site || input.length > MAX_URL_LENGTH) return null
  const authority = /^https?:\/\/[^/?#]+/i.exec(input.trim())?.[0]
  if (normalizeReviewOrigin(authority) !== site) return null
  if (/%(?:3f|23|5c)/i.test(input)) return null
  const result = readReference(input, new URL(site), 'suggestion')
  if ('reason' in result) return null
  try {
    let path = result.url.pathname
    for (let pass = 0; pass < 3; pass++) {
      try {
        const decoded = decodeURIComponent(path)
        if (decoded === path) break
        path = decoded
      } catch {
        break
      }
    }
    if (/[?#\\]/.test(path)) return null
    if (nonPageExtension.test(path) || /\.(?:csv|docx?|xlsx?|pptx?|rar|7z)$/i.test(path)) return null
    return result.url.href
  } catch {
    return null
  }
}

function classify(path: string[]): PageType {
  const first = path[0]?.toLowerCase()
  const position = first && localePrefixes.has(first) ? 1 : 0
  const type = pathSections.get(path[position]?.toLowerCase() ?? '') ?? 'other'
  if ((type === 'product' || type === 'service' || type === 'article') && path.length === position + 1) return 'category'
  return type
}

function isBetter(candidate: Candidate, current: Candidate): boolean {
  if (candidate.sources.length !== current.sources.length) return candidate.sources.length > current.sources.length
  if (candidate.depth !== current.depth) return candidate.depth < current.depth
  return candidate.url < current.url
}

export function planSiteSample(input: SampleInput): SampleResult {
  const base = parseOrigin(input.origin)
  if (!base) return { state: 'invalid', reason: 'invalid_origin' }
  const maxPages = input.maxPages === undefined ? pageTypes.length : input.maxPages
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > pageTypes.length) {
    return { state: 'invalid', reason: 'invalid_page_limit' }
  }

  const candidates = new Map<string, Candidate>([
    [base.href, { url: base.href, pageType: 'homepage', sources: ['origin'], depth: 0 }],
  ])
  const rejected: Record<Rejection, number> = { invalid: 0, offOrigin: 0, query: 0, asset: 0 }
  let duplicateReferences = 0

  function inspect(list: unknown, source: InventorySource, site: URL): InventoryStatus {
    if (list === undefined) return { state: 'not_supplied', inspected: 0 }
    if (!Array.isArray(list)) return { state: 'invalid', inspected: 0 }
    const inspected = Math.min(list.length, MAX_SITE_SAMPLE_INPUTS_PER_SOURCE)
    for (let index = 0; index < inspected; index++) {
      const result = readReference(list[index], site, source)
      if ('reason' in result) {
        rejected[result.reason]++
        continue
      }
      const { url } = result
      const existing = candidates.get(url.href)
      if (existing) {
        duplicateReferences++
        if (!existing.sources.includes(source)) existing.sources.push(source)
      } else {
        const path = url.pathname.split('/').filter(Boolean)
        candidates.set(url.href, { url: url.href, pageType: classify(path), sources: [source], depth: path.length })
      }
    }
    return { state: inspected < list.length ? 'truncated' : 'examined', inspected }
  }

  const sitemap = inspect(input.sitemapUrls, 'sitemap', base)
  const homepageLinks = inspect(input.homepageLinks, 'homepage_link', base)
  const eligibleByType = Object.fromEntries(pageTypes.map(type => [type, 0])) as Record<PageType, number>
  const best = new Map<PageType, Candidate>()
  for (const candidate of candidates.values()) {
    eligibleByType[candidate.pageType]++
    const current = best.get(candidate.pageType)
    if (!current || isBetter(candidate, current)) best.set(candidate.pageType, candidate)
  }
  const pages: SamplePage[] = []
  for (const pageType of pageTypes) {
    const page = best.get(pageType)
    if (page) pages.push({ url: page.url, pageType, sources: page.sources })
    if (pages.length === maxPages) break
  }
  return {
    state: 'planned', method: 'representative-url-path.v1', origin: base.origin, maxPages, pages,
    inventory: {
      sitemap, homepageLinks, rejected, duplicateReferences, uniqueEligible: candidates.size,
      omitted: candidates.size - pages.length, eligibleByType,
    },
  }
}
