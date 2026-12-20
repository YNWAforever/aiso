import { createTranslator } from 'next-intl'
import { describe, expect, it, vi } from 'vitest'

import { renderWithIntl } from '@/__tests__/helpers/intl'
import CompetitorsPage from '@/app/[lang]/dashboard/[clientId]/monitor/competitors/page'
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
  type Comparison = NonNullable<OwnedPulse['competitors']>['data']
  const empty: Comparison = { rows: [], weeks: [], ambiguous: false }
  const rows: Comparison['rows'] = [
    { key: null, name: null, kind: 'brand', mentions: 1, answers: 3 },
    { key: 'competitor:morgan stanley', name: 'Morgan Stanley', kind: 'competitor', mentions: 2, answers: 3 },
  ]

  async function render(status: 'ok' | 'error', data: Comparison = empty) {
    getTranslations.mockImplementation(async (namespace: 'competitors' | 'pulseView') =>
      createTranslator({ locale: lang, messages, namespace }),
    )
    loadOwnedPulse.mockResolvedValue({
      client: { id: 'client-a', brand_name: 'Acme' },
      observations: { status: 'ok', data: [] },
      missed: { status: 'ok', data: [] },
      prompts: { status: 'ok', data: [] },
      competitors: { status, data },
    } satisfies OwnedPulse)
    const page = await CompetitorsPage({ params: Promise.resolve({ lang, clientId: 'client-a' }) })
    return renderWithIntl(page, lang)
  }

  it('shows the unavailable message after a failed read', async () => {
    const html = await render('error')
    expect(html).toContain(messages.pulseView.error)
    expect(html).not.toContain(messages.competitors.share_empty)
    expect(html).not.toContain(messages.competitors.share_note.replace('{answers}', '3'))
  })

  it('shows the empty message after a successful read without a denominator', async () => {
    const html = await render('ok')
    expect(html).toContain(messages.competitors.share_empty)
    expect(html).not.toContain(messages.pulseView.error)
  })

  it('reuses the measured eligible scope caption and bar label when weeks exist', async () => {
    const html = await render('ok', {
      rows,
      weeks: ['2026-10-12', '2026-10-05'],
      ambiguous: true,
    })
    const scope = messages.pulseView.signals.competitors.scope
      .replace('{answers}', '3').replace('{from}', '2026-10-05').replace('{to}', '2026-10-12')
    const barLabel = messages.competitors.share_bar_label_eligible
      .replace('{name}', 'Morgan Stanley').replace('{share}', '66.7')
      .replace('{answers}', '3').replace('{from}', '2026-10-05').replace('{to}', '2026-10-12')

    expect(html).toContain(scope)
    expect(html).toContain(`aria-label="${barLabel}"`)
    expect(html).not.toContain(messages.competitors.share_note.replace('{answers}', '3'))
  })

  it('keeps the legacy note and bar label when the comparison has no weeks', async () => {
    const html = await render('ok', { rows, weeks: [], ambiguous: false })
    const legacyLabel = messages.competitors.share_bar_label
      .replace('{name}', 'Morgan Stanley').replace('{share}', '66.7')

    expect(html).toContain(messages.competitors.share_note.replace('{answers}', '3'))
    expect(html).toContain(`aria-label="${legacyLabel}"`)
    expect(html).not.toContain(messages.pulseView.signals.competitors.scope
      .replace('{answers}', '3').replace('{from}', '').replace('{to}', ''))
  })
})
