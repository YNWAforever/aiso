import { describe, expect, it } from 'vitest'
import { boundList, splitList, updateBoundList, MAX_LIST_CHARS } from '@/lib/page-review-lists'
import { planSiteSample } from '@/lib/site-audit-sample'
import catalog from '../fixtures/site-audit-sample.json'

describe('bounded pasted page lists', () => {
  it('splits LF, CRLF and CR, ignores blank lines, and leaves malformed data for the planner to reject', () => {
    expect(splitList(' \n\r\n')).toBeUndefined()
    expect(splitList('\r\n/one\n/two\r/three\r\n\n/bad\tpath')).toEqual(['/one', '/two', '/three', '/bad\tpath'])
  })

  it('clips at a complete line, never turning the start of a long URL into a suggestion', () => {
    const text = `${'/one\r\n'.repeat(8332)}/products/cut-here`
    expect(text.length).toBeGreaterThan(MAX_LIST_CHARS)
    expect(boundList(text)).toEqual({ text: '/one\r\n'.repeat(8332), clipped: true })
    expect(boundList('x'.repeat(MAX_LIST_CHARS + 1))).toEqual({ text: '', clipped: true })
    const exact = 'x'.repeat(MAX_LIST_CHARS)
    expect(boundList(exact)).toEqual({ text: exact, clipped: false })
  })

  it('keeps the shortening notice while a non-empty retained list is still missing its clipped suffix', () => {
    const pasted = '/products/one\n'.repeat(4000)
    const shortened = boundList(pasted)
    expect(shortened.clipped).toBe(true)
    expect(shortened.text.length).toBeLessThan(MAX_LIST_CHARS)
    const afterBackspace = updateBoundList(shortened, shortened.text.slice(0, -1))
    expect(afterBackspace.text).toBe(shortened.text.slice(0, -1))
    expect(afterBackspace.clipped).toBe(true)
    expect(updateBoundList(afterBackspace, '')).toEqual({ text: '', clipped: false })
    expect(updateBoundList({ text: '/products/one', clipped: false }, '/products/two').clipped).toBe(false)
    expect(updateBoundList(shortened, pasted).clipped).toBe(true)
  })

  it('clears the notice only for an empty box or an explicit complete replacement', () => {
    const shortened = boundList('/products/one\n'.repeat(4000))
    expect(updateBoundList(shortened, '/products/final\n/help\n', true)).toEqual({
      text: '/products/final\n/help\n', clipped: false,
    })
    const partialSource = { text: '/a\n/b\n/c\n/d\n', clipped: true }
    expect(updateBoundList(partialSource, '/a\n/changed\n/c\n/d\n')).toEqual({ text: '/a\n/changed\n/c\n/d\n', clipped: true })
    expect(updateBoundList(partialSource, '/new\n/list\n')).toEqual({ text: '/new\n/list\n', clipped: true })
    expect(updateBoundList(partialSource, '/new\n/list\n', true)).toEqual({ text: '/new\n/list\n', clipped: false })
    const sharedTail = shortened.text.slice(0, -'/products/one\n'.length)
    expect(updateBoundList(shortened, sharedTail, true)).toEqual({ text: sharedTail, clipped: false })
    expect(updateBoundList({ text: '', clipped: true }, '/one\n')).toEqual({ text: '/one\n', clipped: false })
  })

  it('keeps the original representative plan including the order, page types and omissions', () => {
    const plan = planSiteSample({
      origin: catalog.origin, sitemapUrls: splitList(catalog.sitemapUrls.join('\r\n')), homepageLinks: splitList(catalog.homepageLinks.join('\n')),
    })
    expect(plan).toEqual(planSiteSample(catalog))
    expect(plan).toMatchObject({ method: 'representative-url-path.v1', inventory: { uniqueEligible: 13, omitted: 5 } })
  })

  it('exposes truncation independently while ignoring both 201st entries', () => {
    const plan = planSiteSample({
      origin: catalog.origin,
      sitemapUrls: splitList('https://catalog.example/contact\n'.repeat(200) + 'https://catalog.example/late'),
      homepageLinks: splitList('\n/help\r\n'.repeat(200) + '/also-late'),
    })
    expect(plan).toMatchObject({ inventory: {
      sitemap: { inspected: 200, state: 'truncated' }, homepageLinks: { inspected: 200, state: 'truncated' },
    } })
    expect(JSON.stringify(plan)).not.toContain('late')
  })
})
