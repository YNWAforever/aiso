export const ANSWER_RECHECK_SUBJECT_LIMIT = 50
export const ANSWER_RECHECK_ANSWERS_PER_BRAND_PER_WEEK = 100

const RECHECK_BLOCKS = [
  'not_approved',
  'superseded',
  'no_pulse_baseline',
  'scope_too_large',
  'no_comparable_baseline',
  'not_live_confirmed',
  'no_platforms',
  'quota_exceeded',
] as const

export type RecheckBlock = (typeof RECHECK_BLOCKS)[number]

const RECHECK_STATES = ['matched', 'changed', 'awaiting', 'incomplete', 'not_comparable'] as const

export type RecheckState = (typeof RECHECK_STATES)[number]

const RECHECK_REASONS = [
  'baseline_not_reproducible',
  'conflicting_baseline',
  'platform_unavailable',
  'baseline_model_unknown',
  'recheck_model_unknown',
  'actual_model_changed',
  'identity_changed',
  'question_scope_changed',
  'collection_context_changed',
  'no_overview',
  'collection_failed',
  'collection_blocked',
  'classification_pending',
  'classification_unknown',
  'mention_needs_review',
  'evidence_missing',
] as const

export type RecheckReason = (typeof RECHECK_REASONS)[number]

const RECHECK_RUN_STATUSES = [
  'none',
  'queued',
  'running',
  'partial',
  'completed',
  'failed',
  'blocked',
] as const

export type RecheckRunStatus = (typeof RECHECK_RUN_STATUSES)[number]

export type RecheckCounts = {
  matched: number
  changed: number
  awaiting: number
  incomplete: number
  notComparable: number
}

export type RecheckSubjectView = {
  ordinal: number
  question: string
  platform: string
  state: RecheckState
  reason: RecheckReason | null
  baseline: {
    observationId: string
    runId: string | null
    week: string | null
    recordedAt: string | null
    mentioned: boolean
  }
  followUp: { mentioned: boolean | null; recordedAt: string | null } | null
}

export type AnswerRecheckView = {
  versionId: string
  contentHash: string
  planFingerprint: string | null
  block: RecheckBlock | null
  canStart: boolean
  status: RecheckRunStatus
  expectedAnswers: number
  platforms: string[]
  confirmed: { liveCheckId: string; checkedAt: string } | null
  recheck: { id: string; runId: string; createdAt: string; updatedAt: string } | null
  counts: RecheckCounts
  subjects: RecheckSubjectView[]
}

export type RecheckFollowUpInput =
  | { kind: 'not_started' }
  | { kind: 'missing' }
  | {
      kind: 'item'
      status: 'queued' | 'running' | 'retry_wait' | 'succeeded' | 'failed' | 'blocked' | 'absent'
      evidenceReadable: boolean
      classificationStatus: 'classified' | 'unknown' | 'failed' | 'fallback' | 'legacy_unknown'
      classificationExhausted: boolean
      brandMentioned: boolean | null
      visibleNameConflict: boolean
      actualModel: string | null
      recordedAt: string | null
    }

export type RecheckComparisonIntegrity = {
  baselineBeforeDelivery: boolean
  followUpAfterConfirmation: boolean
  contextMatches: boolean
}

export type RecheckSubjectInput = {
  scheduled: boolean
  exclusionReason: RecheckReason | null
  baselineMentioned: boolean
  baselineActualModel: string | null
  storedScopeMatches: boolean
  identityMatches: boolean
  followUp: RecheckFollowUpInput
  integrity: RecheckComparisonIntegrity
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const HASH = /^[0-9a-f]{64}$/
const VIEW_KEYS = [
  'versionId',
  'contentHash',
  'planFingerprint',
  'block',
  'canStart',
  'status',
  'expectedAnswers',
  'platforms',
  'confirmed',
  'recheck',
  'counts',
  'subjects',
] as const
const COUNT_KEYS = ['matched', 'changed', 'awaiting', 'incomplete', 'notComparable'] as const
const SUBJECT_KEYS = ['ordinal', 'question', 'platform', 'state', 'reason', 'baseline', 'followUp'] as const
const BASELINE_KEYS = ['observationId', 'runId', 'week', 'recordedAt', 'mentioned'] as const
const FOLLOW_UP_KEYS = ['mentioned', 'recordedAt'] as const
const CONFIRMED_KEYS = ['liveCheckId', 'checkedAt'] as const
const RECHECK_KEYS = ['id', 'runId', 'createdAt', 'updatedAt'] as const

export function answerRecheckBudget(maxBrands: number): number {
  return Math.max(1, maxBrands) * ANSWER_RECHECK_ANSWERS_PER_BRAND_PER_WEEK
}

export function recheckSubjectState(input: RecheckSubjectInput): {
  state: RecheckState
  reason: RecheckReason | null
} {
  if (!input.scheduled) {
    return { state: 'not_comparable', reason: input.exclusionReason ?? 'baseline_not_reproducible' }
  }

  const { followUp } = input
  switch (followUp.kind) {
    case 'not_started':
      return { state: 'awaiting', reason: null }
    case 'missing':
      return { state: 'incomplete', reason: 'evidence_missing' }
    case 'item':
      break
    default:
      return exhaustion(followUp)
  }

  if (followUp.status === 'succeeded' && !followUp.evidenceReadable) {
    return { state: 'incomplete', reason: 'evidence_missing' }
  }
  if (!input.storedScopeMatches) return { state: 'not_comparable', reason: 'question_scope_changed' }
  if (!input.identityMatches) return { state: 'not_comparable', reason: 'identity_changed' }

  switch (followUp.status) {
    case 'queued':
    case 'running':
    case 'retry_wait':
      return { state: 'awaiting', reason: null }
    case 'absent':
      return { state: 'incomplete', reason: 'no_overview' }
    case 'failed':
      return { state: 'incomplete', reason: 'collection_failed' }
    case 'blocked':
      return { state: 'incomplete', reason: 'collection_blocked' }
    case 'succeeded':
      break
    default:
      return exhaustion(followUp.status)
  }

  switch (followUp.classificationStatus) {
    case 'classified':
      break
    case 'unknown':
    case 'fallback':
    case 'failed':
      return followUp.classificationExhausted
        ? { state: 'incomplete', reason: 'classification_unknown' }
        : { state: 'awaiting', reason: 'classification_pending' }
    case 'legacy_unknown':
      return { state: 'incomplete', reason: 'classification_unknown' }
    default:
      return exhaustion(followUp.classificationStatus)
  }

  if (followUp.brandMentioned === null) {
    return { state: 'incomplete', reason: 'classification_unknown' }
  }
  if (followUp.visibleNameConflict) {
    return { state: 'incomplete', reason: 'mention_needs_review' }
  }

  const baselineModel = knownModel(input.baselineActualModel)
  if (baselineModel === null) {
    return { state: 'not_comparable', reason: 'baseline_model_unknown' }
  }
  const followUpModel = knownModel(followUp.actualModel)
  if (followUpModel === null) {
    return { state: 'not_comparable', reason: 'recheck_model_unknown' }
  }
  if (baselineModel !== followUpModel) {
    return { state: 'not_comparable', reason: 'actual_model_changed' }
  }

  if (!input.integrity.baselineBeforeDelivery) {
    return { state: 'not_comparable', reason: 'baseline_not_reproducible' }
  }
  if (!input.integrity.followUpAfterConfirmation || !input.integrity.contextMatches) {
    return { state: 'not_comparable', reason: 'collection_context_changed' }
  }

  return followUp.brandMentioned === input.baselineMentioned
    ? { state: 'matched', reason: null }
    : { state: 'changed', reason: null }
}

export function summarizeRecheckSubjects(subjects: readonly RecheckSubjectView[]): RecheckCounts {
  const counts: RecheckCounts = { matched: 0, changed: 0, awaiting: 0, incomplete: 0, notComparable: 0 }
  for (const subject of subjects) {
    switch (subject.state) {
      case 'matched':
        counts.matched += 1
        break
      case 'changed':
        counts.changed += 1
        break
      case 'awaiting':
        counts.awaiting += 1
        break
      case 'incomplete':
        counts.incomplete += 1
        break
      case 'not_comparable':
        counts.notComparable += 1
        break
      default:
        return exhaustion(subject.state)
    }
  }
  return counts
}

export function recheckConfirmationSignature(view: AnswerRecheckView): string {
  return JSON.stringify([
    view.versionId,
    view.contentHash,
    view.confirmed?.liveCheckId ?? null,
    view.confirmed?.checkedAt ?? null,
    view.status,
    view.expectedAnswers,
    view.platforms,
    view.planFingerprint,
  ])
}

export function decodeAnswerRecheckView(
  value: unknown,
  expected: { versionId: string; contentHash: string },
): AnswerRecheckView {
  const expectedValue = record(expected)
  const expectedVersionId = uuid(expectedValue.versionId)
  const expectedContentHash = lowerHex64(expectedValue.contentHash)

  const view = record(value)
  exactKeys(view, VIEW_KEYS)
  if (uuid(view.versionId) !== expectedVersionId) invalid()
  if (lowerHex64(view.contentHash) !== expectedContentHash) invalid()

  const block = view.block === null ? null : oneOf(view.block, RECHECK_BLOCKS)
  const status = oneOf(view.status, RECHECK_RUN_STATUSES)
  const hasRecheck = view.recheck !== null
  if (hasRecheck) {
    const recheck = record(view.recheck)
    exactKeys(recheck, RECHECK_KEYS)
    uuid(recheck.id)
    uuid(recheck.runId)
    timestamp(recheck.createdAt)
    timestamp(recheck.updatedAt)
  }
  if (hasRecheck === (status === 'none')) invalid()
  if (typeof view.canStart !== 'boolean') invalid()
  if (view.canStart !== (block === null && !hasRecheck)) invalid()

  if (view.canStart) {
    lowerHex64(view.planFingerprint)
  } else if (view.planFingerprint !== null) {
    invalid()
  }

  count(view.expectedAnswers)
  validatePlatforms(view.platforms)

  if (view.confirmed !== null) {
    const confirmed = record(view.confirmed)
    exactKeys(confirmed, CONFIRMED_KEYS)
    uuid(confirmed.liveCheckId)
    timestamp(confirmed.checkedAt)
  }

  const counts = decodeCounts(view.counts)
  if (!Array.isArray(view.subjects) || view.subjects.length > ANSWER_RECHECK_SUBJECT_LIMIT) invalid()
  const seenObservations = new Set<string>()
  const subjects: RecheckSubjectView[] = []
  for (let index = 0; index < view.subjects.length; index += 1) {
    const decoded = decodeSubject(view.subjects[index], index + 1)
    if (seenObservations.has(decoded.observationId)) invalid()
    seenObservations.add(decoded.observationId)
    subjects.push(decoded.subject)
  }

  const total = counts.matched + counts.changed + counts.awaiting + counts.incomplete + counts.notComparable
  if (total !== subjects.length) invalid()
  const tally = summarizeRecheckSubjects(subjects)
  if (
    counts.matched !== tally.matched ||
    counts.changed !== tally.changed ||
    counts.awaiting !== tally.awaiting ||
    counts.incomplete !== tally.incomplete ||
    counts.notComparable !== tally.notComparable
  ) {
    invalid()
  }

  return view as unknown as AnswerRecheckView
}

function knownModel(value: string | null): string | null {
  return value !== null && value.trim().length > 0 ? value : null
}

function exhaustion(_value: never): never {
  invalid()
}

function invalid(): never {
  throw new Error('INVALID_ANSWER_RECHECK')
}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid()
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) invalid()
  return value as Record<string, unknown>
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): void {
  if (
    Object.getOwnPropertySymbols(value).length > 0 ||
    Object.keys(value).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(value, key))
  ) {
    invalid()
  }
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) invalid()
  return value as T
}

function uuid(value: unknown): string {
  if (typeof value !== 'string' || !UUID.test(value)) invalid()
  return value.toLowerCase()
}

function lowerHex64(value: unknown): string {
  if (typeof value !== 'string' || !HASH.test(value)) invalid()
  return value
}

function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) invalid()
  return value
}

function nonEmptyText(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) invalid()
  return value
}

function validatePlatforms(value: unknown): void {
  if (!Array.isArray(value)) invalid()
  const seen = new Set<string>()
  for (const entry of value) {
    const platform = nonEmptyText(entry)
    if (seen.has(platform)) invalid()
    seen.add(platform)
  }
}

function decodeCounts(value: unknown): RecheckCounts {
  const counts = record(value)
  exactKeys(counts, COUNT_KEYS)
  return {
    matched: count(counts.matched),
    changed: count(counts.changed),
    awaiting: count(counts.awaiting),
    incomplete: count(counts.incomplete),
    notComparable: count(counts.notComparable),
  }
}

function decodeSubject(value: unknown, ordinal: number): {
  subject: RecheckSubjectView
  observationId: string
} {
  const subject = record(value)
  exactKeys(subject, SUBJECT_KEYS)
  if (count(subject.ordinal) !== ordinal) invalid()
  nonEmptyText(subject.question)
  nonEmptyText(subject.platform)
  const state = oneOf(subject.state, RECHECK_STATES)
  const reason = subject.reason === null ? null : oneOf(subject.reason, RECHECK_REASONS)
  validateStateReason(state, reason)

  const baseline = record(subject.baseline)
  exactKeys(baseline, BASELINE_KEYS)
  const observationId = uuid(baseline.observationId)
  if (baseline.runId !== null) uuid(baseline.runId)
  if (baseline.week !== null) dateOnly(baseline.week)
  if (baseline.recordedAt !== null) timestamp(baseline.recordedAt)
  if (typeof baseline.mentioned !== 'boolean') invalid()

  if (subject.followUp !== null) {
    const followUp = record(subject.followUp)
    exactKeys(followUp, FOLLOW_UP_KEYS)
    if (followUp.mentioned !== null && typeof followUp.mentioned !== 'boolean') invalid()
    if (followUp.recordedAt !== null) timestamp(followUp.recordedAt)
  }

  return { subject: subject as unknown as RecheckSubjectView, observationId }
}

function validateStateReason(state: RecheckState, reason: RecheckReason | null): void {
  switch (state) {
    case 'matched':
    case 'changed':
      if (reason !== null) invalid()
      return
    case 'awaiting':
      if (reason !== null && reason !== 'classification_pending') invalid()
      return
    case 'incomplete':
      if (
        reason !== 'evidence_missing' &&
        reason !== 'no_overview' &&
        reason !== 'collection_failed' &&
        reason !== 'collection_blocked' &&
        reason !== 'classification_unknown' &&
        reason !== 'mention_needs_review'
      ) {
        invalid()
      }
      return
    case 'not_comparable':
      if (
        reason !== 'baseline_not_reproducible' &&
        reason !== 'conflicting_baseline' &&
        reason !== 'platform_unavailable' &&
        reason !== 'baseline_model_unknown' &&
        reason !== 'recheck_model_unknown' &&
        reason !== 'actual_model_changed' &&
        reason !== 'identity_changed' &&
        reason !== 'question_scope_changed' &&
        reason !== 'collection_context_changed'
      ) {
        invalid()
      }
      return
    default:
      return exhaustion(state)
  }
}

function validCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12) return false
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return day >= 1 && day <= days[month - 1]
}

function dateOnly(value: unknown): void {
  if (typeof value !== 'string') invalid()
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) invalid()
  const [year, month, day] = match.slice(1, 4).map(Number)
  if (!validCalendarDate(year, month, day)) invalid()
}

function timestamp(value: unknown): void {
  if (typeof value !== 'string') invalid()
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(value)
  if (!match) invalid()
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number)
  if (!validCalendarDate(year, month, day) || hour > 23 || minute > 59 || second > 59) invalid()
  const zone = match[8]
  if (zone !== 'Z') {
    const offsetHour = Number(zone.slice(1, 3))
    const offsetMinute = Number(zone.slice(4, 6))
    if (offsetHour > 23 || offsetMinute > 59) invalid()
  }
  if (!Number.isFinite(Date.parse(value))) invalid()
}
