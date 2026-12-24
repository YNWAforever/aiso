'use client'

import Link from 'next/link'
import { ArrowRight, CheckCircle2, ChevronDown, Circle } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { WeeklyFocus } from '@/components/dashboard/WeeklyFocus'
import { ActionCard } from '@/components/operating/ActionCard'
import { LoopSummary } from '@/components/operating/LoopSummary'
import { MetricStrip, type MetricItem } from '@/components/operating/MetricStrip'
import { WorkStatusPill } from '@/components/operating/WorkStatusPill'
import { CollectionPausedNotice } from '@/components/operating/CollectionPausedNotice'
import { getCheckExplanations } from '@/lib/checkExplanations'
import {
  guidedActionsHref, guidedMonitorHref, guidedScanHref, guidedWorkHref, toGuidedHref, workViewForTaskStatus,
} from '@/lib/operating-loop/links'
import type {
  EvidenceSource, EvidenceSummary, LoopStage, LoopStageView, WorkState, WorkSummary,
} from '@/lib/operating-loop/contracts'
import {
  stageForWorkState, taskEvidence, taskWorkSummary, workStateForTask,
} from '@/lib/operating-loop/work'
import { buildTodayView } from '@/lib/view-models/today'
import type { WorkspaceHome } from '@/lib/view-models/workspace-home'
import { gettingStartedHref } from '@/lib/view-models/getting-started'
import { consumeOneTimeFunnelEvent, trackGuidedEvent } from '@/lib/funnel-client'
import { cn } from '@/lib/utils'

type Translate = (key: string, values?: Record<string, string | number>) => string

function visibilityEvidence(workspace: WorkspaceHome): EvidenceSummary {
  const state = workspace.visibility.state
  const data = workspace.visibility.data
  if (state === 'error') return { state: 'unavailable' }
  if (data && (state === 'complete' || state === 'ready' || state === 'partial')) {
    const asOf = workspace.visibility.observedAt ?? (typeof data.scanWeek === 'string' ? data.scanWeek : undefined)
    return {
      state: state === 'partial' ? 'partial' : 'measured',
      ...(asOf ? { asOf } : {}),
    }
  }
  return { state: 'not_measured' }
}

function scanEvidence(workspace: WorkspaceHome): EvidenceSummary {
  if (workspace.siteHealth.state === 'error') return { state: 'unavailable' }
  const data = workspace.siteHealth.data
  const asOf = workspace.siteHealth.observedAt ?? undefined
  if (data?.displayState === 'failed') return { state: 'unavailable', ...(asOf ? { asOf } : {}) }
  if (data?.displayState === 'limited') return { state: 'partial', ...(asOf ? { asOf } : {}) }
  if (data?.score != null) return { state: 'measured', ...(asOf ? { asOf } : {}) }
  return { state: 'not_measured' }
}

function reportEvidence(workspace: WorkspaceHome, online: boolean): EvidenceSummary {
  if (!online) return { state: 'not_measured' }
  if (workspace.monthlyReport === 'unavailable') return { state: 'unavailable' }
  return workspace.monthlyReport ? { state: 'measured' } : { state: 'not_measured' }
}

export function GuidedBrandHome({ workspace, lang, clientReportsOnline, canEditPrompts = false, collectionPaused = false, weeklyFocusEnabled = false }: {
  workspace: WorkspaceHome
  lang: string
  clientReportsOnline: boolean
  canEditPrompts?: boolean
  collectionPaused?: boolean
  weeklyFocusEnabled?: boolean
}) {
  const locale = useLocale() === 'zh-HK' ? 'zh-HK' : 'en'
  const tLoop = useTranslations('operatingLoop')
  const tToday = useTranslations('today')
  const tHome = useTranslations('workspaceHome')
  const tReasons = useTranslations('runProgress.availabilityReasons')
  const clientId = workspace.client.id
  const base = `/${lang}/dashboard/${encodeURIComponent(clientId)}`
  const canonical = (href: string) => toGuidedHref(lang, clientId, href)
  const view = buildTodayView(workspace, { lang, client_reports_online: clientReportsOnline })
  const explanations = getCheckExplanations(locale)
  const action = view.action
  const savedTasks = workspace.savedWork?.status === 'ok' ? workspace.savedWork.data : []
  const primaryTask = savedTasks.find(task => task.status !== 'delivered') ?? savedTasks[0]
  const visEvidence = visibilityEvidence(workspace)
  const scanEv = scanEvidence(workspace)
  const repEvidence = reportEvidence(workspace, clientReportsOnline)
  const translate: Translate = (key, values) => tLoop(key, values)
  const homeViewed = useRef(false)
  useEffect(() => {
    if (consumeOneTimeFunnelEvent(homeViewed)) trackGuidedEvent({ name: 'guided_home_viewed', locale, surface: 'home' })
  }, [locale])

  const actionReason = action.kind === 'next' && action.reasonKey && action.reasonKey !== 'unknown'
    ? tReasons(action.reasonKey)
    : action.kind === 'next' && action.reasonKey === 'unknown' ? tHome('daily.unknown') : null

  let nextMove: WorkSummary
  let evidenceSources: EvidenceSource[] = []
  let activeStage: LoopStage
  let nextMoveKind: 'work' | 'fix' | 'next_step' | 'start_scan' = 'work'

  if (action.kind === 'saved_work' && primaryTask) {
    nextMoveKind = 'work'
    nextMove = taskWorkSummary(primaryTask, { lang, clientId, translate })
    evidenceSources = primaryTask.verification?.state === 'confirmed'
      ? [{
          id: `task:${primaryTask.id}`,
          title: primaryTask.title,
          kind: 'delivery',
          summary: tLoop('evidence.taskSummary'),
          ...(primaryTask.verification.checkedAt ? { observedAt: primaryTask.verification.checkedAt } : {}),
          href: guidedWorkHref(lang, clientId, primaryTask.id, 'delivery'),
        }]
      : []
    activeStage = stageForWorkState(nextMove.status)
  } else if (action.kind === 'fix') {
    nextMoveKind = 'fix'
    const priority = workspace.priorities.state === 'ready'
      ? workspace.priorities.priorities.find(item => item.checkKey === action.checkKey)
      : undefined
    const explanation = explanations[action.checkKey]
    const title = explanation?.question ?? action.checkKey
    const why = (priority && explanation?.fix[priority.assessment]) || tToday('fixDetail', { n: String(action.points) })
    const href = canonical(action.href)
    nextMove = {
      id: `fix:${action.checkKey}`,
      title,
      whyItMatters: why,
      stage: 'decide',
      status: 'suggested',
      evidence: scanEv,
      primaryAction: { label: tHome('nextAction.fixCta'), href },
      ...(action.secondary?.[0] ? { secondaryAction: { label: tHome(`nextStep.${action.secondary[0].labelKey}`), href: canonical(action.secondary[0].href) } } : {}),
      href,
      brandId: clientId,
      owner: null,
    }
    evidenceSources = [{
      id: `scan:${workspace.siteHealth.data?.scanId ?? 'latest'}`,
      title: tToday('metrics.score'),
      kind: 'scan-check',
      summary: explanation?.why ?? tLoop('evidence.scanSummary'),
      ...(workspace.siteHealth.observedAt ? { observedAt: workspace.siteHealth.observedAt } : {}),
      href: workspace.siteHealth.data ? canonical(`${base}?step=results&scanId=${encodeURIComponent(workspace.siteHealth.data.scanId)}`) : undefined,
    }]
    activeStage = 'decide'
  } else if (action.kind === 'next') {
    nextMoveKind = 'next_step'
    const href = canonical(action.href)
    const label = tHome(`nextStep.${action.labelKey}`)
    const firstTask = view.firstTask
    const why = actionReason ?? (firstTask ? tToday(`firstTask.why.${firstTask.kind}`) : tLoop('home.whyNext'))
    const evidence = href.includes('/monitor') ? visEvidence
      : href.includes('/actions/scan') || href.includes('/scans/') ? scanEv
        : primaryTask ? taskEvidence(primaryTask) : { state: 'not_measured' as const }
    nextMove = {
      id: `next:${action.labelKey}`,
      title: label,
      whyItMatters: why,
      stage: 'decide',
      status: 'suggested',
      evidence,
      primaryAction: { label: tLoop('home.openAction'), href },
      ...(action.secondary?.[0] ? { secondaryAction: { label: tHome(`nextStep.${action.secondary[0].labelKey}`), href: canonical(action.secondary[0].href) } } : {}),
      href,
      brandId: clientId,
      owner: null,
    }
    const monitoringAction = href.includes('/monitor') || href.includes('/prompts') || ['configure', 'configureNeedsPro', 'start', 'progress', 'status', 'savedAnswer', 'results', 'reviewChecks', 'reviewEvidence'].includes(action.labelKey)
    activeStage = monitoringAction ? 'monitor' : action.labelKey === 'work' ? 'act' : 'decide'
    evidenceSources = href.includes('/monitor')
      ? [{
          id: 'visibility',
          title: tToday('metrics.visibility'),
          kind: 'pulse-metric',
          summary: workspace.visibility.data
            ? tLoop('evidence.visibilitySummary', { rate: `${Number(workspace.visibility.data.sovScore.toFixed(1))}%` })
            : tLoop('evidence.notMeasuredSummary'),
          ...(workspace.visibility.observedAt ?? workspace.visibility.data?.scanWeek ? { observedAt: (workspace.visibility.observedAt ?? workspace.visibility.data?.scanWeek) as string } : {}),
          href: guidedMonitorHref(lang, clientId),
        }]
      : []
  } else {
    nextMoveKind = 'start_scan'
    const href = guidedScanHref(lang, clientId)
    nextMove = {
      id: 'next:none',
      title: tToday('actionNone'),
      whyItMatters: tLoop('home.whyNoAction'),
      stage: 'decide',
      status: 'suggested',
      evidence: { state: 'not_measured' },
      primaryAction: { label: tHome('nextStep.scan'), href },
      href,
      brandId: clientId,
      owner: null,
    }
    activeStage = 'monitor'
  }

  const workStates = savedTasks.map(task => workStateForTask(task.status))
  const hasMeasured = visEvidence.state === 'measured' || scanEv.state === 'measured'
  const stageState = (key: LoopStage): LoopStageView['state'] => {
    if (key === activeStage) return 'active'
    if (key === 'monitor') {
      if (visEvidence.state === 'unavailable' && scanEv.state === 'unavailable') return 'unavailable'
      return hasMeasured ? 'complete' : 'idle'
    }
    if (key === 'decide') return workStates.length > 0 ? 'complete' : 'idle'
    if (key === 'act') return workStates.some(state => state === 'approved' || state === 'delivered') ? 'complete' : 'idle'
    if (key === 'deliver') return workStates.some(state => state === 'delivered') ? 'complete' : 'idle'
    return 'idle'
  }
  const stageHref = (key: LoopStage) => {
    if (key === 'monitor') return guidedMonitorHref(lang, clientId)
    if (key === 'decide') return guidedActionsHref(lang, clientId, { view: 'opportunities' })
    if (key === 'measure') return guidedActionsHref(lang, clientId, { view: 'results' })
    return guidedActionsHref(lang, clientId)
  }
  const stages: LoopStageView[] = (['monitor', 'decide', 'act', 'deliver', 'measure'] as const).map(key => {
    const state = stageState(key)
    return { key, href: stageHref(key), state, statusLabel: tLoop(`loop.state.${state}`) }
  })

  const metricStateCopy: Record<string, string | null> = {
    ready: null,
    empty: tToday('metrics.empty'),
    locked: tToday('metrics.locked'),
    unknown: tToday('metrics.unavailable'),
    no_rate: tToday('metrics.noRate'),
    scan_incomplete: tToday('metrics.scanIncomplete'),
    partial: tHome('states.partial'),
    pending: tHome('states.pending'),
    running: tHome('states.running'),
    failed: tHome('states.failed'),
    blocked: tHome('states.blocked'),
    not_configured: tHome('states.not_configured'),
    complete: null,
  }
  const metrics: MetricItem[] = view.metrics.map(metric => {
    let value = metric.value
    if (metric.key === 'report' && value && /^\d{4}-\d{2}$/.test(value)) {
      const parsed = new Date(`${value}-01T00:00:00Z`)
      if (Number.isFinite(parsed.getTime())) value = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(parsed)
    }
    const evidence = metric.key === 'visibility' ? visEvidence : metric.key === 'score' ? scanEv : repEvidence
    return {
      id: metric.key,
      label: tToday(`metrics.${metric.key}`),
      value,
      evidence,
      detailHref: canonical(metric.href),
      hint: metric.value == null
        ? metricStateCopy[metric.state] ?? undefined
        : metric.key === 'score' ? '/ 100' : undefined,
    }
  })
  const metricDetails: Record<string, { title: string; sources: readonly EvidenceSource[] }> = {
    visibility: {
      title: tToday('metrics.visibility'),
      sources: [{
        id: 'visibility', title: tToday('metrics.visibility'), kind: 'pulse-metric',
        summary: workspace.visibility.data ? tLoop('evidence.visibilitySummary', { rate: `${Number(workspace.visibility.data.sovScore.toFixed(1))}%` }) : tLoop('evidence.notMeasuredSummary'),
        ...(workspace.visibility.observedAt ?? workspace.visibility.data?.scanWeek ? { observedAt: (workspace.visibility.observedAt ?? workspace.visibility.data?.scanWeek) as string } : {}),
        href: guidedMonitorHref(lang, clientId),
      }],
    },
    score: {
      title: tToday('metrics.score'),
      sources: [{
        id: 'score', title: tToday('metrics.score'), kind: 'scan-check',
        summary: workspace.siteHealth.data?.score != null ? tLoop('evidence.scoreSummary', { score: String(workspace.siteHealth.data.score) }) : tLoop('evidence.notMeasuredSummary'),
        ...(workspace.siteHealth.observedAt ? { observedAt: workspace.siteHealth.observedAt } : {}),
        href: workspace.siteHealth.data ? canonical(`${base}?step=results&scanId=${encodeURIComponent(workspace.siteHealth.data.scanId)}`) : guidedScanHref(lang, clientId),
      }],
    },
    report: {
      title: tToday('metrics.report'),
      sources: [{
        id: 'report', title: tToday('metrics.report'), kind: 'source',
        summary: workspace.monthlyReport ? tLoop('evidence.reportSummary') : tLoop('evidence.notMeasuredSummary'),
        href: guidedActionsHref(lang, clientId, { view: 'results' }),
      }],
    },
  }

  const recent = savedTasks.slice(0, 5)
  const hero = {
    item: nextMove,
    onActionOpened: () => trackGuidedEvent({
      name: 'guided_next_move_opened',
      locale,
      actionKind: nextMoveKind,
      evidenceState: nextMove.evidence.state,
    }),
    evidenceDetails: { title: nextMove.title, sources: evidenceSources },
  }
  const asOfRaw = workspace.visibility.observedAt ?? workspace.siteHealth.observedAt
  const asOfDate = asOfRaw && Number.isFinite(Date.parse(asOfRaw))
    ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(asOfRaw))
    : null

  return (
    <main className="mx-auto w-full min-w-0 max-w-5xl space-y-6 break-words px-4 py-8 sm:px-6">
      <header className="min-w-0">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary-accessible">{tToday('eyebrow')}</p>
        <h1 className="mt-2 break-words text-3xl font-black tracking-tight text-foreground">{view.brandName}</h1>
        {view.domain && <p className="mt-1 break-words text-sm font-medium text-muted-foreground">{view.domain}</p>}
        <p className="mt-2 text-sm text-muted-foreground">
          {asOfDate ? tLoop('home.asOf', { date: asOfDate }) : tLoop('home.noAsOf')}
        </p>
      </header>

      {collectionPaused && <CollectionPausedNotice lang={lang} href={guidedActionsHref(lang, clientId)} />}

      <LoopSummary activeStage={activeStage} stages={stages} />

      <section aria-labelledby="next-move-heading" className="min-w-0">
        <h2 id="next-move-heading" className="sr-only">{tLoop('home.nextMove')}</h2>
        {weeklyFocusEnabled
          ? <WeeklyFocus key={`${lang}:${clientId}:${nextMove.primaryAction.href}`} lang={lang} hero={hero} />
          : <ActionCard variant="hero" {...hero} />}
      </section>

      <section aria-labelledby="recent-changes-heading" className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="recent-changes-heading" className="text-lg font-bold text-foreground">{tLoop('home.recentTitle')}</h2>
          <Link href={guidedActionsHref(lang, clientId)} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary-accessible underline underline-offset-4">
            {tLoop('home.viewAll')}
            <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        </div>
        {workspace.savedWork && workspace.savedWork.status !== 'ok' ? (
          <p role="alert" className="rounded-xl border border-tone-danger/40 bg-tone-danger-soft p-3 text-sm text-tone-danger-fg">{tLoop('home.recentUnavailable')}</p>
        ) : recent.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border bg-card p-4 text-sm text-muted-foreground">{tLoop('home.recentEmpty')}</p>
        ) : (
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
            {recent.map(task => {
              const state: WorkState = workStateForTask(task.status)
              const date = task.updatedAt && Number.isFinite(Date.parse(task.updatedAt))
                ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(task.updatedAt))
                : null
              return (
                <li key={task.id} className="min-w-0">
                  <div className="flex min-h-14 flex-wrap items-center gap-2 px-4 py-3">
                    <Link
                      href={guidedWorkHref(lang, clientId, task.id, workViewForTaskStatus(task.status))}
                      className="min-w-0 flex-1 break-words text-sm font-semibold text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    >
                      {task.title}
                    </Link>
                    <WorkStatusPill state={state} />
                    {date && <time dateTime={task.updatedAt} className="text-xs text-muted-foreground">{date}</time>}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <MetricStrip label={tLoop('home.metricsLabel')} locale={locale} items={metrics} evidenceDetails={metricDetails} />

      <details className="min-w-0 rounded-2xl border border-border bg-card p-5 shadow-e1 sm:p-6">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg text-sm font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
          {tLoop('home.moreDetail')}
          <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </summary>
        <div className="mt-4 space-y-5">
          {view.setup && (
            <section aria-labelledby="guided-setup-heading" className="space-y-2">
              <h2 id="guided-setup-heading" className="text-sm font-bold text-foreground">{tLoop('home.setupTitle')}</h2>
              <ul className="space-y-1">
                {view.setup.steps.map(step => {
                  const title = tHome(`gettingStarted.steps.${step.key}.title`)
                  return (
                    <li key={step.key}>
                      {step.state === 'done'
                        ? (
                            <span className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground">
                              <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-tone-success-fg" />
                              <span className="line-through decoration-muted-foreground/40">{title}</span>
                            </span>
                          )
                        : (
                            <Link
                              href={canonical(gettingStartedHref(base, step.key))}
                              aria-current={step.state === 'current' ? 'step' : undefined}
                              className={cn(
                                'inline-flex min-h-11 items-center gap-2 text-sm underline decoration-primary/30 underline-offset-4',
                                step.state === 'current' ? 'font-semibold text-primary-accessible' : 'text-foreground',
                              )}
                            >
                              <Circle aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                              {title}
                            </Link>
                          )}
                    </li>
                  )
                })}
              </ul>
            </section>
          )}
          <nav aria-label={tLoop('home.moreLinks')} className="grid gap-2 sm:grid-cols-2">
            {[
              { key: 'roi', href: `${base}?view=roi`, label: tHome('roi'), icon: null },
              { key: 'reports', href: canonical(`${base}/reports`), label: tHome('reports'), icon: null },
              { key: 'scan', href: guidedScanHref(lang, clientId), label: tHome('scan'), icon: null },
              { key: 'results', href: guidedActionsHref(lang, clientId, { view: 'results' }), label: tHome('results'), icon: null },
            ].map(link => (
              <Link
                key={link.key}
                href={link.href}
                className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-background px-3 text-sm font-semibold text-foreground hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                {link.label}
              </Link>
            ))}
          </nav>
          <p className="text-xs text-muted-foreground">
            {canEditPrompts ? tLoop('home.promptsUnlocked') : tLoop('home.promptsLocked')}
          </p>
        </div>
      </details>
    </main>
  )
}
