import Link from 'next/link'
import type { ReactNode } from 'react'
import { getTranslations } from 'next-intl/server'
import { ArrowRight, Check, ChevronDown, CheckCircle2, Circle, FileText, Radio, ScanSearch, Sparkles } from 'lucide-react'
import { Illustration } from '@/components/ui/illustration'
import { MonthlyReportEntry } from '@/components/reports/MonthlyReportEntry'
import { OverviewStats } from '@/components/dashboard/overview/OverviewStats'
import { ScoreTrend } from '@/components/dashboard/overview/ScoreTrend'
import { PillarScoreCards } from '@/components/PillarScoreCards'
import { RunProgress } from '@/components/pulse/RunProgress'
import { TodayAsk } from '@/components/dashboard/today/TodayAsk'
import { SavedTaskLink } from '@/components/dashboard/SavedTaskLink'
import { getCheckExplanations } from '@/lib/checkExplanations'
import { relativeTime } from '@/lib/conversation-studio/thread-list'
import type { SavedTaskRead } from '@/lib/conversation-studio/saved-task'
import { buildTodayView, type TodayMetricState } from '@/lib/view-models/today'
import { gettingStartedHref } from '@/lib/view-models/getting-started'
import type { WorkspaceHome } from '@/lib/view-models/workspace-home'
import { guidedAssistantHref } from '@/lib/operating-loop/links'

/**
 * The brand Today home: one recommended action, one way to ask, at most three
 * numbers; everything else (trend, priorities, health, history, monitoring and
 * tools) is behind one disclosure. Reads the existing WorkspaceHome projection
 * and never fetches or writes.
 */
export async function BrandToday({ workspace, lang, chatEnabled, clientReportsOnline, canEditPrompts, accountHome = false, savedDiscussion = null, creationControl = null }: {
  workspace: WorkspaceHome
  lang: string
  chatEnabled: boolean
  clientReportsOnline: boolean
  canEditPrompts?: boolean
  accountHome?: boolean
  /**
   * Account home with one brand: the portfolio's add-brand control (shown only while the
   * plan has room), so a second brand is never reachable only by typing /onboarding.
   */
  creationControl?: ReactNode
  /** Latest saved Studio discussion for this card's task; loaded by the page. */
  savedDiscussion?: SavedTaskRead | null
}) {
  const t = await getTranslations('today')
  const w = await getTranslations('workspaceHome')
  const reasons = await getTranslations('runProgress.availabilityReasons')
  const view = buildTodayView(workspace, { lang, client_reports_online: clientReportsOnline })
  const base = `/${lang}/dashboard/${encodeURIComponent(workspace.client.id)}`
  const explanations = getCheckExplanations(lang)
  const verificationState = view.savedWork?.state === 'ready' && view.savedWork.status === 'delivered'
    ? view.savedWork.verification?.state ?? null
    : null
  const verificationLabel = verificationState
    ? (await getTranslations('deliveryVerification'))(`taskStatus.${verificationState}`)
    : null

  const action = view.action
  const firstTask = view.firstTask
  const firstTaskSteps = firstTask?.kind === 'questions' || firstTask?.kind === 'baseline'
    ? ['questions', 'baseline', 'change'] as const
    : null
  const actionSentence = action.kind === 'saved_work'
    ? t('savedWork.continue', { title: action.title })
    : action.kind === 'fix'
    ? t('fixSentence', { check: explanations[action.checkKey]?.question ?? action.checkKey })
    : action.kind === 'next'
      ? w(`nextStep.${action.labelKey}`)
      : t('actionNone')
  let actionDetail = action.kind === 'fix' ? t('fixDetail', { n: String(action.points) }) : undefined
  const facts = workspace.activationGuidance?.status === 'ready' ? workspace.activationGuidance.facts : null
  const run = facts?.run
  if (action.kind === 'next' && ['progress', 'savedAnswer', 'reviewChecks', 'reviewEvidence'].includes(action.labelKey)
    && run && run.purpose === 'canonical' && run.id === facts?.currentCanonicalId && run.week === facts.week) {
    const monitoring = await getTranslations('runProgress')
    const { expected, succeeded, absent, status } = run.coverage
    actionDetail = absent === expected && expected > 0 ? monitoring('questions.states.no_overview')
      : action.labelKey === 'reviewChecks' ? monitoring(`sme.states.${status}`)
      : monitoring('questions.saved', { saved: succeeded, total: expected })
  }
  const actionReason = action.kind === 'saved_work' ? t(`savedWork.status.${action.status}`)
    : action.kind === 'next' && action.reasonKey && action.reasonKey !== 'unknown'
    ? reasons(action.reasonKey)
    : action.kind === 'next' && action.reasonKey === 'unknown' ? w('daily.unknown') : null

  const monthLabel = view.monthlyReport
    ? new Intl.DateTimeFormat(lang, { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${view.monthlyReport.month}-01T00:00:00Z`))
    : null
  const statusLabel = view.monthlyReport
    ? w(`monthlyReport.status.${view.monthlyReport.status}`)
    : null

  const metricStateCopy: Record<TodayMetricState, string | null> = {
    ready: null,
    empty: t('metrics.empty'),
    locked: t('metrics.locked'),
    unknown: t('metrics.unavailable'),
    no_rate: t('metrics.noRate'),
    scan_incomplete: t('metrics.scanIncomplete'),
    partial: w('states.partial'),
    pending: w('states.pending'),
    running: w('states.running'),
    failed: w('states.failed'),
    blocked: w('states.blocked'),
    not_configured: w('states.not_configured'),
  }

  return <main className="mx-auto w-full min-w-0 max-w-5xl break-words space-y-6 px-4 py-8 sm:px-6">
    <header>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary-accessible">{accountHome ? t('oneBrandEyebrow') : t('eyebrow')}</p>
        {accountHome && creationControl && <div className="[&_a]:min-h-11">{creationControl}</div>}
      </div>
      <h1 className="mt-2 text-3xl font-black tracking-tight text-foreground">{view.brandName}</h1>
      {view.domain && <p className="mt-1 text-sm font-medium text-muted-foreground">{view.domain}</p>}
    </header>

    <section aria-labelledby="today-action-heading" className="rounded-2xl border border-primary/30 bg-primary/5 p-5 shadow-e2 sm:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <Illustration name={view.illustration} className="h-14 w-20 shrink-0" />
        <div className="min-w-0 flex-1">
          <h2 id="today-action-heading" className="text-xs font-bold uppercase tracking-wider text-primary-accessible">{t(firstTask ? 'firstTask.caption' : 'actionCaption')}</h2>
          {(!workspace.activationGuidance || action.kind !== 'next') && <p className="mt-1 text-base font-semibold text-foreground">{actionSentence}</p>}
          {actionDetail && <p className="mt-0.5 text-sm text-muted-foreground">{actionDetail}</p>}
          {actionReason && <p className="mt-0.5 text-sm text-muted-foreground">{actionReason}</p>}
          {firstTask && <p className="mt-1 text-sm text-muted-foreground">{t(`firstTask.why.${firstTask.kind}`)}</p>}
        </div>
        {action.kind !== 'none' && <Link
          href={action.href}
          prefetch={action.kind === 'saved_work' || workspace.activationGuidance ? false : undefined}
          className="inline-flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-center text-sm font-bold text-primary-foreground shadow-sm transition-colors hover:bg-primary-accessible focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:max-w-[45%] sm:shrink-0"
        >
          {action.kind === 'saved_work' ? t('savedWork.open') : action.kind === 'fix' ? w('nextAction.fixCta') : w(`nextStep.${action.labelKey}`)}
          <ArrowRight aria-hidden="true" className="size-4" />
        </Link>}
      </div>
      {action.secondary?.length ? <div className="mt-2 flex flex-wrap gap-x-5 sm:justify-end">
        {action.secondary.map(link => <Link key={link.href} href={link.href} prefetch={false}
          className="inline-flex min-h-11 items-center rounded-sm text-sm font-semibold text-foreground underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          {w(`nextStep.${link.labelKey}`)}
        </Link>)}
      </div> : null}
      {firstTaskSteps && <ol aria-label={t('firstTask.pathLabel')} className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-primary/20 pt-3 text-xs">
        {firstTaskSteps.map((taskStep, index) => {
          const current = taskStep === firstTask?.kind
          const done = firstTask?.kind === 'baseline' && taskStep === 'questions'
          return <li key={taskStep} aria-current={current ? 'step' : undefined} className={`flex items-center gap-1.5 ${current ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}>
            <span aria-hidden="true" className={`flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${done ? 'bg-tone-success-soft text-tone-success-fg' : current ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>
              {done ? <Check className="size-3" /> : index + 1}
            </span>
            {t(`firstTask.path.${taskStep}`)}
          </li>
        })}
      </ol>}
      {firstTask?.kind === 'first_change' && <p className="mt-3 border-t border-primary/20 pt-3 text-sm text-muted-foreground">{t('firstTask.firstChangeNote')}</p>}
      {view.savedWork?.state === 'ready' && action.kind !== 'saved_work' && (
        view.savedWork.href === action.href
          ? <p className="mt-3 text-sm text-muted-foreground">{view.savedWork.title} · {t(`savedWork.status.${view.savedWork.status}`)}{verificationLabel ? ` · ${verificationLabel}` : ''}</p>
          : <Link href={view.savedWork.href} prefetch={false} className="mt-3 flex min-h-11 min-w-0 items-center justify-between gap-3 border-t border-primary/20 pt-3 text-sm font-semibold text-foreground underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            <span className="min-w-0 break-words">{t(view.savedWork.status === 'delivered' ? 'savedWork.recorded' : 'savedWork.continue', { title: view.savedWork.title })} <span className="font-normal text-muted-foreground">· {t(`savedWork.status.${view.savedWork.status}`)}{verificationLabel ? ` · ${verificationLabel}` : ''}</span></span>
            <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
          </Link>
      )}
      {view.savedWork?.state === 'unavailable' && <p className="mt-3 text-sm text-muted-foreground">
        {t('savedWork.unavailable')} <Link href={view.savedWork.href} prefetch={false} className="inline-flex min-h-11 items-center font-semibold text-foreground underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">{t('savedWork.viewTasks')}</Link>
      </p>}
      {action.kind !== 'saved_work' && view.savedWork?.state !== 'ready' && savedDiscussion?.state === 'ready' && <SavedTaskLink
        state="ready"
        href={guidedAssistantHref(lang, workspace.client.id, { thread: savedDiscussion.thread.id })}
        title={savedDiscussion.thread.title}
        detail={savedDiscussion.thread.outcomeExcerpt ?? t('savedDiscussion.turnCount', { count: savedDiscussion.thread.turnCount })}
        when={relativeTime(savedDiscussion.thread.updatedAt, new Date(), lang)}
        label={action.kind === 'fix' ? t('savedDiscussion.recorded') : t('savedDiscussion.label')}
      />}
      {action.kind !== 'saved_work' && view.savedWork?.state !== 'ready' && savedDiscussion?.state === 'unavailable' && <SavedTaskLink
        state="unavailable"
        label={t('savedDiscussion.unavailable')}
      />}
    </section>

    {chatEnabled && <TodayAsk
      lang={lang}
      clientId={workspace.client.id}
      label={t('askLabel')}
      placeholder={t('askPlaceholder')}
      cta={t('askCta')}
      hint={t('askHint')}
      task={view.chatTask}
    />}

    <section aria-label={t('eyebrow')} className="grid gap-3 sm:grid-cols-3">
      {view.metrics.map(metric => {
        const label = t(`metrics.${metric.key}`)
        const stateCopy = metricStateCopy[metric.state] ?? null
        return <Link
          key={metric.key}
          href={metric.href}
          className="group min-w-0 rounded-2xl border border-border bg-card p-4 shadow-e1 transition-colors hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <span className="block text-xs font-medium text-muted-foreground">{label}</span>
          {/* A real number is the headline; a missing-data state is quieter, so
              "Could not read" never shouts louder than an actual result. */}
          {metric.value != null
            ? <span className="mt-1 block text-2xl font-black tabular-nums text-foreground">{metric.value}{metric.key === 'score' && <span className="text-base font-bold text-muted-foreground"> / 100</span>}</span>
            : <span className="mt-2 block text-base font-semibold text-muted-foreground group-hover:text-foreground">{stateCopy ?? t('metrics.empty')}</span>}
          {metric.state === 'partial' && metric.value && <span className="mt-0.5 block text-xs text-muted-foreground">{stateCopy}</span>}
          {metric.key === 'report' && metric.value && statusLabel && <span className="mt-0.5 block text-xs text-muted-foreground">{statusLabel}</span>}
        </Link>
      })}
    </section>

    {chatEnabled && <nav aria-label={t('quickLinks')} className="flex flex-wrap gap-2">
      {([
        { key: 'visibility', href: view.links.monitor, Icon: Radio },
        { key: 'improve', href: view.links.improve, Icon: Sparkles },
        { key: 'report', href: view.links.monthlyReport, Icon: FileText },
      ] as const).map(({ key, href, Icon }) => <Link
        key={key}
        href={href}
        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-3 text-sm font-semibold text-foreground shadow-e1 transition-colors hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <Icon aria-hidden="true" className="size-4 text-primary-accessible" />
        {t(`skills.${key}`)}
      </Link>)}
    </nav>}

    {view.monthlyReport && monthLabel && statusLabel && <MonthlyReportEntry
      lang={lang}
      clientId={workspace.client.id}
      monthKey={view.monthlyReport.month}
      monthLabel={monthLabel}
      title={t('monthlyTitle')}
      versionLabel={t('monthlyVersion', { n: String(view.monthlyReport.versionNumber) })}
      statusLabel={statusLabel}
      openLabel={t('metrics.open')}
    />}

    {view.setup && <details className="rounded-2xl border border-border bg-card p-5 shadow-e1 sm:p-6">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg text-sm font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
        {t('setup', { n: String(view.setup.remaining) })}
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </summary>
      <ul className="mt-3 space-y-1">
        {view.setup.steps.map(step => {
          const { state } = step
          const title = w(`gettingStarted.steps.${step.key}.title`)
          return <li key={step.key}>
            {state === 'done'
              ? <span className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground"><CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-tone-success-fg" /><span className="line-through decoration-muted-foreground/40">{title}</span><span className="sr-only">: {w('gettingStarted.done')}</span></span>
              : <Link aria-current={state === 'current' ? 'step' : undefined} className={`inline-flex min-h-11 items-center gap-2 text-sm underline decoration-primary/30 underline-offset-4 ${state === 'current' ? 'font-semibold text-primary-accessible' : 'text-foreground'}`} href={gettingStartedHref(base, step.key)}>
                  <Circle aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />{title}
                </Link>}
          </li>
        })}
      </ul>
    </details>}

    <details className="rounded-2xl border border-border bg-card p-5 shadow-e1 sm:p-6">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg text-sm font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
        {t('details')}
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </summary>
      <p className="mt-2 max-w-3xl text-sm text-muted-foreground">{t('detailsIntro')}</p>

      <div className="mt-6 space-y-6">
        {workspace.stats && <OverviewStats stats={workspace.stats} lang={lang} resultsHref={view.links.results} />}
        {workspace.stats && <ScoreTrend trend={workspace.stats.trend} lang={lang} />}

        <section aria-labelledby="today-priorities-heading">
          <h3 id="today-priorities-heading" className="text-sm font-bold text-foreground">{w('priorities.title')}</h3>
          {workspace.priorities.state === 'ready'
            ? <ol className="mt-3 space-y-3">
                {workspace.priorities.priorities.map(priority => <li key={priority.checkKey} className="flex gap-3 border-b border-border pb-3 last:border-0">
                  <span aria-hidden="true" className="mt-0.5 size-2 shrink-0 rounded-full bg-primary" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-foreground">{explanations[priority.checkKey]?.question ?? priority.checkKey}</p>
                    <p className="mt-0.5 text-sm text-muted-foreground">{explanations[priority.checkKey]?.fix[priority.assessment]}</p>
                  </div>
                  <span className="shrink-0 self-start rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold tabular-nums text-foreground">{priority.pointsAtStake}</span>
                </li>)}
              </ol>
            : <p className="mt-2 max-w-3xl text-sm text-muted-foreground">{w(`priorities.states.${workspace.priorities.state}`)}</p>}
        </section>

        {workspace.siteHealth.data && <section aria-labelledby="today-health-heading">
          <h3 id="today-health-heading" className="text-sm font-bold text-foreground">{w('siteHealth')}</h3>
          <p className="mt-2 text-3xl font-black tabular-nums text-foreground">
            {workspace.siteHealth.data.score === null ? t('metrics.unavailable') : <>{workspace.siteHealth.data.score}<span className="text-base font-bold text-muted-foreground"> / 100</span></>}
          </p>
          {workspace.siteHealth.data.score !== null && workspace.siteHealth.data.pillarScores && <div className="mt-3">
            <PillarScoreCards results={{ pillarScores: workspace.siteHealth.data.pillarScores }} locale={lang} tone="dashboard" />
          </div>}
        </section>}

        <RunProgress clientId={workspace.client.id} lang={lang} smeCopilot brandName={workspace.client.brand_name}
          canEditPrompts={canEditPrompts} />

        <nav aria-label={w('tools')}>
          <ul className="grid gap-2 sm:grid-cols-2">
            {([
              { key: 'scan', href: view.links.scan, label: w('scan'), Icon: ScanSearch },
              { key: 'results', href: view.links.results ?? `${base}?step=results`, label: w('results'), Icon: ScanSearch },
              { key: 'improve', href: view.links.improve, label: w('improve'), Icon: Sparkles },
              { key: 'reports', href: view.links.reports, label: w('reports'), Icon: FileText },
              { key: 'monitor', href: view.links.monitor, label: w('monitor'), Icon: Radio },
              { key: 'roi', href: view.links.roi, label: w('roi'), Icon: Sparkles },
            ] as const).map(({ key, href, label, Icon }) => <li key={key}>
              <Link href={href} className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-background px-3 text-sm font-semibold text-foreground hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                {label}
              </Link>
            </li>)}
          </ul>
        </nav>
      </div>
    </details>
  </main>
}
