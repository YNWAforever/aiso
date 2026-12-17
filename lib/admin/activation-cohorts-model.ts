export type ActivationCohort = {
  week: string
  brands: number
  usefulWithin7d: number
  medianHours: number | null
  noStart: number
  matureRuns: number
  maturingRuns: number
  completed: number
  allAbsent: number
  pending: number
  partial: number
  failed: number
  blocked: number
  unknown: number
}

export type ActivationCohortsResponse = {
  view: 'activation-cohorts'
  observedAt: string
  rows: ActivationCohort[]
}

export type ActivationCohortRates = {
  firstUseful: number | null
  noStart: number | null
  completion: number | null
}

const WEEK = /^\d{4}-\d{2}-\d{2}$/
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const PAGE_KEYS = ['view', 'observedAt', 'rows'] as const
const ROW_KEYS = [
  'week', 'brands', 'usefulWithin7d', 'medianHours', 'noStart', 'matureRuns',
  'maturingRuns', 'completed', 'allAbsent', 'pending', 'partial', 'failed',
  'blocked', 'unknown',
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function exactKeys(value: object, keys: readonly string[]): boolean {
  const actual = Object.keys(value)
  return actual.length === keys.length && keys.every(key => actual.includes(key))
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isMonday(week: unknown): week is string {
  if (typeof week !== 'string' || !WEEK.test(week)) return false
  const date = new Date(`${week}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === week && date.getUTCDay() === 1
}

function isInstant(value: unknown): value is string {
  if (typeof value !== 'string' || !INSTANT.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString() === value
}

function isMedianHours(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 168
}

export function cohortRates(row: ActivationCohort): ActivationCohortRates {
  return {
    firstUseful: row.brands > 0 ? row.usefulWithin7d / row.brands : null,
    noStart: row.brands > 0 ? row.noStart / row.brands : null,
    completion: row.matureRuns > 0 && row.unknown === 0 ? row.completed / row.matureRuns : null,
  }
}

function decodeRow(value: unknown): ActivationCohort | null {
  if (!isRecord(value) || !exactKeys(value, ROW_KEYS) || !isMonday(value.week)) return null
  const medianHours = value.medianHours
  if (medianHours !== null && !isMedianHours(medianHours)) return null
  if (!isCount(value.brands) || !isCount(value.usefulWithin7d) || !isCount(value.noStart)) return null
  if (!isCount(value.matureRuns) || !isCount(value.maturingRuns) || !isCount(value.completed)) return null
  if (!isCount(value.allAbsent) || !isCount(value.pending) || !isCount(value.partial)) return null
  if (!isCount(value.failed) || !isCount(value.blocked) || !isCount(value.unknown)) return null
  if (value.brands === 0) return null
  if (value.usefulWithin7d > value.brands || value.noStart > value.brands) return null
  if (value.brands !== value.noStart + value.matureRuns + value.maturingRuns) return null
  if (value.completed + value.pending + value.partial + value.failed + value.blocked + value.unknown !== value.matureRuns) return null
  if (value.allAbsent > value.completed) return null
  if ((value.usefulWithin7d === 0) !== (medianHours === null)) return null
  return {
    week: value.week,
    brands: value.brands,
    usefulWithin7d: value.usefulWithin7d,
    medianHours,
    noStart: value.noStart,
    matureRuns: value.matureRuns,
    maturingRuns: value.maturingRuns,
    completed: value.completed,
    allAbsent: value.allAbsent,
    pending: value.pending,
    partial: value.partial,
    failed: value.failed,
    blocked: value.blocked,
    unknown: value.unknown,
  }
}

export function decodeActivationCohorts(input: unknown): ActivationCohortsResponse | null {
  if (!isRecord(input) || !exactKeys(input, PAGE_KEYS) || input.view !== 'activation-cohorts') return null
  if (!isInstant(input.observedAt) || !Array.isArray(input.rows) || input.rows.length > 8) return null
  const rows: ActivationCohort[] = []
  const weeks = new Set<string>()
  let previousWeek: string | null = null
  for (const entry of input.rows) {
    const row = decodeRow(entry)
    if (!row || weeks.has(row.week) || (previousWeek !== null && row.week >= previousWeek)) return null
    weeks.add(row.week)
    previousWeek = row.week
    rows.push(row)
  }
  return { view: 'activation-cohorts', observedAt: input.observedAt, rows }
}
