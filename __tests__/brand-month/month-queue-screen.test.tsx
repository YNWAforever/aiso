import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createTranslator, NextIntlClientProvider } from 'next-intl'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

vi.mock('server-only', () => ({}))
const h = vi.hoisted(() => ({
  locale: 'en' as 'en' | 'zh-HK',
  profile: null as unknown,
  rows: [] as unknown[],
  readQueue: vi.fn(),
}))
vi.mock('next-intl/server', () => ({
  getTranslations: async (arg: string | { locale: string; namespace: string }) => {
    const locale = (typeof arg === 'string' ? h.locale : arg.locale) as 'en' | 'zh-HK'
    const namespace = typeof arg === 'string' ? arg : arg.namespace
    return createTranslator({ locale, messages: locale === 'zh-HK' ? zh : en, namespace: namespace as never })
  },
}))
vi.mock('@/lib/auth', () => ({ requireAuth: async () => h.profile }))
vi.mock('@/lib/brand-month/queue', async original => {
  const actual = await original<typeof import('@/lib/brand-month/queue')>()
  return { ...actual, readMonthQueue: h.readQueue }
})

import { MonthQueueScreen } from '@/components/workspace/MonthQueueScreen'

const row = {
  clientId: '11111111-1111-4111-8111-111111111111', brandName: 'Bakery',
  approvalsWaiting: 0, editsUnverified: 0, monthSends: 0, nearCap: false, activeQuestions: 0,
  lastPulseWeek: null, pulseOverdue: false, searchConsole: 'not_connected', lastSync: null, snapshotsPending: false,
  reportMonth: '2026-11', monthlyClose: 'approved' as const,
}
const profile = (plan = 'pro') => ({ id: 'u1', account_id: 'acc', accounts: { plan, status: 'active', stripe_subscription_id: plan === 'pro' ? 'sub_1' : null } })
const render = async (locale: 'en' | 'zh-HK' = 'en') => {
  h.locale = locale
  const messages = locale === 'zh-HK' ? zh : en
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      {await MonthQueueScreen({ params: Promise.resolve({ lang: locale }) })}
    </NextIntlClientProvider>,
  )
}

beforeEach(() => {
  h.locale = 'en'
  h.profile = profile()
  h.rows = [row]
  h.readQueue.mockReset().mockResolvedValue([row])
})

describe('MonthQueueScreen', () => {
  it.each(['en', 'zh-HK'] as const)('passes the monthly close copy and report links through in %s', async locale => {
    const messages = locale === 'zh-HK' ? zh : en
    const html = await render(locale)
    expect(h.readQueue).toHaveBeenCalledWith('acc')
    expect(html).toContain(messages.monthQueue.title)
    expect(html).toContain(messages.monthlyClose.title)
    expect(html).toContain(messages.monthlyClose.states.approved)
    expect(html).toContain(messages.monthlyClose.actions.approved)
    expect(html).toContain(`/${locale}/dashboard/reports/monthly/${row.clientId}?m=2026-11&amp;view=report`)
  })

  it('keeps the plan gate before reading any brand data', async () => {
    h.profile = profile('free')
    const html = await render()
    expect(h.readQueue).not.toHaveBeenCalled()
    expect(html).toContain(en.reports.upgrade_title)
  })
})
