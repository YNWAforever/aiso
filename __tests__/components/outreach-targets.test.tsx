import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { NextIntlClientProvider } from 'next-intl'
import { renderToStaticMarkup } from 'react-dom/server'
import { build } from 'vite'
import { afterAll, describe, expect, it, vi } from 'vitest'

import { CitationExplorer, nextTabIndex } from '@/components/dashboard/CitationExplorer'
import { OutreachTargets, OutreachTargetsView, type OutreachTargetsPayload } from '@/components/dashboard/OutreachTargets'
import { renderWithIntl } from '@/__tests__/helpers/intl'
import { buildCitationReport } from '@/lib/citations/report'
import type { OutreachTarget } from '@/lib/outreach/targets'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const target = (over: Partial<OutreachTarget> = {}): OutreachTarget => ({
  url: 'https://best.example/top-banks', domain: 'best.example', title: 'Top banks in Hong Kong', pageType: 'listicle',
  questions: [{ id: 'q1', question: 'Best bank?' }, { id: 'q2', question: 'Cheapest loan?' }], activeQuestions: 5,
  platforms: ['perplexity-s'], competitorsNamed: ['HSBC'], brandNamed: false, excerpt: 'HSBC leads the list.',
  outcome: 'read', checkedAt: '2026-12-01T00:00:00.000Z', group: 'gap', ...over,
})
const payload = (targets: OutreachTarget[], over: Partial<OutreachTargetsPayload> = {}): OutreachTargetsPayload => ({
  targets, state: targets.length ? 'ready' : 'no_questions', weeks: ['2026-12-07'], activeQuestions: 5,
  total: targets.length, page: 1, pageSize: 50, ...over,
})
const view = (data: OutreachTargetsPayload, locale = 'en') =>
  renderWithIntl(<OutreachTargetsView data={data} clientId="c1" lang={locale} onMore={() => {}} />, locale)

describe('OutreachTargetsView', () => {
  it('links the page in a new tab and shows who cites it and who is named', () => {
    const html = view(payload([target()]))
    expect(html).toMatch(/<a[^>]*href="https:\/\/best\.example\/top-banks"[^>]*>/)
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).toContain('Top banks in Hong Kong')
    expect(html).toContain('Cited by 2 of 5 buying questions')
    expect(html).toContain('HSBC')
    expect(html).toContain('Missing')
  })

  it('words every brand status, and shows an unread page as unread with its reason', () => {
    const html = view(payload([
      target({ url: 'https://a.example/1', brandNamed: true, competitorsNamed: [], group: 'listed' }),
      target({ url: 'https://b.example/2', outcome: 'unchecked', brandNamed: null, competitorsNamed: [], checkedAt: null, group: 'unread', title: null }),
      target({ url: 'https://c.example/3', outcome: 'timeout', brandNamed: null, competitorsNamed: [], group: 'unread' }),
      target({ url: 'https://d.example/4', outcome: 'disallowed', brandNamed: null, competitorsNamed: [], group: 'unread' }),
    ]))
    for (const text of ['Listed', 'Not checked yet', "Couldn&#x27;t read", 'The page took too long to load.', "Site doesn&#x27;t allow automated reading"]) expect(html).toContain(text)
    // An unread page is never described as one that does not name the brand.
    const unread = html.slice(html.indexOf('Could not be read'))
    expect(unread).not.toContain('Missing')
  })

  it('orders groups gap, neither, unread, listed', () => {
    const html = view(payload([
      target({ url: 'https://l.example/', group: 'listed', brandNamed: true, competitorsNamed: [] }),
      target({ url: 'https://u.example/', group: 'unread', outcome: 'error', brandNamed: null, competitorsNamed: [] }),
      target({ url: 'https://n.example/', group: 'neither', competitorsNamed: [] }),
      target({ url: 'https://g.example/' }),
    ]))
    const at = (s: string) => html.indexOf(s)
    expect(at('Name competitors, not you')).toBeGreaterThan(-1)
    expect(at('Name competitors, not you')).toBeLessThan(at('Name no one you track'))
    expect(at('Name no one you track')).toBeLessThan(at('Could not be read'))
    expect(at('Could not be read')).toBeLessThan(at('Already name you'))
  })

  it('does not print "of 0" when there are no active questions, and still lists earned targets', () => {
    const html = view(payload([target({ activeQuestions: 0 })], { state: 'ready', activeQuestions: 0 }))
    expect(html).toContain('Cited by 2 buying questions')
    expect(html).not.toMatch(/of 0/)
    expect(html).toContain('Top banks in Hong Kong')
  })

  it('renders targets whatever the state says', () => {
    expect(view(payload([target()], { state: 'no_questions' }))).toContain('Top banks in Hong Kong')
  })

  it('gives each empty state its action', () => {
    const noQuestions = view(payload([], { state: 'no_questions' }))
    expect(noQuestions).toContain('No buying questions are active')
    expect(noQuestions).toContain('href="/en/dashboard/c1/prompts#buying-questions"')
    const noRuns = view(payload([], { state: 'no_runs' }))
    expect(noRuns).toContain('No buying-question results yet')
    expect(noRuns).toContain('Review buying questions')
    const nothing = view(payload([], { state: 'nothing_cited' }))
    expect(nothing).toContain('No pages cited yet')
    expect(nothing).toContain('/en/dashboard/c1/prompts#buying-questions')
  })

  it('guards the page count and offers more only when some are unshown', () => {
    expect(view(payload([target()], { total: 0 }))).not.toContain('of 0')
    const more = view(payload([target()], { total: 3 }))
    expect(more).toContain('Showing 1 of 3 pages')
    expect(more).toContain('Show more pages')
    expect(view(payload([target()], { total: 1 }))).not.toContain('Show more pages')
  })

  it('has every string in zh-HK', () => {
    const html = view(payload([target()]), 'zh-HK')
    expect(html).toContain('被 2 / 5 條購買問題引用')
    expect(html).toContain('未被提及')
  })
})

describe('OutreachTargets entitlement', () => {
  it('shows an upgrade note and fetches nothing when not entitled', () => {
    const spy = vi.spyOn(globalThis, 'fetch')
    const html = renderWithIntl(<OutreachTargets clientId="c1" lang="en" entitled={false} />)
    expect(html).toContain('Outreach targets are on the Pro plan')
    expect(html).toContain('href="/en/pricing"')
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })
})

describe('CitationExplorer tabs', () => {
  const report = buildCitationReport({ context: { ownedDomains: [], competitors: [] }, answers: [] })
  const show = (citationOutreach?: boolean, outreachEntitled = true) =>
    renderWithIntl(<CitationExplorer report={report} clientId="c1" citationOutreach={citationOutreach} outreachEntitled={outreachEntitled} />)

  it('has no tabs with the flag off', () => {
    expect(show()).not.toContain('role="tablist"')
    expect(show(false)).not.toContain('Outreach targets')
    expect(show(false, false)).not.toContain('role="tablist"')
  })

  it('keeps the tab on a plan without the feature, whose panel is the upgrade note and fetches nothing (I1)', () => {
    const spy = vi.spyOn(globalThis, 'fetch')
    const html = show(true, false)
    expect(html).toContain('role="tablist"')
    expect(html).toMatch(/role="tab"[^>]*>Outreach targets/)
    expect(html).toContain('Outreach targets are on the Pro plan')
    expect(html).toContain('href="/en/pricing"')
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it('does not render the upgrade note for an entitled brand', () => {
    expect(show(true, true)).not.toContain('Outreach targets are on the Pro plan')
  })

  it('exposes a tablist with a tab and a tabpanel, the first tab selected and tabbable', () => {
    const html = show(true)
    expect(html).toContain('role="tablist"')
    expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*tabindex="0"[^>]*>All citations/)
    expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*tabindex="-1"[^>]*>Outreach targets/)
    expect(html).toContain('role="tabpanel"')
    expect(html).toContain('aria-controls=')
  })

  it('moves between tabs with the arrow, Home and End keys', () => {
    expect(nextTabIndex('ArrowRight', 0, 2)).toBe(1)
    expect(nextTabIndex('ArrowRight', 1, 2)).toBe(0)
    expect(nextTabIndex('ArrowLeft', 0, 2)).toBe(1)
    expect(nextTabIndex('Home', 1, 2)).toBe(0)
    expect(nextTabIndex('End', 0, 2)).toBe(1)
    expect(nextTabIndex('Enter', 0, 2)).toBeNull()
  })
})

describe('outreach copy parity', () => {
  it('has the same keys in both languages', () => {
    expect(Object.keys(zh.citations.outreach).sort()).toEqual(Object.keys(en.citations.outreach).sort())
  })
})

/**
 * Browser fixture for tests/e2e/outreach-targets.spec.ts, written only when the
 * CI fixture preparer sets OUTREACH_HTML_DIR. The page is server-rendered here
 * and hydrated in the browser, where the spec supplies the API responses.
 */
afterAll(async () => {
  const dir = process.env.OUTREACH_HTML_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  const report = buildCitationReport({ context: { ownedDomains: [], competitors: [] }, answers: [] })
  const markup = (locale: 'en' | 'zh-HK', mode: 'explorer' | 'basic') => renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={locale === 'zh-HK' ? zh : en} timeZone="UTC">
      {mode === 'basic'
        ? <CitationExplorer report={report} clientId="client-1" citationOutreach outreachEntitled={false} />
        : <CitationExplorer report={report} clientId="client-1" citationOutreach outreachEntitled />}
    </NextIntlClientProvider>,
  )
  for (const locale of ['en', 'zh-HK'] as const) {
    writeFileSync(join(dir, `${locale}-copy.json`), JSON.stringify((locale === 'zh-HK' ? zh : en).citations.outreach))
    for (const mode of ['explorer', 'basic'] as const) {
      const props = { locale, mode, report, messages: locale === 'zh-HK' ? zh : en }
      writeFileSync(join(dir, `${locale}-${mode}.html`), `<main><h1>${locale === 'en' ? 'Cited sources' : '引用來源'}</h1><div id="root">${markup(locale, mode)}</div></main><script id="fixture-props" type="application/json">${JSON.stringify(props).replace(/</g, '\\u003c')}</script>`)
    }
  }
  const entry = join(resolve(dir), 'outreach-entry.tsx')
  writeFileSync(entry, `import React,{useEffect}from'react';import{hydrateRoot}from'react-dom/client';import{NextIntlClientProvider}from'next-intl';import{CitationExplorer}from'@/components/dashboard/CitationExplorer';const d=JSON.parse(document.getElementById('fixture-props').textContent);function Fixture(){useEffect(()=>{window.outreachFixtureReady=true},[]);return React.createElement(NextIntlClientProvider,{locale:d.locale,messages:d.messages,timeZone:'UTC'},React.createElement(CitationExplorer,{report:d.report,clientId:'client-1',citationOutreach:true,outreachEntitled:d.mode!=='basic'}))};hydrateRoot(document.getElementById('root'),React.createElement(Fixture));`)
  await build({ configFile: false, envDir: false, oxc: { jsx: { development: false } }, resolve: { alias: { '@': resolve('.') } }, define: { 'process.env.NODE_ENV': '"production"' }, build: { outDir: resolve(dir), emptyOutDir: false, lib: { entry, name: 'OutreachFixture', formats: ['iife'], fileName: () => 'fixture.js' } } })
  unlinkSync(entry)
})
