import { describe, expect, it } from 'vitest'
import { MonitorSignals } from '@/components/pulse/MonitorSignals'
import { monitorView } from '../../tests/fixtures/monitor'
import { renderWithIntl } from '@/__tests__/helpers/intl'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const now = new Date('2026-10-23T00:00:00Z')

describe('MonitorSignals', () => {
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
    expect(html).toContain(`href="/${lang}/dashboard/client-a/observations?week=2026-09-28"`)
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
