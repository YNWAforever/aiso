import { describe, expect, it } from 'vitest'
import { MonitorSignals } from '@/components/pulse/MonitorSignals'
import { monitorView } from '../../tests/fixtures/monitor'
import { renderWithIntl } from '@/__tests__/helpers/intl'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const now = new Date('2026-10-23T00:00:00Z')

const canonicalView = monitorView('2026-10-12')
canonicalView.competitors = {
  state: 'ready',
  data: {
    rows: [
      { key: null, name: null, kind: 'brand', mentions: 1, answers: 3 },
      { key: 'competitor:morgan stanley', name: 'Morgan Stanley', kind: 'competitor', mentions: 2, answers: 3 },
      { key: 'other:citi', name: 'Citi', kind: 'other', mentions: 1, answers: 3 },
    ],
    weeks: ['2026-10-12', '2026-10-05', '2026-09-28', '2026-09-21'],
    ambiguous: true,
  },
}

describe('MonitorSignals', () => {
  it.each([
    ['en', en, 'Share of 3 eligible answers naming each brand, 2026-09-21 to 2026-10-12'],
    ['zh-HK', zh, '按 2026-09-21 至 2026-10-12 的 3 個合資格回答計算，各品牌被提及的比例'],
  ] as const)('shows canonical comparison scope, unlisted names and the review link in %s', (lang, copy, caption) => {
    const html = renderWithIntl(<MonitorSignals view={canonicalView} lang={lang} now={now} />, lang)
    expect(html).toContain(caption)
    expect(html).toContain('Morgan Stanley')
    expect(html).toContain(copy.pulseView.signals.competitors.share.replace('{n}', '66.7'))
    expect(html).toContain(copy.shareOfVoice.other)
    expect(html).toContain(copy.shareOfVoice.ambiguous)
    const href = `href="/${lang}/dashboard/client-a/monitor/competitors"`
    expect(html).toContain(href)
    const reviewLink = (html.match(/<a [^>]*>[^<]*<\/a>/g) ?? []).find(link => link.includes(href))
    expect(reviewLink).toContain(copy.shareOfVoice.manage)
    expect(reviewLink).toContain('min-h-11')
    expect(reviewLink).toContain('focus-visible:')
  })
  it.each(['en', 'zh-HK'] as const)('keeps the legacy caption without unlisted or ambiguity UI in %s', lang => {
    const copy = lang === 'en' ? en : zh
    const html = renderWithIntl(<MonitorSignals view={monitorView('2026-10-12')} lang={lang} now={now} />, lang)
    expect(html).toContain(copy.pulseView.signals.competitors.caption)
    expect(html).not.toContain(copy.shareOfVoice.other)
    expect(html).not.toContain(copy.shareOfVoice.ambiguous)
    expect(html).not.toContain(`href="/${lang}/dashboard/client-a/competitors"`)
  })
  it('shows the read error without chart, scope or empty-state copy', () => {
    const view = { ...canonicalView, competitors: { state: 'error' as const, data: { rows: [], weeks: [], ambiguous: false } } }
    const html = renderWithIntl(<MonitorSignals view={view} lang="en" now={now} />, 'en')
    expect(html).toContain(en.pulseView.error)
    expect(html).not.toContain(en.pulseView.signals.competitors.empty)
    expect(html).not.toContain('data-testid="competitor-bars"')
  })
  it.each(['en', 'zh-HK'] as const)('says plainly that weekly tracking has stopped, with the last week, in %s', lang => {
    const copy = (lang === 'en' ? en : zh).pulseView.signals
    const html = renderWithIntl(<MonitorSignals view={monitorView('2026-09-28')} lang={lang} now={now} />, lang)
    expect(html).toContain(copy.status.stale.replace('{week}', '2026-09-28'))
    expect(html).toContain('ChatGPT')
    expect(html).toContain(copy.competitors.you.replace('{brand}', 'Example Brand'))
    expect(html).toContain(copy.competitors.share.replace('{n}', '50'))
    expect(html).toContain(copy.alerts.last.replace('{date}', '2026-09-29'))
    expect(html).toContain(copy.evidence.title)
    expect(html.indexOf(copy.evidence.title)).toBeLessThan(html.indexOf('id="alert-status-heading"'))
    expect(html).toContain(`href="/${lang}/dashboard/client-a/monitor/answers?week=2026-09-28"`)
    expect(html).toContain(copy.evidence.review)
  })
  it.each(['en', 'zh-HK'] as const)('labels an unclassified answer, a missing observation and a confirmed absence in %s', lang => {
    const view = monitorView('2026-09-28')
    const copy = (lang === 'en' ? en : zh).visuals.platformDots
    view.observations.series[2].points[0].collected = 1
    const html = renderWithIntl(<MonitorSignals view={view} lang={lang} now={now} />, lang)
    const table = html.slice(html.indexOf('<table'), html.indexOf('</table>'))
    const legend = html.slice(html.indexOf(`aria-label="${copy.legend}"`)).split('</ul>')[0]
    for (const text of [copy.unclassified, copy.notRun, copy.absent]) {
      expect(table).toContain(`<span class="sr-only">${text}</span>`)
      expect(legend).toContain(text)
    }
  })
  it('describes fresh results by their week, never as a running schedule', () => {
    const html = renderWithIntl(<MonitorSignals view={monitorView('2026-10-19')} lang="en" now={now} />)
    expect(html).toContain(en.pulseView.signals.status.fresh.replace('{week}', '2026-10-19'))
    expect(html.toLowerCase()).not.toContain('running')
  })
  it('can omit its duplicate status banner while keeping the data panels', () => {
    const html = renderWithIntl(<MonitorSignals view={monitorView('2026-09-28')} lang="en" now={now} showStatus={false} />)
    expect(html).not.toContain('data-testid="monitor-status"')
    expect(html).toContain('data-testid="platform-dots"')
    expect(html).toContain('data-testid="competitor-bars"')
  })
  it('says there are no results yet, and shows no chart, when nothing was ever collected', () => {
    const html = renderWithIntl(<MonitorSignals view={monitorView(null)} lang="en" now={now} />)
    expect(html).toContain(en.pulseView.signals.status.never)
    expect(html).toContain(en.pulseView.signals.platforms.empty)
    expect(html).toContain(en.pulseView.signals.competitors.empty)
    expect(html).not.toContain('data-testid="platform-dots"')
  })
  it('omits the evidence panel when the weekly read is unavailable', () => {
    const { weekly: _weekly, ...withoutWeekly } = monitorView('2026-09-28')
    const html = renderWithIntl(<MonitorSignals view={withoutWeekly} lang="en" now={now} />)
    expect(html).not.toContain(en.pulseView.signals.evidence.title)
    // The rest of the screen still renders: one failed read is not a blank page.
    expect(html).toContain(en.pulseView.signals.alerts.title)
    expect(html).toContain('ChatGPT')
  })
})
