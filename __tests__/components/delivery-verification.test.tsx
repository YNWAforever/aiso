import { readFileSync } from 'node:fs'
import { NextIntlClientProvider } from 'next-intl'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DeliveryVerificationPanelView } from '@/components/delivery/DeliveryVerification'
import type { DeliveryVerificationView } from '@/lib/delivery/verification'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const spec = readFileSync('docs/superpowers/specs/2026-12-17-delivery-verification-design.md', 'utf8')
const copyRows = [...spec.matchAll(/^\| `deliveryVerification\.([^`]+)` \| `([^`]+)` \| `([^`]+)` \|/gm)]
const checkedAt = '2026-12-17T12:10:00.123456Z'
const nextCheckAt = '2026-12-17T12:11:00Z'
const ready: DeliveryVerificationView = {
  versionId: 'version-id', contentHash: 'a'.repeat(64), canCheck: true, block: null,
  nextCheckAt: null, delivery: { state: 'exported', at: checkedAt }, check: null,
}
const noop = () => {}
const markup = (text: string) => renderToString(<>{text}</>)
const buttons = (html: string) => html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? []

describe.each([
  { locale: 'en', messages: en, column: 2 },
  { locale: 'zh-HK', messages: zh, column: 3 },
])('delivery verification in $locale', ({ locale, messages, column }) => {
  const copy = Object.fromEntries(copyRows.map(row => [row[1], row[column]]))
  const render = (props: Partial<Parameters<typeof DeliveryVerificationPanelView>[0]> = {}) => renderToString(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <DeliveryVerificationPanelView view={ready} loading={false} busy={false} error={null}
        onCheck={noop} onRefresh={noop} {...props} />
    </NextIntlClientProvider>,
  )
  const control = (html: string, key: string) => buttons(html).find(button => button.endsWith(`>${markup(copy[key])}</button>`))

  it('matches every deliveryVerification catalogue entry to the design', () => {
    expect(copyRows).toHaveLength(42)
    const expected: Record<string, string | Record<string, string>> = {}
    for (const [key, text] of Object.entries(copy)) {
      const [group, subkey] = key.split('.')
      if (subkey) ((expected[group] ??= {}) as Record<string, string>)[subkey] = text
      else expected[group] = text
    }
    expect(messages).toHaveProperty('deliveryVerification', expected)
  })

  it('shows one labelled progress list in order and keeps both actions secondary and keyboard-accessible', () => {
    const html = render()
    for (const key of ['title', 'intro', 'deliveryState.exported', 'checkState.unchecked', 'limitation']) {
      expect(html).toContain(markup(copy[key]))
    }
    const lists = html.match(/<ol\b[^>]*>[\s\S]*?<\/ol>/g) ?? []
    expect(lists).toHaveLength(1)
    expect(lists[0]).toContain(`aria-label="${copy.progressLabel}"`)
    const steps = lists[0]?.match(/<li\b[^>]*>[\s\S]*?<\/li>/g) ?? []
    expect(steps).toHaveLength(3)
    for (const [i, key] of ['steps.approved', 'steps.delivery', 'steps.live'].entries()) {
      expect(steps[i]).toContain(`>${copy[key]}<`)
    }
    for (const key of ['refresh', 'check']) {
      const button = control(html, key)
      expect(button).toContain('type="button"')
      expect(button).toContain('min-h-11')
      expect(button).toContain('focus-visible:')
      expect(button).not.toContain('disabled=""')
      expect(button).not.toContain('bg-primary')
    }
    expect(html).not.toMatch(/deliveryVerification\.|role="alert"/)
  })

  it('shows a precise semantic delivery time separately from a different check time', () => {
    const deliveryAt = '2026-12-17T12:09:58.123456Z'
    const checkAt = '2026-12-17T12:10:00.654321Z'
    const html = render({ view: { ...ready, delivery: { state: 'self_reported', at: deliveryAt },
      check: { outcome: 'found', state: 'confirmed', checkedAt: checkAt, structuredData: 'pass' } } })
    const deliveryTime = `<time dateTime="${deliveryAt}">2026-12-17 12:09:58.123456 UTC</time>`
    const checkResult = markup(copy['checkState.confirmed'].replace('{time}', '2026-12-17 12:10:00.654321 UTC'))
    expect(html).toContain(deliveryTime)
    expect(html).toContain(checkResult)
    expect(html.indexOf(deliveryTime)).toBeLessThan(html.indexOf(checkResult))
    expect(html.match(/<time\b/g)).toHaveLength(1)
  })

  it('omits the delivery time when the route has no timestamp', () => {
    const html = render({ view: { ...ready, delivery: { state: 'handoff_sent', at: null }, check: null } })
    expect(html).toContain(markup(copy['deliveryState.handoff_sent']))
    expect(html).not.toContain('<time')
  })

  it('announces loading and checking and locks checks until ready', () => {
    const loading = render({ view: null, loading: true })
    expect(loading).toMatch(new RegExp(`role="status"[^>]*>${copy.loading}<`))
    expect(loading).not.toContain(markup(copy['deliveryState.none']))
    expect(control(loading, 'check')).toContain('disabled=""')
    const busy = render({ busy: true })
    expect(busy).toMatch(new RegExp(`role="status"[^>]*>${copy.checking}<`))
    expect(control(busy, 'checking')).toContain('disabled=""')
    expect(control(busy, 'refresh')).toContain('disabled=""')
  })

  it('announces a read error, keeps refresh available and shows no invented progress', () => {
    const html = render({ view: null, error: 'unavailable' })
    expect(html).toMatch(new RegExp(`role="alert"[^>]*>${markup(copy.unavailable)}<`))
    expect(control(html, 'refresh')).not.toContain('disabled=""')
    expect(control(html, 'check')).toContain('disabled=""')
    expect(html).not.toContain(markup(copy['checkState.unchecked']))
    expect(html).not.toContain('deliveryVerification.')
  })

  it.each(['no_delivery', 'too_soon', 'domain_unverified', 'no_edit_spec', 'not_approved', 'superseded'] as const)(
    'disables the check and displays the %s reason', block => {
      const html = render({ view: { ...ready, block, canCheck: false,
        nextCheckAt: block === 'too_soon' ? nextCheckAt : null,
        delivery: block === 'no_delivery' ? { state: 'none', at: null } : ready.delivery,
      } })
      expect(html).toContain(markup(copy[`block.${block}`].replace('{time}', '2026-12-17 12:11:00 UTC')))
      if (block === 'no_delivery') expect(html).toContain(copy['deliveryState.none'])
      expect(control(html, 'check')).toContain('disabled=""')
      expect(control(html, 'refresh')).not.toContain('disabled=""')
      expect(html).not.toContain('deliveryVerification.')
    },
  )

  it.each([
    ['found', 'confirmed'], ['missing', 'not_matched'], ['fetch_failed', 'unavailable'],
  ] as const)('announces %s as %s independently of the self-reported delivery', (outcome, state) => {
    const html = render({ view: { ...ready, delivery: { state: 'self_reported', at: checkedAt },
      check: { outcome, state, checkedAt, structuredData: null },
    } })
    const result = markup(copy[`checkState.${state}`].replace('{time}', '2026-12-17 12:10:00.123456 UTC'))
    expect(html).toContain(`role="status">${result}<`)
    expect(html).toContain(copy['deliveryState.self_reported'])
    expect(html).not.toContain(copy['deliveryState.verified_live'])
    expect(html).not.toContain('deliveryVerification.')
  })
})
