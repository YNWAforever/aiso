import { describe, it, expect, vi } from 'vitest'
import { parseRobots, robotsVerdict } from '@/lib/outreach/robots'
import type { PublicUrlFetch } from '@/lib/security/public-url'

const AGENT = 'AISO-Outreach'
type Cache = Parameters<typeof robotsVerdict>[2]

function fetcherReturning(status: number, body = ''): PublicUrlFetch & ReturnType<typeof vi.fn> {
  return vi.fn(async () => new Response(body, { status })) as never
}

describe('parseRobots', () => {
  it('uses the AISO-Outreach group over *', () => {
    const r = parseRobots('User-agent: *\nDisallow: /\n\nUser-agent: aiso-outreach\nAllow: /\n', AGENT)
    expect(r.allows('/anything')).toBe(true)
  })

  it('falls back to * when no group names the agent', () => {
    const r = parseRobots('User-agent: Googlebot\nAllow: /\n\nUser-agent: *\nDisallow: /private\n', AGENT)
    expect(r.allows('/private/x')).toBe(false)
    expect(r.allows('/public')).toBe(true)
  })

  it('longest match wins', () => {
    const r = parseRobots('User-agent: *\nDisallow: /\nAllow: /reviews/\n', AGENT)
    expect(r.allows('/reviews/x')).toBe(true)
    expect(r.allows('/other')).toBe(false)
  })

  it('supports * and $ wildcards', () => {
    const r = parseRobots('User-agent: *\nDisallow: /*.pdf$\nDisallow: /tmp*/secret\n', AGENT)
    expect(r.allows('/a/b.pdf')).toBe(false)
    expect(r.allows('/a/b.pdf?x=1')).toBe(true)
    expect(r.allows('/tmp123/secret')).toBe(false)
    expect(r.allows('/ok')).toBe(true)
  })

  it('an empty Disallow allows everything', () => {
    const r = parseRobots('User-agent: *\nDisallow:\n', AGENT)
    expect(r.allows('/anything')).toBe(true)
  })

  it('groups stacked user-agent lines and ignores comments', () => {
    const r = parseRobots('User-agent: bingbot # c\nUser-agent: AISO-Outreach\nDisallow: /x # no\n', AGENT)
    expect(r.allows('/x')).toBe(false)
  })

  it('allows everything with no matching group', () => {
    expect(parseRobots('User-agent: bingbot\nDisallow: /\n', AGENT).allows('/a')).toBe(true)
  })
})

describe('robotsVerdict', () => {
  const T = 1_700_000_000_000

  it('disallowed path is reported disallowed, allowed path allowed', async () => {
    const f = fetcherReturning(200, 'User-agent: *\nDisallow: /private\n')
    const cache: Cache = new Map()
    expect(await robotsVerdict('https://a.com/private/x', f, cache, T)).toBe('disallowed')
    expect(await robotsVerdict('https://a.com/ok', f, cache, T)).toBe('allowed')
    expect(f).toHaveBeenCalledTimes(1)
    expect(String((f as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0])).toBe('https://a.com/robots.txt')
  })

  // RFC 9309 section 2.3.1.3: any 4xx ("unavailable") means no restrictions.
  it('every 4xx, including 401, 403 and 429, means allow-all', async () => {
    for (const s of [400, 401, 403, 404, 410, 429, 451]) {
      expect(await robotsVerdict('https://a.com/x', fetcherReturning(s), new Map(), T)).toBe('allowed')
    }
  })

  // RFC 9309 section 2.3.1.4: 5xx ("unreachable") means do not crawl; we defer instead.
  it('5xx is unreadable', async () => {
    for (const s of [500, 502, 503, 504]) {
      expect(await robotsVerdict('https://a.com/x', fetcherReturning(s), new Map(), T)).toBe('unreadable')
    }
  })

  it('a fetch error or timeout is unreadable', async () => {
    const f = vi.fn(async () => { throw new Error('boom') }) as never
    expect(await robotsVerdict('https://a.com/x', f, new Map(), T)).toBe('unreadable')
  })

  it('an unparseable URL is unreadable without fetching', async () => {
    const f = fetcherReturning(200)
    expect(await robotsVerdict('not a url', f, new Map(), T)).toBe('unreadable')
    expect(f).not.toHaveBeenCalled()
  })

  it('does not refetch within 24h, refetches after', async () => {
    const f = fetcherReturning(200, 'User-agent: *\nAllow: /\n')
    const cache: Cache = new Map()
    await robotsVerdict('https://a.com/x', f, cache, T)
    await robotsVerdict('https://a.com/y', f, cache, T + 23 * 3_600_000)
    expect(f).toHaveBeenCalledTimes(1)
    await robotsVerdict('https://a.com/z', f, cache, T + 25 * 3_600_000)
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('keys the cache by origin', async () => {
    const f = fetcherReturning(404)
    const cache: Cache = new Map()
    await robotsVerdict('https://a.com/x', f, cache, T)
    await robotsVerdict('https://b.com/x', f, cache, T)
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('uses only the injected fetcher, never global fetch', async () => {
    const g = vi.spyOn(globalThis, 'fetch')
    await robotsVerdict('https://a.com/x', fetcherReturning(404), new Map(), T)
    expect(g).not.toHaveBeenCalled()
    g.mockRestore()
  })
})
