import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { NextIntlClientProvider } from 'next-intl'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { CompetitorsEditor } from '@/components/dashboard/CompetitorsEditor'
import type { CompetitorView } from '@/lib/competitors/client'

function messages(locale: 'en' | 'zh-HK') {
  return JSON.parse(readFileSync(join(process.cwd(), `messages/${locale}.json`), 'utf8'))
}

const saved: CompetitorView = {
  id: 'comp-1', name: 'HSBC Holdings', aliases: ['HSBC', '匯豐'], domains: ['hsbc.com.hk'],
  created_at: '2026-10-10T00:00:00Z', updated_at: '2026-10-10T00:00:00Z',
}
const legacy: CompetitorView = { id: null, name: 'Hang Seng Bank', aliases: [], domains: [], created_at: null, updated_at: null }
const second: CompetitorView = {
  id: 'comp-2', name: 'Morgan Stanley', aliases: [], domains: ['morganstanley.com'],
  created_at: '2026-10-11T00:00:00Z', updated_at: '2026-10-11T00:00:00Z',
}

function render(competitors: CompetitorView[], locale: 'en' | 'zh-HK' = 'en', max = 10) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messages(locale)} timeZone="UTC">
      <CompetitorsEditor clientId="client-1" initialCompetitors={competitors} max={max} />
    </NextIntlClientProvider>,
  )
}

describe('CompetitorsEditor', () => {
  it('shows each competitor with its spellings and websites as editable text', () => {
    const html = render([saved])
    expect(html).toContain('value="HSBC Holdings"')
    expect(html).toContain('value="HSBC, 匯豐"')
    expect(html).toContain('value="hsbc.com.hk"')
    expect(html).toContain('1 of 10 competitors')
  })

  it('marks a name added during onboarding as not yet saved', () => {
    const html = render([legacy])
    expect(html).toContain('Hang Seng Bank')
    expect(html).toContain('Added during setup. Save to add other spellings or websites.')
    expect(render([saved])).not.toContain('Added during setup')
  })

  it('labels every input and names each action after its competitor', () => {
    const html = render([saved])
    const ids = [...html.matchAll(/<input[^>]*id="([^"]+)"/g)].map(m => m[1])
    expect(ids.length).toBeGreaterThanOrEqual(6)
    for (const id of ids) expect(html).toContain(`for="${id}"`)
    expect(html).toContain('aria-label="Save HSBC Holdings"')
    expect(html).toContain('aria-label="Remove HSBC Holdings"')
    expect(html).toMatch(/aria-describedby="[^"]+-aliases-hint"/)
  })

  it('renders in Traditional Chinese from the zh-HK catalogue', () => {
    const html = render([saved, legacy], 'zh-HK')
    expect(html).toContain('其他寫法')
    expect(html).toContain('2 / 10 個競爭對手')
    expect(html).toContain('aria-label="移除 HSBC Holdings"')
    expect(html).toContain('於設定時加入')
  })

  it('shows the empty state and keeps the add form usable', () => {
    const html = render([])
    expect(html).toContain('No competitors yet.')
    expect(html).toContain('Add competitor')
    expect(html).not.toMatch(/<fieldset[^>]*disabled/)
  })

  it('disables adding at the limit and says why', () => {
    const full = Array.from({ length: 2 }, (_, i) => ({ ...saved, id: `c${i}`, name: `Brand ${i}` }))
    const html = render(full, 'en', 2)
    expect(html).toMatch(/<fieldset[^>]*disabled[^>]*>(?:(?!<\/fieldset>).)*Add a competitor/s)
    expect(html).toContain('You can track up to 2 competitors.')
  })

  it('never renders a raw message key', () => {
    for (const locale of ['en', 'zh-HK'] as const) {
      expect(render([saved, legacy], locale)).not.toMatch(/competitors\.|err_|_label|_hint/)
      expect(render([saved, second], locale)).not.toMatch(/competitors\.|err_|_label|_hint/)
    }
  })

  it('offers a reviewed merge only between saved competitors, in both locales', () => {
    const html = render([saved, second])
    expect(html).toContain('Merge HSBC Holdings into')
    expect(html).toContain('Merge Morgan Stanley into')
    expect(html).toContain('<option value="comp-2">Morgan Stanley</option>')
    expect(html).toContain('<option value="comp-1">HSBC Holdings</option>')
    expect(html).toContain('Choose a competitor')
    expect(html).toContain('aria-label="Review merging HSBC Holdings"')
    const mergeIds = [...html.matchAll(/<select[^>]*id="([^"]+)"/g)].map(match => match[1])
    expect(mergeIds).toHaveLength(2)
    for (const id of mergeIds) expect(html).toContain(`for="${id}"`)
    expect(render([saved, legacy])).not.toContain('Merge HSBC Holdings into')

    const zh = render([saved, second], 'zh-HK')
    expect(zh).toContain('將 HSBC Holdings 合併至')
    expect(zh).toContain('檢視合併 Morgan Stanley')
    expect(zh).toContain('選擇競爭對手')
  })

  it('offers a live website check where a website exists, and names what its absence costs', () => {
    // Citation attribution is by domain: a competitor with no website cannot be
    // credited, so the editor says so and offers a check when there is one.
    const html = render([saved, { ...saved, id: 'comp-2', name: 'No Site Co', domains: [] }])
    expect(html).toContain('aria-label="Check the website for HSBC Holdings"')
    expect(html).not.toContain('aria-label="Check the website for No Site Co"')
    expect(html).toContain('No website saved, so a cited page can&#x27;t be credited to this competitor.')
    // An onboarding-only name is not saved yet, so it gets the badge instead.
    expect(render([legacy])).not.toContain('No website saved')
    const zh = render([saved, { ...saved, id: 'comp-2', name: 'No Site Co', domains: [] }], 'zh-HK')
    expect(zh).toContain('aria-label="檢查 HSBC Holdings 的網站"')
    expect(zh).toContain('未儲存網站')
  })
})
