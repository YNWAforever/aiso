import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SmeSectionTabs } from '@/components/dashboard/shell/SmeSectionTabs'
import { renderWithIntl } from '@/__tests__/helpers/intl'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const clientId = '11111111-1111-4111-8111-111111111111'
const nav = vi.hoisted(() => ({
  pathname: '/en/dashboard/11111111-1111-4111-8111-111111111111',
  search: new URLSearchParams(),
  params: { lang: 'en', clientId: '11111111-1111-4111-8111-111111111111' } as { lang: string; clientId: string; scanId?: string },
}))

vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => nav.search,
  useParams: () => nav.params,
}))

const base = `/en/dashboard/${clientId}`

function show(input: { pathname: string; step?: string; locale?: string }) {
  nav.pathname = input.pathname
  nav.search = new URLSearchParams(input.step ? { step: input.step } : {})
  nav.params = { lang: input.locale ?? 'en', clientId }
  return renderWithIntl(<SmeSectionTabs />, input.locale ?? 'en')
}

beforeEach(() => { nav.search = new URLSearchParams() })

describe('SME section tabs', () => {
  it('shows the What AI says tabs with the visibility one active for ?step=monitor', () => {
    const html = show({ pathname: base, step: 'monitor' })
    expect(html).toContain('What AI says')
    for (const label of ['Visibility', 'AI answer log', 'Cited sources', 'Competitors', 'Monitored questions']) expect(html).toContain(label)
    expect(html).toContain(`${base}?step=monitor`)
    expect(html).toContain(`${base}/observations`)
    expect(html).toMatch(new RegExp(`<a[^>]*aria-current="page"[^>]*>${en.smeTabs.visibility}</a>`))
  })

  it('shows the Improve tabs with the page URL matching the active tab', () => {
    const current = (label: string) => new RegExp(`<a[^>]*aria-current="page"[^>]*>${label}</a>`)
    expect(show({ pathname: `${base}/observations` })).toMatch(current(en.smeTabs.answers))
    expect(show({ pathname: base, step: 'scan' })).toMatch(current(en.smeTabs.scan))
    expect(show({ pathname: base, step: 'results' })).toMatch(current(en.smeTabs.results))
    expect(show({ pathname: `${base}/opportunities` })).toMatch(current(en.smeTabs.suggestions))
    expect(show({ pathname: `${base}/tasks` })).toMatch(current(en.smeTabs.todos))
    expect(show({ pathname: `${base}/tasks` })).toContain(`${base}?step=improve`)
  })

  it('retains the selected scan only on tabs that can open that scan', () => {
    nav.pathname = base
    nav.params = { lang: 'en', clientId }
    nav.search = new URLSearchParams({ step: 'results', scanId: 'older-scan', url: 'https://example.test' })
    const html = renderWithIntl(<SmeSectionTabs />)
    for (const step of ['scan', 'results', 'improve']) expect(html).toContain(`href="${base}?step=${step}&amp;scanId=older-scan"`)
    expect(html).toContain(`href="${base}/tasks"`)
    expect(html).not.toContain('example.test')
    nav.pathname = `${base}/reports/new`
    const reports = renderWithIntl(<SmeSectionTabs />)
    expect(reports).toContain(`href="${base}/reports?scanId=older-scan"`)
    expect(reports).toContain(`href="${base}/reports?kind=monthly&amp;scanId=older-scan"`)
    expect(reports).toContain('href="/en/dashboard/this-month"')
  })

  it('prioritizes the scan in the detail route over a stale query selection', () => {
    nav.pathname = `${base}/result/route-scan`
    nav.search = new URLSearchParams({ scanId: 'stale-scan' })
    nav.params = { lang: 'en', clientId, scanId: 'route-scan' }
    const html = renderWithIntl(<SmeSectionTabs />)
    expect(html).toContain(`href="${base}?step=improve&amp;scanId=route-scan"`)
    expect(html).toMatch(new RegExp(`<a[^>]*aria-current="page"[^>]*>${en.smeTabs.results}</a>`))
    expect(html).not.toContain('stale-scan')
  })

  it.each(['month', 'month/report'])('keeps the chosen month when returning from %s', segment => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
      nav.pathname = `${base}/${segment}`
      nav.params = { lang: 'en', clientId }
      nav.search = new URLSearchParams({ m: '2026-10' })
      const html = renderWithIntl(<SmeSectionTabs />)
      expect(html).toContain(`href="${base}/month?m=2026-10"`)
      expect(html).toContain(`href="${base}/reports"`)
      expect(html).toContain('href="/en/dashboard/this-month"')
      nav.search.set('m', '2024-01')
      expect(renderWithIntl(<SmeSectionTabs />)).toContain(`href="${base}/reports?kind=monthly"`)
    } finally {
      vi.useRealTimers()
    }
  })

  it('renders the Reports tabs and links the account queue', () => {
    const html = show({ pathname: `${base}/month` })
    expect(html).toContain(en.smeTabs.reports)
    expect(html).toMatch(new RegExp(`<a[^>]*aria-current="page"[^>]*>${en.smeTabs.monthlyReport}</a>`))
    expect(html).toContain('/en/dashboard/this-month')
    expect(show({ pathname: `${base}/reports` })).toMatch(new RegExp(`<a[^>]*aria-current="page"[^>]*>${en.smeTabs.shareableReports}</a>`))
  })

  it('renders nothing for Today, Chat or account pages', () => {
    expect(show({ pathname: base })).toBe('')
    expect(show({ pathname: base, step: 'roi' })).toBe('')
    expect(show({ pathname: `${base}/studio` })).toBe('')
    expect(show({ pathname: `${base}/entities` })).toBe('')
  })

  it('uses the reader’s language for both the tabs and the section label', () => {
    const html = show({ pathname: `/zh-HK/dashboard/${clientId}/citations`, locale: 'zh-HK' })
    expect(html).toContain(zh.smeTabs.whatAiSays)
    expect(html).toContain(zh.smeTabs.citations)
    expect(html).toMatch(new RegExp(`<a[^>]*aria-current="page"[^>]*>${zh.smeTabs.citations}</a>`))
  })
})
