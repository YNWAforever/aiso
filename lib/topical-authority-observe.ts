import { parse, type DefaultTreeAdapterTypes } from 'parse5'
import { awaitWithAbort } from '@/lib/security/public-url'
import { MAX_SITEMAP_URL_LENGTH } from '@/lib/security/sitemap-urls'
import type { SitemapFetcher } from '@/lib/sitemap-fetch'
import type { TopicalAuthorityResult } from '@/lib/types'

const MAX_PAGES = 8
const MAX_PER_PREFIX = 3
const PAGE_TIMEOUT_MS = 4_000
const TOTAL_TIMEOUT_MS = 12_000
const MIN_PAGES = 3
const CONCURRENCY = 3
const MAX_HTML_LENGTH = 512 * 1024
const MAX_TITLE_LENGTH = 300
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
const stopWords = new Set(
  'a about all an and are as at be by can for from get guide guides has how in introduction is it learn more new of on or our overview page resources site the their this to use was we what when where which who why with you your 的 了 和 與 与 在 是 及 之 或 我們 你 你們 如何 什麼 什么 更多'.split(' '),
)
const invisibleTags = new Set(['script', 'style', 'template', 'noscript', 'svg'])

type Node = DefaultTreeAdapterTypes.Node
type Cluster = TopicalAuthorityResult['detectedClusters'][number]

type SampledPage = {
  url: string
  title: string
  topicTerms: Set<string>
  bodyTopics: Set<string>
  links: Set<string>
  wordCount: number
}

export type TopicalObservationOptions = {
  baseUrl: string
  homepageHtml?: string
  fetcher: SitemapFetcher
  maxPages?: number
  maxPerPrefix?: number
  pageTimeoutMs?: number
  totalTimeoutMs?: number
}

function bounded(value: number | undefined, maximum: number): number {
  return value !== undefined && Number.isFinite(value)
    ? Math.max(1, Math.min(Math.floor(value), maximum))
    : maximum
}

function sameOriginUrl(value: string, origin: string, base?: URL): URL | null {
  if (!value || value.length > MAX_SITEMAP_URL_LENGTH || !URL.canParse(value, base)) return null
  const url = new URL(value, base)
  if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol)
    || url.username || url.password || url.href.length > MAX_SITEMAP_URL_LENGTH) return null
  url.hash = ''
  return url
}

function attribute(node: DefaultTreeAdapterTypes.Element, name: string): string | undefined {
  return node.attrs.find(attr => attr.name === name)?.value
}

function* words(value: string) {
  for (const { segment, isWordLike } of segmenter.segment(value)) {
    if (isWordLike) yield segment
  }
}

function readPage(html: string, pageUrl: URL): SampledPage | null {
  if (html.length > MAX_HTML_LENGTH || !/<[a-z][a-z\d-]*[\s/>]/i.test(html)) return null

  const headings: string[] = []
  const title: string[] = []
  const body: string[] = []
  const hrefs: string[] = []
  let baseHref: string | undefined

  // Use an iterative walk so deeply nested markup cannot exhaust the stack.
  const stack: Array<{ node: Node; inBody?: boolean; heading?: boolean; title?: boolean }> = [{ node: parse(html) }]
  while (stack.length) {
    const frame = stack.pop()!
    const { node } = frame
    if ('value' in node && node.nodeName === '#text') {
      if (frame.inBody) body.push(node.value)
      if (frame.heading) headings.push(node.value)
      if (frame.title) title.push(node.value)
    }
    if (!('childNodes' in node)) continue
    if ('tagName' in node) {
      if (invisibleTags.has(node.tagName) || attribute(node, 'hidden') !== undefined
        || attribute(node, 'aria-hidden') === 'true') continue
      if (node.tagName === 'base' && baseHref === undefined) baseHref = attribute(node, 'href')
      if (node.tagName === 'a') {
        const href = attribute(node, 'href')?.trim()
        if (href && !href.startsWith('#')) hrefs.push(href)
      }
    }
    for (let index = node.childNodes.length - 1; index >= 0; index--) {
      stack.push({
        node: node.childNodes[index],
        inBody: frame.inBody || node.nodeName === 'body',
        heading: frame.heading || node.nodeName === 'h1',
        title: frame.title || node.nodeName === 'title',
      })
    }
  }

  const bodyText = body.join(' ').trim()
  const pageTitle = title.join(' ').trim().slice(0, MAX_TITLE_LENGTH)
  const heading = headings.join(' ').trim().slice(0, MAX_TITLE_LENGTH)
  if (!bodyText) return null

  // Site names often appear after a title separator. Heading terms are
  // eligible on their own, with body terms used to prefer corroborated topics.
  const titleTopic = pageTitle.split(/\s+(?:[|–—-]|::)\s+/, 1)[0]
  const topicTerms = new Set<string>()
  for (const word of words(`${heading} ${titleTopic}`.normalize('NFKC').toLowerCase())) {
    if (!stopWords.has(word) && /\p{L}/u.test(word)) topicTerms.add(word)
  }
  const bodyTopics = new Set<string>()
  let wordCount = 0
  for (const word of words(bodyText.normalize('NFKC').toLowerCase())) {
    wordCount++
    if (topicTerms.has(word)) bodyTopics.add(word)
  }

  const base = baseHref !== undefined && URL.canParse(baseHref, pageUrl) ? new URL(baseHref, pageUrl) : pageUrl
  const links = new Set<string>()
  for (const href of hrefs) {
    const link = sameOriginUrl(href, pageUrl.origin, base)
    if (link && link.href !== pageUrl.href) links.add(link.href)
  }
  return { url: pageUrl.href, title: pageTitle || heading, topicTerms, bodyTopics, links, wordCount }
}

function selectPages(sitemapUrls: readonly string[], homepage: SampledPage | null, origin: string, maxPages: number, maxPerPrefix: number) {
  const groups = new Map<string, URL[]>()
  const seen = new Set<string>()
  for (const value of [...sitemapUrls, ...(homepage?.links ?? [])]) {
    const url = sameOriginUrl(value, origin)
    if (!url) continue
    // Query variants and trailing-slash aliases cannot supply extra pages.
    const path = url.pathname.replace(/\/+$/, '')
    if (!path || seen.has(path)) continue
    const prefix = path.split('/').find(Boolean) ?? ''
    const group = groups.get(prefix) ?? []
    if (group.length >= maxPerPrefix) continue
    group.push(url)
    groups.set(prefix, group)
    seen.add(path)
  }

  const sample: URL[] = []
  // Give each multi-page prefix a chance to supply a linked pair before
  // spending requests on third pages or singletons.
  for (const group of groups.values()) {
    if (group.length >= 2 && sample.length + 2 <= maxPages) sample.push(...group.splice(0, 2))
  }
  return sample.concat(...groups.values()).slice(0, maxPages)
}

function connectedGroups(pages: SampledPage[]): SampledPage[][] {
  const remaining = new Set(pages)
  const groups: SampledPage[][] = []
  for (const first of remaining) {
    remaining.delete(first)
    const group = [first]
    for (const page of group) {
      for (const other of remaining) {
        if (page.links.has(other.url) || other.links.has(page.url)) {
          remaining.delete(other)
          group.push(other)
        }
      }
    }
    if (group.length >= 2) groups.push(group)
  }
  return groups
}

function detectClusters(pages: SampledPage[], homepage: SampledPage | null): Cluster[] {
  const byTopic = new Map<string, SampledPage[]>()
  for (const page of pages) {
    for (const term of page.topicTerms) {
      const group = byTopic.get(term) ?? []
      group.push(page)
      byTopic.set(term, group)
    }
  }

  const candidates = Array.from(byTopic, ([topic, group]) => connectedGroups(group).map(members => ({
    topic, members, bodyMatches: members.filter(page => page.bodyTopics.has(topic)).length, topicPageCount: group.length,
  })),
  ).flat().sort((a, b) => a.topicPageCount - b.topicPageCount
    || b.members.length - a.members.length || b.bodyMatches - a.bodyMatches)

  const clusters: Cluster[] = []
  const usedPages = new Set<SampledPage>()
  const usedTopics = new Set<string>()
  for (const { topic, members } of candidates) {
    if (usedTopics.has(topic) || members.some(page => usedPages.has(page))) continue
    for (const page of members) usedPages.add(page)
    for (const term of members[0].topicTerms) {
      if (members.every(page => page.topicTerms.has(term))) usedTopics.add(term)
    }

    const incoming = (target: string) => members.filter(page => page.links.has(target)).length
    const depth = (page: SampledPage) => new URL(page.url).pathname.split('/').filter(Boolean).length
    // A linked landing page makes a good representative. A homepage link
    // can break a tie but it never supplies a cluster edge.
    const [pillar, ...articles] = [...members].sort((a, b) =>
      depth(a) - depth(b) || incoming(b.url) - incoming(a.url)
      || Number(homepage?.links.has(b.url) ?? false) - Number(homepage?.links.has(a.url) ?? false),
    )
    const interlinkCount = members.reduce((count, page) => count + incoming(page.url), 0)
    clusters.push({
      topic,
      pillarPageUrl: pillar.url,
      pillarPageWordCount: pillar.wordCount,
      clusterArticles: articles.map(({ url, title, wordCount }) => ({ url, title, wordCount })),
      interlinkCount,
      // Fraction of possible directed links actually present within this cluster.
      completenessScore: Math.round(100 * interlinkCount / (members.length * (members.length - 1))),
    })
  }
  return clusters
}

export async function observeTopicalAuthority(sitemapUrls: readonly string[], options: TopicalObservationOptions) {
  const pages: Array<SampledPage | null> = []
  const totalSignal = AbortSignal.timeout(bounded(options.totalTimeoutMs, TOTAL_TIMEOUT_MS))
  if (URL.canParse(options.baseUrl)) {
    const base = new URL(options.baseUrl)
    const homepage = options.homepageHtml ? readPage(options.homepageHtml, base) : null
    const urls = selectPages(sitemapUrls, homepage, base.origin,
      bounded(options.maxPages, MAX_PAGES), bounded(options.maxPerPrefix, MAX_PER_PREFIX))
    const pageTimeout = bounded(options.pageTimeoutMs, PAGE_TIMEOUT_MS)
    let next = 0

    async function collect() {
      while (next < urls.length && !totalSignal.aborted) {
        const index = next++
        const url = urls[index]
        const signal = AbortSignal.any([totalSignal, AbortSignal.timeout(pageTimeout)])
        try {
          const html = await awaitWithAbort((async () => {
            const response = await options.fetcher(url, {
              redirect: 'error',
              headers: { 'User-Agent': 'FimmickAISO/1.0' },
              signal,
            })
            const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
            if (!response.ok || (response.url && response.url !== url.href)
              || (mime && mime !== 'text/html' && mime !== 'application/xhtml+xml')
              || Number(response.headers.get('content-length')) > MAX_HTML_LENGTH) {
              await response.body?.cancel()
              return null
            }
            return response.text()
          })(), signal)
          pages[index] = html === null ? null : readPage(html, url)
        } catch {
          pages[index] = null
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, urls.length) }, collect))
    const sampled = pages.filter((page): page is SampledPage => page !== null)
    return {
      complete: sampled.length >= MIN_PAGES,
      sampledPageCount: sampled.length,
      observedClusters: detectClusters(sampled, homepage),
    }
  }
  return { complete: false, sampledPageCount: 0, observedClusters: [] }
}
