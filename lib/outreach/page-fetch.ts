import { appOrigin } from '@/lib/app-origin'
import { visibleText } from '@/lib/checks/visibleText'
import { OUTREACH_PAGE_TEXT_LIMIT, OUTREACH_USER_AGENT_TOKEN } from '@/lib/pulse/limits'
import { PublicUrlError, type PublicUrlFetch } from '@/lib/security/public-url'
import type { PageCheckOutcome } from '@/lib/outreach/vocabulary'
import type { RobotsCacheEntry, robotsVerdict } from '@/lib/outreach/robots'

// Reads one cited page for the outreach check. Every failure is an honest
// outcome: a page we could not read must never look like "brand not named".

export type ReadCitedPageDeps = {
  fetcher: PublicUrlFetch
  robots: typeof robotsVerdict
  robotsCache: Map<string, RobotsCacheEntry>
}

export type ReadCitedPageResult =
  | { outcome: Exclude<PageCheckOutcome, 'read'>; deferred?: true }
  | { outcome: 'read'; title: string | null; text: string }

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

export async function readCitedPage(url: string, deps: ReadCitedPageDeps): Promise<ReadCitedPageResult> {
  const verdict = await deps.robots(url, deps.fetcher, deps.robotsCache)
  if (verdict === 'disallowed') return { outcome: 'disallowed' }
  // Unreadable robots.txt: no page fetch, and no saved row, so it is retried.
  if (verdict === 'unreadable') return { outcome: 'error', deferred: true }

  let res: Response
  let body: string
  try {
    res = await deps.fetcher(url, {
      headers: { 'user-agent': userAgent(), accept: 'text/html,application/xhtml+xml' },
    })
    // The fetcher follows redirects itself. When the page that answered is not the
    // cited URL, its own robots.txt decides too (ruling R6): a cited link must not
    // carry us onto a page its site disallows.
    const finalUrl = res.url || url
    if (finalUrl !== url) {
      const finalVerdict = await deps.robots(finalUrl, deps.fetcher, deps.robotsCache)
      if (finalVerdict !== 'allowed') {
        await res.body?.cancel().catch(() => {})
        return finalVerdict === 'disallowed' ? { outcome: 'disallowed' } : { outcome: 'error', deferred: true }
      }
    }
    if (res.status === 401 || res.status === 403) return { outcome: 'blocked' }
    if (res.status < 200 || res.status >= 300) return { outcome: 'error' }
    const type = (res.headers.get('content-type') ?? '').toLowerCase()
    if (!/^(text\/html|application\/xhtml\+xml)\b/.test(type)) return { outcome: 'not_html' }
    body = await res.text()
  } catch (error) {
    if (error instanceof PublicUrlError && error.code === 'RESPONSE_TOO_LARGE') return { outcome: 'too_large' }
    if (isTimeout(error)) return { outcome: 'timeout' }
    return { outcome: 'error' }
  }

  const title = extractTitle(body)
  if (looksLikeLogin(body, title)) return { outcome: 'login' }

  // visibleText keeps <title>'s words, so drop the element before prepending it once.
  const rest = visibleText(body.replace(/<title\b[^>]*>[\s\S]*?<\/title\s*>/i, ' '))
  const text = (title ? `${title} ${rest}` : rest).slice(0, OUTREACH_PAGE_TEXT_LIMIT)
  return { outcome: 'read', title, text }
}
