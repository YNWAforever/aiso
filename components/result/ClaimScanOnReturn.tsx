'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useRouter, useSearchParams } from 'next/navigation'
import { trackFunnelEvent } from '@/lib/funnel-client'

export type ResultContinuation =
  | 'signed_out' | 'save' | 'owner' | 'inaccessible' | 'unavailable'

export type ClaimReturnState =
  | 'idle' | 'claiming' | 'claimed' | 'already-owned'
  | 'not-found' | 'conflict' | 'unauthorized' | 'forbidden' | 'error' | 'rate-limited'

export function plainScanResultPath(lang: string, scanId: string): string {
  return `/${lang}/result/${encodeURIComponent(scanId)}`
}

export function buildScanClaimNext(lang: string, scanId: string): string {
  return `${plainScanResultPath(lang, scanId)}?claim=1`
}

export async function requestScanClaim(
  scanId: string, lang: string, renewIntent = false, signal?: AbortSignal,
): Promise<Response> {
  const options = signal ? { signal } : {}
  if (renewIntent) {
    // A failed write may have already spent the original one-use intent.
    // Re-mint through the existing public gate; a newly owned scan is refused.
    const intent = await fetch(`/api/scans/${encodeURIComponent(scanId)}/claim-intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lang }),
      ...options,
    })
    if (!intent.ok) return intent
  }
  return fetch(`/api/scans/${encodeURIComponent(scanId)}/claim`, { method: 'POST', ...options })
}

export function classifyClaimResponse(
  status: number,
  body: unknown,
): Exclude<ClaimReturnState, 'idle' | 'claiming'> {
  if (status === 200 && body && typeof body === 'object' && 'ok' in body && body.ok === true) {
    return 'alreadyOwned' in body && body.alreadyOwned === true ? 'already-owned' : 'claimed'
  }
  if (status === 404) return 'not-found'
  if (status === 409) return 'conflict'
  if (status === 401) return 'unauthorized'
  if (status === 403) return 'forbidden'
  if (status === 429) return 'rate-limited'
  return 'error'
}

export function getClaimReturnFunnelEvents(status: number, body: unknown) {
  const result = classifyClaimResponse(status, body)
  const events: Array<'scan_claim_succeeded' | 'scan_claim_failed'> = []
  events.push(result === 'claimed' || result === 'already-owned' ? 'scan_claim_succeeded' : 'scan_claim_failed')
  return events
}

export function ClaimScanOnReturn({
  scanId, lang, continuation,
}: {
  scanId: string
  lang: string
  continuation?: ResultContinuation
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const t = useTranslations('home')
  const attempted = useRef(false)
  const inFlight = useRef(false)
  const lifecycle = useRef(0)
  const controllerRef = useRef<AbortController | null>(null)
  const replaceFrame = useRef<number | null>(null)
  const [state, setState] = useState<ClaimReturnState>('idle')
  const locale = lang === 'zh-HK' ? 'zh-HK' : 'en'
  const plain = plainScanResultPath(lang, scanId)
  const explicitSave = continuation === 'save'

  useEffect(() => {
    lifecycle.current += 1
    attempted.current = false
    return () => {
      lifecycle.current += 1
      attempted.current = false
      inFlight.current = false
      controllerRef.current?.abort()
      controllerRef.current = null
      if (replaceFrame.current !== null) window.cancelAnimationFrame(replaceFrame.current)
    }
  }, [lang, scanId])

  const claim = useCallback(async (renewIntent = false) => {
    if (inFlight.current) return
    inFlight.current = true
    const generation = lifecycle.current
    const controller = new AbortController()
    controllerRef.current = controller
    setState('claiming')
    try {
      const response = await requestScanClaim(scanId, lang, renewIntent, controller.signal)
      let body: unknown = null
      try {
        body = await response.json()
      } catch {}
      if (controller.signal.aborted || generation !== lifecycle.current) return
      if (renewIntent && response.status === 409 && body && typeof body === 'object'
        && 'error' in body && body.error === 'Scan already belongs to an account') {
        // The original claim may have succeeded before its response was lost.
        // A fresh page request lets the server decide which account owns it.
        window.location.replace(plain)
        return
      }
      const result = classifyClaimResponse(response.status, body)
      setState(result)
      if (result === 'claimed' || result === 'already-owned') {
        trackFunnelEvent({ name: 'scan_claim_succeeded', locale, scanId })
        replaceFrame.current = window.requestAnimationFrame(() => {
          if (generation !== lifecycle.current) return
          router.replace(plain)
        })
      } else {
        trackFunnelEvent({
          name: 'scan_claim_failed',
          locale,
          scanId,
          errorCode: result === 'not-found'
            ? 'not_found'
            : result === 'conflict'
              ? 'conflict'
              : result === 'unauthorized' || result === 'forbidden'
                ? 'unauthorized'
                : 'temporary',
        })
      }
    } catch {
      if (controller.signal.aborted || generation !== lifecycle.current) return
      setState('error')
      trackFunnelEvent({ name: 'scan_claim_failed', locale, scanId, errorCode: 'temporary' })
    } finally {
      if (generation === lifecycle.current) {
        inFlight.current = false
        if (controllerRef.current === controller) controllerRef.current = null
      }
    }
  }, [lang, locale, plain, router, scanId])

  useEffect(() => {
    if (continuation === 'owner' && searchParams.get('claim') === '1') {
      router.replace(plain)
      return
    }
    if (continuation !== undefined && continuation !== 'save') return
    if (searchParams.get('claim') !== '1') return
    const timer = setTimeout(() => {
      if (attempted.current) return
      attempted.current = true
      void claim()
    }, 0)
    return () => clearTimeout(timer)
  }, [claim, continuation, plain, router, searchParams, scanId])

  const hasClaimParam = searchParams.get('claim') === '1'
  const isSaved = state === 'claimed' || state === 'already-owned'
  if (continuation === 'unavailable') {
    return (
      <div className="rounded-xl border border-border bg-card px-4 py-3" data-testid="claim-status">
        <p role="status" className="text-sm font-medium text-foreground/80">{t('claim_access_unavailable')}</p>
        <Link href={plain} className="mt-2 inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-bold text-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          {t('reload_result')}
        </Link>
      </div>
    )
  }
  if (continuation === 'inaccessible') {
    return (
      <div className="rounded-xl border border-border bg-card px-4 py-3" data-testid="claim-status">
        <p role="status" className="text-sm font-medium text-foreground/80">{t('scan_conflict')}</p>
        <Link href={`/${lang}/dashboard`} className="mt-2 inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-bold text-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          {t('go_to_dashboard')}
        </Link>
      </div>
    )
  }
  if (continuation === 'signed_out' || continuation === 'owner') {
    return null
  }
  if (!hasClaimParam && !isSaved && !explicitSave) return null

  const message = state === 'claiming'
    ? t('claiming_report')
    : isSaved
      ? t('report_saved')
      : state === 'not-found'
        ? t('scan_not_found')
        : state === 'conflict'
          ? t('scan_conflict')
          : state === 'unauthorized'
            ? t('claim_unauthorized')
            : state === 'rate-limited'
              ? t('claim_rate_limited')
              : state === 'error' && explicitSave
                ? t('claim_recheck')
              : state === 'forbidden' || state === 'error'
              ? t('claim_failed')
              : ''
  const retryable = state === 'error' || state === 'forbidden'
  const explicitAction = explicitSave && !isSaved && (state === 'idle' || state === 'forbidden')
  const recheck = explicitSave && (state === 'error' || state === 'rate-limited')
  const saveLabel = state === 'claiming'
    ? t('claiming_report')
    : state === 'idle' ? t('save_this_scan') : t('retry_saving')

  return (
    <div
      id={explicitSave && !isSaved ? 'save' : undefined}
      tabIndex={explicitSave && !isSaved ? -1 : undefined}
      className="scroll-mt-20 rounded-xl border border-border bg-card px-4 py-3 focus:outline-none"
      data-testid="claim-status"
    >
      <p role="status" aria-live="polite" className="text-sm font-medium text-foreground/80">
        {message}
      </p>
      {explicitAction ? (
        <button
          type="button"
          onClick={() => {
            if (retryable) trackFunnelEvent({ name: 'scan_retry_clicked', locale, scanId })
            void claim(true)
          }}
          className="mt-2 inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60"
        >
          {saveLabel}
        </button>
      ) : null}
      {recheck ? (
        <Link href={plain} className="mt-2 inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-bold text-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          {t('reload_result')}
        </Link>
      ) : null}
      {retryable && !explicitSave ? (
        <button
          type="button"
          onClick={() => {
            trackFunnelEvent({ name: 'scan_retry_clicked', locale, scanId })
            void claim(true)
          }}
          className="mt-2 min-h-11 rounded-lg px-3 text-sm font-bold text-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {t('retry_saving')}
        </button>
      ) : null}
      {state === 'unauthorized' ? (
        <Link
          href={`/${lang}/auth/login?next=${encodeURIComponent(plain)}`}
          className="mt-2 inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-bold text-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {t('sign_in_again')}
        </Link>
      ) : null}
      {isSaved ? (
        <Link
          href={`/${lang}/dashboard?scan=${encodeURIComponent(scanId)}`}
          className="mt-2 inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-bold text-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {t('go_to_dashboard')}
        </Link>
      ) : null}
    </div>
  )
}
