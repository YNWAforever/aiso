import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DIRECTORY_COLUMNS, PAGE_SIZE } from '@/lib/admin/directory-schema'
import {
  decodeActivationPage,
  projectActivationRow,
  type ActivationHealthRow,
  type ActivationIdentity,
  type ActivationPage,
} from '@/lib/admin/activation-health-model'
import { coverageFromCounts } from '@/lib/pulse/runs/schema'
import {
  deriveMonitoringGuidance,
  monitoringStates,
  type MonitoringFacts,
  type MonitoringSetup,
} from '@/lib/view-models/monitoring-guidance'
import type { PulseAvailability } from '@/lib/pulse/runs/availability'
import type { UserPulseRun } from '@/lib/pulse/runs/user-dispatch'
import type { AnswerEvidence, AnswerRef } from '@/lib/pulse/answer-evidence'

const currentRef: AnswerRef = {
  observationId: 'obs-current', week: '2026-10-05', runId: 'run-current', recordedAt: '2026-10-05T10:00:00.000Z',
}
const previousRef: AnswerRef = {
  observationId: 'obs-previous', week: '2026-09-28', runId: null, recordedAt: '2026-09-28T10:00:00.000Z',
}
const emptyEvidence: AnswerEvidence = { first: null, latest: null, current: null }
const bothDates: AnswerEvidence = { first: previousRef, latest: currentRef, current: currentRef }
const identity: ActivationIdentity = {
  id: '22222222-2222-4222-8222-222222222222',
  account_id: '11111111-1111-4111-8111-111111111111',
  brand: 'Harbour',
  week: '2026-10-05',
}
const foreignAccount = '33333333-3333-4333-8333-333333333333'
const rowKeys = ['id', 'account_id', ...DIRECTORY_COLUMNS.activation]
const setup = (patch: Partial<MonitoringSetup> = {}): MonitoringSetup => ({
  active: 2, contextConfirmed: true, canEditPrompts: true, unfinishedOnboarding: false, ...patch,
})
const available = (patch: Partial<PulseAvailability> = {}): PulseAvailability => ({
  canStart: true, reasons: [], action: 'start', ...patch,
})
const counts = (
  expected: number, succeeded: number, failed = 0, pending = 0, blocked = 0, absent = 0,
  classified = succeeded, mentioned = 0,
) => coverageFromCounts({ expected, succeeded, failed, pending, blocked, absent, classified, mentioned })
const run = (patch: Partial<UserPulseRun> = {}): UserPulseRun => ({
  id: 'run-current', week: '2026-10-05', purpose: 'canonical', sourceRunId: null,
  coverage: counts(2, 2, 0, 0, 0, 0, 2, 1),
  reasons: [], retryable: false, observedAt: '2026-10-05T10:00:00Z', ...patch,
})
const facts = (patch: Partial<MonitoringFacts> = {}): MonitoringFacts => ({
  week: '2026-10-05', setup: setup(), availability: available(), currentCanonicalId: null,
  run: null, evidence: emptyEvidence, ...patch,
})
const canonical = (coverage: UserPulseRun['coverage'], evidence: AnswerEvidence = emptyEvidence): MonitoringFacts =>
  facts({ currentCanonicalId: 'run-current', run: run({ coverage }), evidence })
const project = (
  input: MonitoringFacts | null,
  manifestLength: number | null = input?.run ? input.run.coverage.expected : null,
) => {
  const row = projectActivationRow(identity, input, manifestLength)
  expect(row.state).toBe(deriveMonitoringGuidance(input).state)
  return row
}
const runCounts = (row: ActivationHealthRow) => [row.expected, row.saved, row.classified, row.unresolved]
const pageOf = (rows: ActivationHealthRow[], page = 1, hasMore = false): ActivationPage => ({
  view: 'activation', rows, page, hasMore,
})

describe('activation health model', () => {
  it('uses owner guidance and keeps independent dates', () => {
    const pendingFailure = canonical(counts(2, 0, 1, 1, 0, 0, 0, 0))
    const failureUnresolved = canonical(counts(2, 1, 1, 0, 0, 0, 0, 0))
    const completed = canonical(counts(2, 2, 0, 0, 0, 0, 2, 1), bothDates)
    const resumeFacts = { ...completed, setup: setup({ active: 0, contextConfirmed: false, unfinishedOnboarding: true }) }
    const configureEmpty = { ...completed, setup: setup({ active: 0, unfinishedOnboarding: false }) }
    const configureContext = { ...completed, setup: setup({ active: 2, contextConfirmed: false }) }
    const states = [
      project(null),
      project(facts({ setup: setup({ active: 0, contextConfirmed: false, unfinishedOnboarding: true }) })),
      project(facts({ setup: setup({ active: 0, unfinishedOnboarding: false }) })),
      project(pendingFailure, 2),
      project(failureUnresolved, 2),
      project(canonical(counts(2, 1, 0, 0, 0, 1, 0, 0)), 2),
      project(canonical(counts(2, 0, 0, 0, 0, 2, 0, 0)), 2),
      project(completed, 2),
      project(canonical(counts(2, 2), { first: previousRef, latest: previousRef, current: null }), 2),
      project(canonical(counts(0, 0, 0, 0, 0, 0, 0, 0)), 0),
      project(facts({ availability: available({ canStart: false, reasons: ['paused'], action: 'wait' }) })),
      project(facts()),
    ]
    expect(states.map(row => row.state).sort()).toEqual([...monitoringStates].sort())

    expect(project(pendingFailure, 2).state).toBe('progress')
    expect(project(failureUnresolved, 2)).toMatchObject({
      state: 'incomplete', expected: 2, saved: 1, classified: 0, unresolved: 1,
    })
    expect(deriveMonitoringGuidance(completed).state).toBe('answer')
    expect(project(resumeFacts, 2)).toMatchObject({ state: 'resume', expected: 2, saved: 2, classified: 2, unresolved: 0 })
    expect(project(configureEmpty, 2)).toMatchObject({ state: 'configure', expected: 2, saved: 2 })
    expect(project(configureContext, 2)).toMatchObject({ state: 'configure', expected: 2, saved: 2 })

    const incomplete = project(canonical(counts(5, 3, 2, 0, 0, 0, 2, 1), bothDates), 5)
    expect(incomplete).toMatchObject({
      state: 'incomplete', expected: 5, saved: 3, classified: 2, unresolved: 1,
      first_useful_at: previousRef.recordedAt, last_useful_at: currentRef.recordedAt,
    })
    const inProgress = project(canonical(counts(5, 3, 0, 2, 0, 0, 2, 1), bothDates), 5)
    expect(inProgress.state).toBe('progress')
    expect(inProgress).toMatchObject({
      expected: 5, saved: 3, classified: 2, unresolved: 1,
      first_useful_at: previousRef.recordedAt, last_useful_at: currentRef.recordedAt,
    })
  })

  it('distinguishes measured zero from missing work', () => {
    expect(runCounts(project(facts()))).toEqual([null, null, null, null])
    expect(runCounts(project(canonical(counts(0, 0, 0, 0, 0, 0, 0, 0)), 0))).toEqual([0, 0, 0, 0])
    expect(project(canonical(counts(2, 0, 0, 0, 0, 2, 0, 0)), 2)).toMatchObject({
      state: 'absent', expected: 2, saved: 0, classified: 0, unresolved: 0,
    })
    expect(project(canonical(counts(2, 2, 0, 0, 0, 0, 2, 0), {
      first: currentRef, latest: currentRef, current: currentRef,
    }), 2).state).toBe('answer')
    expect(project(canonical(counts(2, 2), { first: previousRef, latest: previousRef, current: null }), 2).state).toBe('review')
    const staleCurrent = { ...previousRef, runId: 'run-current' }
    const stale = project(canonical(counts(2, 2), { first: previousRef, latest: previousRef, current: staleCurrent }), 2)
    expect(stale.state).toBe('review')
    expect(stale).toMatchObject({ first_useful_at: previousRef.recordedAt, last_useful_at: previousRef.recordedAt })
    const otherRun = { ...currentRef, runId: 'run-other' }
    expect(project(canonical(counts(2, 2), { first: previousRef, latest: otherRun, current: otherRun }), 2).state).toBe('review')
  })

  it('contains invalid facts and rejects foreign payloads', () => {
    const invalidFacts: Array<[MonitoringFacts, number | null]> = [
      [facts({ currentCanonicalId: 'run-current', evidence: bothDates }), 2],
      [facts({ currentCanonicalId: 'run-current', run: run({ purpose: 'retest' }) }), 2],
      [facts({ currentCanonicalId: 'run-current', run: run({ id: 'run-other' }) }), 2],
      [facts({ currentCanonicalId: 'run-current', run: run({ week: '2026-10-12' }) }), 2],
      [canonical({
        expected: 2, succeeded: 2, failed: 1, pending: 0, blocked: 0, absent: 0,
        classified: 2, mentioned: 1, status: 'partial', coverage: 1, mentionRate: 0.5,
      }), 2],
      [facts({ week: '2026-10-12' }), null],
      [facts({ evidence: { first: currentRef, latest: previousRef, current: null } }), null],
      [facts({ evidence: { first: currentRef, latest: null, current: null } }), null],
      [facts({ evidence: { first: currentRef, latest: { ...currentRef, recordedAt: 'nope' }, current: null } }), null],
    ]
    for (const [input, manifestLength] of invalidFacts) {
      expect(projectActivationRow(identity, input, manifestLength)).toMatchObject({
        ...identity, state: 'unavailable', reason: 'unknown',
        active: null, expected: null, saved: null, classified: null, unresolved: null,
        first_useful_at: null, last_useful_at: null,
      })
    }
    expect(projectActivationRow(identity, canonical(counts(2, 2)), 3)).toMatchObject({
      state: 'unavailable', reason: 'unknown', expected: null, saved: null,
    })

    const ready = project(facts())
    const harbour = project(canonical(counts(5, 3, 2, 0, 0, 0, 2, 1), bothDates), 5)
    const absent = project(canonical(counts(2, 0, 0, 0, 0, 2, 0, 0)), 2)
    const blocked = project(facts({ availability: available({ canStart: false, reasons: ['quota_exceeded'], action: 'wait' }) }))
    const empty = project(canonical(counts(0, 0, 0, 0, 0, 0, 0, 0)), 0)
    const validRows = [ready, harbour, absent, blocked, empty, project(null)]
    for (const row of validRows) {
      expect(Object.keys(row)).toEqual(rowKeys)
      expect(decodeActivationPage(pageOf([row]), identity.account_id, 1)).toEqual(pageOf([row]))
    }
    expect(decodeActivationPage(pageOf([]), identity.account_id, 1)).toEqual(pageOf([]))

    const cloned = (patch: Record<string, unknown> = {}, rowPatch: Record<string, unknown> = {}) => ({
      view: 'activation' as const, page: 1, hasMore: false, ...patch, rows: [{ ...ready, ...rowPatch }],
    })
    const many = Array.from({ length: PAGE_SIZE + 1 }, (_, index) =>
      projectActivationRow({ ...identity, id: `22222222-2222-4222-8222-${String(index).padStart(12, '0')}` }, facts(), null),
    )
    const neighbor = projectActivationRow({ ...identity, id: '22222222-2222-4222-8222-000000000002' }, facts(), null)
    const bad: unknown[] = [
      cloned({ view: 'users' }),
      cloned({ page: 2 }),
      cloned({}, { account_id: foreignAccount }),
      { view: 'activation', page: 1, hasMore: true, rows: many },
      { view: 'activation', page: 1, hasMore: false, rows: [ready, { ...ready }] },
      cloned({}, { first_useful_at: '2026-10-05T10:00:00Z', last_useful_at: '2026-10-05T10:00:00Z' }),
      cloned({}, { first_useful_at: currentRef.recordedAt, last_useful_at: previousRef.recordedAt }),
      cloned({}, { first_useful_at: currentRef.recordedAt, last_useful_at: null }),
      cloned({}, { week: '2026-10-06' }),
      { view: 'activation', page: 1, hasMore: false, rows: [ready, { ...neighbor, week: '2026-10-12' }] },
      cloned({}, { expected: 2, saved: null, classified: 0, unresolved: 0 }),
      cloned({}, { expected: 0, saved: 0, classified: 0, unresolved: null }),
      cloned({ extra: true }),
      cloned({}, { hint: 'nope' }),
      cloned({}, { state: 'ready', reason: 'paused' }),
      cloned({}, { state: 'unavailable', reason: null }),
      cloned({}, { state: 'blocked', reason: null }),
      cloned({}, { state: 'blocked', reason: 'existing_run' }),
      cloned({}, { state: 'progress', reason: 'unknown' }),
      cloned({}, { raw_answer: 'secret' }),
      cloned({}, { error: 'boom' }),
      cloned({ stack: 'trace' }),
      cloned({}, { question: 'private' }),
    ]
    for (const payload of bad) {
      expect(decodeActivationPage(payload, identity.account_id, 1)).toBeNull()
    }
    expect(decodeActivationPage(cloned(), foreignAccount, 1)).toBeNull()
    expect(decodeActivationPage(cloned(), identity.account_id, 2)).toBeNull()

    const source = readFileSync(resolve(process.cwd(), 'lib/admin/activation-health-model.ts'), 'utf8')
    expect(source).not.toMatch(/import ['"]server-only['"]/)
    expect(source).not.toMatch(/from ['"]@\/lib\/db['"]/)
    expect(source).toMatch(/import type \{[^}]+\} from ['"]@\/lib\/pulse\/answer-evidence['"]/)
  })
})
