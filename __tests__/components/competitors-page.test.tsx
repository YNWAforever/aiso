import { createTranslator } from 'next-intl'
import { describe, expect, it, vi } from 'vitest'

import { renderWithIntl } from '@/__tests__/helpers/intl'
import CompetitorsPage from '@/app/[lang]/dashboard/[clientId]/competitors/page'
import type { OwnedPulse } from '@/lib/workspace/load-owned-pulse'
import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'

const { getTranslations, loadOwnedPulse } = vi.hoisted(() => ({
  getTranslations: vi.fn(),
  loadOwnedPulse: vi.fn(),
}))
vi.mock('next-intl/server', () => ({ getTranslations }))
vi.mock('@/lib/auth', () => ({ requireAuth: async () => ({ account_id: 'account-a' }) }))
vi.mock('@/lib/db', () => ({ db: () => vi.fn() }))
vi.mock('@/lib/competitors/store', () => ({ listCompetitors: async () => [] }))
vi.mock('@/lib/workspace/load-owned-pulse', () => ({ loadOwnedPulse }))

describe.each([['en', en], ['zh-HK', zhHK]] as const)('competitor editor evidence in %s', (lang, messages) => {
  async function render(status: 'ok' | 'error') {
    getTranslations.mockImplementation(async (namespace: 'competitors' | 'pulseView') =>
      createTranslator({ locale: lang, messages, namespace }),
    )
    loadOwnedPulse.mockResolvedValue({
      client: { id: 'client-a', brand_name: 'Acme' },
      observations: { status: 'ok', data: [] },
      missed: { status: 'ok', data: [] },
      prompts: { status: 'ok', data: [] },
      competitors: { status, data: { rows: [], weeks: [], ambiguous: false } },
    } satisfies OwnedPulse)
    const page = await CompetitorsPage({ params: Promise.resolve({ lang, clientId: 'client-a' }) })
    return renderWithIntl(page, lang)
  }

  it('shows the unavailable message after a failed read', async () => {
    const html = await render('error')
    expect(html).toContain(messages.pulseView.error)
    expect(html).not.toContain(messages.competitors.share_empty)
  })

  it('shows the empty message after a successful read without a denominator', async () => {
    const html = await render('ok')
    expect(html).toContain(messages.competitors.share_empty)
    expect(html).not.toContain(messages.pulseView.error)
  })
})
