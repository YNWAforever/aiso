import type { StudioOverview, StudioWeek } from '@/lib/conversation-studio/overview'

export type WeeklyPulse = { status: 'empty' | 'unavailable'; selectedWeek: string | null } |
  { status: 'ready'; selectedWeek: string | null; current: StudioWeek; previous: StudioWeek | null }

function datedWeek(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}

/** Weekly report handoffs name one report week in English or Chinese. */
export function requestedPulseWeek(prompt: string): string | null {
  const match = /\bweek (?:of|starting|beginning) (\d{4}-\d\d-\d\d)|(?:^|[^\d])(\d{4}-\d\d-\d\d)\s*(?:這|當|該|嗰)?[週周]/i.exec(prompt)
  const date = match?.[1] ?? match?.[2]
  return datedWeek(date) ? date : null
}

function readWeek(value: unknown): StudioWeek | null {
  if (!value || typeof value !== 'object') return null
  const { week, sovScore, brandMentions, totalQueries } = value as Partial<StudioWeek>
  if (!datedWeek(week) || (sovScore !== null && (typeof sovScore !== 'number' || !Number.isFinite(sovScore) || sovScore < 0 || sovScore > 100)) ||
      typeof totalQueries !== 'number' || !Number.isSafeInteger(totalQueries) || typeof brandMentions !== 'number' ||
      !Number.isSafeInteger(brandMentions) || brandMentions < 0 || totalQueries < brandMentions) return null
  return { week, sovScore, brandMentions, totalQueries }
}

/** A malformed optional field must never make an otherwise readable historical turn fail. */
export function readWeeklyPulse(value: unknown): WeeklyPulse | undefined {
  if (!value || typeof value !== 'object') return undefined
  const row = value as Record<string, unknown>
  const selectedWeek = row.selectedWeek
  if (selectedWeek !== null && !datedWeek(selectedWeek)) return undefined
  if (row.status === 'empty' || row.status === 'unavailable') return { status: row.status, selectedWeek }
  if (row.status !== 'ready') return undefined
  const current = readWeek(row.current), previous = readWeek(row.previous)
  if (!current || (selectedWeek && current.week !== selectedWeek) ||
      (row.previous !== null && (!previous || previous.week >= current.week))) return undefined
  return { status: 'ready', selectedWeek, current, previous }
}

/** Freeze the selected date and at most two all-platform rows in the saved turn. */
export function selectWeeklyPulse(selectedWeek: string | null, weeks: StudioOverview['weeks']): WeeklyPulse {
  if (weeks.status !== 'ok') return { status: weeks.status, selectedWeek }
  const summary = summarizeStudioWeeks(weeks.data.filter(row => !selectedWeek || row.week <= selectedWeek))
  if (!summary || (selectedWeek !== null && summary.latest.week !== selectedWeek)) return { status: 'empty', selectedWeek }
  return { status: 'ready', selectedWeek, current: summary.latest, previous: summary.previous }
}

/** Derive the change from the displayed rates, just as the weekly report does. */
export function pulseChange(current: StudioWeek, previous: StudioWeek | null) {
  const rate = weekPercent(current), priorRate = previous && weekPercent(previous)
  if (rate === null || priorRate === null || !previous) return null
  const consecutive = Date.parse(current.week) - Date.parse(previous.week) === 7 * 86_400_000
  return { delta: roundOne(rate - priorRate), consecutive }
}

export type WeeklySummary = {
  /** Newest first, independent of the order the loader returned. */
  weeks: StudioWeek[]
  latest: StudioWeek
  previous: StudioWeek | null
  /** Percentage points against the previous saved week; null when no honest comparison exists. */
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

/**
 * Summarises the saved weekly rollup without inventing a comparison.
 *
 * Weeks can be missing, so the delta is explicitly against the previous *saved*
 * week. If either week has no answers, the caller must show the no-comparison
 * state rather than a zero delta.
 */
export function summarizeStudioWeeks(weeks: StudioWeek[]): WeeklySummary | null {
  if (!weeks.length) return null
  const ordered = [...weeks].sort((left, right) => right.week.localeCompare(left.week))
  const latest = ordered[0]
  const previous = ordered[1] ?? null
  const delta = pulseChange(latest, previous)?.delta ?? null
  return { weeks: ordered, latest, previous, delta }
}
