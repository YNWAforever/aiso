import { DIRECTORY_COLUMNS, PAGE_SIZE, type DirectoryRow } from '@/lib/admin/directory-schema'
import type { AnswerEvidence, AnswerRef } from '@/lib/pulse/answer-evidence'
import type { PulseBlockReason } from '@/lib/pulse/runs/availability'
import { coverageFromCounts } from '@/lib/pulse/runs/schema'
import {
  deriveMonitoringGuidance,
  monitoringStates,
  type MonitoringFacts,
  type MonitoringGuidance,
  type MonitoringState,
} from '@/lib/view-models/monitoring-guidance'

export type ActivationIdentity = { id: string; account_id: string; brand: string; week: string }
export type ActivationHealthRow = DirectoryRow & ActivationIdentity & {
  state: MonitoringState
  reason: PulseBlockReason | 'unknown' | null
  active: number | null
  expected: number | null
  saved: number | null
  classified: number | null
  unresolved: number | null
  first_useful_at: string | null
  last_useful_at: string | null
}
export type ActivationPage = { view: 'activation'; rows: ActivationHealthRow[]; page: number; hasMore: boolean }

const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i
const WEEK = /^\d{4}-\d{2}-\d{2}$/
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const ROW_KEYS = ['id', 'account_id', ...DIRECTORY_COLUMNS.activation]
const PAGE_KEYS = ['view', 'rows', 'page', 'hasMore']
const REF_KEYS = ['observationId', 'week', 'runId', 'recordedAt']
const EVIDENCE_KEYS = ['first', 'latest', 'current']
const BLOCKED_REASONS = new Set<PulseBlockReason | 'unknown'>([
  'paused', 'no_models', 'quota_exceeded', 'no_prompts', 'context_missing', 'unknown',
])
const STATES = new Set<string>(monitoringStates)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function exactKeys(value: object, keys: readonly string[]): boolean {
  const actual = Object.keys(value)
  return actual.length === keys.length && keys.every(key => actual.includes(key))
}
function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value)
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
function identityOk(identity: ActivationIdentity): boolean {
  return isUuid(identity.id) && isUuid(identity.account_id) && typeof identity.brand === 'string' && isMonday(identity.week)
}
function readRef(value: unknown): AnswerRef | null | undefined {
  if (value === null) return null
  if (!isRecord(value) || !exactKeys(value, REF_KEYS)) return undefined
  if (typeof value.observationId !== 'string' || value.observationId.length === 0) return undefined
  if (!isMonday(value.week)) return undefined
  if (value.runId !== null && (typeof value.runId !== 'string' || value.runId.length === 0)) return undefined
  if (!isInstant(value.recordedAt)) return undefined
  return { observationId: value.observationId, week: value.week, runId: value.runId as string | null, recordedAt: value.recordedAt }
}
function refOrder(left: AnswerRef, right: AnswerRef): number {
  if (left.recordedAt !== right.recordedAt) return left.recordedAt < right.recordedAt ? -1 : 1
  if (left.observationId !== right.observationId) return left.observationId < right.observationId ? -1 : 1
  return 0
}
function readEvidence(value: unknown): AnswerEvidence | null {
  if (!isRecord(value) || !exactKeys(value, EVIDENCE_KEYS)) return null
  const first = readRef(value.first), latest = readRef(value.latest), current = readRef(value.current)
  if (first === undefined || latest === undefined || current === undefined) return null
  if ((first === null) !== (latest === null)) return null
  if (first && latest && refOrder(first, latest) > 0) return null
  if (current && (!first || !latest || refOrder(first, current) > 0 || refOrder(current, latest) > 0)) return null
  return { first, latest, current }
}
function validFacts(identity: ActivationIdentity, facts: MonitoringFacts, manifestLength: number | null): boolean {
  if (facts.week !== identity.week || !isMonday(facts.week)) return false
  if (!isRecord(facts.setup) || !isCount(facts.setup.active) || typeof facts.setup.contextConfirmed !== 'boolean') return false
  if (!isRecord(facts.availability) || typeof facts.availability.canStart !== 'boolean' || !Array.isArray(facts.availability.reasons)) return false
  if (!readEvidence(facts.evidence)) return false
  const currentId = facts.currentCanonicalId
  if (currentId !== null && typeof currentId !== 'string') return false
  if (currentId === null) return facts.run === null && manifestLength === null
  const run = facts.run
  if (!run || run.id !== currentId || run.week !== facts.week || run.purpose !== 'canonical' || !isCount(manifestLength)) return false
  try {
    return coverageFromCounts(run.coverage).expected === manifestLength
  } catch {
    return false
  }
}
function rowOf(
  identity: ActivationIdentity,
  state: MonitoringState,
  reason: PulseBlockReason | 'unknown' | null,
  active: number | null,
  expected: number | null,
  saved: number | null,
  classified: number | null,
  unresolved: number | null,
  first: string | null,
  latest: string | null,
): ActivationHealthRow {
  return {
    id: identity.id,
    account_id: identity.account_id,
    brand: identity.brand,
    state,
    reason,
    week: identity.week,
    active,
    expected,
    saved,
    classified,
    unresolved,
    first_useful_at: first,
    last_useful_at: latest,
  }
}
function unavailable(identity: ActivationIdentity): ActivationHealthRow {
  return rowOf(identity, 'unavailable', 'unknown', null, null, null, null, null, null, null)
}

export function projectActivationRow(
  identity: ActivationIdentity,
  facts: MonitoringFacts | null,
  manifestLength: number | null,
): ActivationHealthRow {
  if (!identityOk(identity) || !facts || !validFacts(identity, facts, manifestLength)) return unavailable(identity)
  let guidance: MonitoringGuidance
  try {
    guidance = deriveMonitoringGuidance(facts)
  } catch {
    return unavailable(identity)
  }
  const reason = guidance.state === 'unavailable' ? 'unknown'
    : guidance.state === 'blocked' ? guidance.reason ?? 'unknown'
    : null
  const coverage = facts.run && manifestLength !== null ? facts.run.coverage : null
  const saved = coverage?.succeeded ?? null
  const classified = coverage?.classified ?? null
  return rowOf(
    identity,
    guidance.state,
    reason,
    facts.setup.active,
    coverage?.expected ?? null,
    saved,
    classified,
    saved === null || classified === null ? null : saved - classified,
    facts.evidence.first?.recordedAt ?? null,
    facts.evidence.latest?.recordedAt ?? null,
  )
}

function decodeRunCounts(value: Record<string, unknown>) {
  const fields = [value.expected, value.saved, value.classified, value.unresolved]
  if (fields.every(field => field === null)) return { expected: null, saved: null, classified: null, unresolved: null }
  if (!fields.every(isCount)) return null
  const [expected, saved, classified, unresolved] = fields as number[]
  if (expected < saved || saved < classified || unresolved !== saved - classified) return null
  return { expected, saved, classified, unresolved }
}
function decodeDates(value: Record<string, unknown>) {
  if (value.first_useful_at === null && value.last_useful_at === null) return { first: null, last: null }
  if (!isInstant(value.first_useful_at) || !isInstant(value.last_useful_at) || value.first_useful_at > value.last_useful_at) return null
  return { first: value.first_useful_at, last: value.last_useful_at }
}
function decodeRow(value: unknown, accountId: string): ActivationHealthRow | null {
  if (!isRecord(value) || !exactKeys(value, ROW_KEYS) || !isUuid(value.id) || !isUuid(value.account_id)) return null
  if (value.account_id.toLowerCase() !== accountId.toLowerCase() || typeof value.brand !== 'string' || !isMonday(value.week)) return null
  if (typeof value.state !== 'string' || !STATES.has(value.state)) return null
  const state = value.state as MonitoringState
  const identity: ActivationIdentity = { id: value.id, account_id: value.account_id, brand: value.brand, week: value.week }
  if (state === 'unavailable') {
    if (value.reason !== 'unknown') return null
    if (![value.active, value.expected, value.saved, value.classified, value.unresolved, value.first_useful_at, value.last_useful_at].every(field => field === null)) return null
    return unavailable(identity)
  }
  if (state === 'blocked') {
    if (typeof value.reason !== 'string' || !BLOCKED_REASONS.has(value.reason as PulseBlockReason | 'unknown')) return null
  } else if (value.reason !== null) return null
  if (!isCount(value.active)) return null
  const counts = decodeRunCounts(value)
  const dates = decodeDates(value)
  if (!counts || !dates) return null
  return rowOf(
    identity, state, value.reason as PulseBlockReason | 'unknown' | null, value.active,
    counts.expected, counts.saved, counts.classified, counts.unresolved, dates.first, dates.last,
  )
}

export function decodeActivationPage(input: unknown, accountId: string, page: number): ActivationPage | null {
  if (!isUuid(accountId) || !Number.isSafeInteger(page) || page < 1 || page > 9999) return null
  if (!isRecord(input) || !exactKeys(input, PAGE_KEYS) || input.view !== 'activation' || input.page !== page) return null
  if (typeof input.hasMore !== 'boolean' || !Array.isArray(input.rows) || input.rows.length > PAGE_SIZE) return null
  const rows: ActivationHealthRow[] = []
  const ids = new Set<string>()
  let week: string | null = null
  for (const entry of input.rows) {
    const row = decodeRow(entry, accountId)
    if (!row) return null
    const id = row.id.toLowerCase()
    if (ids.has(id)) return null
    ids.add(id)
    if (week === null) week = row.week
    else if (row.week !== week) return null
    rows.push(row)
  }
  return { view: 'activation', rows, page, hasMore: input.hasMore }
}
