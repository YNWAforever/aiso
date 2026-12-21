'use client'

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import type { VersionDetail } from '@/lib/change-sets/types'
import {
  decodeDeliveryVerificationResult, decodeDeliveryVerificationView, type DeliveryVerificationView,
} from '@/lib/delivery/verification'
import { handoffTimestamp } from '@/lib/site-edit/handoff-read-view'
import { LIVE_CHECK_SPACING_MS } from '@/lib/site-edit/live-check-policy'
import type { WorkTimelineSnapshot } from '@/lib/operating-loop/contracts'

const MAX_COOLDOWN_READS = 2
const COOLDOWN_BUFFER_MS = 1_000

const responseErrors = {
  DELIVERY_VERIFICATION_UNAUTHENTICATED: 'errors.unauthenticated',
  DELIVERY_VERIFICATION_DENIED: 'errors.denied',
  DELIVERY_VERIFICATION_NOT_FOUND: 'errors.not_found',
  DELIVERY_VERIFICATION_NOT_OPEN: 'errors.not_open',
  DELIVERY_VERIFICATION_DOMAIN_UNVERIFIED: 'errors.domain_unverified',
  DELIVERY_VERIFICATION_TOO_SOON: 'errors.too_soon',
  DELIVERY_VERIFICATION_CONFLICT: 'errors.conflict',
  DELIVERY_VERIFICATION_INVALID_INPUT: 'errors.invalid',
  DELIVERY_VERIFICATION_UNAVAILABLE: 'errors.unavailable',
} as const

function verificationError(code: unknown) {
  return typeof code === 'string' && Object.hasOwn(responseErrors, code)
    ? responseErrors[code as keyof typeof responseErrors]
    : 'unavailable'
}

type DeliveryVerificationProps = {
  clientId: string
  version: VersionDetail
  refreshKey?: number
  onRecordedChange?: () => void
  onSnapshot?: (snapshot: WorkTimelineSnapshot<DeliveryVerificationView>) => void
}

export function DeliveryVerification({ clientId, version, refreshKey, onRecordedChange, onSnapshot }: DeliveryVerificationProps): ReactNode {
  const { workItemId, id: versionId, contentHash, decision } = version
  const endpoint = `/api/clients/${encodeURIComponent(clientId)}/work-items/${encodeURIComponent(workItemId)}/versions/${encodeURIComponent(versionId)}/delivery/verification`
  return <ScopedVerification key={JSON.stringify([endpoint, contentHash, decision?.decision, decision?.decidedAt])}
    endpoint={endpoint} versionId={versionId} contentHash={contentHash} refreshKey={refreshKey} onRecordedChange={onRecordedChange} onSnapshot={onSnapshot} />
}

type Snapshot = {
  view: DeliveryVerificationView | null
  loading: boolean
  busy: boolean
  error: string | null
  cooldown: { delayMs: number; remainingReads: number } | null
}

type VerificationRequest = { method: 'GET' | 'POST'; controller: AbortController }

function cooldownDelay(nextCheckAt: string, responseDate: string | null, remainingReads: number): number {
  const remainingMs = Date.parse(nextCheckAt) - Date.parse(responseDate ?? '')
  // HTTP Date avoids browser clock skew. If the first timed read is still
  // blocked, wait the full spacing before spending the last automatic read.
  const waitMs = remainingReads === MAX_COOLDOWN_READS && remainingMs > 0
    ? Math.min(remainingMs, LIVE_CHECK_SPACING_MS)
    : LIVE_CHECK_SPACING_MS
  return waitMs + COOLDOWN_BUFFER_MS
}

function ScopedVerification({ endpoint, versionId, contentHash, refreshKey, onRecordedChange, onSnapshot }: {
  endpoint: string
  versionId: string
  contentHash: string
  refreshKey?: number
  onRecordedChange?: () => void
  onSnapshot?: (snapshot: WorkTimelineSnapshot<DeliveryVerificationView>) => void
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>({ view: null, loading: true, busy: false, error: null, cooldown: null })
  const snapshotReport = useRef(onSnapshot)
  useLayoutEffect(() => { snapshotReport.current = onSnapshot }, [onSnapshot])
  const resourceStatus: WorkTimelineSnapshot<DeliveryVerificationView>['status'] = snapshot.error ? 'unavailable'
    : snapshot.loading || snapshot.busy ? 'loading' : snapshot.view ? 'ready' : 'unavailable'
  const resourceView = resourceStatus === 'ready' ? snapshot.view : null
  useEffect(() => {
    snapshotReport.current?.({ versionId, contentHash, status: resourceStatus, value: resourceView })
  }, [versionId, contentHash, resourceStatus, resourceView])
  const viewRef = useRef<DeliveryVerificationView | null>(null)
  const active = useRef<VerificationRequest | null>(null)
  const mounted = useRef(false)
  const readAfterCheck = useRef(false)
  const recordedChange = useRef(onRecordedChange)
  useLayoutEffect(() => { recordedChange.current = onRecordedChange }, [onRecordedChange])
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      active.current?.controller.abort()
      active.current = null
      readAfterCheck.current = false
    }
  }, [])

  const request = useCallback(async function request(method: VerificationRequest['method'], remainingReads = MAX_COOLDOWN_READS) {
    if (!mounted.current) return
    if (active.current?.method === 'POST') {
      if (method === 'GET') readAfterCheck.current = true
      return
    }
    if (method === 'POST' && (active.current || !viewRef.current?.canCheck)) return
    active.current?.controller.abort()
    const controller = new AbortController()
    const operation = { method, controller }
    active.current = operation
    setSnapshot({ view: viewRef.current, loading: method === 'GET', busy: method === 'POST', error: null, cooldown: null })
    const expected = { versionId, contentHash }
    let view: DeliveryVerificationView | null = null
    let error: string | null = null
    let responseDate: string | null = null
    try {
      const res = await fetch(endpoint, method === 'POST'
        ? { method, signal: controller.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contentHash }) }
        : { cache: 'no-store', signal: controller.signal })
      if (active.current !== operation) return
      if (method === 'POST' && res.status === 429) {
        // A refused POST carries an error code. Only the status GET carries the deadline.
        active.current = null
        readAfterCheck.current = false
        void request('GET')
        return
      }
      responseDate = res.headers.get('Date')
      const body: unknown = await res.json()
      if (!res.ok) {
        error = verificationError(body && typeof body === 'object' && 'error' in body ? body.error : null)
      } else if (method === 'POST') {
        view = decodeDeliveryVerificationResult(body, expected).verification
      } else {
        view = decodeDeliveryVerificationView(body && typeof body === 'object' && 'verification' in body ? body.verification : null, expected)
      }
    } catch {
      error = 'unavailable'
    }
    if (active.current !== operation) return
    active.current = null
    viewRef.current = view
    const cooldown = remainingReads > 0 && view?.block === 'too_soon' && view.nextCheckAt
      ? { delayMs: cooldownDelay(view.nextCheckAt, responseDate, remainingReads), remainingReads }
      : null
    setSnapshot({ view, loading: false, busy: false, error, cooldown })
    if (method === 'POST') {
      if (readAfterCheck.current) {
        readAfterCheck.current = false
        void request('GET')
      }
      if (view) recordedChange.current?.()
    }
  }, [contentHash, endpoint, versionId])

  useEffect(() => {
    const timer = setTimeout(() => { void request('GET') }, 0)
    return () => clearTimeout(timer)
  }, [refreshKey, request])

  const { cooldown, ...panel } = snapshot
  useEffect(() => {
    if (!cooldown) return
    const timer = setTimeout(() => {
      if (!active.current) void request('GET', cooldown.remainingReads - 1)
    }, cooldown.delayMs)
    return () => clearTimeout(timer)
  }, [cooldown, request])

  return <DeliveryVerificationPanelView {...panel}
    onCheck={() => { void request('POST') }} onRefresh={() => { void request('GET') }} />
}

export function DeliveryVerificationPanelView({ view, loading, busy, error, onCheck, onRefresh }: {
  view: DeliveryVerificationView | null
  loading: boolean
  busy: boolean
  error: string | null
  onCheck: () => void
  onRefresh: () => void
}): ReactNode {
  const t = useTranslations('deliveryVerification')
  const heading = useId()
  const check = view?.check
  const block = view?.block
  const errorKey = Object.values(responseErrors).find(key => key === error) ?? 'unavailable'
  const button = 'min-h-11 min-w-11 rounded border border-border px-4 py-2 font-semibold hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50'
  return (
    <section className="min-w-0 space-y-3 rounded-xl border border-border p-4" aria-labelledby={heading}>
      <h2 id={heading} className="text-xl font-semibold">{t('title')}</h2>
      <p>{t('intro')}</p>
      {view && <ol aria-label={t('progressLabel')} className="list-decimal space-y-2 pl-6">
        <li><span className="font-semibold">{t('steps.approved')}</span>
          {block === 'not_approved' && <p role="status">{t('block.not_approved')}</p>}
        </li>
        <li><span className="font-semibold">{t('steps.delivery')}</span>
          <p>{t(`deliveryState.${view.delivery.state}`)}</p>
          {view.delivery.at && <p><time dateTime={view.delivery.at}>{handoffTimestamp(view.delivery.at)}</time></p>}
        </li>
        <li><span className="font-semibold">{t('steps.live')}</span>
          <p role="status">{check ? t(`checkState.${check.state}`, { time: handoffTimestamp(check.checkedAt) }) : t('checkState.unchecked')}</p>
        </li>
      </ol>}
      {block && block !== 'not_approved' && <p role="status">
        {block === 'too_soon' ? t('block.too_soon', { time: view?.nextCheckAt ? handoffTimestamp(view.nextCheckAt) : '' }) : t(`block.${block}`)}
      </p>}
      {loading && <p role="status">{t('loading')}</p>}
      {busy && <p className="sr-only" role="status">{t('checking')}</p>}
      {error && <p role="alert">{t(errorKey)}</p>}
      <p className="text-sm text-muted-foreground">{t('limitation')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={onCheck} disabled={!view?.canCheck || busy || loading}>
          {t(busy ? 'checking' : 'check')}
        </button>
        <button type="button" className={button} onClick={onRefresh} disabled={busy || loading}>{t('refresh')}</button>
      </div>
    </section>
  )
}
