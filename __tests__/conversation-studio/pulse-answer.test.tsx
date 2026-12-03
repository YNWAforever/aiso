import { expect, it, vi } from 'vitest'
import { StudioNextAction, StudioPulseAnswer, StudioPulseExcerpts, StudioReplyView } from '@/components/dashboard/StudioReply'
import { renderWithIntl } from '@/__tests__/helpers/intl'
import { emptyStudioEvidence, savedStudioEvidence, savedStudioScan } from '@/__tests__/helpers/studio-evidence'
import { savedStudioOpportunities } from '@/__tests__/helpers/studio-opportunities'
import { composeSavedReply, isWeeklyPulseQuestion } from '@/lib/conversation-studio/reply'
import { selectWeeklyPulse, type WeeklyPulse } from '@/lib/conversation-studio/weekly-view'
import { studioDate } from '@/lib/conversation-studio/format-date'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const sample = savedStudioEvidence.observations[0]
const records = [
  { ...sample, id: 'catalogue', platform: 'gemini-flash', excerpt: 'Cove Bakery bakes rye loaves.' },
  { ...sample, id: 'shop', platform: 'perplexity-sonar', excerpt: 'Cove Bakery lists a rye loaf on its order page.' },
]
const evidence = { ...savedStudioEvidence, observations: records, totalRecorded: 12, truncated: true }

it.each(['en', 'zh-HK'])('answers the typed weekly question from its two saved observations in %s', locale => {
  const copy = (locale === 'en' ? en : zh).conversationStudio
  const question = copy.templates.pulse.prompt
  const reply = composeSavedReply(question, null, evidence)
  expect(reply.template).toBe('pulse')
  expect(reply.observations).toEqual(records)
  const html = renderWithIntl(<StudioReplyView reply={reply} evidence={emptyStudioEvidence} clientId="cove" id="saved" onOpenEvidence={vi.fn()} />, locale)
  const missingBaseline = locale === 'en' ? 'no earlier week in this reply' : '未有較早一週的觀察'
  expect(html).toContain(missingBaseline)
  expect(html).toContain(studioDate(sample.scanWeek, locale))
  expect(html).toContain(locale === 'en' ? '2 of the 2 classified answers' : '有 2 個提到品牌')
  expect(html).not.toContain('12')
  expect(html).not.toContain(records[0].excerpt)
  const excerpts = renderWithIntl(<StudioPulseExcerpts reply={reply} onOpenEvidence={vi.fn()} />, locale)
  expect(excerpts).toContain(records[0].excerpt)
  expect(excerpts).toContain(records[1].excerpt)
  expect(excerpts).toContain(locale === 'en' ? 'Read saved observation 2 from Perplexity' : '查看 Perplexity 的第 2 筆已儲存觀察')
  expect(html).toContain(copy.pulseAnswer.weekly)
  expect(html).toContain(`href="/${locale}/dashboard/cove/studio/weekly"`)
  expect(html).not.toMatch(/\/studio\/tools|\/opportunities/)
})

it('frames previously saved free-text answers and excludes the duplicate frame in live supporting details', () => {
  const question = en.conversationStudio.templates.pulse.prompt
  const legacy = { ...composeSavedReply('bakery', null, evidence), template: null }
  const html = renderWithIntl(<StudioReplyView id="old" reply={legacy} evidence={emptyStudioEvidence} prompt={question} clientId="cove" readOnly onOpenEvidence={vi.fn()} />)
  expect(html).toContain('no earlier week in this reply')
  expect(renderWithIntl(<StudioPulseExcerpts reply={legacy} onOpenEvidence={vi.fn()} />)).toContain('Read saved observation 1')
  expect(html).not.toContain('/dashboard/')
  const supporting = renderWithIntl(<StudioReplyView id="old" reply={legacy} evidence={emptyStudioEvidence} prompt={question} pulseAnswerShown onOpenEvidence={vi.fn()} />)
  expect(supporting).not.toContain('no earlier week in this reply')
  expect(supporting).not.toContain(records[0].excerpt)
  expect(isWeeklyPulseQuestion('How often should we send a Pulse survey?')).toBe(false)
})

it('keeps missing observations out of the denominator and preserves source numbering after a gap', () => {
  const missing = { ...sample, id: 'missing', result: 'incomplete' as const, brandMentioned: null, excerpt: null }
  const reply = composeSavedReply('weekly', 'pulse', { ...evidence, observations: [missing, ...records] })
  const html = renderWithIntl(<StudioPulseAnswer reply={reply} onOpenEvidence={vi.fn()} />)
  expect(html).toContain('2 of the 2 classified answers')
  expect(html).toContain('1 observation has no confirmed brand-mention result')
  const excerpts = renderWithIntl(<StudioPulseExcerpts reply={reply} onOpenEvidence={vi.fn()} />)
  expect(excerpts).toContain('Read saved observation 2 from Gemini')
  expect(excerpts).toContain('View all 3 saved observations')
  const empty = renderWithIntl(<StudioPulseAnswer reply={composeSavedReply('weekly', 'pulse', emptyStudioEvidence)} clientId="cove" />)
  expect(empty).toContain(en.conversationStudio.pulseAnswer.empty)
  expect(empty).not.toContain('0 of')
  expect(empty).toContain('/dashboard/cove/studio/weekly')
})

const current = { week: '2026-10-26', sovScore: 50, brandMentions: 15, totalQueries: 44 }
const previous = { week: '2026-10-19', sovScore: 37.5, brandMentions: 9, totalQueries: 27 }
const fresh = { week: '2026-11-02', sovScore: 100, brandMentions: 20, totalQueries: 20 }
const baseReply = composeSavedReply('weekly', 'pulse', evidence)
const figures = (weeklyPulse: WeeklyPulse, locale = 'en') => renderWithIntl(<StudioPulseAnswer reply={{ ...baseReply, weeklyPulse }} />, locale)

it.each(['en', 'zh-HK'])('shows the exact stored dated rates and separate counts for both periods in %s', locale => {
  const selected = selectWeeklyPulse(current.week, { status: 'ok', data: [fresh, previous, current] })
  const html = figures(selected, locale)
  for (const row of [current, previous]) {
    expect(html).toContain(studioDate(row.week, locale))
    expect(html).toContain(`${row.sovScore}%`)
    expect(html).toContain(String(row.totalQueries))
    expect(html).toContain(String(row.brandMentions))
  }
  expect(html).toContain(locale === 'en' ? 'rose by 12.5 percentage points' : '上升了 12.5 個百分點')
  expect(html).not.toContain('100%')
  expect(html).not.toContain(records[0].excerpt)
})

it('shows decrease, flat, gap, zero answers, unreadable rate, missing reports and failed reads distinctly', () => {
  const display = (rows: Parameters<typeof selectWeeklyPulse>[1], week: string | null = current.week) => figures(selectWeeklyPulse(week, rows))
  expect(display({ status: 'ok', data: [{ ...current, sovScore: 0, brandMentions: 0 }, previous] })).toContain('fell by 37.5 percentage points')
  expect(display({ status: 'ok', data: [{ ...current, sovScore: 37.5 }, previous] })).toContain('stayed at 37.5%')
  const gap = display({ status: 'ok', data: [current, { ...previous, week: '2026-10-05' }] })
  expect(gap).toContain('preceding calendar week')
  expect(gap).not.toContain('rose')
  expect(display({ status: 'ok', data: [current] })).toContain('no earlier saved weekly report')
  const zero = display({ status: 'ok', data: [{ ...current, totalQueries: 0, brandMentions: 0, sovScore: 0 }, previous] })
  expect(zero).toContain('no answers were recorded')
  expect(zero).not.toContain(' 0%')
  const unreadable = display({ status: 'ok', data: [current, { ...previous, sovScore: null }] })
  expect(unreadable).toContain('27 recorded answers')
  expect(unreadable).toContain('rate is unavailable')
  expect(unreadable).not.toContain('percentage points')
  expect(display({ status: 'ok', data: [fresh, previous] })).toContain('no saved Pulse report for the week of')
  expect(display({ status: 'empty' }, null)).toContain('no saved weekly Pulse reports')
  expect(display({ status: 'unavailable' })).toContain('could not be read')
  expect(display({ status: 'ok', data: [current, previous] }, null)).toContain('Latest saved report')
})

it.each(['en', 'zh-HK'])('offers one applicable action for the saved skill and its actual record in %s', locale => {
  const copy = (locale === 'en' ? en : zh).conversationStudio
  const scan = { ...evidence, scan: savedStudioScan }
  const brief = composeSavedReply('brief', 'brief', scan)
  const report = composeSavedReply('report', 'report', scan)
  const next = (reply: typeof report, clientId?: string) => renderWithIntl(<StudioNextAction reply={reply} clientId={clientId} onOpenEvidence={vi.fn()} />, locale)
  expect(next(brief, 'cove')).toContain(`/${locale}/dashboard/cove?step=results&amp;scanId=${savedStudioScan!.id}`)
  expect(next(report, 'cove')).toContain(`/${locale}/dashboard/cove/reports?scanId=${savedStudioScan!.id}`)
  const readOnly = next(brief)
  expect(readOnly).not.toContain('/dashboard/')
  expect(readOnly).toContain(sample.question)
  expect(readOnly).toContain('aria-haspopup="dialog"')
  expect(next(composeSavedReply('unrelated', null, emptyStudioEvidence), 'cove')).toBe('')

  const reply = composeSavedReply('opportunities', 'opportunity', emptyStudioEvidence, savedStudioOpportunities)
  const first = savedStudioOpportunities.suggestions[0]
  const save = next(reply, 'cove')
  expect(save).toContain(first.title)
  expect(save).toContain(copy.saveWorkItemDraft)
  expect(next(reply)).toBe('')
  const savedDraft = { ...first, savedDraftId: 'saved-draft', savedState: 'saved' as const }
  const alreadySaved = { ...reply, opportunities: { ...savedStudioOpportunities, suggestions: [savedDraft] } }
  expect(next(alreadySaved, 'cove')).toContain(`/${locale}/dashboard/cove/work-items/saved-draft/versions`)
  const supporting = renderWithIntl(<StudioReplyView reply={alreadySaved} evidence={evidence} clientId="cove" id="saved" nextActionShown />, locale)
  expect(supporting).not.toContain('work-items/saved-draft/versions')
})
