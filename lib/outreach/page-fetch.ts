import { appOrigin } from '@/lib/app-origin'
import { visibleText } from '@/lib/checks/visibleText'
import { OUTREACH_MIN_PAGE_TEXT, OUTREACH_PAGE_TEXT_LIMIT, OUTREACH_USER_AGENT_TOKEN } from '@/lib/pulse/limits'
import { PublicUrlError, PublicUrlRequestRefused, type BeforePublicRequest, type PublicUrlFetch } from '@/lib/security/public-url'
import type { PageCheckOutcome } from '@/lib/outreach/vocabulary'
import type { RobotsCacheEntry, robotsVerdict } from '@/lib/outreach/robots'

// Reads one cited page for the outreach check. Every failure is an honest
// outcome: a page we could not read must never look like "brand not named".

export type ReadCitedPageDeps = {
  /**
   * Builds the page fetcher around a per-hop gate (production: createPublicUrlFetcher
   * with `beforeRequest`). The gate applies robots.txt to the cited URL and to every
   * redirect hop before that hop is requested (ruling R6).
   */
  fetcherFor: (beforeRequest: BeforePublicRequest) => PublicUrlFetch
  /** Fetches robots.txt files. Must not carry the gate, or the gate would recurse. */
  robotsFetcher: PublicUrlFetch
  robots: typeof robotsVerdict
  robotsCache: Map<string, RobotsCacheEntry>
  /**
   * Bounds the whole read (every hop and the body). The fetcher keeps its own
   * per-request cap too, so the effective limit is the smaller of the two.
   */
  timeoutMs?: number
  /** Opt in to links, emails, final URL and page language on the 'read' result. */
  extract?: 'links'
}

export type ExtractedPageLink = { href: string; text: string }

export type ReadCitedPageResult =
  | { outcome: Exclude<PageCheckOutcome, 'read' | 'skipped'>; deferred?: true }
  | {
      outcome: 'read'
      title: string | null
      text: string
      // Present only when the caller asked for `extract: 'links'`.
      links?: ExtractedPageLink[]
      emails?: string[]
      finalUrl?: string
      lang?: string | null
    }

const LOGIN_PHRASES =
  /\b(sign[\s-]?in|log[\s-]?in|log[\s-]?on|sign[\s-]?up to (?:continue|view|read)|create (?:an )?account|subscribe to (?:continue|read))\b|登入|登錄|登录|會員登入/i

function userAgent(): string {
  return `${OUTREACH_USER_AGENT_TOKEN}/1.0 (+${appOrigin()})`
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
}

function extractTitle(html: string): string | null {
  const m = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html)
  if (!m) return null
  const t = decodeEntities(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
  return t || null
}

function extractH1(html: string): string | null {
  const m = /<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i.exec(html)
  if (!m) return null
  const t = decodeEntities(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
  return t || null
}

function looksLikeLogin(html: string, title: string | null): boolean {
  if (/<input\b[^>]*\btype\s*=\s*["']?password\b/i.test(html)) return true
  const h1 = extractH1(html)
  // A login phrase only counts in a short heading; a long article title that
  // happens to mention "log in" is still an article.
  return [title, h1].some((t) => t !== null && t.length <= 60 && LOGIN_PHRASES.test(t))
}

function isTimeout(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return error.name === 'AbortError' || error.name === 'TimeoutError' || /timed out/i.test(error.message)
}

const MAX_LINKS = 300
const LINK_TEXT_MAX = 200
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi

function extractLang(html: string): string | null {
  const tag = /<html\b[^>]*>/i.exec(html)
  if (!tag) return null
  const m = /\blang\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag[0])
  const v = (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim()
  return v || null
}

function extractLinks(html: string, base: string): ExtractedPageLink[] {
  const out: ExtractedPageLink[] = []
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) && out.length < MAX_LINKS) {
    const h = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[1])
    const raw = decodeEntities((h?.[1] ?? h?.[2] ?? h?.[3] ?? '').trim())
    if (!raw) continue
    let href: string
    try {
      const u = new URL(raw, base)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue
      href = u.href
    } catch {
      continue
    }
    const text = decodeEntities(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, LINK_TEXT_MAX)
    out.push({ href, text })
  }
  return out
}

function extractEmails(html: string): string[] {
  const found = new Set<string>()
  const mailto = /href\s*=\s*["']?mailto:([^"'>\s?]+)/gi
  let m: RegExpExecArray | null
  while ((m = mailto.exec(html))) {
    let addr = m[1]
    try { addr = decodeURIComponent(addr) } catch { /* keep raw */ }
    for (const e of decodeEntities(addr).match(EMAIL_RE) ?? []) found.add(e.toLowerCase())
  }
  const plain = decodeEntities(visibleText(html))
  for (const e of plain.match(EMAIL_RE) ?? []) found.add(e.toLowerCase())
  return [...found]
}

export async function readCitedPage(url: string, deps: ReadCitedPageDeps): Promise<ReadCitedPageResult> {
  const gate: BeforePublicRequest = async hop => {
    const verdict = await deps.robots(hop.href, deps.robotsFetcher, deps.robotsCache)
    return verdict === 'allowed' ? 'allow' : verdict === 'disallowed' ? 'deny' : 'defer'
  }

  let res: Response
  let body: string
  try {
    res = await deps.fetcherFor(gate)(url, {
      headers: { 'user-agent': userAgent(), accept: 'text/html,application/xhtml+xml' },
      ...(deps.timeoutMs !== undefined ? { signal: AbortSignal.timeout(Math.max(1, deps.timeoutMs)) } : {}),
    })
    if (res.status === 401 || res.status === 403) return { outcome: 'blocked' }
    if (res.status < 200 || res.status >= 300) return { outcome: 'error' }
    const type = (res.headers.get('content-type') ?? '').toLowerCase()
    if (!/^(text\/html|application\/xhtml\+xml)\b/.test(type)) return { outcome: 'not_html' }
    body = await res.text()
  } catch (error) {
    // Disallowed: no request was made to that hop. Unreadable robots.txt: nothing is
    // saved, so the page is retried on a later pass.
    if (error instanceof PublicUrlRequestRefused) return error.verdict === 'deny' ? { outcome: 'disallowed' } : { outcome: 'error', deferred: true }
    if (error instanceof PublicUrlError && error.code === 'RESPONSE_TOO_LARGE') return { outcome: 'too_large' }
    if (isTimeout(error)) return { outcome: 'timeout' }
    return { outcome: 'error' }
  }

  const title = extractTitle(body)
  if (looksLikeLogin(body, title)) return { outcome: 'login' }

  // visibleText keeps <title>'s words, so drop the element before prepending it once.
  const rest = visibleText(body.replace(/<title\b[^>]*>[\s\S]*?<\/title\s*>/i, ' ')).trim()
  // An empty or script-rendered page (ruling R10): nothing to judge, so never a verdict.
  // Contact discovery (extract) still wants a short page: its address is the point.
  if (rest.length < OUTREACH_MIN_PAGE_TEXT && deps.extract !== 'links') return { outcome: 'error' }
  const text = (title ? `${title} ${rest}` : rest).slice(0, OUTREACH_PAGE_TEXT_LIMIT)
  if (deps.extract !== 'links') return { outcome: 'read', title, text }
  const finalUrl = res.url || url
  return {
    outcome: 'read',
    title,
    text,
    links: extractLinks(body, finalUrl),
    emails: extractEmails(body),
    finalUrl,
    lang: extractLang(body),
  }
}
