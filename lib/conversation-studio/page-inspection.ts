import 'server-only'
import { createHash } from 'node:crypto'
import { parse, type DefaultTreeAdapterTypes } from 'parse5'
import { canonicalOutcomeUrl, OutcomeError } from '@/lib/outcome-integrations/input'
import { createPublicUrlFetcher, type PublicUrlFetch } from '@/lib/security/public-url'
import {
  descriptiveLinkLabel,
  initialSectionDraft,
  unclearSectionTerms,
  type OfferChoice,
  type OfferReview,
  type Placement,
  type SectionProposal,
  type SectionDraft,
  type SectionCheck,
} from './buyer-section'

type Node = DefaultTreeAdapterTypes.Node
type Element = DefaultTreeAdapterTypes.Element
const fetchPage = createPublicUrlFetcher({
  allowedProtocols: ['https:'],
  maxRedirects: 0,
  maxResponseBytes: 2_000_000,
  timeoutMs: 8000,
})
export const cleanText = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim()
const attr = (node: Element, key: string) => node.attrs.find((a) => a.name === key)?.value
const element = (node: Node): node is Element => 'tagName' in node
const ignored = (e: Element, includeNavigation = false) =>
  ['script', 'style', 'template', 'noscript', 'svg', 'head'].includes(e.tagName) ||
  (['nav', 'footer'].includes(e.tagName) && !includeNavigation) ||
  (e.tagName === 'dialog' && (!includeNavigation || attr(e, 'open') === undefined)) ||
  attr(e, 'hidden') !== undefined ||
  attr(e, 'aria-hidden') === 'true' ||
  /display\s*:\s*none|visibility\s*:\s*hidden/i.test(attr(e, 'style') ?? '')
function textOf(node: Node, includeNavigation = false): string {
  if ('value' in node) return node.value
  if (!('childNodes' in node) || (element(node) && ignored(node, includeNavigation))) return ''
  const text = node.childNodes.map((child) => textOf(child, includeNavigation)).join('')
  return element(node) && /^(p|li|div|dd|dt|section|article|br|h[1-6])$/.test(node.tagName)
    ? ` ${text} `
    : text
}
function tokens(s: string) {
  const words = s.toLowerCase().match(/[a-z0-9]{3,}|[\p{Script=Han}]+/gu) ?? []
  return [
    ...new Set(
      words.flatMap((w) =>
        /\p{Script=Han}/u.test(w) && w.length > 1
          ? Array.from({ length: w.length - 1 }, (_, i) => w.slice(i, i + 2))
          : [w],
      ),
    ),
  ]
}
// Store a digest of element structure and attributes, never the site's executable markup.
// Text nodes may change during a rename. Attribute order and equivalent href spellings may vary by CMS.
function anchorMarkup(anchor: Element, href: string): string {
  const digest = createHash('sha256')
  function visit(node: Element) {
    const attrs = node.attrs.map(({ name, prefix, value }) =>
      [prefix ? `${prefix}:${name}` : name, node === anchor && name === 'href' ? href : value],
    ).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    digest.update(JSON.stringify([node.namespaceURI, node.tagName, attrs]))
    for (const child of node.childNodes) {
      if (element(child)) visit(child)
      else if ('value' in child && child.value.trim()) digest.update('#text')
    }
    digest.update('/')
  }
  visit(anchor)
  return digest.digest('hex')
}

type PageLink = { href: string; label: string; markupHash: string; noVisibleText?: true }
type HeadingRegion = {
  placement: Placement
  level: number
  blocks: string[]
  inlineCtas?: Map<number, { prefix: string; link: PageLink }>
  links: PageLink[]
  scope: number
}
export type PageInspection = {
  intent: string
  regions: HeadingRegion[]
  visibleLinks: PageLink[]
  questions: { question: string; answers: string[] }[]
  url: string
  title: string
  heading: string
  passages: string[]
  counters: { id: string; value: string; label: string }[]
  links: { href: string; label: string }[]
  body: string
  visibleBody: string
}
export function inspectHtml(html: string, url: string, intent: string): PageInspection {
  const document = parse(html)
  const page: PageInspection = {
    intent,
    regions: [],
    visibleLinks: [],
    questions: [],
    url,
    title: '',
    heading: '',
    passages: [],
    counters: [],
    links: [],
    body: '',
    visibleBody: '',
  }
  const terms = tokens(intent).filter(
      (term) =>
        ![
          'the',
          'and',
          'this',
          'what',
          'how',
          'are',
          'does',
          'with',
          'for',
          'can',
          'you',
          'your',
          'that',
          'want',
          'which',
          'get',
          'first',
        ].includes(term),
    ),
    candidates = new Map<string, number>()
  const idCounts = new Map<string, number>()
  let baseHref: string | undefined
  function walk(node: Node, ignoredAncestor = false) {
    if (element(node)) {
      // Fragment identifiers address the whole document, including hidden and navigation elements.
      const id = attr(node, 'id')
      if (id) idCounts.set(id, (idCounts.get(id) ?? 0) + 1)
      if (node.tagName === 'base' && node.namespaceURI === 'http://www.w3.org/1999/xhtml') baseHref ??= attr(node, 'href')
      if (ignoredAncestor || (ignored(node) && node.tagName !== 'head')) {
        node.childNodes.forEach((child) => walk(child, true))
        return
      }
      if (node.tagName === 'title' && !page.title) page.title = cleanText(textOf(node)).slice(0, 500)
      if (node.tagName === 'body') {
        page.body = cleanText(textOf(node))
        // A repeated sales claim in the footer still reaches buyers, even though navigation is not evidence for a new section.
        page.visibleBody = cleanText(textOf(node, true))
      }
      const tag = node.tagName
      if (tag === 'h1' && !page.heading) page.heading = cleanText(textOf(node)).slice(0, 300)
      if (
        ['p', 'li', 'div', 'dd', 'h2', 'h3', 'h4', 'span'].includes(tag) &&
        !node.childNodes.some(
          (n) =>
            element(n) &&
            ['div', 'section', 'article', 'p', 'ul', 'ol', 'li', 'form', 'h1', 'h2', 'h3', 'h4'].includes(
              n.tagName,
            ),
        )
      ) {
        const line = cleanText(textOf(node))
        if (line.length >= 7 && line.length <= 600)
          candidates.set(line, terms.filter((term) => line.toLowerCase().includes(term)).length)
      }
      if (tag === 'a' && attr(node, 'href')) {
        page.links.push({ href: attr(node, 'href')!, label: cleanText(textOf(node)) })
      }
      if (
        id &&
        /^[A-Za-z][\w-]{0,79}$/.test(id) &&
        node.childNodes.length === 1 &&
        'value' in node.childNodes[0]
      ) {
        const value = cleanText(node.childNodes[0].value)
        const parent = node.parentNode
        const labelNode =
          parent &&
          'childNodes' in parent &&
          parent.childNodes.find((n) => element(n) && /^h[1-6]$/.test(n.tagName) && n !== node)
        if (/^[\d][\d,.]*\+?$/.test(value) && labelNode)
          page.counters.push({
            id,
            value,
            label: cleanText(textOf(labelNode)).slice(0, 160),
          })
      }
    }
    if ('childNodes' in node) node.childNodes.forEach((child) => walk(child))
  }
  walk(document)
  // The document's first base applies to every link, including links placed before it.
  let base = url
  if (baseHref !== undefined) {
    try {
      const candidate = new URL(baseHref, url)
      if (candidate.protocol !== 'data:' && candidate.protocol !== 'javascript:') base = candidate.href
    } catch { /* The browser falls back to the document URL. */ }
  }
  page.links = page.links.flatMap(({ href, label }) => {
    try {
      return [{ href: new URL(href, base).href, label }]
    } catch {
      return []
    }
  })
  inspectRegions(document, page, idCounts, base)
  page.counters = page.counters.filter((counter) => idCounts.get(counter.id) === 1)
  page.passages = Array.from(candidates)
    .filter(([, score]) => score > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([line]) => line)
    .slice(0, 10)
  return page
}
// Heading regions belong to the visible initial HTML. A sibling section, navigation link or hidden node
// cannot supply half of a published answer. Generic wrapping divs do not create a new section.
function inspectRegions(document: Node, page: PageInspection, ids: Map<string, number>, base: string) {
  let scope = 0
  let nextScope = 0
  const first: HeadingRegion = {
    placement: { heading: '' },
    level: 0,
    scope,
    blocks: [],
    links: [],
  }
  page.regions.push(first)
  let current = first
  let words: string[] = []
  let hasProse = false
  let lastInlineLink: { start: number; end: number; link: PageLink } | undefined
  function flush() {
    const line = cleanText(words.join(''))
    if (hasProse && line) {
      if (lastInlineLink && !cleanText(words.slice(lastInlineLink.end).join(''))) {
        const prefix = cleanText(words.slice(0, lastInlineLink.start).join(''))
        if (prefix) {
          current.inlineCtas ??= new Map()
          current.inlineCtas.set(current.blocks.length, { prefix, link: lastInlineLink.link })
        }
      }
      current.blocks.push(line)
    }
    words = []
    lastInlineLink = undefined
    hasProse = false
  }
  function visit(node: Node, outside = false, inAnchor = false) {
    if ('value' in node) {
      if (!outside) {
        words.push(node.value)
        if (!inAnchor && node.value.trim()) hasProse = true
      }
      return
    }
    if (!('childNodes' in node)) return
    if (!element(node)) {
      node.childNodes.forEach((child) => visit(child, outside, inAnchor))
      return
    }
    const tag = node.tagName
    if (['head', 'nav', 'footer'].includes(tag)) outside = true
    if (
      ['script', 'style', 'template', 'noscript', 'svg', 'dialog', 'iframe'].includes(tag) ||
      attr(node, 'hidden') !== undefined ||
      attr(node, 'inert') !== undefined ||
      attr(node, 'aria-hidden') === 'true' ||
      /display\s*:\s*none|visibility\s*:\s*hidden/i.test(attr(node, 'style') ?? '')
    )
      return
    if (
      ['navigation', 'contentinfo', 'banner', 'complementary'].includes(attr(node, 'role') ?? '') ||
      tag === 'aside'
    )
      outside = true
    let link: PageLink | undefined
    if (tag === 'a' && attr(node, 'href')) {
      const visibleText = cleanText(textOf(node))
      const label = visibleText || cleanText(attr(node, 'aria-label') ?? '')
      try {
        const href = new URL(attr(node, 'href')!, base).href
        link = { href, label, markupHash: anchorMarkup(node, href), ...(!visibleText && { noVisibleText: true as const }) }
      } catch {
        /* Invalid href. */
      }
      if (link?.label) page.visibleLinks.push(link)
    }
    if (outside) {
      node.childNodes.forEach((child) => visit(child, true))
      return
    }
    if (tag === 'details') {
      const summary = node.childNodes.find((child) => element(child) && child.tagName === 'summary')
      if (summary) {
        const answers = node.childNodes
          .filter((child) => child !== summary)
          .map((child) => cleanText(textOf(child)))
          .filter(Boolean)
        if (answers.length)
          page.questions.push({
            question: cleanText(textOf(summary)),
            answers,
          })
      }
    }
    if (/^h[1-6]$/.test(tag)) {
      flush()
      const heading = cleanText(textOf(node))
      const parent = node.parentNode
      const anchor =
        attr(node, 'id') ??
        (parent &&
        element(parent) &&
        ['section', 'article'].includes(parent.tagName) &&
        parent.childNodes.find((child) => element(child) && /^h[1-6]$/.test(child.tagName)) === node
          ? attr(parent, 'id')
          : undefined)
      current = {
        placement: {
          heading,
          ...(anchor && ids.get(anchor) === 1 ? { elementId: anchor } : {}),
        },
        level: Number(tag[1]),
        scope,
        blocks: [],
        links: [],
      }
      page.regions.push(current)
      return
    }
    if (link) current.links.push(link)
    const block = /^(?:p|li|div|dd|dt|tr|td|th|ul|ol|section|article|main|body|header|blockquote)$/.test(tag)
    // A heading introducing a step or card ends with its wrapper. A heading-only wrapper
    // may instead introduce the whole parent section, with the list and CTA as siblings.
    const headedCard =
      tag === 'div' &&
      node.childNodes.some(
        (child, i, children) =>
          element(child) &&
          /^h[3-6]$/.test(child.tagName) &&
          children
            .slice(i + 1)
            .some((sibling) => element(sibling) && !ignored(sibling) && cleanText(textOf(sibling))),
      )
    const isolated = tag === 'section' || tag === 'article' || tag === 'main' || headedCard
    if (block) flush()
    if (tag === 'br') words.push(' ')
    const previous = current
    const previousScope = scope
    if (isolated) {
      scope = ++nextScope
      current = {
        placement: { heading: '' },
        level: 0,
        scope,
        blocks: [],
        links: [],
      }
      page.regions.push(current)
    }
    const buffer = words, start = words.length
    node.childNodes.forEach((child) => visit(child, false, inAnchor || tag === 'a'))
    if (link && buffer === words) lastInlineLink = { start, end: words.length, link }
    if (block) flush()
    if (isolated || tag === 'li') {
      current = previous
      scope = previousScope
    }
  }
  visit(document)
  flush()
}

const stop = new Set([
  'the',
  'and',
  'for',
  'what',
  'how',
  'are',
  'does',
  'this',
  'with',
  'can',
  'you',
  'your',
  'that',
  'want',
  'which',
  'get',
  'first',
  'start',
  'there',
  'about',
  'page',
])
function relevance(text: string, intent: string) {
  const words = new Set(tokens(text).map((word) => word.replace(/s$/, '')))
  return tokens(intent).filter((term) => !stop.has(term) && words.has(term.replace(/s$/, ''))).length
}

/** Discover destinations only. The caller decides which single owned page to fetch. */
export function offerChoices(landing: PageInspection, domain: string, intent: string): OfferChoice[] {
  const choices = new Map<string, { score: number; choice: OfferChoice }>()
  let best = 0
  for (const link of landing.visibleLinks) {
    let url: string
    try {
      url = canonicalOutcomeUrl(link.href, domain)
    } catch {
      continue
    }
    if (url === landing.url || !url.startsWith('https://') || link.label.length > 160) continue
    const path = new URL(url).pathname
    if (/\.(?:pdf|docx?|xlsx?|zip|png|jpe?g|gif|webp|mp4|svg)$/i.test(path)) continue
    let readablePath = path
    try {
      readablePath = decodeURIComponent(path)
    } catch {
      /* Match the visible label instead. */
    }
    const trialIntent = /\b(?:trial|sample)\b|試食|試用/i
    const score =
      relevance(`${link.label} ${readablePath}`, intent) +
      relevance(link.label, intent) +
      (trialIntent.test(intent) && trialIntent.test(`${link.label} ${readablePath}`) ? 3 : 0)
    if (!score || score <= (choices.get(url)?.score ?? 0)) continue
    best = Math.max(best, score)
    choices.set(url, { score, choice: { url, label: link.label } })
  }
  return [...choices.values()]
    .filter((row) => row.score === best)
    .slice(0, 3)
    .map((row) => row.choice)
}

const material =
  /\b(?:free|delivery|shipping|fee|fees|costs?|minimum|maximum|only|except|unless|price|per|limit|first|eligible|includes?|requires?|book|hours?|days?|deposit|quote|contact)\b|[$£€\d]|免費|運費|送貨|配送|每戶|每人|首次|只限|僅限|收費|訂金|報價|聯絡|查詢|適用|登記|除外/i
const restrictionHeading = /\b(?:eligib(?:le|ility)|requirements?|restrictions?|exclusions?|terms(?: and conditions)?|conditions|who (?:can|qualifies)|members(?:hip)? only)\b|資格|條款|條件|限制|不適用|適用對象|只限會員/i

function groupPassages(offer: PageInspection, intent: string): string[] {
  // A disclosure groups an actual buyer question with its own complete answer. It is a
  // stronger source than a catalogue that happens to repeat the question's product name.
  const faqs = offer.questions
    .map(({ question, answers }) => {
      const matched = relevance(question, intent)
      const trialTerms =
        /trial|sample|試食|試用/i.test(intent) &&
        /household|每戶|家庭/i.test(answers.join(' ')) &&
        /運費|送貨|shipping|delivery/i.test(answers.join(' '))
      return { answers, score: matched + (matched && trialTerms ? 10 : 0) }
    })
    .sort((a, b) => b.score - a.score)
  const faq = faqs[0]
  if (faq?.score && faq.score > (faqs[1]?.score ?? 0) && faq.answers.join(' ').length <= 1200) {
    // The FAQ answer alone cannot establish how a separately headed restriction applies.
    if (offer.regions.some(({ placement }) => restrictionHeading.test(placement.heading))) return []
    return faq.answers
  }
  const ranked = offer.regions
    .filter((region) => region.blocks.length > 0)
    .map((region) => ({
      region,
      score:
        relevance(region.placement.heading, intent) * 2 +
        region.blocks.reduce((best, line) => Math.max(best, relevance(line, intent)), 0),
    }))
    .sort((a, b) => b.score - a.score)
  const best = ranked[0]
  if (!best || !best.score || best.score === ranked[1]?.score) return []
  const { region } = best
  // Every nearby line belongs to the selected offer, including a short quantity or
  // an exception that repeats none of the words in the question. Never cherry-pick terms.
  const headingCondition =
    /[$£€\d]|\b(?:free|per household|first order only|members only)\b|免費|只限|每戶/i.test(
      region.placement.heading,
    )
  const passages = headingCondition || restrictionHeading.test(region.placement.heading)
    ? [region.placement.heading, ...region.blocks]
    : [...region.blocks]
  const included = new Set([region])
  // A restriction may introduce several subordinate headings (for example, age and residence).
  let restrictionLevel: number | undefined
  for (const next of offer.regions.slice(offer.regions.indexOf(region) + 1)) {
    if (next.scope !== region.scope || next.level <= region.level) break
    if (restrictionLevel !== undefined && next.level <= restrictionLevel) restrictionLevel = undefined
    if (restrictionHeading.test(next.placement.heading)) restrictionLevel ??= next.level
    if (restrictionLevel !== undefined || material.test(next.placement.heading)) {
      included.add(next)
      if (next.blocks.length) passages.push(`${next.placement.heading}: ${next.blocks.join(' ')}`)
      else if (restrictionLevel !== undefined) passages.push(next.placement.heading)
    }
  }
  // A separate product card or section can contain terms we cannot attribute to this offer.
  if (offer.regions.some(other => !included.has(other) && restrictionHeading.test(other.placement.heading))) return []
  const unique = [...new Set(passages)]
  // Do not silently truncate an eligibility condition to fit the draft editor.
  return unique.join(' ').length <= 1200 ? unique : []
}

function placedRegion(page: PageInspection, placement: Placement): HeadingRegion | undefined {
  const matches = page.regions.filter(
    (region) =>
      region.placement.heading === placement.heading &&
      (!placement.elementId || region.placement.elementId === placement.elementId),
  )
  return matches.length === 1 ? matches[0] : undefined
}

function localCta(links: PageLink[], url: string): PageLink | undefined {
  return links.find((link) => link.href === url && descriptiveLinkLabel(link.label))
}

function hasAnswer(region: HeadingRegion, expected: string, source: string, labels: (string | undefined)[]): boolean {
  // Match whole blocks. A known CTA can follow the final sentence inside the last block.
  return !!expected && region.blocks.some((_, start) => {
    let prefix = ''
    for (let i = start; i < region.blocks.length; i++) {
      const text = prefix + region.blocks[i]
      if (text === expected) return true
      const cta = region.inlineCtas?.get(i)
      if (cta && cta.link.href === source && labels.includes(cta.link.label) && prefix + cta.prefix === expected) return true
      prefix = text + ' '
      if (!expected.startsWith(prefix)) break
    }
    return false
  })
}

function matchingAnswer(region: HeadingRegion, source: string, proposal: SectionProposal, label?: string) {
  const answers = [proposal.passages.join(' '), ...['en', 'zh-HK'].map((lang) => initialSectionDraft(proposal, lang).answer)]
  return answers.find((answer) => hasAnswer(region, cleanText(answer), source, [label]))
}

function planLocalLink(region: HeadingRegion, source: string, proposal: SectionProposal): SectionProposal | 'ambiguousLink' {
  const links = region.links.filter((link) => link.href === source)
  if (links.length && links.every((link) => descriptiveLinkLabel(link.label))) return proposal
  if (links.length > 1 || links[0]?.noVisibleText) return 'ambiguousLink'
  const existingAnswer = matchingAnswer(region, source, proposal, links[0]?.label)
  if (!links.length) return existingAnswer ? { ...proposal, existingAnswer } : proposal
  return { ...proposal, linkEdit: { oldLabel: links[0].label, markupHash: links[0].markupHash, ...(existingAnswer && { existingAnswer }) } }
}

export function planSection(
  landing: PageInspection,
  offer: PageInspection,
  intent: string,
): SectionProposal | 'ambiguousLink' | null {
  const passages = groupPassages(offer, intent)
  if (!passages.length || landing.url === offer.url) return null
  const ranked = landing.regions
    .filter((region) => region.placement.heading && placedRegion(landing, region.placement))
    .map((region) => ({
      region,
      score:
        (region.links.some((link) => link.href === offer.url) ? 1000 : 0) +
        relevance(region.placement.heading, intent) * 2 +
        region.blocks.reduce((best, line) => Math.max(best, relevance(line, intent)), 0) +
        region.links.reduce((best, link) => Math.max(best, relevance(link.label, intent) * 3), 0),
    }))
    .sort((a, b) => b.score - a.score)
  const best = ranked[0]
  const main = ranked.filter((row) => row.region.level === 1)
  const region = best?.score
    ? best.score !== ranked[1]?.score
      ? best.region
      : null
    : main.length === 1
      ? main[0].region
      : null
  if (!region) return null
  const existing = localCta(region.links, offer.url)
  const linkLabel =
    existing?.label || localCta(landing.visibleLinks, offer.url)?.label || offer.heading || offer.title
  if (!linkLabel || linkLabel.length > 160) return null
  return planLocalLink(region, offer.url, {
    placement: region.placement,
    passages,
    linkLabel,
    reuseLink: !!existing,
    ...(unclearSectionTerms(passages) ? { warning: 'terms' as const } : {}),
  })
}

export function createSection(landing: PageInspection, offer: PageInspection, intent: string): SectionProposal | null {
  const plan = planSection(landing, offer, intent)
  return plan === 'ambiguousLink' ? null : plan
}

export function placementCurrent(
  landing: PageInspection,
  proposal: SectionProposal,
  source: string,
): boolean {
  const region = placedRegion(landing, proposal.placement)
  if (!region) return false
  const links = region.links.filter((link) => link.href === source)
  if (proposal.linkEdit) {
    return links.length === 1 && !links[0].noVisibleText && links[0].label === proposal.linkEdit.oldLabel &&
      links[0].markupHash === proposal.linkEdit.markupHash &&
      (!proposal.linkEdit.existingAnswer || hasAnswer(region, proposal.linkEdit.existingAnswer, source, [proposal.linkEdit.oldLabel]))
  }
  if (proposal.reuseLink) return links.some((link) => link.label === proposal.linkLabel)
  if (links.length) return false
  if (proposal.existingAnswer) return hasAnswer(region, cleanText(proposal.existingAnswer), source, [])
  // An older full-section draft may now duplicate source or localized wording published in the meantime.
  return !matchingAnswer(region, source, proposal)
}

export function sameOfferPassages(current: string[], saved: string[]): boolean {
  return cleanText(current.join(' ')) === cleanText(saved.join(' '))
}

export function reviewOffer(offer: PageInspection, proposal: SectionProposal): OfferReview {
  const passages = groupPassages(offer, offer.intent)
  if (!passages.length) return { state: 'unresolved' }
  if (sameOfferPassages(passages, proposal.passages)) {
    return { state: 'current' }
  }
  return { state: 'changed', passages }
}

export function sourceCurrent(offer: PageInspection, proposal: SectionProposal): boolean {
  return reviewOffer(offer, proposal).state === 'current'
}

/** A correction belongs to the same heading as the answer it replaces. */
export function replacementProposal(
  landing: PageInspection,
  previous: SectionProposal,
  source: string,
  passages: string[],
  approvedLabel: string,
): SectionProposal | 'ambiguousLink' | null {
  const region = placedRegion(landing, previous.placement)
  if (!region) return null
  if (previous.linkEdit) {
    const candidates = region.links.filter((link) => link.href === source)
    if (candidates.length !== 1 || candidates[0].markupHash !== previous.linkEdit.markupHash ||
        (candidates[0].label !== previous.linkEdit.oldLabel && candidates[0].label !== approvedLabel)) {
      return 'ambiguousLink'
    }
  }
  const existing = localCta(region.links, source)
  return planLocalLink(region, source, {
    placement: region.placement,
    passages,
    linkLabel: existing?.label ?? approvedLabel,
    reuseLink: Boolean(existing),
    ...(unclearSectionTerms(passages) ? { warning: 'terms' as const } : {}),
  })
}

export function sectionCheck(
  landing: PageInspection,
  proposal: SectionProposal,
  draft: SectionDraft,
  source: string,
  previousAnswer?: string,
): SectionCheck {
  const region = placedRegion(landing, proposal.placement)
  if (!region) return 'placementMissing'
  const expected = cleanText(draft.answer)
  const answered = hasAnswer(region, expected, source, [cleanText(draft.linkLabel), proposal.linkEdit?.oldLabel])
  const localLinks = region.links.filter((link) => link.href === source)
  if (proposal.linkEdit && (localLinks.length > 1 || (localLinks.length === 1 && localLinks[0].markupHash !== proposal.linkEdit.markupHash))) return 'linkConflict'
  const linked = localLinks.some((link) => link.label === cleanText(draft.linkLabel) && (!(proposal.linkEdit || proposal.existingAnswer) || !link.noVisibleText))
  if (proposal.existingAnswer && (localLinks.length > 1 || (localLinks.length === 1 && !linked))) return 'linkConflict'
  if (answered && linked) {
    // An updated paragraph can legitimately contain the entire previous answer plus a new condition.
    // Check the remaining text so only an additional copy of the old wording blocks verification.
    const previous = previousAnswer && cleanText(previousAnswer)
    if (
      previous &&
      previous !== expected &&
      landing.visibleBody.replaceAll(expected, '\n').includes(previous)
    )
      return 'oldAnswerPresent'
    return 'found'
  }
  if (answered) return 'answerOnly'
  if (linked) return 'linkOnly'
  return 'missing'
}

export async function inspectBrandPage(
  input: unknown,
  domain: string,
  intent: string,
  fetcher: PublicUrlFetch = fetchPage,
) {
  const url = canonicalOutcomeUrl(input, domain)
  if (!url.startsWith('https://')) throw new OutcomeError('INVALID_OUTCOME_INPUT')
  try {
    const res = await fetcher(url, {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Encoding': 'identity',
      },
    })
    if (
      !res.ok ||
      !/^(text\/html|application\/xhtml\+xml)(;|$)/i.test(res.headers.get('content-type') ?? '')
    ) {
      await res.body?.cancel()
      throw new Error()
    }
    return inspectHtml(await res.text(), url, intent)
  } catch {
    throw new OutcomeError('PAGE_UNAVAILABLE', 422)
  }
}

export type ChangeKind = 'content' | 'counter' | 'title' | 'link'
export type PageFinding = {
  kind: ChangeKind
  before: string
  suggested: string
  elementId?: string
  label?: string
}
export type Inspection = {
  origin?: import('./improvement-starts').ImprovementOrigin
  target: string
  source: string
  heading: string
  facts: string[]
  existing: string[]
  covered: string[]
  findings: PageFinding[]
  section?: SectionProposal
  sectionStatus?: 'noOffer' | 'insufficient' | 'covered' | 'ambiguousLink'
  offerLink?: { label: string; picked: boolean }
  replaces?: { id: string; answer: string }
  choices?: OfferChoice[]
  discovery?: 'automatic' | 'manual'
}
export function comparePages(target: PageInspection, source: PageInspection): Inspection {
  const facts = source.passages,
    covered = facts.filter((p) => target.body.includes(p))
  const findings: PageFinding[] = []
  for (const passage of facts.filter((fact) => !covered.includes(fact)).slice(0, 3)) {
    findings.push({
      kind: 'content',
      before: target.passages[0] ?? target.heading,
      suggested: passage,
    })
  }
  for (const counter of target.counters.filter((c) => /^0(?:\.0+)?$/.test(c.value)).slice(0, 3)) {
    findings.push({
      kind: 'counter',
      before: counter.value,
      suggested: '',
      elementId: counter.id,
      label: counter.label,
    })
  }
  if (!target.title && target.heading) findings.push({ kind: 'title', before: '', suggested: target.heading })
  if (target.url !== source.url && !target.links.some((link) => link.href === source.url && link.label))
    findings.push({
      kind: 'link',
      before: '',
      suggested: source.heading || source.title,
    })
  return {
    target: target.url,
    source: source.url,
    heading: target.heading,
    facts,
    existing: target.passages.slice(0, 3),
    covered,
    findings,
  }
}
export function matchesChange(page: PageInspection, finding: PageFinding, value: string, source: string) {
  const expected = cleanText(value)
  if (!expected) return false
  switch (finding.kind) {
    case 'content':
      return page.body.includes(expected)
    case 'title':
      return page.title === expected
    case 'link':
      return page.links.some((link) => link.label === expected && link.href === source)
    case 'counter':
      return page.counters.some(
        (counter) =>
          counter.id === finding.elementId && counter.value === expected && counter.label === finding.label,
      )
  }
}
export function handoff(finding: PageFinding, value: string, source: string) {
  const escape = (s: string) =>
    s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
  switch (finding.kind) {
    case 'content':
      return value
    case 'title':
      return `<title>${escape(value)}</title>`
    case 'link':
      return `<a href="${escape(source)}">${escape(value)}</a>`
    case 'counter':
      return `#${finding.elementId}\n- ${finding.before}\n+ ${value}`
  }
}
