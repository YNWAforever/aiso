import { OUTREACH_USER_AGENT_TOKEN, ROBOTS_CACHE_HOURS } from '@/lib/pulse/limits'
import type { PublicUrlFetch } from '@/lib/security/public-url'

// robots.txt handling for outreach page reads (RFC 9309). A disallowed path is
// never fetched. Any 4xx robots.txt means no rules; a 5xx, timeout or network
// error defers the check rather than treating the site as open.

type Rule = { allow: boolean; pattern: string }
export type RobotsRules = { allows(path: string): boolean }
export type RobotsCacheEntry = { at: number; rules: RobotsRules | 'allow-all' | 'unreadable' }
export type RobotsVerdict = 'allowed' | 'disallowed' | 'unreadable'

const ROBOTS_TIMEOUT_MS = 8_000
const ROBOTS_MAX_BYTES = 512 * 1024

function patternToRegExp(pattern: string): RegExp {
  const anchored = pattern.endsWith('$')
  const body = anchored ? pattern.slice(0, -1) : pattern
  const source = body.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')
  return new RegExp(`^${source}${anchored ? '$' : ''}`)
}

export function parseRobots(text: string, agent: string): RobotsRules {
  const wanted = agent.toLowerCase()
  const groups: { agents: string[]; rules: Rule[] }[] = []
  let current: { agents: string[]; rules: Rule[] } | null = null
  let lastWasAgent = false

  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim()
    const idx = line.indexOf(':')
    if (idx < 0) continue
    const field = line.slice(0, idx).trim().toLowerCase()
    const value = line.slice(idx + 1).trim()
    if (field === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] }
        groups.push(current)
      }
      current.agents.push(value.toLowerCase())
      lastWasAgent = true
      continue
    }
    lastWasAgent = false
    if ((field === 'allow' || field === 'disallow') && current && value !== '') {
      current.rules.push({ allow: field === 'allow', pattern: value })
    }
  }

  const named = groups.filter((g) => g.agents.includes(wanted))
  const chosen = named.length ? named : groups.filter((g) => g.agents.includes('*'))
  const compiled = chosen
    .flatMap((g) => g.rules)
    .map((r) => ({ allow: r.allow, length: r.pattern.length, re: patternToRegExp(r.pattern) }))

  return {
    allows(path: string): boolean {
      let best: { allow: boolean; length: number } | null = null
      for (const r of compiled) {
        if (!r.re.test(path)) continue
        // Longest pattern wins; on a tie Allow wins.
        if (!best || r.length > best.length || (r.length === best.length && r.allow)) {
          best = { allow: r.allow, length: r.length }
        }
      }
      return best ? best.allow : true
    },
  }
}

async function loadRules(origin: string, fetcher: PublicUrlFetch): Promise<RobotsCacheEntry['rules']> {
  try {
    const res = await fetcher(`${origin}/robots.txt`, {
      headers: { 'user-agent': OUTREACH_USER_AGENT_TOKEN, accept: 'text/plain' },
      signal: AbortSignal.timeout(ROBOTS_TIMEOUT_MS),
    })
    // RFC 9309 2.3.1.3: any 4xx (401, 403 and 429 included) is "unavailable", so no rules apply.
    if (res.status >= 400 && res.status < 500) return 'allow-all'
    // 2.3.1.4: 5xx is "unreachable"; the page waits for a later pass rather than being read.
    if (res.status >= 500) return 'unreadable'
    if (res.status < 200 || res.status >= 300) return 'unreadable'
    const text = (await res.text()).slice(0, ROBOTS_MAX_BYTES)
    return parseRobots(text, OUTREACH_USER_AGENT_TOKEN)
  } catch {
    return 'unreadable'
  }
}

export async function robotsVerdict(
  url: string,
  fetcher: PublicUrlFetch,
  cache: Map<string, RobotsCacheEntry>,
  now: number = Date.now(),
): Promise<RobotsVerdict> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return 'unreadable'
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'unreadable'

  const origin = parsed.origin
  let entry = cache.get(origin)
  if (!entry || now - entry.at >= ROBOTS_CACHE_HOURS * 3_600_000) {
    entry = { at: now, rules: await loadRules(origin, fetcher) }
    cache.set(origin, entry)
  }
  if (entry.rules === 'unreadable') return 'unreadable'
  if (entry.rules === 'allow-all') return 'allowed'
  return entry.rules.allows(parsed.pathname + parsed.search) ? 'allowed' : 'disallowed'
}
