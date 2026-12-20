import { useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { platformName } from '@/lib/brand-month/labels'
import { observationsHref } from '@/lib/observations/links'
import { studioDate } from '@/lib/conversation-studio/format-date'
import { ScanEvidencePanel } from '@/components/result/ScanEvidencePanel'
import { buildDashboardNav } from '@/lib/dashboard-nav'
import type { OpenStudioEvidence, StudioEvidence, StudioOpportunitySuggestion, StudioReply } from '@/lib/conversation-studio/types'
import type { StudioGscRead } from '@/lib/conversation-studio/gsc-types'
import type { StudioDfsRead } from '@/lib/conversation-studio/dfs-types'
import type { StudioFirecrawlRead } from '@/lib/conversation-studio/firecrawl-types'
import { composeConclusion } from '@/lib/conversation-studio/conclusion'
import { isWeeklyPulseQuestion } from '@/lib/conversation-studio/reply'
import { areConsecutiveWeeks, isStudioWeekDate, pulseChange, readWeeklyPulse, weekPercent, type WeeklyPulse } from '@/lib/conversation-studio/weekly-view'
import { buildWorkItemDraftBody, readSavedDraftId, workItemDraftErrorKey } from '@/lib/conversation-studio/work-item-draft'
import { plainExcerpt } from '@/lib/conversation-studio/plain-text'
import { FIX_FIRST_COUNT, orderedScanChecks, rankScanFixes } from '@/lib/conversation-studio/citations'

type DraftSaveState = { status: 'idle' | 'saving' | 'saved' | 'error' | 'changed'; draftId?: string; error?: string }

function OpportunityDraftAction({ clientId, suggestion, locale }: { clientId: string; suggestion: StudioOpportunitySuggestion; locale: string }) {
  const t = useTranslations('conversationStudio')
  const [state, setState] = useState<DraftSaveState>({ status: 'idle' })
  const draftId = suggestion.savedDraftId ?? state.draftId ?? null
  const versionsHref = draftId ? `/${locale}/dashboard/${encodeURIComponent(clientId)}/actions/${encodeURIComponent(draftId)}?view=review` : null

  async function save() {
    if (state.status === 'saving') return
    setState({ status: 'saving' })
    try {
      const response = await fetch(`/api/clients/${encodeURIComponent(clientId)}/work-items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildWorkItemDraftBody(suggestion, locale)),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) {
        const error = workItemDraftErrorKey(response.status, (data as { error?: unknown } | null)?.error)
        setState({ status: error === 'workItemDraftEvidenceChanged' ? 'changed' : 'error', error })
        return
      }
      const id = readSavedDraftId(data, clientId)
      if (!id) {
        setState({ status: 'error', error: 'workItemDraftError' })
        return
      }
      setState({ status: 'saved', draftId: id })
    } catch {
      setState({ status: 'error', error: 'workItemDraftError' })
    }
  }

  if (versionsHref) return <div className="space-y-2">
    <p className="as-badge">{t(state.status === 'saved' ? 'workItemDraftSaved' : 'workItemDraftAlreadySaved')}</p>
    <Link href={versionsHref} prefetch={false} className="as-button inline-flex items-center gap-2 px-3">{t('openWorkItemDraft')}<ArrowUpRight className="size-4 shrink-0" aria-hidden="true" /></Link>
  </div>
  if (suggestion.saveAvailability !== 'available') return <p className="as-note">{t('workItemDraftLimited')}</p>
  if (state.status === 'changed') return <p role="alert">{t('workItemDraftEvidenceChanged')}</p>
  return <div className="space-y-2">
    <button type="button" className="as-button as-primary px-3" disabled={state.status === 'saving'} onClick={save}>{t(state.status === 'saving' ? 'savingWorkItemDraft' : 'saveWorkItemDraft')}</button>
    <p className="as-note">{t('workItemDraftReview')}</p>
    {state.status === 'error' && <p role="alert">{t(state.error ?? 'workItemDraftError')}</p>}
  </div>
}

function actionableSuggestion(reply: StudioReply) {
  if (reply.template !== 'opportunity' || reply.opportunities?.state !== 'ready') return undefined
  return reply.opportunities.suggestions.find(item => item.evidenceRefs.length > 0 && (item.savedDraftId ||
    (item.savedState === 'unsaved' && item.saveAvailability === 'available')))
}

export function StudioNextAction({ reply, clientId, onOpenEvidence }: {
  reply: StudioReply; clientId?: string; onOpenEvidence?: OpenStudioEvidence
}) {
  const t = useTranslations('conversationStudio.answerAction')
  const locale = useLocale()
  const suggestion = actionableSuggestion(reply)
  if (suggestion && clientId) return <div className="space-y-2">
    <p className="font-semibold">{suggestion.title}</p><p>{suggestion.action}</p>
    <OpportunityDraftAction key={suggestion.fingerprint} suggestion={suggestion} clientId={clientId} locale={locale} />
  </div>
  if (clientId && reply.scan?.id && reply.scan.evidence.checks.some(check => check.collection === 'complete') &&
      (reply.template === 'brief' || reply.template === 'report')) {
    const nav = buildDashboardNav({ lang: locale, clientId: encodeURIComponent(clientId), scanId: reply.scan.id, features: {} })
    const href = reply.template === 'report' ? nav.find(section => section.key === 'reports')?.href
      : nav.find(section => section.key === 'scan')?.items.find(item => item.key === 'results')?.href
    const link = href && <Link href={href} prefetch={false} className="as-button inline-flex items-center gap-2 px-3">
      {t(reply.template === 'report' ? 'report' : 'scan')}<ArrowUpRight className="size-4" aria-hidden="true" />
    </Link>
    if (reply.template === 'report') return link || null
    // A brief leads with the three fixes that weigh most in the score, so the
    // reader sees priority in plain words, then can turn one into a work item.
    const fixes = rankScanFixes(reply.scan, locale)
    const top = fixes.slice(0, FIX_FIRST_COUNT)
    if (!top.length) return link || null
    return <div className="as-fix-first space-y-2">
      <h3 className="font-semibold">{t('fixFirst')}</h3>
      <ol className="list-decimal space-y-1 pl-5">{top.map(fix => <li key={fix.key}>{fix.title} · <span className="as-muted">{t(fix.state === 'fail' ? 'fixFailing' : 'fixWarning')}</span></li>)}</ol>
      {fixes.length > top.length && <p className="as-muted as-small">{t('fixMore', { count: fixes.length - top.length })}</p>}
      <div className="as-result-actions">
        <Link href={`/${locale}/dashboard/${encodeURIComponent(clientId)}/opportunities`} prefetch={false} className="as-button as-primary inline-flex items-center gap-2 px-3">{t('workItem')}<ArrowUpRight className="size-4" aria-hidden="true" /></Link>
        {link}
      </div>
    </div>
  }
  const index = reply.observations.findIndex(record => record.excerpt?.trim())
  if (index < 0 || !onOpenEvidence) return null
  const record = reply.observations[index]
  return <button type="button" className="as-button px-3" aria-haspopup="dialog" onClick={event => onOpenEvidence(event.currentTarget, `source-${index}`)}>
    {t('observation', { platform: platformName(record.platform), question: record.question })}
  </button>
}

const DFS_RAN = new Set(['ok', 'empty'])
const CHECK_STATE_KEYS = { fail: 'checkFail', warn: 'checkWarn', pass: 'checkPass', unverified: 'checkUnverified' } as const

function WeeklyPulseFigures({ snapshot }: { snapshot: WeeklyPulse }) {
  const t = useTranslations('conversationStudio.pulseAnswer')
  const locale = useLocale()
  if (snapshot.status !== 'ready') {
    const message = snapshot.status === 'unavailable' ? t('unavailable') : snapshot.selectedWeek
      ? t('noCurrent', { week: studioDate(snapshot.selectedWeek, locale) }) : t('noReports')
    return <p className="as-conclusion-headline">{message}</p>
  }
  const { current, previous } = snapshot
  const change = pulseChange(current, previous)
  let headline = t('noPrevious')
  if (previous) {
    if (!areConsecutiveWeeks(current, previous)) headline = t('gap')
    else if (!change) headline = t('noRate')
    else if (change.delta === 0) headline = t('flat', { rate: weekPercent(current)! })
    else headline = t(change.delta > 0 ? 'up' : 'down', { points: Math.abs(change.delta) })
  }
  return <><p className="as-conclusion-headline">{headline}</p>
    {[current, ...(previous ? [previous] : [])].map(row => {
      const period = t(!snapshot.selectedWeek && row === current ? 'latestWeek' : 'weekLabel', { week: studioDate(row.week, locale) })
      const rate = weekPercent(row)
      const counts = { period, total: row.totalQueries, mentions: row.brandMentions }
      return <p key={row.week}>{row.totalQueries === 0 ? t('zeroAnswers', { period }) :
        rate === null ? t('withoutRate', counts) : t('withRate', { ...counts, rate })}</p>
    })}</>
}

function displayedCoverage(snapshot: WeeklyPulse | undefined) {
  if (snapshot?.status === 'ready' && (!snapshot.focus || snapshot.focus === 'changes') && snapshot.comparison?.status !== 'unavailable') {
    return snapshot.comparison?.coverage
  }
}

/** Older turns use only the observations that were retained with them. */
export function StudioPulseAnswer({ reply, clientId, readOnly = false }: {
  reply: StudioReply; clientId?: string; readOnly?: boolean; onOpenEvidence?: OpenStudioEvidence
}) {
  const t = useTranslations('conversationStudio.pulseAnswer')
  const locale = useLocale()
  const records = reply.observations
  const weeks = new Set(records.map(record => record.scanWeek))
  const week = records[0]?.scanWeek
  const snapshot = readWeeklyPulse(reply.weeklyPulse)
  const comparison = snapshot?.status === 'ready' ? snapshot.comparison : undefined
  const pair = comparison?.status === 'matched' ? comparison : null
  const focus = snapshot?.status === 'ready' ? snapshot.focus : undefined
  const directional = focus === 'gained' || focus === 'lost'
  const example = directional ? [pair, pair?.opposite].find(item => item && item.current.mentioned !== item.previous.mentioned && item.current.mentioned === (focus === 'gained')) : pair
  const savedFollowups = useTranslations('conversationStudio.savedFollowups')
  const reportWeek = snapshot?.status === 'ready' ? snapshot.current.week : snapshot ? snapshot.selectedWeek :
    weeks.size === 1 && isStudioWeekDate(week) ? week : null
  const base = `/${locale}/dashboard/${encodeURIComponent(clientId ?? '')}/assistant`
  const studioBase = `/${locale}/dashboard/${encodeURIComponent(clientId ?? '')}/studio`
  const movement = pair?.movement
  const coverage = displayedCoverage(snapshot)
  const actionExample = pair?.improvementTarget === 'opposite' ? pair.opposite : pair
  const improvement = !readOnly && clientId && pair?.improvement && actionExample && (!directional || actionExample === example) ? pair.improvement : undefined
  const classified = records.filter(item => item.result === 'success' && typeof item.brandMentioned === 'boolean')
  if (snapshot?.citedObservation) {
    const observation = snapshot.citedObservation
    const label = t('pairSource', { week: studioDate(observation.week, locale), platform: platformName(observation.platform) })
    return <div className="as-conclusion min-w-0 space-y-2 [overflow-wrap:anywhere]">
      <p className="as-conclusion-headline">{observation.question}</p>
      <blockquote>{plainExcerpt(observation.excerpt)}</blockquote>
      {clientId ? <Link href={observationsHref(locale, clientId, { week: observation.week, observation: observation.id })} prefetch={false} className="underline">{label}</Link> : <p>{label}</p>}
    </div>
  }
  return <div className="as-conclusion min-w-0 space-y-2 [overflow-wrap:anywhere]">
    {snapshot ? (snapshot.status !== 'ready' || !snapshot.focus || snapshot.focus === 'figures') && <WeeklyPulseFigures snapshot={snapshot} /> : <p className="as-conclusion-headline">{!records.length ? t('empty') : weeks.size === 1 && week
      ? t('oneWeek', { count: records.length, week: studioDate(week, locale) }) : t('unmatched')}</p>}
    {snapshot?.status !== 'ready' && classified.length > 0 && <p>{t('mentions', { mentioned: classified.filter(item => item.brandMentioned).length, classified: classified.length })}</p>}
    {snapshot?.status !== 'ready' && records.length > classified.length && <p>{t('unclassified', { count: records.length - classified.length })}</p>}
    {snapshot?.status === 'ready' && snapshot.focus === 'action' && <p className="as-conclusion-headline">{improvement && actionExample
      ? t(improvement === 'resume' ? 'nextResume' : 'nextStart', { question: actionExample.question, platform: platformName(actionExample.platform) })
      : t('nextReport', { week: studioDate(snapshot.current.week, locale) })}</p>}
    {movement && snapshot?.status === 'ready' && (!snapshot.focus || snapshot.focus === 'changes') && <p>{t(coverage ? 'matchedMovement' : 'movement', {
      total: movement.gained + movement.lost + movement.unchanged, ...movement,
    })}</p>}
    {coverage && <p>{t('comparisonCoverage', coverage)}</p>}
    {example && focus !== 'action' && focus !== 'figures' && <p>{t(example.current.mentioned ? example.previous.mentioned ? 'pairPresent' : 'pairGained' : example.previous.mentioned ? 'pairLost' : 'pairAbsent',
      { question: example.question, platform: platformName(example.platform) })}</p>}
    {directional && pair && !example && <p>{savedFollowups(focus === 'gained' ? 'noSavedGain' : 'noSavedLoss')}</p>}
    {snapshot?.status === 'ready' && snapshot.focus === 'changes' && pair && !movement && <p>{t('singleSavedExample')}</p>}
    {snapshot?.status === 'ready' && pair?.opposite && (snapshot.focus === 'changes' || (!snapshot.focus && improvement && pair.improvementTarget === 'opposite')) && <p>{t(pair.opposite.current.mentioned ? 'pairGained' : 'pairLost',
      { question: pair.opposite.question, platform: platformName(pair.opposite.platform) })}</p>}
    {snapshot?.status === 'ready' && snapshot.focus && !comparison && <p>{t(!snapshot.previous ? 'noPrevious' : !areConsecutiveWeeks(snapshot.current, snapshot.previous) ? 'gap' : 'pairNotSaved')}</p>}
    {comparison?.status === 'unmatched' && !coverage && <p>{t('pairMissing')}</p>}
    {comparison?.status === 'unavailable' && <p>{t('pairUnavailable')}</p>}
    {clientId && <div className="as-result-actions">
      {improvement && actionExample && <Link href={`${base}/improvements?observation=${actionExample.current.id}#start`} prefetch={false} className="as-button as-primary px-3">
        {pair?.opposite ? t(improvement === 'resume' ? 'resumeExampleImprovement' : 'startExampleImprovement', { question: actionExample.question, platform: platformName(actionExample.platform) })
          : t(improvement === 'resume' ? 'resumeImprovement' : 'startImprovement')}</Link>}
      <Link href={`${studioBase}/weekly${reportWeek ? `?week=${reportWeek}` : ''}`} prefetch={false}
        className={improvement ? 'underline' : 'as-button as-primary inline-flex items-center gap-2 px-3'}>{t('weekly')}<ArrowUpRight className="size-4" aria-hidden="true" /></Link>
    </div>}
  </div>
}

export function StudioPulseExcerpts({ reply, clientId, onOpenEvidence }: { reply: StudioReply; clientId?: string; onOpenEvidence?: OpenStudioEvidence }) {
  const t = useTranslations('conversationStudio.pulseAnswer')
  const locale = useLocale()
  const records = reply.observations
  const snapshot = readWeeklyPulse(reply.weeklyPulse)
  const pair = snapshot?.status === 'ready' && snapshot.comparison?.status === 'matched' ? snapshot.comparison : null
  if (pair) {
    const examples = pair.opposite ? [pair, pair.opposite] : [pair]
    const shown = new Set(examples.flatMap(example => [example.current.id, example.previous.id]))
    return <>
      {pair.movement && !displayedCoverage(snapshot) && <p className="as-muted as-small">{t('matchedScope')}</p>}
      {examples.map(example => <div key={example.current.id} className="space-y-2">
        {pair.opposite && <h3 className="font-semibold">{t(example.current.mentioned ? 'pairGained' : 'pairLost', { question: example.question, platform: platformName(example.platform) })}</h3>}
        <ul className="space-y-2">{[example.previous, example.current].map(source => {
          const title = t('pairSource', { week: studioDate(source.week, locale), platform: platformName(example.platform) })
          return <li key={source.id}>
            {clientId ? <Link href={observationsHref(locale, clientId, { week: source.week, observation: source.id })} prefetch={false} className="underline"
              aria-label={pair.opposite ? `${title} · ${example.question}` : undefined}>{title}</Link> : title}
            <blockquote>{plainExcerpt(source.excerpt)}</blockquote>
          </li>
        })}</ul>
      </div>)}
      {onOpenEvidence && records.some(record => !shown.has(record.id)) &&
        <button type="button" className="as-button px-3" aria-haspopup="dialog" onClick={event => onOpenEvidence(event.currentTarget, 'saved')}>{t('allSources', { count: records.length })}</button>}
    </>
  }
  const examples = records.flatMap((record, index) => {
    // Strip Markdown before clipping, so the 140 characters are words, not syntax.
    const excerpt = record.excerpt ? plainExcerpt(record.excerpt) : ''
    if (!excerpt) return []
    const characters = Array.from(excerpt)
    return [{ record, index, excerpt: characters.length > 140 ? `${characters.slice(0, 140).join('')}…` : excerpt }]
  }).slice(0, 2)
  return <>
    {examples.length > 0 && <ul className="space-y-1">{examples.map(({ record, index, excerpt }) => <li key={record.id}>
      {t('quote', { platform: platformName(record.platform), question: record.question, excerpt })}{' '}
      {onOpenEvidence && <button type="button" className="underline" aria-haspopup="dialog"
        aria-label={t('source', { number: index + 1, platform: platformName(record.platform) })}
        onClick={event => onOpenEvidence(event.currentTarget, `source-${index}`)}>[{index + 1}]</button>}
    </li>)}</ul>}
    {onOpenEvidence && records.length > examples.length && <button type="button" className="as-button px-3" aria-haspopup="dialog"
      onClick={event => onOpenEvidence(event.currentTarget, 'saved')}>{t('allSources', { count: records.length })}</button>}
  </>
}

export function StudioReplyView({ reply, clientId, prompt = '', pulseAnswerShown = false, nextActionShown = false, readOnly = false, number = 1, part, gsc, dfs, firecrawl, onBranchBrief, onOpenEvidence, liveAnswered = false }: { reply: StudioReply; part?: 'primary' | 'details'; liveAnswered?: boolean; clientId?: string; prompt?: string; pulseAnswerShown?: boolean; nextActionShown?: boolean; /** R3 A1 staff view: no draft saving and no links into the viewer's own dashboard. */ readOnly?: boolean; evidence: StudioEvidence; id: string; number?: number; liveEnabled?: boolean; gsc?: StudioGscRead; dfs?: StudioDfsRead; firecrawl?: StudioFirecrawlRead; onBranchBrief?: () => void; onOpenEvidence?: OpenStudioEvidence }) {
  const t = useTranslations('conversationStudio.evidence')
  const studio = useTranslations('conversationStudio')
  const lang = useLocale()
  const opportunityTask = reply.template === 'opportunity'
  const dfsRan = Boolean(dfs?.snapshot && DFS_RAN.has(dfs.snapshot.status))
  // Only a scrape that actually returned (ok/empty) claims a research step.
  const firecrawlRan = Boolean(firecrawl?.snapshot && DFS_RAN.has(firecrawl.snapshot.status) && firecrawl.snapshot.url)
  if (reply.template === 'pulse' || isWeeklyPulseQuestion(prompt)) {
    return <article aria-label={t('replyLabel')} className="as-saved-reply space-y-3">
      {!pulseAnswerShown && part !== 'details' && <StudioPulseAnswer reply={reply} clientId={clientId} readOnly={readOnly} />}
      {part !== 'primary' && onBranchBrief && <button type="button" className="as-button px-3" onClick={onBranchBrief}>{studio('branchBrief')}</button>}
    </article>
  }
  const conclusion = composeConclusion(reply)
  return <article aria-label={t('replyLabel')} className="as-saved-reply min-w-0 space-y-3 [overflow-wrap:anywhere]">
    {/* R2: conclusion first, counted from this reply's own saved records. */}
    {/* A plain block, not a named region: several answers on one page would repeat the landmark. */}
    {part !== 'details' && <><div className="as-conclusion space-y-2">
      <h3 className="as-result-kicker">{studio('conclusion.title')}</h3>
      <p className="as-conclusion-headline">{opportunityTask && reply.opportunities?.state !== 'ready'
        ? studio(`templates.opportunity.${reply.opportunities?.state ?? 'pending'}`) : studio(`conclusion.${conclusion.headline.key}`, conclusion.headline.values)}</p>
      {conclusion.findings.length > 0 && <ol className="list-decimal space-y-1 pl-5">{conclusion.findings.map(line => <li key={line.key}>{studio(`conclusion.${line.key}`, line.values)}</li>)}</ol>}
    </div>
    {!nextActionShown && <StudioNextAction reply={reply} clientId={readOnly ? undefined : clientId} onOpenEvidence={onOpenEvidence} />}</>}
    {part !== 'primary' && <>
    {Boolean(reply.researchSteps.length || gsc?.snapshot?.window || dfsRan || firecrawlRan) && <section className="as-research">
      <h3>{t('stepsTitle')}</h3>
      <ol className="list-decimal space-y-2 pb-3 pl-5">{reply.researchSteps.map(step => <li key={step.kind}>{step.kind === 'loadWeek' ? t('stepLoad', { week: step.week, count: step.count }) : step.kind === 'loadOpportunities' ? studio('templates.opportunity.stepLoad', { count: step.count }) : t(step.kind === 'selectRecords' ? 'stepSelect' : 'stepCompose')}</li>)}{gsc?.snapshot?.window && <li>{studio('gsc.researchStep', gsc.snapshot.window)}</li>}{dfsRan && dfs?.snapshot && <li>{studio('dfs.researchStep', { keyword: dfs.snapshot.keyword ?? '' })}</li>}{firecrawlRan && firecrawl?.snapshot?.url && <li>{studio('firecrawl.researchStep', { url: firecrawl.snapshot.url })}</li>}</ol>
    </section>}
    <section className="as-result space-y-3">
    <p className="as-result-kicker">{t('savedSummary')}</p>
    {/* Under an AI reply, the saved-records verdict would contradict the answer above it: say what these records are instead. */}
    <h3>{opportunityTask ? studio('templates.opportunity.label') : liveAnswered ? t('savedForLive') : t(reply.status === 'evidenced' ? 'savedSummary' : 'insufficient')}</h3>
    <p className="as-note">{opportunityTask ? studio('templates.opportunity.limit') : liveAnswered ? t('savedForLiveNote') : t(reply.template === 'competitors' ? 'comparisonLimit' : reply.template ? 'summaryScope' : 'questionLimit')}</p>
    <div className="flex flex-wrap gap-2"><span className="as-badge as-badge-amber">{studio('honesty.searchDemandPending')}</span></div>
    {opportunityTask && reply.opportunities && <>
      {reply.opportunities.partial && reply.opportunities.suggestions.length > 0 && <p className="as-badge as-badge-amber">{studio('templates.opportunity.partial')}</p>}
      {reply.opportunities.state === 'ready' ? <ul className="space-y-3">{reply.opportunities.suggestions.map(suggestion => <li key={suggestion.key} className="as-result space-y-2">
        <h4>{suggestion.title}</h4>
        <p className="whitespace-pre-wrap">{suggestion.action}</p>
        <p className="as-muted as-small">{t('sourcesTitle')}</p>
        <ul className="flex flex-wrap gap-2">{suggestion.evidenceRefs.map(ref => <li key={`${ref.kind}-${ref.id}-${ref.checkKey ?? ''}`} className="as-badge [overflow-wrap:anywhere]">
          {t(ref.kind === 'pulse-metric' ? 'coverage.pulse' : 'coverage.scan')}
        </li>)}</ul>
        {/* Record ids are the audit trail, not reading material: kept, but behind a disclosure. */}
        <details className="as-muted as-small"><summary>{t('technicalDetails')}</summary>
          <ul>{suggestion.evidenceRefs.map(ref => <li key={`${ref.kind}-${ref.id}-${ref.checkKey ?? ''}`} className="[overflow-wrap:anywhere]"><code>{ref.id}{ref.checkKey ? ` · ${ref.checkKey}` : ''}</code></li>)}</ul>
        </details>
        {suggestion.recordedAt && <p className="as-muted as-small">{t('recordedAt')}: <time dateTime={suggestion.recordedAt}>{studioDate(suggestion.recordedAt, lang, true)}</time></p>}
        {clientId && !readOnly && suggestion !== actionableSuggestion(reply) && <OpportunityDraftAction clientId={clientId} suggestion={suggestion} locale={lang} />}
      </li>)}</ul> : <p className="as-note">{studio(`templates.opportunity.${reply.opportunities.state}`)}</p>}
    </>}
    {reply.template === 'report' && <p className="as-badge">{t('reportDraft')}</p>}
    <div className="as-result-actions">{!opportunityTask && <button type="button" className="as-button px-3" onClick={event => onOpenEvidence?.(event.currentTarget)} aria-haspopup="dialog">{t('open')}</button>}{onBranchBrief && <button type="button" className="as-button as-primary px-3" onClick={onBranchBrief}>{studio('branchBrief')}</button>}</div>
    {opportunityTask && reply.opportunities?.state === 'ready' && clientId && !readOnly && <Link href={`/${lang}/dashboard/${encodeURIComponent(clientId)}/opportunities`}
      prefetch={false} className="as-button inline-flex items-center gap-2 px-3">{studio('destinations.opportunities')}<ArrowUpRight className="size-4" aria-hidden="true" /></Link>}
    </section>
    {reply.observations.length > 0 && <>
      <p className="as-muted as-small">{t('selected', { count: reply.observations.length })}</p>
      <ul className="space-y-3">{reply.observations.map((item, index) => <li key={item.id} className="as-result space-y-2">
        <p className="as-result-kicker">{t('savedObservation')}</p>
        <h3>{item.question}</h3>
        <div className="flex flex-wrap gap-2"><span className="as-badge">{platformName(item.platform)} · {studioDate(item.scanWeek, lang)}</span><span className={item.result === 'success' ? 'as-badge as-badge-blue' : 'as-badge as-badge-amber'}>{t(item.result === 'success' ? 'classified' : 'incomplete')}</span></div>
        <p>{t('brandMention')}: {t(item.brandMentioned === true ? 'mentionYes' : item.brandMentioned === false ? 'mentionNo' : 'unknown')}</p>
        {item.excerpt ? <><p className="as-note">{t('historicalQuote')}</p><blockquote className="whitespace-pre-wrap border-l-2 pl-3">{plainExcerpt(item.excerpt)}</blockquote></> : <p className="as-note">{t('answerMissing')}</p>}
        <button type="button" className="as-button px-3" onClick={event => onOpenEvidence?.(event.currentTarget, `source-${index}`)} aria-haspopup="dialog">{t('open')} [{index + 1}]</button>
      </li>)}</ul>
    </>}
    {reply.scan && <ScanEvidencePanel evidence={reply.scan.evidence} ariaLabel={t('scanReplyLabel', { number })} />}
    {reply.scan && <button type="button" className="as-button px-3" onClick={event => onOpenEvidence?.(event.currentTarget, 'scan')} aria-haspopup="dialog">{t('open')}</button>}
    </>}
  </article>
}

/** Coverage and provenance now live exclusively inside the selected-turn inspector. */
export function StudioSavedEvidence({ reply, evidence, id, liveEnabled = false }: { reply: StudioReply; evidence: StudioEvidence; id: string; liveEnabled?: boolean }) {
  const t = useTranslations('conversationStudio.evidence')
  const live = useTranslations('conversationStudio.live')
  const lang = useLocale()
  const action = useTranslations('conversationStudio.answerAction')
  const scanChecks = orderedScanChecks(reply.scan, lang)
  const date = (value: string | null) => value ? <time dateTime={value}>{studioDate(value, lang, true)}</time> : t('unknown')
  return <div className="space-y-3">
    <section id={`${id}-saved`} tabIndex={-1} className="space-y-3">
      <h3>{t('coverageTitle')}</h3>
      <p className="my-3">{t('boundedScope')}</p>
      {evidence.truncated && <p>{t('truncated')}</p>}
      <dl className="grid grid-cols-2 gap-2">{(['pulse', 'citations', 'scan', 'live'] as const).map(key => <div key={key} className="contents">
        <dt>{t(`coverage.${key}`)}</dt><dd><span className={reply.coverage[key] === 'present' ? 'as-badge as-badge-blue' : reply.coverage[key] === 'missing' ? 'as-badge as-badge-amber' : 'as-badge'}>{t(`status.${reply.coverage[key]}`)}</span></dd>
      </div>)}</dl>
      <p className="as-note mt-3">{t('coverageMeaning')}</p>
      <section className="mt-2">
        <h3>{t('sourcesTitle')}</h3>
        {reply.observations.length === 0 && !reply.scan && <p>{t('noSources')}</p>}
        <ul className="space-y-4">{reply.observations.map((item, index) => <li id={`${id}-source-${index}`} tabIndex={-1} key={item.id} className="as-divider space-y-1 pt-3">
          <p>[{index + 1}] {platformName(item.platform)} · {studioDate(item.scanWeek, lang)}</p><p>{item.question}</p>
          {item.excerpt && <blockquote className="whitespace-pre-wrap border-l-2 pl-3">{plainExcerpt(item.excerpt)}</blockquote>}
          <details className="as-muted as-small"><summary>{t('technicalDetails')}</summary><p className="[overflow-wrap:anywhere]">{t('observationId')}: {item.id}</p></details>
          <p>{t('recordedAt')}: {date(item.recordedAt)} · {t('collectedAt')}: {date(item.collectedAt)}</p>
          <p>{t('model')}: {item.model ?? t('unknown')} · {t('market')}: {item.market ?? t('unknown')}</p>
          <p>{t('search')}: {t(item.searchEvidence?.execution === 'confirmed' ? 'searchConfirmed' : 'searchUnknown')}</p>
          {item.links.length ? <ul className="space-y-1">{item.links.map(link => <li key={link.url}>
            {t(link.kind === 'provider-citation' ? 'providerCitation' : 'textLink')}: <a href={link.url} target="_blank" rel="noopener noreferrer" className="underline">{link.title || link.url}</a><span className="as-small as-muted block">{link.url}</span>
          </li>)}</ul> : <p>{t('citationsMissing')}</p>}
        </li>)}</ul>
        {reply.scan && <div id={`${id}-scan`} tabIndex={-1} className="mt-3 space-y-2"><p>{scanChecks.length ? '' : `[${reply.observations.length + 1}] `}{t('latestScan')} · {t('recordedAt')}: {date(reply.scan.recordedAt)}</p>
          {/* Each check is its own numbered source, so a reply's [n] opens the exact check. */}
          {scanChecks.length > 0 && <ul className="space-y-1">{scanChecks.map((check, index) => <li key={check.key} id={`${id}-check-${check.key}`} tabIndex={-1} className="as-divider pt-1">
            [{reply.observations.length + index + 1}] {check.title} · <span className={check.state === 'fail' ? 'as-badge as-badge-amber' : 'as-badge'}>{action(CHECK_STATE_KEYS[check.state])}</span>
          </li>)}</ul>}
          <details className="as-muted as-small"><summary>{t('technicalDetails')}</summary><p className="[overflow-wrap:anywhere]">{t('scanId')}: {reply.scan.id}</p></details></div>}
      </section>
      <p className="as-note my-3">{liveEnabled ? live('savedScope') : t('liveLimit')}</p>
    </section>
  </div>
}
