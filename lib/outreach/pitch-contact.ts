import { registrableDomain } from '@/lib/citations/normalize'
import type { readCitedPage, ReadCitedPageDeps, ReadCitedPageResult } from '@/lib/outreach/page-fetch'

// Finds one published contact address for a pitch target: on the target page
// itself, else on a single contact page. Never guesses an address.

const DROP_LOCAL = /^(no-?reply|donotreply|privacy|abuse|dmca|legal|postmaster|mailer-daemon|webmaster)$/
const IMAGE_EXT = /\.(png|jpe?g|gif|svg|webp)$/i
const PREFERRED = ['editor', 'editorial', 'news', 'tips', 'press', 'contact', 'hello', 'info']
const CONTACT_RE = /contact|about|write-for-us|contribute|advertis|submit|聯絡|聯繫|联系|關於|投稿|廣告/i
const CONTACT_PAGE_MIN_MS = 8000

function rank(email: string): number {
  const i = PREFERRED.indexOf(email.split('@')[0])
  return i === -1 ? PREFERRED.length : i
}

export function pickContactEmail(emails: string[], pageDomain: string, opts: { allowOffDomain: boolean }): string | null {
  const usable = emails
    .map(e => e.trim().toLowerCase())
    .filter(e => {
      if (!e || e.includes('[email') || e.includes('protected]') || IMAGE_EXT.test(e)) return false
      const at = e.lastIndexOf('@')
      return at > 0 && !DROP_LOCAL.test(e.slice(0, at))
    })
  const onDomain = usable.filter(e => registrableDomain(e.slice(e.lastIndexOf('@') + 1)) === pageDomain)
  const pool = onDomain.length ? onDomain : opts.allowOffDomain ? usable : []
  // Array.prototype.sort is stable, so ties keep page order.
  return [...pool].sort((a, b) => rank(a) - rank(b))[0] ?? null
}

export function findContactPageUrl(links: { href: string; text: string }[], pageUrl: string): string {
  const page = new URL(pageUrl)
  const domain = registrableDomain(page.hostname)
  const strip = (u: URL) => `${u.origin}${u.pathname}`
  const candidates: { href: string; byText: boolean }[] = []
  for (const l of links) {
    let u: URL
    try { u = new URL(l.href, pageUrl) } catch { continue }
    if (registrableDomain(u.hostname) !== domain || strip(u) === strip(page)) continue
    const byText = CONTACT_RE.test(l.text)
    if (byText || CONTACT_RE.test(u.pathname)) candidates.push({ href: u.href, byText })
  }
  return (candidates.find(c => c.byText) ?? candidates[0])?.href ?? new URL('/contact', pageUrl).href
}

export async function discoverContact(
  page: { url: string; read: ReadCitedPageResult | null },
  deps: { readPage: typeof readCitedPage; readDeps: ReadCitedPageDeps; deadlineAt: number; now: () => number },
): Promise<{ email: string; source: 'page' | 'contact_page'; foundOn: string } | null> {
  const domain = registrableDomain(new URL(page.url).hostname)
  const read = page.read?.outcome === 'read' ? page.read : null
  const onPage = read ? pickContactEmail(read.emails ?? [], domain, { allowOffDomain: true }) : null
  if (onPage) return { email: onPage, source: 'page', foundOn: read?.finalUrl ?? page.url }

  if (deps.deadlineAt - deps.now() < CONTACT_PAGE_MIN_MS) return null
  const contactUrl = findContactPageUrl(read?.links ?? [], read?.finalUrl ?? page.url)
  const res = await deps.readPage(contactUrl, { ...deps.readDeps, extract: 'links' })
  if (res.outcome !== 'read') return null
  const email = pickContactEmail(res.emails ?? [], domain, { allowOffDomain: false })
  return email ? { email, source: 'contact_page', foundOn: res.finalUrl ?? contactUrl } : null
}
