import { expect, it, vi } from 'vitest'
import { StudioNextAction, StudioPulseAnswer, StudioPulseExcerpts, StudioReplyView } from '@/components/dashboard/StudioReply'
import { renderWithIntl } from '@/__tests__/helpers/intl'
import { emptyStudioEvidence, savedStudioEvidence, savedStudioScan } from '@/__tests__/helpers/studio-evidence'
import { savedStudioOpportunities } from '@/__tests__/helpers/studio-opportunities'
import { composeSavedReply, isWeeklyPulseQuestion } from '@/lib/conversation-studio/reply'
import { readWeeklyPulse, selectWeeklyPulse, type WeeklyPulse } from '@/lib/conversation-studio/weekly-view'
import { selectedWeekFocus } from '@/lib/conversation-studio/selected-week'
import { studioDate } from '@/lib/conversation-studio/format-date'
import { applyStudioReplyBudget, STUDIO_REPLY_BUDGET_BYTES } from '@/lib/conversation-studio/reply-budget'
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
  expect(html).toContain(`href="/${locale}/dashboard/cove/assistant?panel=weekly&amp;week=${sample.scanWeek}"`)
  expect(html).not.toMatch(/\/studio\/tools|\/opportunities/)
})

it('frames previously saved free-text answers and excludes the duplicate frame in live supporting details', () => {
  const question = en.conversationStudio.templates.pulse.prompt
  const legacy = { ...composeSavedReply('bakery', null, evidence), template: null }
  const html = renderWithIntl(<StudioReplyView id="old" reply={legacy} evidence={emptyStudioEvidence} prompt={question} clientId="cove" readOnly onOpenEvidence={vi.fn()} />)
  expect(html).toContain('no earlier week in this reply')
  expect(renderWithIntl(<StudioPulseExcerpts reply={legacy} onOpenEvidence={vi.fn()} />)).toContain('Read saved observation 1')
  expect(html).toContain(`/dashboard/cove/assistant?panel=weekly&amp;week=${sample.scanWeek}`)
  expect(html).not.toContain('/improvements')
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
  expect(empty).toContain('/dashboard/cove/assistant?panel=weekly')
})

const current = { week: '2026-10-26', sovScore: 50, brandMentions: 15, totalQueries: 44 }
const previous = { week: '2026-10-19', sovScore: 37.5, brandMentions: 9, totalQueries: 27 }
const fresh = { week: '2026-11-02', sovScore: 100, brandMentions: 20, totalQueries: 20 }
const baseReply = composeSavedReply('weekly', 'pulse', evidence)
const figures = (weeklyPulse: WeeklyPulse, locale = 'en') => renderWithIntl(<StudioPulseAnswer reply={{ ...baseReply, weeklyPulse }} />, locale)

const pair = { status: 'matched' as const, question: 'Which rye loaves can I order?', platform: 'gemini-flash', improvement: 'start' as const,
  current: { id: '30000000-0000-4000-8000-000000000001', week: current.week, mentioned: false, excerpt: 'Try the rye and seeded loaves.' },
  previous: { id: '30000000-0000-4000-8000-000000000002', week: previous.week, mentioned: true, excerpt: 'Cove Bakery sells a seeded rye.' } }
const sourceSnapshot = { status: 'ready' as const, selectedWeek: current.week, current, previous, comparison: pair }

it.each([
  ['en', 'For the previous answer, please cite one saved observation as an example.'],
  ['zh-HK', '針對上一個回答，請引用一條已保存的觀察作例子。'],
])('recognizes a scoped observation request and cites the frozen source in %s', (locale, prompt) => {
  expect(selectedWeekFocus(prompt)).toBe('example')
  expect(selectedWeekFocus('Which external websites cite our competitors?')).toBeNull()
  const citedObservation = { id: sample.id, week: sample.scanWeek, question: sample.question, platform: sample.platform, excerpt: sample.excerpt! }
  const snapshot = readWeeklyPulse({ status: 'empty', selectedWeek: sample.scanWeek, citedObservation })
  const html = renderWithIntl(<StudioPulseAnswer reply={{ ...baseReply, observations: [], weeklyPulse: snapshot }} clientId="cove" />, locale)
  expect(html).toContain(sample.excerpt)
  expect(html).toContain(sample.question)
  expect(html).toContain(`href="/${locale}/dashboard/cove/observations?week=${sample.scanWeek}&amp;observation=${sample.id}"`)
  expect(html).not.toContain((locale === 'en' ? en : zh).conversationStudio.pulseAnswer.noCurrent.split('{week}')[0])
})

it.each(['en', 'zh-HK'])('shows one qualified source finding with two dated, exact evidence links and one prominent action in %s', locale => {
  const reply = { ...baseReply, weeklyPulse: sourceSnapshot }
  const copy = (locale === 'en' ? en : zh).conversationStudio.pulseAnswer
  const html = renderWithIntl(<StudioPulseAnswer reply={reply} clientId="cove" />, locale)
  expect(html).toContain(pair.question)
  expect(html).toContain(copy.startImprovement)
  expect(html).toContain(`improvements?observation=${pair.current.id}#start`)
  expect(html.match(/as-primary/g)).toHaveLength(1)
  expect(html).toContain(`panel=weekly&amp;week=${current.week}`)
  expect(html).not.toContain(pair.previous.excerpt)
  const details = renderWithIntl(<StudioPulseExcerpts reply={reply} clientId="cove" />, locale)
  for (const source of [pair.previous, pair.current]) {
    expect(details).toContain(`/observations?week=${source.week}&amp;observation=${source.id}`)
    expect(details).toContain(studioDate(source.week, locale))
    expect(details).toContain(source.excerpt)
  }
  const read = renderWithIntl(<StudioPulseAnswer reply={reply} clientId="cove" readOnly />, locale)
  expect(read).not.toContain('/improvements')
  expect(read).toContain(`panel=weekly&amp;week=${current.week}`)
  const focused = figures({ ...sourceSnapshot, focus: 'question' }, locale)
  expect(focused).toContain(pair.question)
  expect(focused).not.toContain('12.5')
  expect(figures({ ...sourceSnapshot, comparison: { status: 'unmatched' } }, locale)).toContain(copy.pairMissing)
  expect(figures({ ...sourceSnapshot, comparison: { status: 'unavailable' } }, locale)).toContain(copy.pairUnavailable)
})

const opposite = { question: 'Which bakery delivers baguettes?', platform: 'perplexity-sonar',
  current: { ...pair.current, id: '30000000-0000-4000-8000-000000000003', mentioned: true, excerpt: 'Cove delivers baguettes.' },
  previous: { ...pair.previous, id: '30000000-0000-4000-8000-000000000004', mentioned: false, excerpt: 'Try Island Bakery.' } }
const mixedComparison = { ...pair, movement: { gained: 1, lost: 2, unchanged: 3 }, opposite }

it.each(['en', 'zh-HK'])('answers a directional historical question with the requested example from a rising week in %s', locale => {
  const copy = (locale === 'en' ? en : zh).conversationStudio
  const comparison = { ...mixedComparison, ...opposite, movement: { gained: 3, lost: 1, unchanged: 5 }, opposite: pair }
  const loss = locale === 'en' ? 'Which question was lost?' : '邊條問題失去品牌提及？'
  const gain = locale === 'en' ? 'Which question did we gain?' : '邊條問題新增品牌提及？'
  expect(selectedWeekFocus(loss)).toBe('lost')
  expect(selectedWeekFocus(gain)).toBe('gained')
  expect(selectedWeekFocus(copy.templates.pulse.prompt)).toBe('summary')
  const answer = figures({ ...sourceSnapshot, comparison, focus: 'lost' }, locale)
  expect(answer).toContain(pair.question)
  expect(answer).not.toContain(opposite.question)
  expect(figures({ ...sourceSnapshot, comparison, focus: 'gained' }, locale)).toContain(opposite.question)
  expect(figures({ ...sourceSnapshot, comparison: { ...comparison, opposite: undefined, movement: undefined }, focus: 'lost' }, locale)).toContain(copy.savedFollowups.noSavedLoss)
})

it.each(['en', 'zh-HK'])('explains which eligible answers were covered in each week without repeating the counts in %s', locale => {
  const copy = (locale === 'en' ? en : zh).conversationStudio.pulseAnswer
  for (const matched of [0, 6]) {
    const coverage = { matched, currentOnly: 3, previousOnly: 4 }
    const comparison = matched ? { ...mixedComparison, coverage } : { status: 'unmatched' as const, coverage }
    const weeklyPulse = { ...sourceSnapshot, comparison }
    const summary = copy.comparisonCoverage.replace('{matched}', String(matched)).replace('{currentOnly}', '3').replace('{previousOnly}', '4')
    for (const focus of [undefined, 'changes'] as const) {
      const html = figures({ ...weeklyPulse, focus }, locale)
      expect(html.split(summary)).toHaveLength(2)
      expect(html).not.toContain(copy.pairMissing)
    }
    expect(figures({ ...weeklyPulse, focus: 'action' }, locale)).not.toContain(summary)
    const excerpts = renderWithIntl(<StudioPulseExcerpts reply={{ ...baseReply, weeklyPulse }} />, locale)
    expect(excerpts).not.toContain(summary)
    expect(excerpts).not.toContain(copy.matchedScope)
    if (matched) expect(renderWithIntl(<StudioPulseExcerpts reply={{ ...baseReply, weeklyPulse: { ...weeklyPulse, focus: 'action' } }} />, locale)).toContain(copy.matchedScope)
  }
})

it('drops invalid coverage without rewriting a historical example or supplying a denominator for a failed read', () => {
  const comparison = (source: unknown) => {
    const snapshot = readWeeklyPulse({ ...sourceSnapshot, comparison: source })
    return snapshot?.status === 'ready' && snapshot.comparison
  }
  const coverage = { matched: 6, currentOnly: 2, previousOnly: 1 }
  for (const bad of [{ ...coverage, matched: 5 }, { ...coverage, matched: 0 }, { ...coverage, currentOnly: -2 },
    { ...coverage, previousOnly: 0.5 }, { ...coverage, matched: '6' }, { matched: 6 }, { ...coverage, currentOnly: Number.MAX_SAFE_INTEGER }]) {
    expect(comparison({ ...mixedComparison, coverage: bad })).toEqual(comparison(mixedComparison))
  }
  expect(comparison({ status: 'unmatched', coverage })).toEqual({ status: 'unmatched' })
  expect(comparison({ status: 'unavailable', coverage })).toEqual({ status: 'unavailable' })
  expect(comparison({ ...pair, coverage: { matched: 0, currentOnly: 1, previousOnly: 1 } })).toEqual(comparison(pair))
})

it.each(['en', 'zh-HK'])('shows the denominator of comparable answers with both dated examples and one action in %s', locale => {
  const reply = { ...baseReply, weeklyPulse: { ...sourceSnapshot, comparison: mixedComparison } }
  const headline = figures(reply.weeklyPulse, locale)
  const expected = locale === 'en' ? '6 comparable pairs of answers' : '6 組回答可作比較'
  expect(headline).toContain(expected)
  expect(headline).toContain(locale === 'en' ? 'lost a mention in 2' : '2 組由有提及變為沒有提及')
  expect(headline).not.toContain(opposite.current.excerpt)
  expect(figures(sourceSnapshot, locale)).not.toContain(expected)
  const focused = figures({ ...reply.weeklyPulse, focus: 'changes' }, locale)
  expect(focused).toContain(expected)
  expect(focused).toContain(opposite.question)
  expect(focused).not.toContain('12.5')
  const excerpts = renderWithIntl(<StudioPulseExcerpts reply={reply} clientId="cove" />, locale)
  for (const example of [pair, opposite]) for (const source of [example.previous, example.current]) {
    expect(excerpts).toContain(source.excerpt)
    expect(excerpts).toContain(`/observations?week=${source.week}&amp;observation=${source.id}`)
  }
  const html = renderWithIntl(<StudioPulseAnswer reply={reply} clientId="cove" />, locale)
  expect(html.match(/as-primary/g)).toHaveLength(1)
})

it.each(['en', 'zh-HK'])('names and opens the selected lost mention when the headline is a gain in %s', locale => {
  const comparison = { ...mixedComparison, ...opposite, opposite: pair, improvementTarget: 'opposite' as const }
  for (const focus of [undefined, 'action'] as const) {
    const weeklyPulse = { ...sourceSnapshot, comparison, focus }
    const html = renderWithIntl(<StudioPulseAnswer reply={{ ...baseReply, weeklyPulse }} clientId="cove" />, locale)
    expect(html).toContain(pair.question)
    expect(html).toContain('Gemini')
    expect(html).toContain(`improvements?observation=${pair.current.id}#start`)
    expect(html).not.toContain(`improvements?observation=${opposite.current.id}`)
    expect(html.match(/as-primary/g)).toHaveLength(1)
  }
})

it('falls back to the report when a saved improvement target is damaged or ineligible', () => {
  for (const fields of [{ improvementTarget: 'unknown' }, { improvementTarget: 'opposite', opposite: null },
    { improvementTarget: 'opposite' }]) {
    const weeklyPulse = readWeeklyPulse({ ...sourceSnapshot, comparison: { ...mixedComparison, ...fields } })
    const html = renderWithIntl(<StudioPulseAnswer reply={{ ...baseReply, weeklyPulse }} clientId="cove" />)
    expect(html).not.toContain('/improvements?')
    expect(html).toContain(`panel=weekly&amp;week=${current.week}`)
  }
})

it('retains both dated examples inside the saved reply budget for a large multilingual week', () => {
  const longText = '🫓'
  const longExample = { ...opposite, question: longText.repeat(500),
    previous: { ...opposite.previous, excerpt: longText.repeat(140) }, current: { ...opposite.current, excerpt: longText.repeat(140) } }
  const snapshot = { ...sourceSnapshot, comparison: { ...mixedComparison, question: longText.repeat(500), opposite: longExample } }
  const largeReply = { ...baseReply, weeklyPulse: snapshot, observations: Array.from({ length: 8 }, () => ({ ...sample, excerpt: longText.repeat(1200) })) }
  const result = applyStudioReplyBudget(largeReply)
  expect(result.trimmedObservations).toBeGreaterThan(0)
  expect(Buffer.byteLength(JSON.stringify(result.reply))).toBeLessThanOrEqual(STUDIO_REPLY_BUDGET_BYTES)
  expect(result.reply.weeklyPulse).toEqual(snapshot)
})

it('ignores malformed movement fields while keeping the original dated pair usable', () => {
  const view = (comparison: typeof mixedComparison) => ({ ...sourceSnapshot, comparison })
  const broken = view({ ...mixedComparison, movement: { gained: 1, lost: -2, unchanged: 3 } })
  expect(figures(broken)).toContain(pair.question)
  expect(figures(broken)).not.toContain('comparable pair')
  const duplicate = view({ ...mixedComparison, opposite: { ...opposite, current: { ...opposite.current, id: pair.previous.id } } })
  expect(figures({ ...duplicate, focus: 'changes' })).not.toContain(opposite.question)
})

it('drops a malformed or gapped pair and never infers a legacy report date from mixed weeks', () => {
  const damaged = { ...sourceSnapshot, comparison: { ...pair, current: { ...pair.current, id: 'untrusted' } } }
  expect(figures(damaged)).not.toContain(pair.question)
  expect(figures({ ...sourceSnapshot, previous: { ...previous, week: '2026-10-05' } })).not.toContain(pair.question)
  const mixed = { ...baseReply, observations: [records[0], { ...records[1], scanWeek: previous.week }] }
  expect(renderWithIntl(<StudioPulseAnswer reply={mixed} clientId="cove" />)).toContain('href="/en/dashboard/cove/assistant?panel=weekly"')
})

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
  expect(next(brief, 'cove')).toContain(`/${locale}/dashboard/cove/actions/scans/${savedStudioScan!.id}`)
  expect(next(report, 'cove')).toContain(`/${locale}/dashboard/reports?scanId=${savedStudioScan!.id}`)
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
  expect(next(alreadySaved, 'cove')).toContain(`/${locale}/dashboard/cove/actions/saved-draft?view=review`)
  const supporting = renderWithIntl(<StudioReplyView reply={alreadySaved} evidence={evidence} clientId="cove" id="saved" nextActionShown />, locale)
  expect(supporting).not.toContain('actions/saved-draft?view=review')
})
