import type { StudioOverview, StudioWeek } from '@/lib/conversation-studio/overview'

import { UUID } from '@/lib/outcome-integrations/input'

export type PulsePairSource = { id: string; week: string; mentioned: boolean; excerpt: string }
export type PulseExample = { question: string; platform: string; current: PulsePairSource; previous: PulsePairSource }
export type PulseMovement = { gained: number; lost: number; unchanged: number }
export type PulseCoverage = { matched: number; currentOnly: number; previousOnly: number }
export type PulseComparison = { status: 'unavailable' } | { status: 'unmatched'; coverage?: PulseCoverage } | (PulseExample & {
  coverage?: PulseCoverage
  status: 'matched'; improvement?: 'start' | 'resume'; improvementTarget?: 'opposite'; movement?: PulseMovement; opposite?: PulseExample
})

export type WeeklyFocus = 'question' | 'action' | 'changes' | 'figures' | 'gained' | 'lost'
export type WeeklyObservation = Pick<PulsePairSource, 'id' | 'week' | 'excerpt'> & Pick<PulseExample, 'platform' | 'question'>

/** Only an unqualified follow-up can inherit the preceding turn's saved week. */
export function weeklyFollowupFocus(prompt: string): WeeklyFocus | null {
  const text = prompt.normalize('NFKC').trim().toLowerCase().replace(/’/g, "'").replace(/[?!.。]+$/u, '').trim()
  if (/^which answers changed$/.test(text) || /^(?:哪些|邊啲)(?:答案|回答)(?:有變化|有改變|變咗)$/u.test(text)) return 'changes'
  if (/^(which|what) (buying )?question( was (it|that)| changed)?$/.test(text) ||
      /^(?:是|係)?[哪邊]一?[條個道]問題(?:有變化|有改變|變咗)?$/u.test(text)) return 'question'
  if (/^(?:(?:what(?:'?s| is)? )?(?:the )?next (?:step|action)|what(?:'?s| is)? next)$/.test(text) || /^what should (i|we) do( next)?$/.test(text) ||
      /^下一步(?:呢|該怎麼做|應該點做|做咩|做乜|做甚麼|做什麼)?$/u.test(text) || /^(?:接下來(?:要做甚麼|要做什麼|呢)?|我應該點做)$/u.test(text)) return 'action'
  return null
}

export type WeeklyPulse = ({ status: 'empty' | 'unavailable'; selectedWeek: string | null } |
  { status: 'ready'; selectedWeek: string | null; current: StudioWeek; previous: StudioWeek | null; comparison?: PulseComparison; focus?: WeeklyFocus }) & { sourceTurnId?: string; citedObservation?: WeeklyObservation }

function readCitedObservation(value: unknown, week: string | null): WeeklyObservation | undefined {
  if (!week || !value || typeof value !== 'object') return undefined
  const row = value as Partial<WeeklyObservation>
  if (row.week !== week || typeof row.id !== 'string' || !UUID.test(row.id) ||
      typeof row.question !== 'string' || !row.question.trim() || Array.from(row.question).length > 500 ||
      typeof row.platform !== 'string' || !row.platform.trim() || row.platform.length > 100 ||
      typeof row.excerpt !== 'string' || !row.excerpt.trim() || Array.from(row.excerpt).length > 140) return undefined
  return { id: row.id, week, platform: row.platform, question: row.question, excerpt: row.excerpt }
}

/** Only quote an observation retained by this answer for the selected week. */
export function weeklyObservation(snapshot: WeeklyPulse | undefined, observations: unknown): WeeklyObservation | undefined {
  if (!snapshot) return undefined
  if (snapshot.citedObservation) return snapshot.citedObservation
  const pair = snapshot.status === 'ready' && snapshot.comparison
  if (pair && pair.status === 'matched') return { id: pair.current.id, week: pair.current.week, excerpt: pair.current.excerpt, question: pair.question, platform: pair.platform }
  const week = snapshot.status === 'ready' ? snapshot.current.week : snapshot.selectedWeek
  if (Array.isArray(observations)) {
    for (const record of observations) {
      if (record?.result !== 'success' || typeof record.excerpt !== 'string' || record.scanWeek !== week) continue
      const text: string = record.excerpt
      const characters = Array.from(text.trim())
      const excerpt = characters.length > 140 ? characters.slice(0, 139).join('') + '…' : characters.join('')
      const example = readCitedObservation({ ...record, week: record.scanWeek, excerpt }, week)
      if (example) return example
    }
  }
}

export function weeklySuggestions(snapshot: WeeklyPulse | undefined): ('changes' | 'action')[] {
  if (snapshot?.status !== 'ready') return []
  const pair = snapshot.comparison
  const changed = pair?.status === 'matched' && (pair.current.mentioned !== pair.previous.mentioned ||
    Boolean(pair.movement && (pair.movement.gained || pair.movement.lost)))
  return changed ? ['changes', 'action'] : ['action']
}

export function isStudioWeekDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d\d-\d\d$/.test(value)) return false
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}

/** Weekly report handoffs name one report week in English or Chinese. */
export function requestedPulseWeek(prompt: string): string | null {
  const match = /\bweek (?:of|starting|beginning) (\d{4}-\d\d-\d\d)|(?:^|[^\d])(\d{4}-\d\d-\d\d)\s*(?:這|當|該|嗰)?[週周]/i.exec(prompt)
  const date = match?.[1] ?? match?.[2]
  return isStudioWeekDate(date) ? date : null
}

function readWeek(value: unknown): StudioWeek | null {
  if (!value || typeof value !== 'object') return null
  const { week, sovScore, brandMentions, totalQueries, partial } = value as Partial<StudioWeek>
  if (!isStudioWeekDate(week) || (sovScore !== null && (typeof sovScore !== 'number' || !Number.isFinite(sovScore) || sovScore < 0 || sovScore > 100)) ||
      typeof totalQueries !== 'number' || !Number.isSafeInteger(totalQueries) || typeof brandMentions !== 'number' ||
      !Number.isSafeInteger(brandMentions) || brandMentions < 0 || totalQueries < brandMentions) return null
  return { week, sovScore, brandMentions, totalQueries, ...(partial === true && { partial }) }
}

function readPairSource(value: unknown, week: string): PulsePairSource | null {
  if (!value || typeof value !== 'object') return null
  const { id, week: sourceWeek, mentioned, excerpt } = value as Partial<PulsePairSource>
  if (sourceWeek !== week || typeof id !== 'string' || !UUID.test(id) || typeof mentioned !== 'boolean' ||
      typeof excerpt !== 'string' || !excerpt.trim() || Array.from(excerpt).length > 140) return null
  return { id, week, mentioned, excerpt }
}

function readExample(value: unknown, currentWeek: string, previousWeek: string): PulseExample | undefined {
  if (!value || typeof value !== 'object') return undefined
  const row = value as Record<string, unknown>
  if (typeof row.question !== 'string' || !row.question.trim() || Array.from(row.question).length > 500 ||
      typeof row.platform !== 'string' || !row.platform.trim() || row.platform.length > 100) return undefined
  const current = readPairSource(row.current, currentWeek), previous = readPairSource(row.previous, previousWeek)
  if (!current || !previous || current.id === previous.id) return undefined
  return { question: row.question, platform: row.platform, current, previous }
}

function movementKind(example: PulseExample): keyof PulseMovement {
  if (example.current.mentioned === example.previous.mentioned) return 'unchanged'
  return example.current.mentioned ? 'gained' : 'lost'
}

function readMovement(value: unknown, primary: PulseExample): PulseMovement | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { gained, lost, unchanged } = value as PulseMovement
  if (![gained, lost, unchanged].every(count => Number.isSafeInteger(count) && count >= 0) || !Number.isSafeInteger(gained + lost + unchanged)) return undefined
  const movement = { gained, lost, unchanged }
  return movement[movementKind(primary)] > 0 ? movement : undefined
}

function readCoverage(value: unknown, expectedMatched: number | undefined): PulseCoverage | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { matched, currentOnly, previousOnly } = value as PulseCoverage
  if (![matched, currentOnly, previousOnly].every(count => Number.isSafeInteger(count) && count >= 0) ||
      !Number.isSafeInteger(matched + currentOnly + previousOnly)) return undefined
  if (expectedMatched === undefined ? matched === 0 : matched !== expectedMatched) return undefined
  return { matched, currentOnly, previousOnly }
}

function readComparison(value: unknown, currentWeek: string, previousWeek: string): PulseComparison | undefined {
  if (!value || typeof value !== 'object') return undefined
  const row = value as Record<string, unknown>
  if (row.status === 'unavailable') return { status: 'unavailable' }
  if (row.status === 'unmatched') {
    const coverage = readCoverage(row.coverage, 0)
    return { status: 'unmatched', ...(coverage && { coverage }) }
  }
  if (row.status !== 'matched') return undefined
  const primary = readExample(row, currentWeek, previousWeek)
  if (!primary) return undefined
  const movement = readMovement(row.movement, primary)
  const coverage = readCoverage(row.coverage, movement && movement.gained + movement.lost + movement.unchanged)
  const candidate = movement && movement.gained > 0 && movement.lost > 0 && readExample(row.opposite, currentWeek, previousWeek)
  const opposite = candidate && movementKind(primary) !== 'unchanged' && movementKind(candidate) !== 'unchanged' &&
    candidate.current.mentioned !== primary.current.mentioned &&
    new Set([primary.current.id, primary.previous.id, candidate.current.id, candidate.previous.id]).size === 4 ? candidate : undefined
  // Older snapshots implicitly selected the primary example. Never redirect a damaged target to it.
  const target = row.improvementTarget === undefined ? primary : row.improvementTarget === 'opposite' ? opposite : undefined
  const improvement = target && (row.improvement === 'resume' || (row.improvement === 'start' && !target.current.mentioned)) ? row.improvement : undefined
  return { status: 'matched', ...primary, ...(improvement && { improvement }), ...(improvement && target === opposite && { improvementTarget: 'opposite' }),
    ...(movement && { movement }), ...(opposite && { opposite }), ...(coverage && { coverage }) }
}

/** A malformed optional field must never make an otherwise readable historical turn fail. */
export function readWeeklyPulse(value: unknown): WeeklyPulse | undefined {
  if (!value || typeof value !== 'object') return undefined
  const row = value as Record<string, unknown>
  const selectedWeek = row.selectedWeek
  if (selectedWeek !== null && !isStudioWeekDate(selectedWeek)) return undefined
  const source = typeof row.sourceTurnId === 'string' && UUID.test(row.sourceTurnId) ? { sourceTurnId: row.sourceTurnId.toLowerCase() } : {}
  if (row.status === 'empty' || row.status === 'unavailable') {
    const citedObservation = readCitedObservation(row.citedObservation, selectedWeek)
    return { status: row.status, selectedWeek, ...source, ...(citedObservation && { citedObservation }) }
  }
  if (row.status !== 'ready') return undefined
  const current = readWeek(row.current), previous = readWeek(row.previous)
  if (!current || (selectedWeek && current.week !== selectedWeek) ||
      (row.previous !== null && (!previous || previous.week >= current.week))) return undefined
  const comparison = previous && areConsecutiveWeeks(current, previous) && readComparison(row.comparison, current.week, previous.week)
  const focus = row.focus === 'question' || row.focus === 'action' || row.focus === 'changes' || row.focus === 'figures' || row.focus === 'gained' || row.focus === 'lost' ? row.focus : undefined
  const citedObservation = readCitedObservation(row.citedObservation, current.week)
  return { status: 'ready', selectedWeek, current, previous, ...source, ...(comparison && { comparison }), ...(focus && { focus }), ...(citedObservation && { citedObservation }) }
}

/** Freeze the selected date and at most two all-platform rows in the saved turn. */
export function selectWeeklyPulse(selectedWeek: string | null, weeks: StudioOverview['weeks']): WeeklyPulse {
  if (weeks.status !== 'ok') return { status: weeks.status, selectedWeek }
  const summary = summarizeStudioWeeks(weeks.data.filter(row => !selectedWeek || row.week <= selectedWeek))
  if (!summary || (selectedWeek !== null && summary.latest.week !== selectedWeek)) return { status: 'empty', selectedWeek }
  return { status: 'ready', selectedWeek, current: summary.latest, previous: summary.previous }
}

export function areConsecutiveWeeks(current: StudioWeek, previous: StudioWeek): boolean {
  return Date.parse(current.week) - Date.parse(previous.week) === 7 * 86_400_000
}

/** Derive the change from the displayed rates, just as the weekly report does. */
export function pulseChange(current: StudioWeek, previous: StudioWeek | null) {
  const rate = weekPercent(current), priorRate = previous && weekPercent(previous)
  if (rate === null || priorRate === null || !previous) return null
  const consecutive = areConsecutiveWeeks(current, previous)
  return { delta: roundOne(rate - priorRate), consecutive }
}

export type WeeklySummary = {
  /** Newest first, independent of the order the loader returned. */
  weeks: StudioWeek[]
  latest: StudioWeek
  previous: StudioWeek | null
  /** Percentage points against the preceding calendar week, when both rates exist. */
  delta: number | null
}

function roundOne(value: number): number {
  const rounded = Math.round(value * 10) / 10
  return Object.is(rounded, -0) ? 0 : rounded
}

/** A percentage that may be shown. A week with no answers has no percentage, not 0%. */
export function weekPercent(week: StudioWeek): number | null {
  if (week.sovScore === null || !Number.isFinite(week.sovScore) || !Number.isFinite(week.totalQueries) || week.totalQueries <= 0) return null
  return roundOne(week.sovScore)
}

/** Keep earlier saved rows visible in the trend, including gaps in recording. */
export function summarizeStudioWeeks(weeks: StudioWeek[]): WeeklySummary | null {
  if (!weeks.length) return null
  const ordered = [...weeks].sort((left, right) => right.week.localeCompare(left.week))
  const latest = ordered[0]
  const previous = ordered[1] ?? null
  const change = pulseChange(latest, previous)
  const delta = change?.consecutive ? change.delta : null
  return { weeks: ordered, latest, previous, delta }
}
