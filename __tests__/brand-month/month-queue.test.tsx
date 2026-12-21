import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { MonthQueue, type MonthQueueCopy } from '@/components/brand-month/MonthQueue'
import {
  MONTH_CLOSE_STATES, monthCloseState, needsAttention, type MonthCloseSignals, type MonthCloseState, type QueueRow,
} from '@/lib/brand-month/queue-rules'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

type QueueMessages = { [K in keyof typeof en.monthQueue]: string }
type CloseMessages = { title: string; states: Record<MonthCloseState, string>; actions: Record<MonthCloseState, string>; action_label: string }
const copyFrom = (m: QueueMessages, mc: CloseMessages): MonthQueueCopy => ({
  title: m.title, brand: m.brand, approvals: m.approvals, editsUnverified: m.edits_unverified, sends: m.sends, pulse: m.pulse,
  searchConsole: m.search_console, monthRecord: m.month_record, overdue: m.overdue, notEnabled: m.not_enabled, notConnected: m.not_connected,
  stale: m.stale, recorded: m.recorded, notRecorded: m.not_recorded, none: m.none, allClear: m.all_clear, empty: m.empty,
  monthlyClose: mc.title,
  states: Object.fromEntries(MONTH_CLOSE_STATES.map(state => [state, mc.states[state]])) as Record<MonthCloseState, string>,
  actions: Object.fromEntries(MONTH_CLOSE_STATES.map(state => [state, mc.actions[state]])) as Record<MonthCloseState, string>,
  actionLabel: mc.action_label,
})
const copyFor = (lang: 'en' | 'zh-HK') => {
  const messages = lang === 'en' ? en : zh
  return copyFrom(messages.monthQueue, messages.monthlyClose)
}
const base: QueueRow = {
  clientId: 'c', brandName: 'B', approvalsWaiting: 0, editsUnverified: 0, monthSends: 0, nearCap: false, activeQuestions: 0,
  lastPulseWeek: null, pulseOverdue: false, searchConsole: 'not_connected', lastSync: null, snapshotsPending: false,
  reportMonth: '2026-11', monthlyClose: 'published',
}
const text = (html: string) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|')
const render = (rows: QueueRow[], lang: 'en' | 'zh-HK' = 'en') => renderToStaticMarkup(
  <NextIntlClientProvider locale={lang} messages={lang === 'en' ? en : zh} timeZone="UTC">
    <MonthQueue lang={lang} rows={rows} sendCap={10} copy={copyFor(lang)} />
  </NextIntlClientProvider>,
)

const signals = (over: Partial<MonthCloseSignals> = {}): MonthCloseSignals => ({
  report: { status: 'draft', latestVersionId: 'v1', publishedVersionId: null },
  latestDecision: null, earlierDecision: false, ...over,
})

describe('monthCloseState', () => {
  it('is not_started when the month has no report', () => {
    expect(monthCloseState({ report: null, latestDecision: null, earlierDecision: false })).toBe('not_started')
  })

  it('covers every close state from the report, its latest decision and the share state', () => {
    expect(monthCloseState(signals())).toBe('draft')
    expect(monthCloseState(signals({ latestDecision: 'changes_requested', earlierDecision: true }))).toBe('changes_requested')
    expect(monthCloseState(signals({ earlierDecision: true }))).toBe('awaiting_review')
    expect(monthCloseState(signals({ latestDecision: 'approved' }))).toBe('approved')
    expect(monthCloseState(signals({ latestDecision: 'approved', report: { status: 'published', latestVersionId: 'v1', publishedVersionId: 'v1' } }))).toBe('published')
    expect(monthCloseState(signals({ report: { status: 'published', latestVersionId: 'v1', publishedVersionId: 'v1' } }))).toBe('published')
    expect(monthCloseState(signals({ report: { status: 'revoked', latestVersionId: 'v1', publishedVersionId: 'v1' } }))).toBe('revoked')
  })

  it('never reads approved because an older version was approved and a newer draft exists', () => {
    const state = monthCloseState(signals({ earlierDecision: true, latestDecision: null,
      report: { status: 'published', latestVersionId: 'v2', publishedVersionId: 'v1' } }))
    expect(state).not.toBe('approved')
    expect(state).toBe('awaiting_review')
    // Without any earlier decision, a newer draft after a published version is still a draft.
    expect(monthCloseState(signals({ report: { status: 'published', latestVersionId: 'v2', publishedVersionId: 'v1' } }))).toBe('draft')
  })

  it('treats changes requested on the latest version as actionable even when shared', () => {
    expect(monthCloseState(signals({ latestDecision: 'changes_requested',
      report: { status: 'published', latestVersionId: 'v1', publishedVersionId: 'v1' } }))).toBe('changes_requested')
    expect(monthCloseState(signals({ latestDecision: 'approved', report: { status: 'revoked', latestVersionId: 'v1', publishedVersionId: 'v1' } }))).toBe('approved')
  })
})

describe('needsAttention monthly close', () => {
  it.each(['not_started', 'draft', 'changes_requested', 'approved'] as const)('waits on the operator for %s', state => {
    expect(needsAttention({ ...base, monthlyClose: state })).toBe(true)
  })
  it.each(['awaiting_review', 'published', 'revoked'] as const)('is not an operator wait for %s', state => {
    expect(needsAttention({ ...base, monthlyClose: state })).toBe(false)
  })
})

describe('MonthQueue', () => {
  it('puts brands that need something first and names every state in a shared table', () => {
    const html = render([
      { ...base, clientId: 'a', brandName: 'Alpha' },
      { ...base, clientId: 'z', brandName: 'Zeta', approvalsWaiting: 2, monthSends: 8, nearCap: true, activeQuestions: 5, pulseOverdue: true,
        searchConsole: 'stale', snapshotsPending: true, monthlyClose: 'changes_requested' },
    ])
    const t = text(html)
    expect(t.indexOf('Zeta')).toBeLessThan(t.indexOf('Alpha'))
    expect(t).toContain('Changes requested')
    expect(t).toContain('Read feedback and revise')
    expect(t).toContain('Published')
    expect(t).toContain('Open shared report')
    expect(t).toContain('|2|')
    expect(t).toContain('8 / 10')
    expect(t).toContain('Overdue')
    expect(t).toContain('Stale')
    expect(t).not.toContain('Nothing waiting')
    // DataTable's single responsive table, not a hand-written one.
    expect(html).toContain('<caption class="sr-only">This month</caption>')
    expect(html).toContain('max-md:block')
  })

  it('links each brand to its month record and its next action straight to the report', () => {
    const html = render([
      { ...base, clientId: 'a', brandName: 'Alpha', monthlyClose: 'approved', reportMonth: '2026-11' },
      { ...base, clientId: 'b', brandName: 'Beta', monthlyClose: 'not_started', reportMonth: '2026-11' },
      { ...base, clientId: 'c', brandName: 'Cafe', monthlyClose: 'awaiting_review', reportMonth: '2026-11' },
      { ...base, clientId: 'd', brandName: 'Deli', monthlyClose: 'draft', reportMonth: '2026-11' },
      { ...base, clientId: 'e', brandName: 'Eatery', monthlyClose: 'revoked', reportMonth: '2026-11' },
    ])
    expect(html).toContain('href="/en/dashboard/reports/monthly/a?m=2026-11"')
    expect(html).toContain('href="/en/dashboard/reports/monthly/a?m=2026-11&amp;view=report"')
    expect(html).toContain('aria-label="Publish report · Alpha"')
    expect(html).toContain('aria-label="Create report · Beta"')
    expect(html).toContain('aria-label="Open report · Cafe"')
    expect(html).toContain('aria-label="Continue draft · Deli"')
    expect(html).toContain('aria-label="Open report · Eatery"')
    expect(text(html)).toContain('Awaiting review')
    expect(text(html)).toContain('Draft')
    expect(text(html)).toContain('Sharing stopped')
  })

  it('names the published state and says so when nothing is waiting', () => {
    const html = render([{ ...base, clientId: 'a', brandName: 'Alpha', activeQuestions: 3, lastPulseWeek: '2026-10-26', searchConsole: 'ok', lastSync: '2026-11-05T01:00:00Z' }])
    const t = text(html)
    expect(t).toContain('|Brand|Alpha|Monthly close|Published|Open shared report|')
    expect(t).toContain('Oct 26')
    expect(t).toContain('Nothing waiting this month.')
  })

  it('uses the zh-HK honesty vocabulary for every close state', () => {
    const rows = MONTH_CLOSE_STATES.map((state, index) => ({ ...base, clientId: `c${index}`, brandName: `品牌${index}`, monthlyClose: state })),
      t = text(render(rows, 'zh-HK'))
    for (const state of MONTH_CLOSE_STATES) {
      expect(t).toContain(zh.monthlyClose.states[state])
      expect(t).toContain(zh.monthlyClose.actions[state])
    }
    expect(t).toContain('未開始')
    expect(t).toContain('等待審閱')
    expect(t).toContain('已停止分享')
    expect(t).toContain('未連接')
  })

  it('says there are no brands instead of rendering an empty table', () => {
    const html = render([])
    expect(text(html)).toContain('No brands yet. Set up a brand to see its month here.')
    expect(html).not.toContain('<table')
    expect(text(render([], 'zh-HK'))).toContain('尚未有品牌')
  })
})
