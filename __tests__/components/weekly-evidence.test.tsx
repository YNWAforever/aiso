import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { WeeklyEvidence } from '@/components/pulse/WeeklyEvidence'
import { buildPulseView } from '@/lib/view-models/pulse'
import type { AlertWeek, WeeklyEvidence as WeekCounts } from '@/lib/pulse/weekly-visibility'
import { monitorView, monitorWeek } from '../../tests/fixtures/monitor'
import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'

const latest = monitorWeek('2026-11-16')
const previous = monitorWeek('2026-11-09', 3)
const counts = (week: AlertWeek, changes: Partial<WeekCounts>) => ({ ...week, evidence: { ...week.evidence, ...changes } })

// Exercise the same view-model projection that the owner page passes to the panel.
function panel(lang: string, weeks: AlertWeek[], enabled = true) {
  const { client, alerts } = monitorView(latest.week)
  const empty = { status: 'ok' as const, data: [] }
  const view = buildPulseView({
    client, observations: empty, missed: empty, prompts: empty, weekly: { status: 'ok', data: weeks },
    alerts: { status: 'ok', data: { ...alerts!.data, enabled, enabledSov: enabled, enabledWow: enabled } },
  })
  return renderToStaticMarkup(<WeeklyEvidence view={view} lang={lang} />)
}

const reasonCases: [keyof typeof en.pulseView.signals.evidence.reasons, AlertWeek[]][] = [
  ['partial', [counts(latest, { state: 'partial', settled: 14 }), previous]],
  ['unclassified', [counts(latest, { state: 'unclassified', classified: 11 }), previous]],
  ['no_answers', [counts(latest, { state: 'no_answers', answered: 0, classified: 0, mentioned: 0, noOverview: 15 }), previous]],
  ['mixed', [counts(latest, { state: 'mixed', provenance: 'mixed', expected: null }), previous]],
  ['ledger_mismatch', [counts(latest, { state: 'partial', ledgerMismatch: true }), previous]],
  ['no_week', []],
  ['baseline_missing', [latest]],
  ['baseline_partial', [latest, counts(previous, { state: 'unclassified', classified: 11 })]],
  ['sample_changed', [latest, counts(previous, { sample: 'earlier-questions' })]],
  ['platform_changed', [{ ...latest, aioFirstWeek: latest.week }, previous]],
]

describe.each(['en', 'zh-HK'] as const)('weekly evidence in %s', lang => {
  const copy = (lang === 'en' ? en : zhHK).pulseView.signals.evidence
  const rising = lang === 'en' ? 'Share of voice rose 25 percentage points from the week of 2026-11-09.' : '與 2026-11-09 當週相比，品牌聲量佔比上升了 25 個百分點。'
  const falling = lang === 'en' ? 'Share of voice fell 25 percentage points' : '品牌聲量佔比下跌了 25 個百分點'
  const flat = lang === 'en' ? 'Share of voice was unchanged' : '品牌聲量佔比與 2026-11-09 當週持平'

  it('reconciles classified mentions, answer coverage and explicit no-overviews with its evidence link', () => {
    const html = panel(lang, [latest, previous])
    expect(html).toContain(copy.title)
    expect(html).toContain(lang === 'en' ? '6 of 12 classified answers mentioned Example Brand (50%).' : '12 個已分類回答中，有 6 個提及「Example Brand」（佔 50%）。')
    expect(html).toContain(lang === 'en' ? '12 of 15 checks had an answer (80%).' : '15 次檢查中，有 12 次取得回答（佔 80%）。')
    expect(html).toContain(lang === 'en' ? '3 Google searches showed no AI Overview.' : '有 3 次 Google 搜尋沒有顯示 AI 摘要。')
    expect(html).toContain(rising)
    expect(html).toContain(`href="/${lang}/dashboard/client-a/monitor/answers?week=2026-11-16"`)
    expect(html).toContain(copy.review)
    expect(html).toContain('60%')
  })

  it.each(reasonCases)('explains %s and withholds numerical comparisons in either direction', (reason, weeks) => {
    const html = panel(lang, weeks)
    expect(html).toContain(copy.reasons[reason])
    expect(html).not.toContain(rising)
    expect(html).not.toContain(falling)
    expect(html).not.toContain(flat)
    if (reason === 'no_week') expect(html).not.toContain('/monitor/answers?week=')
    if (reason === 'ledger_mismatch') expect(html).not.toContain('80%')
  })

  it('shows flat and falling comparable scores, and preserves a missing score', () => {
    expect(panel(lang, [monitorWeek(latest.week, 0), previous])).toContain(falling)
    expect(panel(lang, [monitorWeek(latest.week, 3), previous])).toContain(flat)
    const noScore = panel(lang, [{ ...latest, score: null }, previous])
    expect(noScore).not.toContain(rising)
    expect(noScore).not.toContain(falling)
    expect(noScore).not.toContain(flat)
  })

  it('shows the recorded answer count without inventing a legacy denominator', () => {
    const html = panel(lang, [counts(latest, { expected: null, provenance: 'legacy' })], false)
    expect(html).toContain(lang === 'en' ? '12 answers were recorded.' : '共錄得 12 個回答')
    expect(html).not.toContain('80%')
    expect(html).toContain(copy.alertOff)
  })
})
