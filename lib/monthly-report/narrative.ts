import 'server-only'

import { callOpenRouter } from '@/lib/openrouter'
import { validatePolishedText } from '@/lib/reports/ai'
import { normalizeNarrative, type MonthlyReportSnapshotV2 } from './snapshot'

/**
 * Retainer OS Slice C: an AI draft of the monthly report's narrative.
 *
 * The plan's rule is that the narrative is the operator's and any AI wording is
 * a draft they approve; it may restate the record, never add to it. This module
 * therefore hands the model a closed set of stored facts, accepts only plain
 * text whose every number appears in those facts, and never saves anything —
 * the editor puts the result in the textarea and the operator saves it.
 *
 * Percentages stay out of the facts on purpose: the guard refuses `%`, and the
 * share-of-voice figures belong in the visibility table where they carry their
 * platform and dates, not in prose.
 */

type NarrativeSearch = { boundary: 'opening' | 'closing' } & (
  | { state: 'recorded'; from: string; through: string; days: number; clicks: number; impressions: number }
  | { state: 'no_data' | 'not_connected' | 'not_recorded' }
)

export interface MonthlyNarrativeFacts {
  readonly locale: 'en' | 'zh-HK'
  readonly month: string
  readonly currentNarrative: string
  readonly delivered: { verifiedLive: number; selfReported: number }
  readonly visibility: { state: 'not_enough_data' | 'recorded'; rising: number; falling: number; platforms: number }
  readonly search: NarrativeSearch
  readonly openItems: number
}

export type MonthlyNarrativeResult = Readonly<{
  narrative: string
  polished: boolean
  code: 'ai_polished' | 'ai_unavailable' | 'ai_invalid_output'
}>

const MODEL = 'anthropic/claude-haiku-4-5'

/** The stored facts an operator could cite, and nothing else. */
export function monthlyNarrativeFacts(snapshot: MonthlyReportSnapshotV2, locale: 'en' | 'zh-HK'): MonthlyNarrativeFacts {
  const visibility = snapshot.visibility
  const boundary = snapshot.search.closing.state === 'not_recorded' ? 'opening' : 'closing'
  const search = snapshot.search[boundary]
  return {
    locale,
    month: snapshot.month,
    currentNarrative: snapshot.executiveSummary,
    delivered: { verifiedLive: snapshot.delivered.verifiedLive.length, selfReported: snapshot.delivered.selfReported.length },
    visibility: visibility.state === 'recorded'
      ? {
          state: 'recorded',
          rising: visibility.platforms.filter(p => p.direction === 'up').length,
          falling: visibility.platforms.filter(p => p.direction === 'down').length,
          platforms: visibility.platforms.length,
        }
      : { state: 'not_enough_data', rising: 0, falling: 0, platforms: 0 },
    search: search.state === 'ok'
      ? { boundary, state: 'recorded', from: search.from, through: search.through, days: search.days, clicks: search.clicks, impressions: search.impressions }
      : { boundary, state: search.state === 'none' ? 'no_data' : search.state },
    openItems: snapshot.nextMonth.openWorkItems.length,
  }
}

export async function draftMonthlyNarrative(facts: MonthlyNarrativeFacts): Promise<MonthlyNarrativeResult> {
  const { currentNarrative, ...evidence } = facts
  const fallback = { narrative: currentNarrative, polished: false } as const
  try {
    const response = await callOpenRouter({
      label: 'monthly_report.narrative_draft',
      model: MODEL,
      maxTokens: 450,
      signal: AbortSignal.timeout(15_000),
      messages: [
        {
          role: 'system',
          content: `Draft the client’s monthly report summary in ${facts.locale === 'zh-HK' ? 'Traditional Chinese (Hong Kong)' : 'English'}. Write two to four sentences in plain text using the recorded facts. Keep verified and self-reported work distinct. When citing search totals, identify the recorded opening or closing window and its day coverage. Do not describe those totals as covering the whole report month or infer a change in search demand from a single window. When no visibility verdict is recorded, do not claim improvement, decline, or stability. Use only numbers present in the facts, without thousands separators. Omit Markdown, HTML, links, currency, percentages, revenue, traffic, rank, and competitor claims.`,
        },
        { role: 'user', content: JSON.stringify(evidence) },
      ],
    })
    // Date components also appear without ISO hyphens and padding in localized prose.
    const dates = [evidence.month]
    if (evidence.search.state === 'recorded') dates.push(evidence.search.from, evidence.search.through)
    const dateParts = dates.flatMap(date => date.split('-').map(Number)).join(' ')
    const narrative = normalizeNarrative(validatePolishedText(response, { evidence, dateParts }))
    return narrative ? { narrative, polished: true, code: 'ai_polished' } : { ...fallback, code: 'ai_invalid_output' }
  } catch {
    return { ...fallback, code: 'ai_unavailable' }
  }
}
