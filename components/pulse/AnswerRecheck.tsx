'use client'

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import type { VersionDetail } from '@/lib/change-sets/types'
import {
  decodeAnswerRecheckView,
  recheckConfirmationSignature,
  type AnswerRecheckView,
  type RecheckSubjectView,
} from '@/lib/pulse/recheck/contract'
import { handoffTimestamp } from '@/lib/site-edit/handoff-read-view'

const RESPONSE_ERRORS = {
  ANSWER_RECHECK_UNAUTHENTICATED: 'errors.unauthenticated',
  ANSWER_RECHECK_DENIED: 'errors.denied',
  ANSWER_RECHECK_NOT_FOUND: 'errors.not_found',
  ANSWER_RECHECK_NOT_OPEN: 'errors.not_open',
  ANSWER_RECHECK_CONFLICT: 'errors.conflict',
  ANSWER_RECHECK_QUOTA_EXCEEDED: 'errors.quota_exceeded',
  ANSWER_RECHECK_INVALID_INPUT: 'errors.invalid',
  ANSWER_RECHECK_UNAVAILABLE: 'errors.unavailable',
} as const

type RecheckErrorKey = (typeof RESPONSE_ERRORS)[keyof typeof RESPONSE_ERRORS] | 'unavailable'

const ERROR_KEYS = new Set<string>(Object.values(RESPONSE_ERRORS))

function responseErrorKey(value: unknown, fallback: RecheckErrorKey = 'errors.unavailable'): RecheckErrorKey {
  return typeof value === 'string' && Object.hasOwn(RESPONSE_ERRORS, value)
    ? RESPONSE_ERRORS[value as keyof typeof RESPONSE_ERRORS]
    : fallback
}

function statusErrorKey(status: number): RecheckErrorKey {
  switch (status) {
    case 400:
      return 'errors.invalid'
    case 401:
      return 'errors.unauthenticated'
    case 403:
      return 'errors.denied'
    case 404:
      return 'errors.not_found'
    case 409:
      return 'errors.conflict'
    case 429:
      return 'errors.quota_exceeded'
    default:
      return 'errors.unavailable'
  }
}

function responseBodyCode(body: unknown): unknown {
  return body !== null && typeof body === 'object' && !Array.isArray(body) && 'error' in body
    ? (body as { error?: unknown }).error
    : null
}

function responseView(body: unknown): unknown {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return null
  const record = body as Record<string, unknown>
  if (Object.keys(record).length !== 1 || !Object.hasOwn(record, 'answerRecheck')) return null
  return record.answerRecheck
}

function panelErrorKey(error: string): string {
  if (error === 'unavailable') return 'unavailable'
  if (Object.hasOwn(RESPONSE_ERRORS, error)) {
    return RESPONSE_ERRORS[error as keyof typeof RESPONSE_ERRORS]
  }
  if (ERROR_KEYS.has(error)) return error
  return 'errors.unavailable'
}

type AnswerRecheckSnapshot = {
  view: AnswerRecheckView | null
  loading: boolean
  busy: boolean
  error: string | null
  fresh: boolean
  retryPending: boolean
}

export function AnswerRecheck(props: {
  clientId: string
  version: VersionDetail
  refreshKey?: number
  viewerKey?: string
}): ReactNode {
  const { clientId, version, refreshKey, viewerKey } = props
  const endpoint = `/api/clients/${encodeURIComponent(clientId)}/work-items/${encodeURIComponent(version.workItemId)}/versions/${encodeURIComponent(version.id)}/answer-recheck`
  return <ScopedAnswerRecheck
    key={JSON.stringify([endpoint, version.contentHash, viewerKey ?? null])}
    endpoint={endpoint}
    versionId={version.id}
    contentHash={version.contentHash}
    refreshKey={refreshKey}
  />
}

function ScopedAnswerRecheck({
  endpoint,
  versionId,
  contentHash,
  refreshKey,
}: {
  endpoint: string
  versionId: string
  contentHash: string
  refreshKey?: number
}): ReactNode {
  const [snapshot, setSnapshot] = useState<AnswerRecheckSnapshot>({
    view: null,
    loading: true,
    busy: false,
    error: null,
    fresh: false,
    retryPending: false,
  })
  const [confirmationOpen, setConfirmationOpen] = useState(false)
  const [confirmationSignature, setConfirmationSignature] = useState<string | null>(null)
  const viewRef = useRef<AnswerRecheckView | null>(null)
  const mounted = useRef(false)
  const requestGeneration = useRef(0)
  const activeRead = useRef<AbortController | null>(null)
  const activeWrite = useRef<AbortController | null>(null)
  const busyRef = useRef(false)
  const loadingRef = useRef(true)
  const freshRef = useRef(false)
  const retryPendingRef = useRef(false)
  const confirmationOpenRef = useRef(false)
  const confirmationSignatureRef = useRef<string | null>(null)
  const requestIdRef = useRef<string | null>(null)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      requestGeneration.current += 1
      activeRead.current?.abort()
      activeWrite.current?.abort()
      activeRead.current = null
      activeWrite.current = null
      busyRef.current = false
      freshRef.current = false
      retryPendingRef.current = false
      confirmationOpenRef.current = false
      confirmationSignatureRef.current = null
      requestIdRef.current = null
    }
  }, [])

  const load = useCallback(async () => {
    if (!mounted.current || busyRef.current) return
    activeRead.current?.abort()
    const controller = new AbortController()
    activeRead.current = controller
    const generation = ++requestGeneration.current
    loadingRef.current = true
    freshRef.current = false
    setSnapshot({
      view: viewRef.current,
      loading: true,
      busy: false,
      error: null,
      fresh: false,
      retryPending: retryPendingRef.current,
    })
    let nextView: AnswerRecheckView | null = null
    let error: RecheckErrorKey | null = null
    try {
      const response = await fetch(endpoint, { cache: 'no-store', signal: controller.signal })
      if (!mounted.current || generation !== requestGeneration.current || activeRead.current !== controller) return
      let body: unknown = null
      try {
        body = await response.json()
      } catch {
        body = null
      }
      if (!mounted.current || generation !== requestGeneration.current || activeRead.current !== controller) return
      if (!response.ok) {
        error = responseErrorKey(responseBodyCode(body), statusErrorKey(response.status))
      } else {
        nextView = decodeAnswerRecheckView(responseView(body), { versionId, contentHash })
      }
    } catch {
      if (!mounted.current || generation !== requestGeneration.current || activeRead.current !== controller) return
      error = 'unavailable'
    }
    if (!mounted.current || generation !== requestGeneration.current || activeRead.current !== controller) return
    activeRead.current = null
    loadingRef.current = false
    if (error) {
      freshRef.current = false
    } else {
      freshRef.current = true
      if (nextView) viewRef.current = nextView
    }
    setSnapshot({
      view: nextView ?? viewRef.current,
      loading: false,
      busy: false,
      error,
      fresh: freshRef.current,
      retryPending: retryPendingRef.current,
    })
  }, [contentHash, endpoint, versionId])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  const openConfirmation = useCallback(() => {
    if (
      !mounted.current ||
      busyRef.current ||
      loadingRef.current ||
      confirmationOpenRef.current ||
      !freshRef.current
    ) return
    const current = viewRef.current
    if (!current?.canStart || !current.confirmed || !current.planFingerprint) return
    const signature = recheckConfirmationSignature(current)
    confirmationOpenRef.current = true
    confirmationSignatureRef.current = signature
    retryPendingRef.current = false
    requestIdRef.current = crypto.randomUUID()
    setConfirmationSignature(signature)
    setConfirmationOpen(true)
  }, [])

  const cancelConfirmation = useCallback(() => {
    if (!mounted.current || busyRef.current) return
    confirmationOpenRef.current = false
    confirmationSignatureRef.current = null
    retryPendingRef.current = false
    requestIdRef.current = null
    setConfirmationOpen(false)
    setConfirmationSignature(null)
  }, [])

  const confirmRecheck = useCallback(async () => {
    if (!mounted.current || busyRef.current || loadingRef.current) return
    if (!freshRef.current && !retryPendingRef.current) return
    const current = viewRef.current
    const signature = confirmationSignatureRef.current
    if (
      !confirmationOpenRef.current ||
      !current ||
      !signature ||
      !current.canStart ||
      current.block !== null ||
      !current.confirmed ||
      !current.planFingerprint ||
      recheckConfirmationSignature(current) !== signature
    ) return
    const requestId = requestIdRef.current ?? crypto.randomUUID()
    requestIdRef.current = requestId
    busyRef.current = true
    const generation = ++requestGeneration.current
    activeRead.current?.abort()
    activeRead.current = null
    const controller = new AbortController()
    activeWrite.current = controller
    setSnapshot({
      view: viewRef.current,
      loading: false,
      busy: true,
      error: null,
      fresh: freshRef.current,
      retryPending: retryPendingRef.current,
    })
    const body = {
      contentHash,
      liveCheckId: current.confirmed.liveCheckId,
      planFingerprint: current.planFingerprint,
      requestId,
    }
    let nextView: AnswerRecheckView | null = null
    let error: RecheckErrorKey | null = null
    let ambiguous = false
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!mounted.current || generation !== requestGeneration.current || activeWrite.current !== controller) return
      let responseBody: unknown = null
      try {
        responseBody = await response.json()
      } catch {
        responseBody = null
      }
      if (!mounted.current || generation !== requestGeneration.current || activeWrite.current !== controller) return
      if (!response.ok) {
        error = responseErrorKey(responseBodyCode(responseBody), statusErrorKey(response.status))
        ambiguous = response.status >= 500
      } else {
        try {
          const decoded = decodeAnswerRecheckView(responseView(responseBody), { versionId, contentHash })
          if (!decoded.recheck) {
            error = 'errors.unavailable'
            ambiguous = true
          } else {
            nextView = decoded
          }
        } catch {
          error = 'errors.unavailable'
          ambiguous = true
        }
      }
    } catch {
      if (!mounted.current || generation !== requestGeneration.current || activeWrite.current !== controller) return
      error = 'errors.unavailable'
      ambiguous = true
    }
    if (!mounted.current || generation !== requestGeneration.current || activeWrite.current !== controller) return
    activeWrite.current = null
    busyRef.current = false
    if (nextView) {
      viewRef.current = nextView
      freshRef.current = false
      retryPendingRef.current = false
      requestIdRef.current = null
      confirmationOpenRef.current = false
      confirmationSignatureRef.current = null
      loadingRef.current = false
      setConfirmationOpen(false)
      setConfirmationSignature(null)
      setSnapshot({
        view: nextView,
        loading: false,
        busy: false,
        error: null,
        fresh: false,
        retryPending: false,
      })
      return
    }
    if (!ambiguous) {
      freshRef.current = false
      retryPendingRef.current = false
      requestIdRef.current = null
      confirmationOpenRef.current = false
      confirmationSignatureRef.current = null
      setConfirmationOpen(false)
      setConfirmationSignature(null)
    } else {
      retryPendingRef.current = true
    }
    setSnapshot({
      view: viewRef.current,
      loading: false,
      busy: false,
      error: error ?? 'errors.unavailable',
      fresh: freshRef.current,
      retryPending: retryPendingRef.current,
    })
  }, [contentHash, endpoint, versionId])

  const current = snapshot.view
  const confirmationChanged = confirmationOpen && confirmationSignature !== null &&
    (!current || !current.canStart || current.block !== null ||
      recheckConfirmationSignature(current) !== confirmationSignature)

  return <AnswerRecheckPanelView
    view={snapshot.view}
    loading={snapshot.loading}
    busy={snapshot.busy}
    confirmationOpen={confirmationOpen}
    confirmationChanged={confirmationChanged}
    error={snapshot.error}
    fresh={snapshot.fresh}
    retryPending={snapshot.retryPending}
    onReview={openConfirmation}
    onConfirm={() => { void confirmRecheck() }}
    onCancel={cancelConfirmation}
    onRefresh={() => {
      if (!mounted.current || busyRef.current || loadingRef.current) return
      void load()
    }}
  />
}

export function AnswerRecheckPanelView({
  view,
  loading,
  busy,
  confirmationOpen,
  confirmationChanged,
  error,
  fresh,
  retryPending = false,
  onReview,
  onConfirm,
  onCancel,
  onRefresh,
}: {
  view: AnswerRecheckView | null
  loading: boolean
  busy: boolean
  confirmationOpen: boolean
  confirmationChanged: boolean
  error: string | null
  fresh?: boolean
  retryPending?: boolean
  onReview: () => void
  onConfirm: () => void
  onCancel: () => void
  onRefresh: () => void
}): ReactNode {
  const t = useTranslations('answerRecheck')
  const heading = useId()
  const confirmHeading = `${heading}-confirm`
  const confirmRef = useRef<HTMLDivElement>(null)
  const startRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!confirmationOpen) return
    const confirmation = confirmRef.current
    const start = startRef.current
    confirmation?.focus()
    return () => { start?.focus() }
  }, [confirmationOpen])

  const button = 'inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-border px-4 py-2 font-semibold hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50'
  const primary = `${button} border-primary bg-primary text-primary-foreground`
  const hasRun = Boolean(view?.recheck)
  const ready = Boolean(view?.canStart && view.confirmed && view.planFingerprint)
  const authoritative = fresh ?? (error === null)
  const confirmationCanSubmit = ready && !confirmationChanged && !busy && !loading &&
    (authoritative || retryPending)

  return <section
    aria-labelledby={heading}
    aria-busy={loading || busy}
    onKeyDown={event => {
      if (!confirmationOpen || event.key !== 'Escape') return
      event.preventDefault()
      if (!busy) onCancel()
    }}
    className="min-w-0 space-y-3 rounded-xl border border-border bg-background p-4 text-foreground"
  >
    <h2 id={heading} className="text-xl font-semibold">{t('title')}</h2>
    <p>{t('intro')}</p>
    {loading && <p role="status">{t('loading')}</p>}
    {busy && <p className="sr-only" role="status">{t('starting')}</p>}
    {error && <p role="alert">{t(panelErrorKey(error))}</p>}
    {view?.block && <p role="status">{t(`block.${view.block}`)}</p>}
    {view && !view.block && <div className="space-y-3">
      {view.confirmed && <p>{t('liveConfirmedAt', { time: handoffTimestamp(view.confirmed.checkedAt) })}</p>}
      <p>{t('expected', { count: view.expectedAnswers })}</p>
      {view.platforms.length > 0 && <PlatformList platforms={view.platforms} />}
      {hasRun && <>
        <p role="status">{t(`status.${view.status}`)}</p>
        <p>{t('summary', {
          matched: view.counts.matched,
          changed: view.counts.changed,
          awaiting: view.counts.awaiting,
          incomplete: view.counts.incomplete,
          notComparable: view.counts.notComparable,
        })}</p>
      </>}
      {view.subjects.length > 0 && <ol aria-label={t('progressLabel')} className="list-decimal space-y-3 pl-6">
        {view.subjects.map(subject => <li key={subject.ordinal} className="space-y-1">
          <p className="break-words font-semibold">{subject.question}</p>
          <p className="break-words text-sm text-muted-foreground">{subject.platform}</p>
          <p className="font-medium">{t(`state.${subject.state}`)}</p>
          {subject.reason && <p className="break-words text-sm">{t(`reason.${subject.reason}`)}</p>}
          <SubjectTimes subject={subject} />
        </li>)}
      </ol>}
    </div>}
    {confirmationOpen && <div
      ref={confirmRef}
      role="group"
      aria-labelledby={confirmHeading}
      tabIndex={-1}
      className="space-y-3 rounded-lg border border-border bg-muted/40 p-4 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <h3 id={confirmHeading} className="text-lg font-semibold">{t('confirmTitle')}</h3>
      {confirmationChanged || !ready
        ? <p role="alert">{t('changed')}</p>
        : <>
          <p>{t('confirmWorkload', { count: view?.expectedAnswers ?? 0 })}</p>
          {view?.platforms.length ? <PlatformList platforms={view.platforms} /> : null}
          <p>{t('confirmNotice')}</p>
        </>}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={primary}
          onClick={onConfirm}
          disabled={!confirmationCanSubmit}
        >
          {t(busy ? 'starting' : 'confirm')}
        </button>
        <button type="button" className={button} onClick={onCancel} disabled={busy}>
          {t('cancel')}
        </button>
      </div>
    </div>}
    <p className="text-sm text-muted-foreground">{t('limitations')}</p>
    <div className="flex flex-wrap gap-2">
      <button
        ref={startRef}
        type="button"
        className={primary}
        onClick={onReview}
        disabled={busy || loading || !ready || confirmationOpen || !authoritative}
      >
        {t('start')}
      </button>
      <button type="button" className={button} onClick={onRefresh} disabled={busy || loading}>
        {t('refresh')}
      </button>
    </div>
  </section>
}

function PlatformList({ platforms }: { platforms: readonly string[] }): ReactNode {
  return <ul className="flex flex-wrap gap-2">
    {platforms.map(platform => <li key={platform} className="rounded border border-border px-2 py-1 text-sm">
      {platform}
    </li>)}
  </ul>
}

function SubjectTimes({ subject }: { subject: RecheckSubjectView }): ReactNode {
  const baselineTime = subject.baseline.recordedAt ?? subject.baseline.week
  const followUpTime = subject.followUp?.recordedAt ?? null
  if (!baselineTime && !followUpTime) return null
  return <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
    {baselineTime && <time dateTime={baselineTime}>{handoffTimestamp(baselineTime)}</time>}
    {baselineTime && followUpTime && <span aria-hidden="true">→</span>}
    {followUpTime && <time dateTime={followUpTime}>{handoffTimestamp(followUpTime)}</time>}
  </p>
}
