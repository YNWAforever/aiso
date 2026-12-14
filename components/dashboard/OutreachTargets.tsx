'use client'

import { Fragment, useCallback, useEffect, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'

import { PitchBriefForm } from '@/components/dashboard/PitchBriefForm'
import { PitchDraftPanel, type PatchResult, type PitchAction, type PitchEdit, type RowError } from '@/components/dashboard/PitchDraftPanel'
import { EmptyState } from '@/components/ui/empty-state'
// Type-only: erased at build, so no server module reaches the browser bundle.
import type { PitchDraft } from '@/lib/outreach/pitch-store'
import type { OutreachTarget, OutreachTargetGroup } from '@/lib/outreach/targets'
import { runTopN, type DraftReply, type TopNResult } from '@/lib/outreach/top-n-runner'
import { OUTREACH_PITCH_CONCURRENCY, OUTREACH_PITCH_DRAFTS_PER_BRAND_PER_WEEK, OUTREACH_PITCH_TOP_N } from '@/lib/pulse/limits'
import { platformLabel } from '@/lib/view-models/monitor-signals'

export type OutreachTargetRow = OutreachTarget & { draft?: PitchDraft | null; dismissed?: boolean }
export type PitchSummary = { briefVersion: number | null; attemptsLeft: number | null; topN: number }

export type OutreachTargetsPayload = {
  targets: OutreachTargetRow[]
  state: 'ready' | 'no_questions' | 'no_runs' | 'nothing_cited'
  weeks: string[]
  activeQuestions: number
  total: number
  page: number
  pageSize: number
  /** Absent from a server that predates pitch drafts: read as "no brief yet". */
  pitch?: PitchSummary
}

/** The pitch controls the view renders; the stateful parent owns every request. */
export type PitchView = {
  showDismissed: boolean
  onToggleDismissed: () => void
  inFlight: ReadonlySet<string>
  rowErrors: Readonly<Record<string, RowError>>
  onDraft: (url: string) => void
  onPatch: (url: string, change: PitchEdit | { action: PitchAction }) => Promise<PatchResult>
  /** Dismissal belongs to the target: it works with or without a draft. True when the write happened. */
  onSetDismissed: (url: string, dismissed: boolean) => Promise<boolean>
  onTopN: () => void
  run: { done: number; total: number } | null
  runResult: TopNResult | null
  limitResetsAt: string | null
}

const NO_PITCH: PitchSummary = { briefVersion: null, attemptsLeft: null, topN: OUTREACH_PITCH_TOP_N }

/** "Draft the top N": the first N targets in response (rank) order with no draft and not dismissed. */
export function pickTopN(targets: readonly OutreachTargetRow[], n: number): string[] {
  // Pitched is a state of a draft, so "no draft" also excludes pitched rows.
  return targets
    .filter(row => !row.draft && !row.dismissed)
    .slice(0, n)
    .map(row => row.url)
}

/** Fixed display order; the server ranks inside each group. */
const GROUPS: readonly OutreachTargetGroup[] = ['gap', 'neither', 'unread', 'listed']
const LINK = 'inline-flex min-h-11 items-center rounded-lg border border-border px-4 text-sm font-semibold text-primary-accessible underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
const PAGE_TYPE_LABELLED = new Set(['listicle', 'review', 'comparison', 'guide', 'news', 'directory', 'other'])

type Translate = ReturnType<typeof useTranslations>

/** Brand status as a tone plus words; colour never carries it alone. */
function brandStatus(row: OutreachTarget, t: Translate): { label: string; reason?: string; tone: string } {
  if (row.outcome === 'unchecked') return { label: t('status_unchecked'), tone: 'border-border bg-neutral-3 text-foreground' }
  if (row.outcome === 'disallowed') return { label: t('status_disallowed'), tone: 'border-tone-warning/40 bg-tone-warning-soft text-tone-warning-fg' }
  if (row.outcome !== 'read' || row.brandNamed === null) {
    return { label: t('status_unread'), reason: t(`reason_${row.outcome}`), tone: 'border-tone-warning/40 bg-tone-warning-soft text-tone-warning-fg' }
  }
  return row.brandNamed
    ? { label: t('status_listed'), tone: 'border-tone-success/40 bg-tone-success-soft text-tone-success-fg' }
    : { label: t('status_missing'), tone: 'border-tone-danger/40 bg-tone-danger-soft text-tone-danger-fg' }
}

function TargetRow({ row, t, withPitch }: { row: OutreachTarget; t: Translate; withPitch: boolean }) {
  const status = brandStatus(row, t)
  const read = row.outcome === 'read'
  return (
    <tr className={withPitch ? 'align-top' : 'border-b align-top last:border-0'}>
      <th scope="row" className="py-3 pr-4 text-left font-normal">
        {/* Third-party page the AI cited: never followed with our referrer or ranking. */}
        <a href={row.url} target="_blank" rel="noopener noreferrer" className="break-all font-medium text-primary-accessible underline">
          {row.title ?? row.url}<span className="sr-only"> {t('opens_new_tab')}</span>
        </a>
        <span className="block break-all text-xs text-muted-foreground">
          {row.domain}{row.pageType && PAGE_TYPE_LABELLED.has(row.pageType) ? ` · ${t(`page_type_${row.pageType}`)}` : ''}
        </span>
        {read && row.excerpt && <span className="mt-1 block text-xs text-muted-foreground">{row.excerpt}</span>}
      </th>
      <td className="py-3 pr-4">
        <details>
          <summary className="min-h-11 cursor-pointer py-2 tabular-nums">
            {row.activeQuestions > 0
              ? t('cited_by', { count: row.questions.length, total: row.activeQuestions })
              : t('cited_by_count', { count: row.questions.length })}
          </summary>
          <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
            {row.questions.map(q => <li key={q.id}>{q.question}</li>)}
          </ul>
          <p className="mt-1 text-xs text-muted-foreground">{row.platforms.map(platformLabel).join(', ')}</p>
        </details>
      </td>
      <td className="py-3 pr-4">
        {row.competitorsNamed.length > 0 ? row.competitorsNamed.join(', ') : <span className="text-muted-foreground">{read ? t('competitors_none') : t('competitors_unknown')}</span>}
      </td>
      <td className="py-3">
        <span className={`inline-block rounded-full border px-3 py-1 text-xs font-semibold ${status.tone}`}>{status.label}</span>
        {status.reason && <span className="mt-1 block text-xs text-muted-foreground">{status.reason}</span>}
      </td>
    </tr>
  )
}

/** "Draft the top N", the attempts left, progress and the dismissed toggle. */
function PitchToolbar({ data, pitch, summary }: { data: OutreachTargetsPayload; pitch: PitchView; summary: PitchSummary }) {
  const t = useTranslations('citations.outreach.pitch')
  const format = useFormatter()
  const dismissed = data.targets.filter(row => row.dismissed).length
  const candidates = pickTopN(data.targets, summary.topN).filter(url => !pitch.inFlight.has(url))
  const hasBrief = summary.briefVersion !== null
  const { run, runResult, limitResetsAt } = pitch
  // Before a brief nothing here can act; the rows say what to do instead.
  if (!hasBrief && dismissed === 0) return null
  return (
    <div className="space-y-2 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-3">
        {hasBrief && (
          <button type="button" onClick={pitch.onTopN} disabled={run !== null || candidates.length === 0 || summary.attemptsLeft === 0}
            className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            {t('top_n', { count: summary.topN })}
          </button>
        )}
        {limitResetsAt
          ? <span className="rounded-full border border-tone-warning/40 bg-tone-warning-soft px-3 py-1 text-xs font-semibold text-tone-warning-fg">{t('limit_reached', { date: format.dateTime(new Date(limitResetsAt), { dateStyle: 'medium' }) })}</span>
          : summary.attemptsLeft !== null && <span className="text-sm text-muted-foreground">{t('attempts_left', { left: summary.attemptsLeft, total: OUTREACH_PITCH_DRAFTS_PER_BRAND_PER_WEEK })}</span>}
        {dismissed > 0 && (
          <button type="button" onClick={pitch.onToggleDismissed} aria-pressed={pitch.showDismissed}
            className="min-h-11 rounded-lg border border-border bg-background px-4 text-sm font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            {t('show_dismissed', { count: dismissed })}
          </button>
        )}
      </div>
      <p aria-live="polite" className="text-sm text-muted-foreground">
        {run
          ? t('progress', { done: run.done, total: run.total })
          : runResult
            ? [
                t('run_done', { drafted: runResult.drafted.length, total: runResult.drafted.length + runResult.failed.length }),
                runResult.failed.length > 0 ? t('run_failed', { count: runResult.failed.length }) : '',
              ].filter(Boolean).join(' ')
            : ''}
      </p>
    </div>
  )
}

/** The ranked list or its empty state. Pure: the data is already loaded. */
export function OutreachTargetsView({ data, clientId, lang, onMore, loadingMore = false, pitch }: {
  data: OutreachTargetsPayload; clientId: string; lang: string; onMore: () => void; loadingMore?: boolean
  /** Pitch controls; omitted, the list renders without a pitch area. */
  pitch?: PitchView
}) {
  const t = useTranslations('citations.outreach')
  const bankHref = `/${lang}/dashboard/${encodeURIComponent(clientId)}/prompts#buying-questions`

  // Earned targets show whatever the state says; empty states only when there are none.
  if (data.targets.length === 0) {
    const key = data.state === 'no_runs' ? 'no_runs' : data.state === 'nothing_cited' ? 'nothing_cited' : 'no_questions'
    return (
      <EmptyState
        illustration="monitor"
        title={t(`empty_${key}_title`)}
        description={t(`empty_${key}_body`)}
        action={<a href={bankHref} className={LINK}>{t(`empty_${key}_cta`)}</a>}
      />
    )
  }

  const summary = data.pitch ?? NO_PITCH
  const visible = pitch && !pitch.showDismissed ? data.targets.filter(row => !row.dismissed) : data.targets
  const shown = data.targets.length
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        {data.total > shown ? t('shown', { shown, total: data.total }) : t('total_only', { total: Math.max(data.total, shown) })}
      </p>
      {pitch && <PitchToolbar data={data} pitch={pitch} summary={summary} />}
      {GROUPS.map(group => {
        const rows = visible.filter(row => row.group === group)
        if (rows.length === 0) return null
        const titleId = `outreach-group-${group}`
        return (
          <section key={group} aria-labelledby={titleId} className="space-y-2">
            <h3 id={titleId} className="text-base font-bold">{t(`group_${group}`)} <span className="font-normal text-muted-foreground">({rows.length})</span></h3>
            <p className="text-sm text-muted-foreground">{t(`group_${group}_note`)}</p>
            <div className="relative overflow-x-auto" tabIndex={0} aria-label={t(`group_${group}`)}>
              <table className="w-full min-w-[40rem] text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th scope="col" className="py-2 pr-4 font-medium">{t('col_page')}</th>
                    <th scope="col" className="py-2 pr-4 font-medium">{t('col_cited_by')}</th>
                    <th scope="col" className="py-2 pr-4 font-medium">{t('col_competitors')}</th>
                    <th scope="col" className="py-2 font-medium">{t('col_brand')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(row => (
                    <Fragment key={row.url}>
                      <TargetRow row={row} t={t} withPitch={Boolean(pitch)} />
                      {pitch && (
                        <tr className="border-b last:border-0">
                          <td colSpan={4} className="pb-4">
                            <PitchDraftPanel
                              name={row.title ?? row.domain}
                              draft={row.draft ?? null}
                              dismissed={row.dismissed ?? false}
                              hasBrief={summary.briefVersion !== null}
                              currentBriefVersion={summary.briefVersion}
                              busy={pitch.inFlight.has(row.url)}
                              error={pitch.rowErrors[row.url] ?? null}
                              onDraft={() => pitch.onDraft(row.url)}
                              onPatch={change => pitch.onPatch(row.url, change)}
                              onSetDismissed={next => pitch.onSetDismissed(row.url, next)}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )
      })}
      {data.total > shown && (
        <button type="button" onClick={onMore} disabled={loadingMore} className="min-h-11 rounded-lg border border-border px-4 text-sm font-semibold disabled:opacity-60">
          {t('show_more')}
        </button>
      )}
    </div>
  )
}

type Load =
  | { status: 'loading' }
  | { status: 'error' | 'unavailable' }
  | { status: 'ready'; data: OutreachTargetsPayload }

const ROW_ERROR: Record<number, RowError> = { 404: 'not_target', 409: 'brief_required', 429: 'limit', 502: 'failed' }

/**
 * The Outreach targets tab: pages AI cited for this brand's buying questions,
 * ranked, each with its pitch area. Fetches only when entitled; the routes
 * re-check the plan and flag.
 */
export function OutreachTargets({ clientId, lang, entitled }: { clientId: string; lang: string; entitled: boolean }) {
  const t = useTranslations('citations.outreach')
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [loadingMore, setLoadingMore] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [showDismissed, setShowDismissed] = useState(false)
  const [inFlight, setInFlight] = useState<ReadonlySet<string>>(new Set())
  const [rowErrors, setRowErrors] = useState<Record<string, RowError>>({})
  const [run, setRun] = useState<{ done: number; total: number } | null>(null)
  const [runResult, setRunResult] = useState<TopNResult | null>(null)
  const [limitResetsAt, setLimitResetsAt] = useState<string | null>(null)
  const base = `/api/dashboard/clients/${encodeURIComponent(clientId)}/citations/outreach-targets`
  /** A refresh that shows attempts left means the "limit reached" banner is stale (reset, or a new week). */
  const clearLimitIfSlotsLeft = (pitch: PitchSummary | undefined) => {
    if (pitch && pitch.attemptsLeft !== null && pitch.attemptsLeft > 0) setLimitResetsAt(null)
  }

  const fetchPage = useCallback(async (page: number, signal?: AbortSignal): Promise<OutreachTargetsPayload | 'unavailable'> => {
    const res = await fetch(`${base}?page=${page}`, { cache: 'no-store', signal })
    if (res.status === 403) return 'unavailable'
    if (!res.ok) throw new Error('outreach-targets')
    return await res.json() as OutreachTargetsPayload
  }, [base])

  useEffect(() => {
    if (!entitled) return
    const controller = new AbortController()
    fetchPage(1, controller.signal)
      .then(result => {
        if (result !== 'unavailable') clearLimitIfSlotsLeft(result.pitch)
        setLoad(result === 'unavailable' ? { status: 'unavailable' } : { status: 'ready', data: result })
      })
      .catch(() => { if (!controller.signal.aborted) setLoad({ status: 'error' }) })
    return () => controller.abort()
  }, [entitled, fetchPage, attempt])

  const more = async () => {
    if (load.status !== 'ready') return
    setLoadingMore(true)
    try {
      const next = await fetchPage(load.data.page + 1)
      if (next === 'unavailable') { setLoad({ status: 'unavailable' }); return }
      const seen = new Set(load.data.targets.map(row => row.url))
      setLoad({ status: 'ready', data: { ...next, targets: [...load.data.targets, ...next.targets.filter(row => !seen.has(row.url))] } })
    } catch { setLoad({ status: 'error' }) } finally { setLoadingMore(false) }
  }

  const updateData = (change: (data: OutreachTargetsPayload) => OutreachTargetsPayload) =>
    setLoad(current => (current.status === 'ready' ? { status: 'ready', data: change(current.data) } : current))
  const setDraft = (url: string, draft: PitchDraft) =>
    updateData(data => ({ ...data, targets: data.targets.map(row => (row.url === url ? { ...row, draft } : row)) }))
  const setPitch = (pitch: Partial<PitchSummary>) =>
    updateData(data => ({ ...data, pitch: { ...(data.pitch ?? NO_PITCH), ...pitch } }))

  /**
   * The attempts figure comes from a fresh read of the list, not the POST: the
   * POST answers 0 when it could not count. Only the pitch summary is taken, so
   * loaded pages and unsaved edits stay as they are.
   */
  const refreshPitch = async () => {
    try {
      const fresh = await fetchPage(1)
      if (fresh !== 'unavailable' && fresh.pitch) { clearLimitIfSlotsLeft(fresh.pitch); setPitch(fresh.pitch) }
    } catch { /* the figure is a hint; keep the last one */ }
  }

  const postDraft = async (url: string): Promise<DraftReply> => {
    setInFlight(current => new Set(current).add(url))
    setRowErrors(({ [url]: _cleared, ...rest }) => rest)
    let reply: DraftReply = { status: 0, body: null }
    try {
      const res = await fetch(`${base}/draft`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }) })
      reply = { status: res.status, body: await res.json().catch(() => null) }
    } catch { /* network failure: status 0 */ }
    const body = (reply.body ?? {}) as { draft?: PitchDraft; resetsAt?: string }
    if (reply.status === 200 && body.draft) setDraft(url, body.draft)
    else {
      if (reply.status === 429 && body.resetsAt) setLimitResetsAt(body.resetsAt)
      setRowErrors(current => ({ ...current, [url]: ROW_ERROR[reply.status] ?? 'unavailable' }))
    }
    setInFlight(current => { const next = new Set(current); next.delete(url); return next })
    return reply
  }

  const draftOne = async (url: string) => {
    setRunResult(null)
    await postDraft(url)
    await refreshPitch()
  }

  const topN = async () => {
    if (load.status !== 'ready' || run) return
    const summary = load.data.pitch ?? NO_PITCH
    const urls = pickTopN(load.data.targets, summary.topN).filter(url => !inFlight.has(url))
    if (urls.length === 0) return
    setRunResult(null)
    const result = await runTopN(urls, postDraft, { concurrency: OUTREACH_PITCH_CONCURRENCY, onProgress: (done, total) => setRun({ done, total }) })
    setRun(null)
    setRunResult(result)
    await refreshPitch()
  }

  const patch = async (url: string, change: PitchEdit | { action: PitchAction }): Promise<PatchResult> => {
    try {
      const res = await fetch(`${base}/draft`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url, ...change }) })
      const body = await res.json().catch(() => ({})) as { draft?: PitchDraft; field?: string }
      if (res.ok && body.draft) { setDraft(url, body.draft); return { ok: true } }
      if (res.status === 400 && (body.field === 'subject' || body.field === 'body' || body.field === 'contactEmail')) return { ok: false, field: body.field }
      return { ok: false }
    } catch { return { ok: false } }
  }

  const setDismissed = async (url: string, dismissed: boolean): Promise<boolean> => {
    try {
      const res = await fetch(`${base}/draft`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url, action: dismissed ? 'dismiss' : 'restore' }) })
      const body = await res.json().catch(() => ({})) as { dismissed?: unknown }
      if (!res.ok || typeof body.dismissed !== 'boolean') return false
      const next = body.dismissed
      updateData(data => ({ ...data, targets: data.targets.map(row => (row.url === url ? { ...row, dismissed: next } : row)) }))
      return true
    } catch { return false }
  }

  if (!entitled) {
    // Basic: the brief form shows what the feature asks for, inert, and nothing is fetched.
    return (
      <div className="space-y-4">
        <EmptyState
          illustration="monitor"
          title={t('upgrade_title')}
          description={t('upgrade_body')}
          action={<a href={`/${lang}/pricing`} className={LINK}>{t('upgrade_cta')}</a>}
        />
        <PitchBriefForm clientId={clientId} briefVersion={null} disabled onSaved={() => {}} />
      </div>
    )
  }

  const pitchView: PitchView = {
    showDismissed, onToggleDismissed: () => setShowDismissed(v => !v), inFlight, rowErrors,
    onDraft: url => void draftOne(url), onPatch: patch, onSetDismissed: setDismissed, onTopN: () => void topN(), run, runResult, limitResetsAt,
  }
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-bold">{t('title')}</h2>
      <p className="text-sm text-muted-foreground">{t('intro')}</p>
      {load.status === 'loading' && <p role="status" className="text-sm text-muted-foreground">{t('loading')}</p>}
      {load.status === 'unavailable' && <p role="alert" className="text-sm">{t('unavailable')}</p>}
      {load.status === 'error' && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-tone-danger/40 bg-tone-danger-soft p-4 text-sm text-tone-danger-fg">
          <span>{t('error')}</span>
          <button type="button" onClick={() => { setLoad({ status: 'loading' }); setAttempt(n => n + 1) }} className="min-h-11 rounded-lg border border-border bg-background px-4 font-semibold text-foreground">{t('retry')}</button>
        </div>
      )}
      {load.status === 'ready' && (
        <>
          <PitchBriefForm
            clientId={clientId}
            briefVersion={load.data.pitch?.briefVersion ?? null}
            onSaved={brief => setPitch({ briefVersion: brief.version })}
          />
          <OutreachTargetsView data={load.data} clientId={clientId} lang={lang} onMore={more} loadingMore={loadingMore} pitch={pitchView} />
        </>
      )}
    </div>
  )
}
