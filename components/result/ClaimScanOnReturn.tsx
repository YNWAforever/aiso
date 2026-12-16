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
  | 'not-found' | 'conflict' | 'unauthorized' | 'forbidden' | 'error'

export function plainScanResultPath(lang: string, scanId: string): string {
  return `/${lang}/result/${encodeURIComponent(scanId)}`
}

export function buildScanClaimNext(lang: string, scanId: string): string {
  return `${plainScanResultPath(lang, scanId)}?claim=1`
}

export async function requestScanClaim(scanId: string, lang: string, renewIntent = false): Promise<Response> {
  if (renewIntent) {
    // A failed write may have already spent the original one-use intent.
    // Re-mint through the existing public gate; a newly owned scan is refused.
    const intent = await fetch(`/api/scans/${encodeURIComponent(scanId)}/claim-intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lang }),
    })
    if (!intent.ok) return intent
  }
  return fetch(`/api/scans/${encodeURIComponent(scanId)}/claim`, { method: 'POST' })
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
  const replaceFrame = useRef<number | null>(null)
  const [state, setState] = useState<ClaimReturnState>('idle')
  const locale = lang === 'zh-HK' ? 'zh-HK' : 'en'
  const plain = plainScanResultPath(lang, scanId)
  const explicitSave = continuation === 'save'

  const claim = useCallback(async (renewIntent = false) => {
    if (inFlight.current) return
    inFlight.current = true
    setState('claiming')
    try {
      const response = await requestScanClaim(scanId, lang, renewIntent)
      let body: unknown = null
      try {
        body = await response.json()
      } catch {}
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
      setState('error')
      trackFunnelEvent({ name: 'scan_claim_failed', locale, scanId, errorCode: 'temporary' })
    } finally {
      inFlight.current = false
    }
  }, [lang, locale, plain, router, scanId])

  useEffect(() => {
    if (continuation === 'owner' && searchParams.get('claim') === '1') {
      router.replace(plain)
      return
    }
    if (continuation !== undefined && continuation !== 'save') return
    if (searchParams.get('claim') !== '1' || attempted.current) return
    attempted.current = true
    void claim()
  }, [claim, continuation, plain, router, searchParams, scanId])

  useEffect(() => () => {
    if (replaceFrame.current !== null) window.cancelAnimationFrame(replaceFrame.current)
  }, [])

  const hasClaimParam = searchParams.get('claim') === '1'
  const isSaved = state === 'claimed' || state === 'already-owned'
  if (continuation === 'signed_out' || continuation === 'owner' || continuation === 'inaccessible' || continuation === 'unavailable') {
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
            : state === 'forbidden' || state === 'error'
              ? t('claim_failed')
              : ''
  const retryable = state === 'error' || state === 'forbidden'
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
      {explicitSave && !isSaved && state !== 'unauthorized' ? (
        <button
          type="button"
          disabled={state === 'claiming'}
          onClick={() => {
            if (retryable) trackFunnelEvent({ name: 'scan_retry_clicked', locale, scanId })
            void claim(true)
          }}
          className="mt-2 inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60"
        >
          {saveLabel}
        </button>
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
          href={`/${lang}/dashboard`}
          className="mt-2 inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-bold text-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {t('go_to_dashboard')}
        </Link>
      ) : null}
    </div>
  )
}
