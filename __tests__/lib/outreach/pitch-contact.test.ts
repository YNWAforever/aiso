import { describe, expect, it, vi } from 'vitest'
import { discoverContact, findContactPageUrl, pickContactEmail } from '@/lib/outreach/pitch-contact'
import { readCitedPage, type ReadCitedPageDeps, type ReadCitedPageResult } from '@/lib/outreach/page-fetch'
import { createPublicUrlFetcher, type BeforePublicRequest } from '@/lib/security/public-url'

const PAGE = 'https://x.com/article'
const readOf = (over: Partial<Extract<ReadCitedPageResult, { outcome: 'read' }>> = {}): ReadCitedPageResult => ({
  outcome: 'read', title: 't', text: 'body', links: [], emails: [], finalUrl: PAGE, lang: 'en', ...over,
})
const stubDeps = (readPage: unknown, remaining = 20_000) => ({
  readPage: readPage as never,
  readDeps: {} as ReadCitedPageDeps,
  deadlineAt: 100_000 + remaining,
  now: () => 100_000,
})

describe('pickContactEmail', () => {
  it('prefers the editorial address over generic and drops non-contacts', () => {
    expect(pickContactEmail(['privacy@x.com', 'noreply@x.com', 'logo@2x.png', 'info@x.com', 'editor@x.com'], 'x.com', { allowOffDomain: false })).toBe('editor@x.com')
  })
  it('keeps an off-domain author address only from the page itself', () => {
    expect(pickContactEmail(['jane@gmail.com'], 'x.com', { allowOffDomain: true })).toBe('jane@gmail.com')
    expect(pickContactEmail(['jane@gmail.com'], 'x.com', { allowOffDomain: false })).toBeNull()
  })
  it('drops cloudflare-obfuscated strings and image-like addresses', () => {
    expect(pickContactEmail(['[email protected]', 'a@b.webp', 'dmca@x.com', 'legal@x.com', 'abuse@x.com'], 'x.com', { allowOffDomain: true })).toBeNull()
  })
  it('prefers an on-domain address over an off-domain one', () => {
    expect(pickContactEmail(['editor@gmail.com', 'bob@x.com'], 'x.com', { allowOffDomain: true })).toBe('bob@x.com')
  })
})

describe('findContactPageUrl', () => {
  it('finds a contact link from Chinese link text', () => {
    expect(findContactPageUrl([{ href: 'https://x.com/about-us', text: '關於我們' }, { href: 'https://x.com/p/1', text: '文章' }], PAGE)).toBe('https://x.com/about-us')
    expect(findContactPageUrl([{ href: 'https://x.com/p/9', text: '聯絡我們' }], PAGE)).toBe('https://x.com/p/9')
    expect(findContactPageUrl([{ href: 'https://x.com/p/1', text: '文章' }], PAGE)).toBe('https://x.com/contact')
  })
  it('ignores off-domain links and the page itself; text beats path', () => {
    expect(findContactPageUrl([
      { href: 'https://other.com/contact', text: 'Contact' },
      { href: PAGE, text: 'Contact' },
      { href: 'https://x.com/about', text: 'Team' },
      { href: 'https://x.com/p/2', text: 'Contact us' },
    ], PAGE)).toBe('https://x.com/p/2')
  })
})

describe('discoverContact', () => {
  it('reads the contact page only when the page had no address', async () => {
    const readPage = vi.fn(async () => readOf({ emails: ['hello@x.com'], finalUrl: 'https://x.com/contact' }))
    const hit = await discoverContact({ url: PAGE, read: readOf({ emails: ['tips@x.com'] }) }, stubDeps(readPage))
    expect(hit).toEqual({ email: 'tips@x.com', source: 'page', foundOn: PAGE })
    expect(readPage).toHaveBeenCalledTimes(0)
    const second = await discoverContact({ url: PAGE, read: readOf() }, stubDeps(readPage))
    expect(readPage).toHaveBeenCalledTimes(1)
    expect(readPage).toHaveBeenCalledWith('https://x.com/contact', expect.objectContaining({ extract: 'links' }))
    expect(second).toEqual({ email: 'hello@x.com', source: 'contact_page', foundOn: 'https://x.com/contact' })
  })
  it('tries the contact page when the target page was not read', async () => {
    const readPage = vi.fn(async () => ({ outcome: 'disallowed' }))
    expect(await discoverContact({ url: PAGE, read: null }, stubDeps(readPage))).toBeNull()
    expect(readPage).toHaveBeenCalledTimes(1)
  })
  it('ignores an off-domain address on the contact page', async () => {
    const readPage = vi.fn(async () => readOf({ emails: ['x@gmail.com'] }))
    expect(await discoverContact({ url: PAGE, read: readOf() }, stubDeps(readPage))).toBeNull()
  })
  it('skips the contact page near the deadline', async () => {
    const readPage = vi.fn()
    expect(await discoverContact({ url: PAGE, read: readOf() }, stubDeps(readPage, 7000))).toBeNull()
    expect(readPage).not.toHaveBeenCalled()
  })
  it('makes no request into a robots-disallowed redirect', async () => {
    const requested: string[] = []
    const hops: Record<string, string> = { 'https://x.com/contact': 'https://x.com/private/form' }
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      requested.push(url)
      if (hops[url]) return new Response(null, { status: 302, headers: { location: hops[url] } })
      return new Response('<html><body>hi</body></html>', { headers: { 'content-type': 'text/html' } })
    })
    const readDeps: ReadCitedPageDeps = {
      fetcherFor: (beforeRequest: BeforePublicRequest) =>
        createPublicUrlFetcher({ beforeRequest, fetchImpl, lookup: async () => [{ address: '93.184.216.34', family: 4 as const }] }),
      robotsFetcher: vi.fn() as never,
      robots: vi.fn(async (u: string) => (new URL(u).pathname.startsWith('/private') ? 'disallowed' : 'allowed')) as never,
      robotsCache: new Map(),
    }
    const out = await discoverContact({ url: PAGE, read: null }, { readPage: readCitedPage, readDeps, deadlineAt: 200_000, now: () => 0 })
    expect(out).toBeNull()
    expect(requested).toEqual(['https://x.com/contact'])
  })
  it('finds the address on a short contact page through the real reader', async () => {
    const fetchImpl = vi.fn(async () => new Response(
      '<html><head><title>Contact</title></head><body>Contact us editor@x.com</body></html>',
      { headers: { 'content-type': 'text/html' } }))
    const readDeps: ReadCitedPageDeps = {
      fetcherFor: (beforeRequest: BeforePublicRequest) =>
        createPublicUrlFetcher({ beforeRequest, fetchImpl, lookup: async () => [{ address: '93.184.216.34', family: 4 as const }] }),
      robotsFetcher: vi.fn() as never,
      robots: vi.fn(async () => 'allowed') as never,
      robotsCache: new Map(),
    }
    const out = await discoverContact({ url: PAGE, read: readOf() }, { readPage: readCitedPage, readDeps, deadlineAt: 200_000, now: () => 0 })
    expect(out).toEqual({ email: 'editor@x.com', source: 'contact_page', foundOn: 'https://x.com/contact' })
  })
})
