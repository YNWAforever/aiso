import { parse } from 'parse5'

type HtmlNode = { nodeName: string; attrs?: { name: string; value: string }[]; childNodes?: HtmlNode[] }
const childNodes = (node: HtmlNode | undefined): HtmlNode[] => node?.childNodes ?? []
const isElement = (node: HtmlNode, name: string) => node.nodeName === name
const attr = (node: HtmlNode, name: string) => node.attrs?.find(item => item.name === name)?.value

/**
 * Redirects a reader would follow, for servers that answer a URL with a stub
 * page instead of an HTTP redirect.
 *
 * Some sites — ASP.NET ones especially — answer their root with a 200 carrying
 * only `<meta http-equiv="refresh" content="0; URL=…">`. A client follows it and
 * sees the real page; anything that reads the response body without following it
 * sees an empty page and concludes the site says nothing.
 */

/** Text a reader would see, without scripts, styles or comments. */
export function visibleText(html: string): string {
  return html.replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[^]*?-->/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Below this, the page is a stub rather than something a reader could use. */
const STUB_TEXT_LIMIT = 20

/**
 * The destination of an immediate redirect stub, or null.
 *
 * Null for anything a reader could actually read: a real page that also carries
 * a refresh, a delayed refresh (a "you will be redirected" notice), more than one
 * refresh, a destination carrying credentials or a query string, a `<base>` that
 * would move a relative destination, or a loop back to this same page. Whether
 * the destination is reachable at all is the caller's problem — the fetcher
 * revalidates every hop and bounds how many it will take.
 */
export function readImmediateHtmlRedirect(html: string, page: URL): URL | null {
  if (!/\brefresh\b/i.test(html) || visibleText(html).length >= STUB_TEXT_LIMIT) return null
  const root = childNodes(parse(html) as unknown as HtmlNode).find(node => isElement(node, 'html'))
  const head = childNodes(root).find(node => isElement(node, 'head'))
  const headElements = childNodes(head)
  // A relative destination resolves against <base>, which is not the page we read.
  if (headElements.some(node => isElement(node, 'base') && attr(node, 'href') !== undefined)) return null
  const redirects = headElements.filter(node => isElement(node, 'meta')
    && attr(node, 'http-equiv')?.trim().toLowerCase() === 'refresh')
  if (redirects.length !== 1) return null
  const content = attr(redirects[0], 'content') ?? ''
  // Only an immediate redirect. `content="5; url=…"` is a notice, not a stub.
  const match = /^\s*0\s*;\s*url\s*=\s*(?:"([^"]+)"|'([^']+)'|([^"'<>]+))\s*$/i.exec(content)
  if (!match) return null
  const destination = URL.parse((match[1] ?? match[2] ?? match[3]).trim(), page)
  if (!destination || destination.username || destination.password || destination.search) return null
  destination.hash = ''
  return destination.href === page.href ? null : destination
}
