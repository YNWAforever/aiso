import { gettingStartedHref } from '@/lib/view-models/getting-started'
import { monitoringHref, monitoringRunLinks, observationsHref } from '@/lib/observations/links'
import type { PulseAvailability, PulseBlockReason } from '@/lib/pulse/runs/availability'
import type { UserPulseRun } from '@/lib/pulse/runs/user-dispatch'
import type { AnswerEvidence, AnswerRef } from '@/lib/pulse/answer-evidence'

export type MonitoringSetup = {
  active: number
  contextConfirmed: boolean
  canEditPrompts?: boolean
  unfinishedOnboarding?: boolean
}

export const monitoringStates = [
  'unavailable', 'progress', 'incomplete', 'unclassified', 'absent', 'answer',
  'review', 'existing', 'blocked', 'resume', 'configure', 'ready',
] as const
export type MonitoringState = typeof monitoringStates[number]

export type MonitoringRun = Pick<UserPulseRun, 'id' | 'week' | 'purpose' | 'coverage'>

export type MonitoringFacts = {
  week: string
  setup: MonitoringSetup
  availability: PulseAvailability
  currentCanonicalId: string | null
  run: MonitoringRun | null
  evidence: AnswerEvidence
}

export type MonitoringGuidance = {
  state: MonitoringState
  reason?: PulseBlockReason | 'unknown'
  answer: AnswerRef | null
  latestAnswer: AnswerRef | null
}

export type MonitoringGuidanceRead =
  | { status: 'ready'; facts: MonitoringFacts; firstWeek: boolean }
  | { status: 'unavailable'; firstWeek: boolean }

export type MonitoringActionKind =
  | 'resume_questions' | 'confirm_prompts' | 'start_run'
  | 'review_run' | 'review_results' | 'monitoring_status'

export type MonitoringLabelKey =
  | 'configure' | 'configureNeedsPro' | 'start' | 'status'
  | 'progress' | 'savedAnswer' | 'reviewChecks' | 'reviewEvidence'

export type MonitoringAction = {
  kind: MonitoringActionKind
  labelKey: MonitoringLabelKey
  href: string
  reasonKey?: PulseBlockReason | 'unknown'
  answerHref?: string
}

const BLOCKERS: readonly PulseBlockReason[] = [
  'paused', 'no_models', 'quota_exceeded', 'context_missing', 'no_prompts',
]

function validRun(facts: MonitoringFacts): MonitoringRun | null {
  const candidate = facts.run
  if (!candidate || !facts.currentCanonicalId || candidate.id !== facts.currentCanonicalId
    || candidate.week !== facts.week || candidate.purpose !== 'canonical') return null
  const c = candidate.coverage
  const absent = c.absent ?? 0
  const counts = [c.expected, c.succeeded, c.failed, c.pending, c.blocked, absent, c.classified, c.mentioned]
  if (counts.some(value => !Number.isSafeInteger(value) || value < 0)) return null
  if (c.expected !== c.succeeded + c.failed + c.pending + c.blocked + absent) return null
  if (c.classified > c.succeeded || c.mentioned > c.classified) return null
  return candidate
}

export function deriveMonitoringGuidance(facts: MonitoringFacts | null): MonitoringGuidance {
  if (!facts) return { state: 'unavailable', reason: 'unknown', answer: null, latestAnswer: null }
  const candidate = facts.evidence.current
  const currentRef = candidate?.week === facts.week && candidate.runId === facts.currentCanonicalId ? candidate : null
  const latestAnswer = currentRef ?? facts.evidence.latest
  const result = (state: MonitoringState, extra: Partial<MonitoringGuidance> = {}): MonitoringGuidance => ({
    state, answer: null, latestAnswer, ...extra,
  })

  if (facts.setup.active === 0 && facts.setup.unfinishedOnboarding) return result('resume')
  if (!facts.setup.contextConfirmed || facts.setup.active === 0) return result('configure')

  if (facts.currentCanonicalId) {
    const run = validRun(facts)
    if (!run) return currentRef ? result('answer', { answer: currentRef }) : result('existing')
    const c = run.coverage
    if (c.pending > 0) return result('progress')
    if (c.failed > 0 || c.blocked > 0) return result('incomplete')
    if (c.succeeded > c.classified) return result('unclassified')
    if (c.status === 'completed') {
      if (c.succeeded === 0 && (c.absent ?? 0) > 0) return result('absent')
      if (c.succeeded > 0 && currentRef) return result('answer', { answer: currentRef })
      if (c.succeeded > 0) return result('review')
    }
    return result('existing')
  }

  const legacy = facts.availability.reasons.some(reason =>
    reason === 'legacy_review_required' || reason === 'legacy_dispatch_pending' || reason === 'existing_run')
  if (legacy) return currentRef ? result('answer', { answer: currentRef }) : result('existing')

  const blocker = facts.availability.reasons.find(reason => BLOCKERS.includes(reason))
  if (blocker) return result('blocked', { reason: blocker })
  if (facts.availability.canStart) return result('ready')
  return result('blocked', { reason: 'unknown' })
}

function answerLink(lang: string, clientId: string, ref: AnswerRef): string {
  return observationsHref(lang, clientId, {
    week: ref.week,
    observation: ref.observationId,
    ...(ref.runId ? { run: ref.runId } : {}),
  })
}

export function monitoringAction(input: {
  lang: string
  clientId: string
  guidance: MonitoringGuidance
  setup: Pick<MonitoringSetup, 'canEditPrompts'> | null
  run: MonitoringRun | null
}): MonitoringAction {
  const { lang, clientId, guidance, setup, run } = input
  const base = `/${lang}/dashboard/${encodeURIComponent(clientId)}`
  const monitor = monitoringHref(lang, clientId, run?.id)
  const withSecondary = (action: Omit<MonitoringAction, 'answerHref'>): MonitoringAction => (
    guidance.state !== 'answer' && guidance.latestAnswer
      ? { ...action, answerHref: answerLink(lang, clientId, guidance.latestAnswer) }
      : action
  )
  switch (guidance.state) {
    case 'resume':
      return withSecondary({ kind: 'resume_questions', labelKey: 'configure', href: gettingStartedHref(base, 'questions') })
    case 'configure':
      return setup?.canEditPrompts === false
        ? withSecondary({ kind: 'confirm_prompts', labelKey: 'configureNeedsPro', href: `/${lang}/pricing` })
        : withSecondary({ kind: 'confirm_prompts', labelKey: 'configure', href: gettingStartedHref(base, 'questions') })
    case 'ready':
      return withSecondary({ kind: 'start_run', labelKey: 'start', href: monitoringHref(lang, clientId) })
    case 'progress':
      return withSecondary({ kind: 'review_run', labelKey: 'progress', href: monitor })
    case 'incomplete':
      return withSecondary({
        kind: 'review_run', labelKey: 'reviewChecks',
        href: run ? monitoringRunLinks(lang, clientId, run).statusHref : monitor,
      })
    case 'unclassified':
      return withSecondary({
        kind: 'review_run', labelKey: 'reviewEvidence',
        href: run
          ? observationsHref(lang, clientId, { run: run.id, week: run.week, runStatus: 'unclassified' }, '#run-status')
          : monitor,
      })
    case 'absent':
      return withSecondary({
        kind: 'review_results', labelKey: 'reviewChecks',
        href: run ? monitoringRunLinks(lang, clientId, run).href : monitor,
      })
    case 'answer':
      if (!guidance.answer) {
        return { kind: 'monitoring_status', labelKey: 'status', href: monitor, reasonKey: 'unknown' }
      }
      return { kind: 'review_results', labelKey: 'savedAnswer', href: answerLink(lang, clientId, guidance.answer) }
    case 'review':
      return withSecondary({
        kind: 'review_run', labelKey: 'reviewEvidence',
        href: run ? monitoringRunLinks(lang, clientId, run).href : monitor,
      })
    case 'existing':
      return withSecondary({ kind: 'monitoring_status', labelKey: 'status', href: monitor })
    case 'blocked':
      return withSecondary({ kind: 'monitoring_status', labelKey: 'status', href: monitor, reasonKey: guidance.reason ?? 'unknown' })
    case 'unavailable':
      return { kind: 'monitoring_status', labelKey: 'status', href: monitor, reasonKey: 'unknown' }
  }
}
