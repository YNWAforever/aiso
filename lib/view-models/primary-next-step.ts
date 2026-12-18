import type { DailyWorkSummary } from './daily-work'
import type { PulseAvailability, PulseBlockReason } from '@/lib/pulse/runs/availability'
import {
  deriveMonitoringGuidance, monitoringAction,
  type MonitoringActionKind, type MonitoringGuidanceRead, type MonitoringLabelKey, type MonitoringSetup,
} from './monitoring-guidance'

export type SecondaryStep = { href: string; labelKey: 'work' | 'savedAnswer' }
export type PrimaryNextStep = {
  kind: MonitoringActionKind | 'create_brand' | 'review_opportunity' | 'review_work'
  labelKey: MonitoringLabelKey | 'repair' | 'results' | 'opportunities' | 'review' | 'work'
  href: string
  reasonKey?: PulseBlockReason | 'unknown'
  secondary?: SecondaryStep[]
  suppressesSiteFix?: true
}

export function projectPrimaryNextStep({ lang, clientId, setup, daily, availability, guidance }: {
  lang: string
  clientId?: string
  setup: MonitoringSetup | null
  daily: DailyWorkSummary | null
  availability?: PulseAvailability | null
  guidance?: MonitoringGuidanceRead | null
}): PrimaryNextStep {
  if (!clientId) return { kind: 'create_brand', labelKey: 'configure', href: `/${lang}/onboarding` }
  const base = `/${lang}/dashboard/${clientId}`
  const monitor = base + '?step=monitor#first-monitoring'
  const work = daily?.nextActions?.find(action =>
    (action.kind === 'review-source' && action.path.startsWith('/sources?')) ||
    (action.kind === 'open-draft' && action.path.startsWith('/opportunities?')))
  const recovery = daily && ['pending', 'partial', 'failed'].includes(daily.state)
    ? daily.nextActions?.find(item =>
      ['review-pending-run', 'review-failed-run', 'review-classification'].includes(item.kind) && item.path.startsWith('/observations?'))
    : undefined
  const recoveryLabel = daily?.state === 'pending' ? 'review' : 'repair'

  if (guidance) {
    const facts = guidance.status === 'ready' ? guidance.facts : null
    const decision = deriveMonitoringGuidance(facts)
    const { answerHref, ...action } = monitoringAction({
      lang, clientId, guidance: decision, setup: facts?.setup ?? setup, run: facts?.run ?? null,
    })
    const urgent = guidance.firstWeek && ['resume', 'configure', 'progress', 'incomplete', 'unclassified'].includes(decision.state)
    const primary: PrimaryNextStep = work && !urgent
      ? { kind: 'review_work', labelKey: 'work', href: base + work.path }
      : !guidance.firstWeek && recovery && decision.state === 'ready'
      ? { kind: 'review_run', labelKey: recoveryLabel, href: base + recovery.path }
      : { ...action, ...(guidance.firstWeek ? { suppressesSiteFix: true } : {}) }
    const secondary: SecondaryStep[] = []
    const saved = decision.state === 'answer' ? action.href : answerHref
    if (saved && saved !== primary.href) secondary.push({ labelKey: 'savedAnswer', href: saved })
    if (work && urgent) secondary.push({ labelKey: 'work', href: base + work.path })
    return secondary.length ? { ...primary, secondary } : primary
  }

  if (!setup) return { kind: 'monitoring_status', labelKey: 'status', href: monitor, reasonKey: 'unknown' }
  if (setup.active === 0 && setup.unfinishedOnboarding) return { kind: 'resume_questions', labelKey: 'configure', href: base + '/prompts' }
  if (!setup.contextConfirmed || setup.active === 0) return setup.canEditPrompts === false
    ? { kind: 'confirm_prompts', labelKey: 'configureNeedsPro', href: `/${lang}/pricing` }
    : { kind: 'confirm_prompts', labelKey: 'configure', href: base + '/prompts' }
  if (daily && ['pending', 'partial', 'failed'].includes(daily.state)) {
    return {
      kind: 'review_run', labelKey: recoveryLabel,
      href: recovery ? base + recovery.path : daily.state === 'pending' ? monitor : base + '/observations?result=incomplete',
    }
  }
  if (work) return { kind: 'review_work', labelKey: 'work', href: base + work.path }
  if (daily?.state === 'complete') return { kind: 'review_results', labelKey: 'results', href: base + '/observations' }
  if (availability?.canStart) return { kind: 'start_run', labelKey: 'start', href: monitor }
  return { kind: 'monitoring_status', labelKey: 'status', href: monitor, reasonKey: availability?.reasons[0] ?? 'unknown' }
}
