import { collectionReasons } from './collection-reason'
import { coverageFromCounts } from './schema'
import { modelStates, type MonitoringQuestion } from './question-progress'
import type { readUserPulseOptions, UserPulseRun } from './user-dispatch'
import type { MonitoringRunPurpose } from './schema'
import { monitoringStates, type MonitoringGuidance } from '@/lib/view-models/monitoring-guidance'
import type { AnswerRef } from '@/lib/pulse/answer-evidence'

type ServerOptions = Awaited<ReturnType<typeof readUserPulseOptions>>
export type MonitoringOptions = Pick<ServerOptions, 'prompts' | 'variants' | 'expected' | 'remaining' | 'week' | 'contextConfirmed' | 'enabled' | 'search' | 'latest' | 'legacyObservationIds'>
  & Partial<Pick<ServerOptions, 'currentCanonicalId' | 'models' | 'legacyCurrentWeek' | 'legacyDispatchPending'>>
  & { guidance?: MonitoringGuidance }
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const monitoringPurposes: readonly MonitoringRunPurpose[] = ['canonical', 'retest']
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const week = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
const ids = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 50 && value.every(id => typeof id === 'string' && uuid.test(id))
function unavailable(): never { throw new Error('PULSE_STATUS_UNAVAILABLE') }

function validDate(value: unknown): value is string {
  return week(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
}

function validReference(value: unknown): value is AnswerRef {
  return record(value) && Object.keys(value).length === 4
    && typeof value.observationId === 'string' && uuid.test(value.observationId)
    && (value.runId === null || typeof value.runId === 'string' && uuid.test(value.runId))
    && validDate(value.week) && typeof value.recordedAt === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value.recordedAt)
    && validDate(value.recordedAt.slice(0, 10)) && Number.isFinite(Date.parse(value.recordedAt))
}

const reasons = ['paused', 'no_models', 'no_prompts', 'context_missing', 'quota_exceeded', 'existing_run',
  'legacy_review_required', 'legacy_dispatch_pending', 'unknown'] as const

function validateGuidance(value: unknown, currentWeek: string, canonicalId: unknown) {
  if (!record(value) || !monitoringStates.some(state => state === value.state)
    || Object.keys(value).some(key => !['state', 'reason', 'answer', 'latestAnswer'].includes(key))) return unavailable()
  const { state, reason, answer, latestAnswer } = value
  if (reason !== undefined && !reasons.some(known => reason === known)) return unavailable()
  if (state !== 'blocked' && state !== 'unavailable' && reason !== undefined) return unavailable()
  if (state === 'unavailable' && (reason !== 'unknown' || latestAnswer !== null)) return unavailable()
  if (latestAnswer !== null && !validReference(latestAnswer)) return unavailable()
  if (state === 'answer') {
    if (!validReference(answer) || answer.week !== currentWeek || answer.runId !== (canonicalId ?? null)
      || !latestAnswer || latestAnswer.observationId !== answer.observationId || latestAnswer.week !== answer.week
      || latestAnswer.runId !== answer.runId || latestAnswer.recordedAt !== answer.recordedAt) return unavailable()
  } else if (answer !== null) return unavailable()
}

function readQuestions(value: unknown, expected: number): MonitoringQuestion[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > expected) return unavailable()
  const questions = new Set<string>()
  let total = 0
  for (const q of value) {
    if (!record(q) || typeof q.id !== 'string' || !uuid.test(q.id) || questions.has(q.id) || typeof q.question !== 'string' || !Array.isArray(q.models) || !q.models.length) return unavailable()
    questions.add(q.id)
    const models = new Set<string>()
    for (const model of q.models) {
      if (!record(model) || typeof model.model !== 'string' || models.has(model.model) || !modelStates.some(s => s === model.state)
        || model.observationId !== null && (typeof model.observationId !== 'string' || !uuid.test(model.observationId))
        || model.reason !== null && !collectionReasons.has(String(model.reason))) return unavailable()
      models.add(model.model)
    }
    total += q.models.length
  }
  if (total !== expected) return unavailable()
  return value as MonitoringQuestion[]
}

/** Validate remote counts before displaying or deriving an executable action. Unknown never becomes zero. */
export function readMonitoringRun(value: unknown): UserPulseRun {
  if (!record(value) || typeof value.id !== 'string' || !uuid.test(value.id) || !week(value.week)
    || !monitoringPurposes.includes(String(value.purpose) as MonitoringRunPurpose) || typeof value.retryable !== 'boolean'
    || !record(value.coverage) || !Array.isArray(value.reasons) || value.reasons.some(reason => typeof reason !== 'string')
    || value.sourceRunId != null && (typeof value.sourceRunId !== 'string' || !uuid.test(value.sourceRunId))
    || value.classificationRepairIds !== undefined && !ids(value.classificationRepairIds)) return unavailable()
  const c = value.coverage
  const keys = ['expected', 'succeeded', 'failed', 'pending', 'blocked', 'classified', 'mentioned'] as const
  if (!keys.every(key => count(c[key])) || (c.absent !== undefined && !count(c.absent))) return unavailable()
  const coverage = coverageFromCounts(c as unknown as Parameters<typeof coverageFromCounts>[0])
  if (c.status !== coverage.status && !(c.status === 'running' && coverage.status === 'queued')) return unavailable()
  if (c.status === 'running') coverage.status = 'running'
  return { id: value.id, week: value.week, purpose: value.purpose as UserPulseRun['purpose'], sourceRunId: (value.sourceRunId ?? null) as string | null, coverage, questions: readQuestions(value.questions, coverage.expected), reasons: value.reasons as string[], retryable: value.retryable, observedAt: typeof value.observedAt === 'string' ? value.observedAt : null, classificationRepairIds: value.classificationRepairIds as string[] | undefined }
}

export function readMonitoringOptions(value: unknown): MonitoringOptions {
  if (!record(value) || !['prompts', 'variants', 'expected', 'remaining'].every(key => count(value[key]))
    || !week(value.week) || typeof value.contextConfirmed !== 'boolean' || typeof value.enabled !== 'boolean'
    || !ids(value.legacyObservationIds) || !record(value.search) || !['off', 'subject_to_allowance'].includes(String(value.search.requested))
    || value.currentCanonicalId != null && (typeof value.currentCanonicalId !== 'string' || !uuid.test(value.currentCanonicalId))
    || value.legacyDispatchPending !== undefined && typeof value.legacyDispatchPending !== 'boolean'
    || value.legacyCurrentWeek !== undefined && typeof value.legacyCurrentWeek !== 'boolean') return unavailable()
  if (value.expected !== Number(value.prompts) * Number(value.variants)) return unavailable()
  if ('guidance' in value) validateGuidance(value.guidance, value.week, value.currentCanonicalId)
  if (value.models !== undefined && (!Array.isArray(value.models) || value.models.some(model => !record(model) || typeof model.platform !== 'string' || typeof model.model !== 'string'))) return unavailable()
  return { ...value, latest: value.latest == null ? null : readMonitoringRun(value.latest) } as MonitoringOptions
}
