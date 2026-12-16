import type { GettingStartedStep } from '@/lib/view-models/getting-started'
import type { MonthlyReportHomeEntry, WorkspaceHome } from './workspace-home'
import type { IllustrationName } from '@/components/ui/illustration'
import { taskHref } from '@/lib/tasks/navigation'
import type { TaskStatus } from '@/lib/tasks/status'
import type { TaskVerification } from '@/lib/delivery/verification'
import type { StudioHomeTemplate } from '@/lib/conversation-studio/home'
import type { PrimaryNextStep, SecondaryStep } from './primary-next-step'

/**
 * The brand Today projection: one recommended action, at most three numbers, the
 * setup remainder and the month entry. Pure derivation from the existing
 * WorkspaceHome projection — it never re-scores checks or invents a figure.
 * Copy lives in messages (`today.*`); this model only carries keys and states.
 */

export type TodayAction = { secondary?: SecondaryStep[] } & (
  | { kind: 'fix'; href: string; checkKey: string; points: number }
  | { kind: 'next'; href: string; labelKey: NextStepKey; reasonKey?: NonNullable<WorkspaceHome['nextStep']>['reasonKey'] }
  | { kind: 'none'; href: string }
  | { kind: 'saved_work'; href: string; title: string; status: TaskStatus }
)

export type TodaySavedWork =
  | { state: 'empty' }
  | { state: 'unavailable'; href: string }
  | { state: 'ready'; href: string; title: string; status: TaskStatus; verification?: TaskVerification }

/**
 * The one handoff from onboarding into the product. It is only projected while
 * the first-run checklist is still open, so an established brand keeps the
 * ordinary "next action" framing. The kind is a display key, never a score.
 */
export type TodayFirstTask =
  | { kind: 'questions' }
  | { kind: 'baseline'; blocked: boolean }
  | { kind: 'first_change' }

export type NextStepKey = PrimaryNextStep['labelKey'] | 'scan'

export type TodayMetricKey = 'visibility' | 'score' | 'report'
export type TodayMetricState = Exclude<WorkspaceHome['visibility']['state'], 'complete' | 'error'> | 'unknown' | 'no_rate' | 'scan_incomplete'
export interface TodayMetric {
  key: TodayMetricKey
  /** Display value, or null when the honest answer is 未記錄／未能讀取. */
  value: string | null
  state: TodayMetricState
  href: string
}

export interface TodayView {
  brandName: string
  domain: string | null
  action: TodayAction
  /** Present only while the first-run checklist is still open. */
  firstTask: TodayFirstTask | null
  /** null means not requested; empty and unavailable are separate read outcomes. */
  savedWork: TodaySavedWork | null
  /** The Studio task this card hands to Chat, or null when Chat does not apply. */
  chatTask: StudioHomeTemplate | null
  illustration: IllustrationName
  /** At most three: AI visibility, scan score, this month's report. */
  metrics: TodayMetric[]
  /** Number of unfinished first-run steps; the brand step is already satisfied. */
  setup: { remaining: number; currentKey: string; steps: GettingStartedStep[] } | null
  monthlyReport: MonthlyReportHomeEntry | null
  links: {
    results: string | null
    monitor: string
    improve: string
    reports: string
    monthlyReport: string
    scan: string
    roi: string
  }
}

function projectSavedWork(workspace: WorkspaceHome, lang: string): TodaySavedWork | null {
  const read = workspace.savedWork
  if (!read) return null
  if (read.status !== 'ok') return { state: 'unavailable', href: `/${lang}/dashboard/${encodeURIComponent(workspace.client.id)}/tasks` }
  // First unfinished in the returned activity order; never sort statuses or
  // infer that this capped cohort represents every saved task.
  const task = read.data.find(row => row.status !== 'delivered') ?? read.data[0]
  if (!task) return { state: 'empty' }
  return {
    state: 'ready',
    href: taskHref(lang, workspace.client.id, task),
    title: task.title,
    status: task.status,
    ...(task.verification ? { verification: task.verification } : {}),
  }
}

export function buildTodayView(workspace: WorkspaceHome, input: { lang: string; client_reports_online?: boolean }): TodayView {
  const brand = `/${input.lang}/dashboard/${workspace.client.id}`
  const health = workspace.siteHealth.data
  const guidance = workspace.activationGuidance
  const latest = workspace.visibility.data
  const visibility = guidance?.status === 'ready' && latest?.scanWeek === guidance.facts.week && !guidance.facts.evidence.current
    ? null : latest
  const top = workspace.priorities.state === 'ready' ? workspace.priorities.primaryAction : null
  const step = workspace.nextStep
  const localize = (href: string) => href.replace(/^\/__locale__\//, `/${input.lang}/`)
  // Retain the existing site-fix priority for generic monitoring/setup links.
  // Scoped saved-run links must continue to open that exact work, not a website fix.
  const monitorBound = !!step && step.kind !== 'resume_questions' && (step.href.includes('?step=monitor') || /\/(?:prompts|observations)$/.test(step.href))

  let action: TodayAction
  let illustration: IllustrationName
  if (monitorBound && !step.suppressesSiteFix && top && health) {
    action = { kind: 'fix', href: `${brand}?step=results&scanId=${encodeURIComponent(health.scanId)}`, checkKey: top.checkKey, points: Number(top.pointsAtStake.toFixed(1)) }
    illustration = 'fixes'
  } else if (step) {
    // The workspace projector is locale-neutral. Only replace its path prefix;
    // retain the exact destination, query, fragment, action and blocking reason.
    const href = localize(step.href)
    action = { kind: 'next', href, labelKey: step.labelKey, ...(step.reasonKey ? { reasonKey: step.reasonKey } : {}) }
    illustration = action.href.includes('?step=scan') ? 'scan' : 'tasks'
  } else {
    action = { kind: 'none', href: `${brand}?step=scan` }
    illustration = 'scan'
  }

  const savedWork = projectSavedWork(workspace, input.lang)
  // Only these typed, exact, unscoped fallback destinations may yield to saved
  // work. Setup/start, scoped runs/source/drafts, blockers and site fixes retain
  // their existing action and illustration, regardless of task status.
  const genericFallback = step && step.reasonKey === undefined && action.kind === 'next' && (
    (step.kind === 'review_results' && action.href === `${brand}/observations`) ||
    (step.kind === 'review_opportunity' && action.href === `${brand}/opportunities`)
  )
  if (!top && genericFallback && savedWork?.state === 'ready' && savedWork.status !== 'delivered') {
    action = { kind: 'saved_work', href: savedWork.href, title: savedWork.title, status: savedWork.status }
    illustration = 'tasks'
  }

  if (step?.secondary?.length) {
    const seen = new Set([action.href])
    if (savedWork && savedWork.state !== 'empty') seen.add(savedWork.href)
    const secondary: SecondaryStep[] = []
    for (const link of step.secondary) {
      const href = localize(link.href)
      if (seen.has(href)) continue
      secondary.push({ href, labelKey: link.labelKey })
      seen.add(href)
    }
    if (secondary.length) action.secondary = secondary
  }

  // The onboarding handoff: only a brand whose checklist is still open gets the
  // first-task framing. The action itself stays exactly the projectPrimaryNextStep
  // result (or the observed site fix); this adds no ordering, score or write.
  let firstTask: TodayFirstTask | null = null
  if (workspace.gettingStarted && !(guidance?.status === 'unavailable' && step?.kind === 'monitoring_status')) {
    if (action.kind === 'fix') firstTask = { kind: 'first_change' }
    else if (action.kind === 'next' && (step?.kind === 'confirm_prompts' || step?.kind === 'resume_questions')) firstTask = { kind: 'questions' }
    else if (action.kind === 'next' && (step?.kind === 'start_run' || step?.kind === 'monitoring_status')) {
      firstTask = { kind: 'baseline', blocked: step.kind === 'monitoring_status' }
    }
  }

  // The same task the card hands to Chat. Keeping it in the projection means a
  // saved-discussion read and the composer cannot disagree about the unit.
  const chatTask: StudioHomeTemplate | null = firstTask?.kind === 'questions' || firstTask?.kind === 'baseline'
    ? 'pulse'
    : action.kind === 'fix' || firstTask?.kind === 'first_change' ? 'improve' : null

  const monitoring = workspace.visibility.state
  const visibilityState: TodayMetricState = monitoring === 'complete' || monitoring === 'ready'
    ? (visibility ? 'ready' : 'no_rate') : monitoring === 'error' ? 'unknown' : monitoring
  const scoreState: TodayMetricState = health?.score != null ? 'ready'
    : workspace.siteHealth.state === 'empty' ? 'empty' : health?.displayState === 'failed' ? 'scan_incomplete' : 'unknown'
  const report = input.client_reports_online && workspace.monthlyReport !== 'unavailable' ? workspace.monthlyReport ?? null : null
  const reportHref = input.client_reports_online
    ? `${brand}/month/report${report ? `?m=${encodeURIComponent(report.month)}` : ''}`
    : `${brand}/reports?kind=monthly`
  const metrics: TodayMetric[] = [
    {
      key: 'visibility',
      value: visibility && (visibilityState === 'ready' || visibilityState === 'partial') ? `${Number(visibility.sovScore.toFixed(1))}%` : null,
      state: visibilityState,
      href: `${brand}?step=monitor`,
    },
    {
      key: 'score',
      value: health && health.score !== null ? String(health.score) : null,
      state: scoreState,
      href: health ? `${brand}?step=results&scanId=${encodeURIComponent(health.scanId)}` : `${brand}?step=${scoreState === 'empty' ? 'scan' : 'results'}`,
    },
    {
      key: 'report',
      value: report?.month ?? null,
      state: !input.client_reports_online ? 'locked' : workspace.monthlyReport === 'unavailable' ? 'unknown' : report ? 'ready' : 'empty',
      href: reportHref,
    },
  ]

  const steps = workspace.gettingStarted?.steps ?? null
  const current = steps?.find(step => step.state === 'current') ?? null
  const setup = steps && current ? { remaining: steps.length - (workspace.gettingStarted?.done ?? 0), currentKey: current.key, steps } : null

  return {
    brandName: workspace.client.brand_name,
    domain: workspace.client.domain,
    action,
    firstTask,
    savedWork,
    chatTask,
    illustration,
    metrics,
    setup,
    monthlyReport: report,
    links: {
      results: health ? `${brand}?step=results&scanId=${encodeURIComponent(health.scanId)}` : null,
      monitor: `${brand}?step=monitor`,
      improve: `${brand}?step=improve`,
      reports: `${brand}/reports`,
      monthlyReport: reportHref,
      scan: `${brand}?step=scan`,
      roi: `${brand}?step=roi`,
    },
  }
}
