import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { PortfolioView } from '@/components/dashboard/PortfolioView'
import { portfolioSignal, type Portfolio } from '@/lib/view-models/portfolio'
import { portfolioFixture } from '@/tests/fixtures/portfolio'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const ready = portfolioFixture('ready')
const brand = ready.clients[0]!
const measured = brand.visibility
const coverage = {
  expected: 4, recorded: 4, classified: 0, collected: 4, declined: 0, mentioned: 0, settled: 4,
  collectionRate: 1, classificationRate: 0, mentionRate: null, provenance: 'ledger' as const,
}

function render(lang: string, clients: Portfolio['clients']) {
  return renderToStaticMarkup(<PortfolioView
    portfolio={{ ...ready, clients }} lang={lang} creationControl={null}
    activation={{ state: 'unavailable' }} firstRunScanId={null}
  />)
}

describe('portfolio visibility', () => {
  it.each(['en', 'zh-HK'])('offers search and a status filter above six active brands in %s', lang => {
    const copy = (lang === 'en' ? en : zh).portfolio
    const clients = Array.from({ length: 7 }, (_, index) => ({ ...brand, id: `brand-${index}` }))
    expect(render(lang, clients.slice(0, 6))).not.toContain('type="search"')
    const large = render(lang, clients)
    expect(large).toContain('type="search"')
    expect(large).toContain(copy.filterLabel)
    expect(large).toContain(copy.showing.replace('{shown}', '7').replace('{total}', '7'))
    expect(large).toContain(copy.sample.replace('{answers}', '4').replace('{mentions}', '1'))
  })

  it.each(['en', 'zh-HK'])('distinguishes measured zero, pending assessment and declined checks in %s', lang => {
    const copy = (lang === 'en' ? en : zh).portfolio
    const display = (visibility: typeof measured) => render(lang, [{ ...brand, visibility }])
    const zero = { ...measured, data: { ...measured.data!, sovScore: 0, brandMentions: 0 } }
    expect(display(zero)).toContain('0%')
    expect(display({ ...zero, state: 'partial' })).toContain(copy.visibilityPartial)
    expect(display({ ...measured, state: 'partial', coverage, data: null })).toContain(copy.status.classifying)
    const absent = display({ ...measured, state: 'complete', data: null, coverage: { ...coverage, collected: 0, declined: 4 } })
    expect(absent).toContain(copy.status.declined)
    expect(absent).not.toContain('0%')
    expect(display({ ...zero, state: 'error' })).not.toContain('0%')
    expect(display({ ...zero, data: { ...zero.data, totalQueries: 0 } })).not.toContain('0%')
  })

  it('groups by the evidence state without treating failure as a missing first result', () => {
    for (const state of ['failed', 'blocked', 'error', 'locked'] as const) {
      expect(portfolioSignal({ ...measured, state })).toEqual({ group: 'review', status: state, result: null })
    }
    for (const state of ['pending', 'running'] as const) {
      expect(portfolioSignal({ ...measured, state, data: null }).group).toBe('progress')
    }
    expect(portfolioSignal(measured).group).toBe('results')
    expect(portfolioSignal({ ...measured, state: 'partial' })).toEqual({ group: 'results', status: 'partial', result: measured.data })
    expect(portfolioSignal({ ...measured, state: 'partial', data: null }).group).toBe('review')
    expect(portfolioSignal({ ...measured, state: 'partial', coverage, data: null })).toEqual({ group: 'progress', status: 'classifying', result: null })
    expect(portfolioSignal({ ...measured, state: 'not_configured', data: null }).group).toBe('empty')
  })
})
