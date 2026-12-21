import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createTranslator, NextIntlClientProvider } from 'next-intl'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

vi.mock('server-only', () => ({}))
const h = vi.hoisted(() => ({
  brands: vi.fn(), reports: vi.fn(), monthly: vi.fn(), queue: vi.fn(), notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND') }),
}))
vi.mock('next-intl/server', () => ({
  getTranslations: async (arg: string | { locale: string; namespace: string }) => {
    const { locale, namespace } = typeof arg === 'string' ? { locale: 'en', namespace: arg } : arg
    return createTranslator({ locale, messages: locale === 'zh-HK' ? zh : en, namespace: namespace as never })
  },
}))
vi.mock('next/navigation', () => ({ notFound: h.notFound, redirect: (href: string) => { throw new Error(`REDIRECT:${href}`) } }))
vi.mock('@/lib/auth', () => ({ requireAuth: async () => ({ id: 'u1', account_id: 'acc', accounts: { plan: 'pro', status: 'active', stripe_subscription_id: 'sub_1' } }) }))
vi.mock('@/lib/workspace/list-owned-brands', () => ({ listOwnedBrands: h.brands }))
vi.mock('@/lib/reports/service', () => ({ listAuthenticatedClientReports: h.reports }))
vi.mock('@/lib/monthly-report/store', () => ({ listMonthlyReports: h.monthly }))
vi.mock('@/lib/brand-month/queue', () => ({ readMonthQueue: h.queue }))

import GuidedReportsPage from '@/app/[lang]/dashboard/reports/page'

const CLIENT = '11111111-1111-4111-8111-111111111111'
type Search = { brand?: string; type?: string; period?: string; view?: string; scanId?: string }
const render = async (search: Search = {}, locale: 'en' | 'zh-HK' = 'en') => {
  const messages = locale === 'zh-HK' ? zh : en
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      {await GuidedReportsPage({ params: Promise.resolve({ lang: locale }), searchParams: Promise.resolve(search) })}
    </NextIntlClientProvider>,
  )
}
const monthlyRow = {
  reportId: 'r1', month: '2026-11', status: 'published' as const, publicSlug: 's'.repeat(32), shareVersion: 3,
  locale: 'en' as const, versionId: 'v1', versionNumber: 2, publishedVersionId: 'v1', publishedVersionNumber: 2, publishedLocale: 'en' as const,
  publishedAt: '2026-12-04T02:00:00.000Z',
}

beforeEach(() => {
  vi.clearAllMocks()
  h.brands.mockResolvedValue([{ id: CLIENT, name: 'Northwind Coffee', domain: 'northwind.example' }])
  h.reports.mockResolvedValue({ reports: [] })
  h.monthly.mockResolvedValue([])
  h.queue.mockResolvedValue([])
})

describe('account Reports library', () => {
  it('lists scan, monthly and combined reports with canonical links and one create action', async () => {
    h.reports.mockResolvedValue({ reports: [{
      id: 'report-row-1', status: 'published', latestVersionNumber: 1, publishedVersionNumber: 1,
      publishedAt: '2026-11-20T02:00:00.000Z', firstViewedAt: null, lastViewedAt: null, viewCount: 0, ctaClickCount: 0,
    }] })
    h.monthly.mockResolvedValue([monthlyRow])
    const html = await render()
    expect(h.reports).toHaveBeenCalledWith(CLIENT)
    expect(h.monthly).toHaveBeenCalledWith('acc', CLIENT)
    expect(html).toContain(en.operatingLoop.reports.title)
    expect(html).toContain(`href="/en/dashboard/reports/report-row-1"`)
    expect(html).toContain(`href="/en/dashboard/reports/monthly/${CLIENT}?m=2026-11&amp;view=report"`)
    expect(html).toContain(`href="/en/dashboard/reports/combined/${CLIENT}"`)
    expect(html).toContain(`href="/en/dashboard/reports/new?brand=${CLIENT}"`)
    expect(html).toContain('November 2026')
    expect(html).toContain('Create report')
  })

  it('filters to monthly reports without reading scan reports and keeps the selected brand in the filter', async () => {
    const html = await render({ brand: CLIENT, type: 'monthly', period: '2026-11' })
    expect(h.monthly).toHaveBeenCalledWith('acc', CLIENT)
    expect(h.reports).not.toHaveBeenCalled()
    expect(html).toContain('value="2026-11"')
    expect(html).toContain(`action="/en/dashboard/reports"`)
    expect(html).toContain('name="brand"')
    expect(html).toContain('name="type"')
    expect(html).toContain('name="period"')
  })

  it('renders Traditional Chinese copy for the zh-HK library', async () => {
    h.monthly.mockResolvedValue([monthlyRow])
    const html = await render({}, 'zh-HK')
    expect(html).toContain(zh.operatingLoop.reports.title)
    expect(html).toContain(zh.operatingLoop.reports.create)
    expect(html).toContain('2026年11月')
  })

  it('fails closed to an unavailable notice when a list cannot be read instead of claiming an empty library', async () => {
    h.monthly.mockRejectedValue(new Error('PRIVATE_SENTINEL'))
    const html = await render({ type: 'monthly' })
    expect(html).toContain(en.operatingLoop.reports.unavailable)
    expect(html).not.toContain('PRIVATE_')
    expect(html).not.toContain(en.operatingLoop.reports.emptyTitle)
  })

  it('routes view=this-month to the cross-brand monthly close queue with report links', async () => {
    h.queue.mockResolvedValue([{
      clientId: CLIENT, brandName: 'Northwind Coffee', approvalsWaiting: 0, editsUnverified: 0, monthSends: 0, nearCap: false,
      activeQuestions: 0, lastPulseWeek: null, pulseOverdue: false, searchConsole: 'not_connected', lastSync: null,
      snapshotsPending: false, reportMonth: '2026-12', monthlyClose: 'approved',
    }])
    const html = await render({ view: 'this-month' })
    expect(h.queue).toHaveBeenCalledWith('acc')
    expect(html).toContain(en.monthlyClose.states.approved)
    expect(html).toContain(en.monthlyClose.actions.approved)
    expect(html).toContain(`href="/en/dashboard/reports/monthly/${CLIENT}?m=2026-12&amp;view=report"`)
  })
})
