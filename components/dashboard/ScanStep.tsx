'use client'

import { formatDisplayDate } from '@/lib/format/date'
import { useState, useEffect, useRef } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import type { Client, Scan } from '@/lib/types'
import { INDUSTRY_CODES, readIndustry } from '@/lib/onboarding/industry'
import { getScanResultId, normalizeScanUrl, readScanRegion, SCAN_REGIONS } from '@/lib/scan-input'
import { UpgradeCard } from '@/components/dashboard/UpgradeCard'
import { guidedScanResultHref } from '@/lib/operating-loop/links'

/** A translated message key for a known scan failure, or null to keep the existing handling. */
export function getDashboardScanErrorKey(status: number, payload: unknown) {
  const error = payload && typeof payload === 'object' && 'error' in payload ? payload.error : undefined
  if (status === 502 && error === 'SCAN_PAGE_UNAVAILABLE') return 'scan_page_unavailable'
  return status === 422 && error === 'SCAN_UNREACHABLE' ? 'scan_unreachable' : null
}

/**
 * What the plan allows before a scan is attempted. The scan API stays the gate;
 * this only lets the page say so up front. `remaining: null` means the count
 * could not be read, so nothing is shown rather than a guess.
 */
export type ScanQuota =
  | { kind: 'unlimited' }
  | { kind: 'upgrade' }
  | { kind: 'metered'; limit: number; remaining: number | null }

/** A plan limit the scan API answered with, or null for any other failure. */
export function scanLimitFrom(status: number, payload: unknown): 'scansOut' | 'free' | null {
  const error = payload && typeof payload === 'object' && 'error' in payload ? payload.error : undefined
  if (status === 429 && error === 'AUTHENTICATED_SCAN_LIMIT_REACHED') return 'scansOut'
  if (status === 403 && error === 'AUTHENTICATED_SCAN_UPGRADE_REQUIRED') return 'free'
  return null
}

type Props = {
  lang: string
  clientId: string
  scan: Scan | null
  scanHistory: Pick<Scan, 'id' | 'domain' | 'score' | 'grade' | 'created_at'>[]
  quota?: ScanQuota
  client?: Pick<Client, 'domain' | 'industry' | 'region'>
}

export function ScanStep({ lang, clientId, scan, scanHistory, client, quota = { kind: 'unlimited' } }: Props) {
  const t            = useTranslations('dashboard')
  const locale       = useLocale()
  const router       = useRouter()
  const searchParams = useSearchParams()
  const autoUrl      = searchParams.get('url') ?? ''

  const savedUrl = scan?.url || client?.domain || ''
  const [url, setUrl]           = useState(autoUrl || (savedUrl && !/^https?:\/\//i.test(savedUrl) ? `https://${savedUrl}` : savedUrl))
  const [industry, setIndustry] = useState<string>(readIndustry(scan?.industry) ?? readIndustry(client?.industry) ?? '')
  const [region, setRegion]     = useState<string>(readScanRegion(scan?.region) ?? readScanRegion(client?.region) ?? '')
  const [scanningOrigin, setScanningOrigin] = useState('')
  const loading = Boolean(scanningOrigin)
  const [error, setError]       = useState('')
  const [limit, setLimit]       = useState<'scansOut' | 'free' | null>(
    quota.kind === 'upgrade' ? 'free' : quota.kind === 'metered' && quota.remaining === 0 ? 'scansOut' : null,
  )
  const upgrade                 = useTranslations('dashboard.upgrade')
  const autoSubmitted           = useRef(false)
  const submitting              = useRef(false)

  // Auto-submit when arriving from onboarding with a pre-filled URL
  useEffect(() => {
    if (autoUrl && !searchParams.has('scanId') && !scan && !scanHistory.length && !limit && !autoSubmitted.current && !loading) {
      autoSubmitted.current = true
      // A refresh of the same onboarding entry must not spend another scan after a lost response.
      if (typeof window !== 'undefined') {
        if (window.history.state?.autoScanUrl === window.location.href) return
        window.history.replaceState({ ...window.history.state, autoScanUrl: window.location.href }, '')
      }
      void runScan(autoUrl)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoUrl])

  async function runScan(scanUrl: string) {
    if (submitting.current || limit) return
    let normalizedUrl: string
    try {
      normalizedUrl = normalizeScanUrl(scanUrl)
    } catch {
      setError(t('scan_url_invalid'))
      return
    }
    submitting.current = true
    setScanningOrigin(new URL(normalizedUrl).origin)
    setError('')
    try {
      const res = await fetch('/api/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: normalizedUrl, industry: industry || undefined, region: region || undefined, clientId }),
      })
      // A timed-out or proxied 5xx can answer with HTML; that is not a network error.
      const data = await res.json().catch(() => null)
      if (res.ok) {
        const id = getScanResultId(data)
        router.push(guidedScanResultHref(lang, clientId, id))
        return
      }
      const reached = scanLimitFrom(res.status, data)
      if (reached) setLimit(reached)
      else {
        const key = getDashboardScanErrorKey(res.status, data)
        setError(t(key ?? (res.status === 429 ? 'scan_failed_busy' : res.status >= 500 ? 'scan_failed_unavailable' : 'scan_failed_retry')))
      }
    } catch {
      setError(t('scan_result_unconfirmed'))
    }
    setScanningOrigin('')
    submitting.current = false
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    await runScan(url)
  }

  return (
    <div className="space-y-5">
      {limit ? <UpgradeCard
        title={upgrade(limit === 'free' ? 'freeTitle' : 'scansOutTitle')}
        body={upgrade(limit === 'free' ? 'freeBody' : 'scansOutBody')}
        cta={upgrade('cta')}
        href={`/${lang}/pricing`}
      /> : <div className="rounded-2xl border border-border bg-card p-5 shadow-e2 sm:p-6">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="dashboard-scan-url" className="mb-2 block text-sm font-semibold text-foreground">{t('scan_url')}</label>
            <input
              id="dashboard-scan-url"
              aria-describedby="dashboard-scan-scope"
              type="text"
              inputMode="url"
              autoComplete="url"
              autoCapitalize="none"
              spellCheck={false}
              disabled={loading}
              value={url}
              onChange={event => setUrl(event.target.value)}
              placeholder="https://example.com"
              required
              className="min-h-12 w-full rounded-lg border border-border bg-background px-3 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:text-sm"
            />
            <p id="dashboard-scan-scope" className="mt-2 text-sm leading-6 text-muted-foreground">{t('run_new_scan_body')}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <select
              aria-label={t('industry_optional')}
              value={industry}
              onChange={e => setIndustry(e.target.value)}
              disabled={loading}
              className="min-h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 text-base text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:text-sm"
            >
              <option value="">{t('industry_optional')}</option>
              {INDUSTRY_CODES.map(v => (
                <option key={v} value={v}>{t(`industries.${v}`)}</option>
              ))}
            </select>
            <select
              aria-label={t('region_optional')}
              value={region}
              onChange={e => setRegion(e.target.value)}
              disabled={loading}
              className="min-h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 text-base text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:text-sm"
            >
              <option value="">{t('region_optional')}</option>
              {SCAN_REGIONS.map(v => (
                <option key={v} value={v}>{t(`regions.${v}`)}</option>
              ))}
            </select>
          </div>

          {loading && <p role="status" className="break-words text-sm text-muted-foreground">{t('scanning_homepage', { origin: scanningOrigin })}</p>}
          {error && (
            <p role="alert" className="rounded-lg bg-tone-danger-soft px-3 py-2 text-sm text-tone-danger-fg">{error}</p>
          )}

          <div className="flex flex-col items-center justify-between gap-3 border-t border-border pt-4 sm:flex-row-reverse">
            <button
              type="submit"
              disabled={loading}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary-accessible focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60 sm:w-auto"
            >
              {loading ? t('scanning') : t('run_scan')}
            </button>
            {quota.kind === 'metered' && quota.remaining !== null && (
              <p className="text-sm text-muted-foreground" data-testid="scans-left">
                {upgrade('scansLeft', { remaining: quota.remaining, limit: quota.limit })}
              </p>
            )}
          </div>
        </form>
      </div>}

      {!limit && !scanHistory.length && (
        <details className="rounded-2xl border border-border bg-card px-5 py-2">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-foreground">{t('how_it_works')}</summary>
          <ol className="list-decimal space-y-2 pb-3 pl-5 text-sm leading-6 text-muted-foreground">
            {[1, 2, 3, 4].map(step => <li key={step}>{t(`how_step_${step}`)}</li>)}
          </ol>
        </details>
      )}

      {scanHistory.length > 0 && (
        <section aria-labelledby="recent-scans">
          <h2 id="recent-scans" className="mb-3 text-lg font-bold text-foreground">{t('recent_scans')}</h2>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card px-4 shadow-e1">
            {scanHistory.map(entry => (
              <li key={entry.id}>
                <Link
                  href={guidedScanResultHref(lang, clientId, entry.id)}
                  className="group flex min-h-11 items-center justify-between gap-3 rounded-lg py-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                >
                  <span className="min-w-0">
                    <span className="block font-semibold text-foreground group-hover:underline [overflow-wrap:anywhere]">{entry.domain}</span>
                    <time dateTime={entry.created_at} className="text-xs text-muted-foreground">{formatDisplayDate(entry.created_at, locale)}</time>
                  </span>
                  <span className="flex shrink-0 items-center gap-2 font-semibold tabular-nums text-foreground">
                    {entry.score !== null && <span>{entry.score}<span className="text-xs font-normal text-muted-foreground"> / 100</span></span>}
                    {entry.score !== null && entry.grade && <span className="rounded-md bg-secondary px-2 py-1 text-xs">{entry.grade}</span>}
                    <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
