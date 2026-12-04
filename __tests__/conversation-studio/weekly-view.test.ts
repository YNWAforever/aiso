import { describe, expect, it } from 'vitest'
import type { StudioWeek } from '@/lib/conversation-studio/overview'
import { readWeeklyPulse, summarizeStudioWeeks, weekPercent, weeklyFollowupFocus, weeklyObservation, weeklySuggestions } from '@/lib/conversation-studio/weekly-view'

const week = (date: string, sovScore: number, totalQueries = 40, brandMentions = 15): StudioWeek =>
  ({ week: date, sovScore, brandMentions, totalQueries })

describe('Studio weekly view model', () => {
  it('quotes only an identifiable successful observation for the selected week and bounds its excerpt', () => {
    const snapshot = { status: 'unavailable' as const, selectedWeek: '2026-10-19' }
    const row = { id: '10000000-0000-4000-8000-000000000001', scanWeek: snapshot.selectedWeek, platform: 'chatgpt', question: 'Which rye loaf?', result: 'success', excerpt: '🍞'.repeat(145) }
    const skipped = [{ ...row, id: 'not-an-observation' }, { ...row, scanWeek: '2026-10-12' }, { ...row, result: 'incomplete' }, { ...row, excerpt: ' ' }]
    expect(weeklyObservation(snapshot, skipped)).toBeUndefined()
    const cited = weeklyObservation(snapshot, [...skipped, row])
    expect(cited).toEqual({ id: row.id, week: row.scanWeek, question: row.question, platform: row.platform, excerpt: '🍞'.repeat(139) + '…' })
    expect(readWeeklyPulse({ ...snapshot, citedObservation: cited })?.citedObservation).toEqual(cited)
    expect(readWeeklyPulse({ ...snapshot, citedObservation: { ...cited, week: '2026-10-12' } })?.citedObservation).toBeUndefined()
  })

  it('recognizes short references without inheriting a week for a new question', () => {
    expect(weeklyFollowupFocus('Which question was that?')).toBe('question')
    expect(weeklyFollowupFocus('係邊條問題？')).toBe('question')
    expect(weeklyFollowupFocus('Which answers changed?')).toBe('changes')
    expect(weeklyFollowupFocus('哪些答案有變化？')).toBe('changes')
    expect(weeklyFollowupFocus('Which answers changed for the new products?')).toBeNull()
    expect(weeklyFollowupFocus('What’s next?')).toBe('action')
    expect(weeklyFollowupFocus('Next step?')).toBe('action')
    expect(weeklyFollowupFocus('下一步應該點做？')).toBe('action')
    expect(weeklyFollowupFocus('Which question changed for hotels last month?')).toBeNull()
    expect(weeklyFollowupFocus('下一步做甚麼可以改善搜尋排名？')).toBeNull()
  })

  it('offers the dated report for a ready week and suggests changes only when a verified pair or movement shows one', () => {
    const snapshot = { status: 'ready', selectedWeek: null, current: week('2026-10-19', 50), previous: week('2026-10-12', 40) }
    const current = { id: '10000000-0000-4000-8000-000000000001', week: snapshot.current.week, mentioned: false, excerpt: 'Saved later answer' }
    const previous = { ...current, id: '10000000-0000-4000-8000-000000000002', week: snapshot.previous.week }
    const pair = { status: 'matched', question: 'Who sells rye?', platform: 'test', current, previous }
    const suggest = (comparison?: unknown) => weeklySuggestions(readWeeklyPulse({ ...snapshot, comparison }))
    expect(suggest()).toEqual(['action'])
    expect(suggest({ status: 'unmatched' })).toEqual(['action'])
    expect(suggest(pair)).toEqual(['action'])
    expect(suggest({ ...pair, previous: { ...previous, mentioned: true } })).toEqual(['changes', 'action'])
    expect(suggest({ ...pair, movement: { gained: 1, lost: 0, unchanged: 1 } })).toEqual(['changes', 'action'])
    expect(suggest({ ...pair, movement: { gained: 0, lost: 0, unchanged: 3 } })).toEqual(['action'])
    expect(weeklySuggestions(readWeeklyPulse({ ...snapshot, previous: week('2026-10-05', 50), comparison: pair }))).toEqual(['action'])
    expect(weeklySuggestions(readWeeklyPulse({ status: 'empty', selectedWeek: null }))).toEqual([])
    expect(weeklySuggestions(undefined)).toEqual([])
  })

  it('sorts newest first and compares the two newest saved weeks', () => {
    const summary = summarizeStudioWeeks([
      week('2026-10-12', 22.5, 40, 9),
      week('2026-10-26', 37.5),
      week('2026-10-19', 30, 40, 12),
    ])
    expect(summary?.weeks.map(item => item.week)).toEqual(['2026-10-26', '2026-10-19', '2026-10-12'])
    expect(summary?.latest.week).toBe('2026-10-26')
    expect(summary?.previous?.week).toBe('2026-10-19')
    expect(summary?.delta).toBe(7.5)
  })

  it('returns no delta for one week, empty data, or a week with no answers', () => {
    expect(summarizeStudioWeeks([])).toBeNull()
    expect(summarizeStudioWeeks([week('2026-10-26', 37.5)])?.delta).toBeNull()
    expect(summarizeStudioWeeks([week('2026-10-26', 0, 0, 0), week('2026-10-19', 30)])?.delta).toBeNull()
    expect(summarizeStudioWeeks([week('2026-10-26', 37.5), week('2026-10-19', 0, 0, 0)])?.delta).toBeNull()
    expect(weekPercent(week('2026-10-26', 0, 0, 0))).toBeNull()
  })

  it('keeps negative, flat, and gapped-week comparisons honest', () => {
    const down = summarizeStudioWeeks([week('2026-10-26', 20), week('2026-10-05', 37.5)])
    expect(down?.delta).toBeNull()
    expect(summarizeStudioWeeks([week('2026-10-26', 20), week('2026-10-19', 37.5)])?.delta).toBe(-17.5)
    expect(down?.previous?.week).toBe('2026-10-05')

    expect(summarizeStudioWeeks([week('2026-10-26', 30), week('2026-10-19', 30)])?.delta).toBe(0)
  })

  it('never formats an unreadable week as a number', () => {
    expect(weekPercent(week('2026-10-26', 37.55))).toBe(37.6)
    expect(weekPercent({ ...week('2026-10-26', Number.NaN) })).toBeNull()
    expect(weekPercent({ ...week('2026-10-26', 37.5), totalQueries: Number.NaN })).toBeNull()
  })
})
