import { describe, expect, it } from 'vitest'
import {
  deriveMonitoringGuidance,
  monitoringAction,
  type MonitoringFacts,
  type MonitoringGuidance,
  type MonitoringSetup,
} from '@/lib/view-models/monitoring-guidance'
import type { PulseAvailability, PulseBlockReason } from '@/lib/pulse/runs/availability'
import type { UserPulseRun } from '@/lib/pulse/runs/user-dispatch'
import type { AnswerEvidence, AnswerRef } from '@/lib/pulse/answer-evidence'

const currentRef: AnswerRef = {
  observationId: 'obs-current', week: '2026-10-05', runId: 'run-current', recordedAt: '2026-10-05T10:00:00.000Z',
}
const previousRef: AnswerRef = {
  observationId: 'obs-previous', week: '2026-09-28', runId: null, recordedAt: '2026-09-28T10:00:00.000Z',
}
const emptyEvidence: AnswerEvidence = { first: null, latest: null, current: null }
const setup = (patch: Partial<MonitoringSetup> = {}): MonitoringSetup => ({
  active: 2, contextConfirmed: true, canEditPrompts: true, unfinishedOnboarding: false, ...patch,
})
const available = (patch: Partial<PulseAvailability> = {}): PulseAvailability => ({
  canStart: true, reasons: [], action: 'start', ...patch,
})
const run = (patch: Partial<UserPulseRun> = {}): UserPulseRun => ({
  id: 'run-current', week: '2026-10-05', purpose: 'canonical', sourceRunId: null,
  coverage: {
    expected: 2, succeeded: 2, failed: 0, pending: 0, blocked: 0, absent: 0,
    classified: 2, mentioned: 1, status: 'completed', coverage: 1, mentionRate: 0.5,
  },
  reasons: [], retryable: false, observedAt: '2026-10-05T10:00:00Z', ...patch,
})
const facts = (patch: Partial<MonitoringFacts> = {}): MonitoringFacts => ({
  week: '2026-10-05', setup: setup(), availability: available(), currentCanonicalId: null,
  run: null, evidence: emptyEvidence, ...patch,
})
const stateOf = (input: MonitoringFacts | null): MonitoringGuidance => deriveMonitoringGuidance(input)

describe('monitoring guidance precedence', () => {
  it('marks missing facts unavailable with unknown reason and no answer links', () => {
    expect(stateOf(null)).toEqual({ state: 'unavailable', reason: 'unknown', answer: null, latestAnswer: null })
  })

  it('resumes included starter questions before requiring prompt context', () => {
    const result = stateOf(facts({ setup: setup({ active: 0, contextConfirmed: false, canEditPrompts: false, unfinishedOnboarding: true }) }))
    expect(result.state).toBe('resume')
  })

  it.each([
    setup({ active: 0, contextConfirmed: true, unfinishedOnboarding: false }),
    setup({ active: 1, contextConfirmed: false }),
  ])('configures missing or unconfirmed questions', input => {
    expect(stateOf(facts({ setup: input })).state).toBe('configure')
  })

  it('reports pending, incomplete, unclassified and absent run states in order', () => {
    const pending = stateOf(facts({ currentCanonicalId: 'run-current', run: run({
      coverage: { ...run().coverage, succeeded: 0, classified: 0, mentioned: 0, pending: 1, failed: 1, blocked: 0, status: 'partial', coverage: 0, mentionRate: null },
    }) }))
    expect(pending.state).toBe('progress')

    const incomplete = stateOf(facts({ currentCanonicalId: 'run-current', run: run({
      coverage: { ...run().coverage, succeeded: 1, classified: 1, pending: 0, failed: 1, blocked: 0, status: 'partial', coverage: 0.5, mentionRate: 0.5 },
    }) }))
    expect(incomplete.state).toBe('incomplete')

    const unclassified = stateOf(facts({ currentCanonicalId: 'run-current', run: run({
      coverage: { ...run().coverage, succeeded: 1, classified: 0, mentioned: 0, pending: 0, failed: 0, blocked: 0, absent: 1, status: 'partial', coverage: 0.5, mentionRate: null },
    }) }))
    expect(unclassified.state).toBe('unclassified')

    const absent = stateOf(facts({ currentCanonicalId: 'run-current', run: run({
      coverage: { ...run().coverage, expected: 1, succeeded: 0, classified: 0, mentioned: 0, pending: 0, failed: 0, blocked: 0, absent: 1, status: 'completed', coverage: 0, mentionRate: null },
    }) }))
    expect(absent.state).toBe('absent')
  })

  it('uses current evidence only for answer and falls back to review for answers without a usable verdict', () => {
    const answer = stateOf(facts({
      currentCanonicalId: 'run-current', run: run(),
      evidence: { first: currentRef, latest: currentRef, current: currentRef },
    }))
    expect(answer).toEqual({ state: 'answer', answer: currentRef, latestAnswer: currentRef })

    const review = stateOf(facts({
      currentCanonicalId: 'run-current', run: run(),
      evidence: { first: previousRef, latest: previousRef, current: null },
    }))
    expect(review).toEqual({ state: 'review', answer: null, latestAnswer: previousRef })
  })

  it('treats a mismatched week or retest as an existing unknown detail, not the current run', () => {
    const currentId = 'run-current'
    const retest = run({ id: currentId, purpose: 'retest' })
    const anotherWeek = run({ id: currentId, week: '2026-10-12' })
    for (const candidate of [retest, anotherWeek]) {
      expect(stateOf(facts({ currentCanonicalId: currentId, run: candidate })).state).toBe('existing')
    }
    expect(stateOf(facts({ currentCanonicalId: currentId, run: null })).state).toBe('existing')
  })

  it.each([{ ...currentRef, runId: 'another' }, { ...currentRef, week: previousRef.week }])('rejects a mismatched current answer %o', current => {
    expect(stateOf(facts({
      currentCanonicalId: 'run-current', run: run(), evidence: { first: previousRef, latest: previousRef, current },
    }))).toEqual({ state: 'review', answer: null, latestAnswer: previousRef })
  })

  it('uses legacy current evidence as answer and otherwise existing', () => {
    const blockedLegacy = available({ canStart: false, reasons: ['legacy_review_required'], action: 'view_existing' })
    const legacy = { ...currentRef, runId: null }
    expect(stateOf(facts({ availability: blockedLegacy, evidence: { first: legacy, latest: legacy, current: legacy } })))
      .toEqual({ state: 'answer', answer: legacy, latestAnswer: legacy })
    expect(stateOf(facts({ availability: blockedLegacy }))).toEqual({ state: 'existing', answer: null, latestAnswer: null })
  })

  it.each(['paused', 'no_models', 'quota_exceeded', 'context_missing', 'no_prompts'] as const)('reports the %s blocker', reason => {
    const result = stateOf(facts({ availability: available({ canStart: false, reasons: [reason], action: 'wait' }) }))
    expect(result).toMatchObject({ state: 'blocked', reason })
  })

  it('offers ready only when availability permits a start and otherwise blocks unknown', () => {
    expect(stateOf(facts())).toEqual({ state: 'ready', answer: null, latestAnswer: null })
    expect(stateOf(facts({ availability: available({ canStart: false, reasons: [], action: 'wait' }) })))
      .toEqual({ state: 'blocked', reason: 'unknown', answer: null, latestAnswer: null })
  })

  it('keeps latest usable answers for secondary links across non-answer states', () => {
    expect(stateOf(facts({ evidence: { first: previousRef, latest: previousRef, current: null } })).latestAnswer).toBe(previousRef)
    const pendingRun = run({ coverage: { ...run().coverage, succeeded: 1, classified: 1, mentioned: 1, pending: 1, status: 'partial', coverage: 0.5 } })
    const progress = stateOf(facts({
      currentCanonicalId: 'run-current', run: pendingRun, evidence: { first: previousRef, latest: previousRef, current: null },
    }))
    expect(progress).toEqual({ state: 'progress', answer: null, latestAnswer: previousRef })
  })
})

describe('monitoring action mapping', () => {
  const actionFor = (guidance: MonitoringGuidance, overrides: { setup?: MonitoringSetup; run?: UserPulseRun | null } = {}) =>
    monitoringAction({
      lang: 'en', clientId: 'c1', guidance, setup: overrides.setup ?? setup(), run: overrides.run ?? null,
    })

  it('resumes and configures through prompts or pricing without dropping starter questions', () => {
    expect(actionFor({ state: 'resume', answer: null, latestAnswer: null }, { setup: setup({ active: 0, canEditPrompts: false }) }))
      .toMatchObject({ kind: 'resume_questions', labelKey: 'configure', href: '/en/dashboard/c1/prompts' })
    expect(actionFor({ state: 'configure', answer: null, latestAnswer: null }, { setup: setup({ canEditPrompts: false }) }))
      .toMatchObject({ kind: 'confirm_prompts', labelKey: 'configureNeedsPro', href: '/en/pricing' })
    expect(actionFor({ state: 'configure', answer: null, latestAnswer: null }, { setup: setup({ canEditPrompts: true }) }))
      .toMatchObject({ kind: 'confirm_prompts', labelKey: 'configure', href: '/en/dashboard/c1/prompts' })
  })

  it('maps run states to exact scoped destinations', () => {
    const base = run()
    expect(actionFor({ state: 'progress', answer: null, latestAnswer: null }, { run: base }))
      .toMatchObject({ kind: 'review_run', labelKey: 'progress', href: '/en/dashboard/c1?step=monitor&run=run-current#first-monitoring' })
    const incompleteRun = run({ coverage: { ...base.coverage, succeeded: 1, classified: 1, mentioned: 1, failed: 1, pending: 0, status: 'partial', coverage: 0.5 } })
    expect(actionFor({ state: 'incomplete', answer: null, latestAnswer: null }, { run: incompleteRun }))
      .toMatchObject({ kind: 'review_run', labelKey: 'reviewChecks', href: '/en/dashboard/c1/observations?run=run-current&week=2026-10-05&runStatus=failed#run-status' })
    expect(actionFor({ state: 'unclassified', answer: null, latestAnswer: null }, { run: base }))
      .toMatchObject({ kind: 'review_run', labelKey: 'reviewEvidence', href: '/en/dashboard/c1/observations?run=run-current&week=2026-10-05&runStatus=unclassified#run-status' })
    expect(actionFor({ state: 'answer', answer: currentRef, latestAnswer: currentRef }, { run: base }))
      .toMatchObject({ kind: 'review_results', labelKey: 'savedAnswer', href: '/en/dashboard/c1/observations?run=run-current&week=2026-10-05&observation=obs-current' })
    expect(actionFor({ state: 'review', answer: null, latestAnswer: previousRef }, { run: base }))
      .toMatchObject({ kind: 'review_run', labelKey: 'reviewEvidence', href: '/en/dashboard/c1/observations?run=run-current&week=2026-10-05' })
    const absentRun = run({ coverage: { ...base.coverage, expected: 1, succeeded: 0, classified: 0, mentioned: 0, absent: 1, coverage: 0, mentionRate: null } })
    expect(actionFor({ state: 'absent', answer: null, latestAnswer: null }, { run: absentRun }))
      .toMatchObject({ kind: 'review_results', labelKey: 'reviewChecks', href: '/en/dashboard/c1/observations?run=run-current&week=2026-10-05&result=no_overview' })
  })

  it('maps ready, blocked, existing and unavailable states without inventing a start', () => {
    expect(actionFor({ state: 'ready', answer: null, latestAnswer: null }))
      .toMatchObject({ kind: 'start_run', labelKey: 'start', href: '/en/dashboard/c1?step=monitor#first-monitoring' })
    expect(actionFor({ state: 'blocked', reason: 'paused', answer: null, latestAnswer: null }))
      .toMatchObject({ kind: 'monitoring_status', labelKey: 'status', reasonKey: 'paused', href: '/en/dashboard/c1?step=monitor#first-monitoring' })
    expect(actionFor({ state: 'existing', answer: null, latestAnswer: null }))
      .toMatchObject({ kind: 'monitoring_status', labelKey: 'status', href: '/en/dashboard/c1?step=monitor#first-monitoring' })
    expect(actionFor({ state: 'unavailable', reason: 'unknown', answer: null, latestAnswer: null }))
      .toMatchObject({ kind: 'monitoring_status', labelKey: 'status', reasonKey: 'unknown' })
  })

  it('adds an exact secondary answer href when another state is primary', () => {
    const blocked = actionFor({ state: 'blocked', reason: 'paused', answer: null, latestAnswer: previousRef })
    expect(blocked.answerHref).toBe('/en/dashboard/c1/observations?week=2026-09-28&observation=obs-previous')
    expect(actionFor({ state: 'answer', answer: currentRef, latestAnswer: currentRef }).answerHref).toBeUndefined()
    expect(actionFor({ state: 'progress', answer: null, latestAnswer: null }).answerHref).toBeUndefined()
  })

  it('keeps every generated href inside the selected brand or pricing route', () => {
    const states: MonitoringGuidance[] = [
      { state: 'resume', answer: null, latestAnswer: previousRef },
      { state: 'configure', answer: null, latestAnswer: previousRef },
      { state: 'ready', answer: null, latestAnswer: previousRef },
      { state: 'blocked', reason: 'quota_exceeded', answer: null, latestAnswer: previousRef },
      { state: 'existing', answer: null, latestAnswer: previousRef },
      { state: 'unavailable', reason: 'unknown', answer: null, latestAnswer: previousRef },
    ]
    for (const guidance of states) {
      const action = actionFor(guidance)
      expect(action.href === '/en/pricing' || action.href.startsWith('/en/dashboard/c1')).toBe(true)
      if (action.answerHref) expect(action.answerHref.startsWith('/en/dashboard/c1/observations?')).toBe(true)
    }
  })
})
