'use client'

import { createContext, useContext, useId, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, LoaderCircle } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import dynamic from 'next/dynamic'
import { trackFunnelEvent } from '@/lib/funnel-client'
import { getScanResultId, normalizeScanUrl, SCAN_REGIONS } from '@/lib/scan-input'
import { INDUSTRY_CODES } from '@/lib/onboarding/industry'

export { getScanResultId } from '@/lib/scan-input'

export type ScanFormProps = { lang: string }

// Load the full list of checks only after a visitor submits a scan.
const ScanProgress = dynamic(() => import('@/components/scan/ScanProgress'), { ssr: false })

export function normalizeSubmittedUrl(value: string): string {
  return normalizeScanUrl(value)
}

export function getScanSubmitLabelKey(hasFailed: boolean): 'cta' | 'retry_scan' {
  return hasFailed ? 'retry_scan' : 'cta'
}

// Match only known API failures; never show server diagnostics to visitors.
export function getScanErrorKey(status: number, payload: unknown) {
  const error = payload && typeof payload === 'object' && 'error' in payload ? payload.error : undefined
  if (status === 502 && error === 'SCAN_PAGE_UNAVAILABLE') return 'scan_page_unavailable'
  if (status === 400 && typeof error === 'string' && [
    'Invalid URL', 'Invalid URL format', 'URL must use HTTP or HTTPS without credentials',
    'URL must resolve to a public HTTP or HTTPS address',
  ].includes(error)) return 'url_invalid'
  if (status === 422 && error === 'SCAN_UNREACHABLE') return 'scan_unreachable'
  if (status === 403 && error === 'AUTHENTICATED_SCAN_UPGRADE_REQUIRED') return 'scan_upgrade_required'
  if (status === 429) return error === 'AUTHENTICATED_SCAN_LIMIT_REACHED' ? 'scan_quota_reached' : 'scan_rate_limited'
  if (status === 503) {
    if (error === 'Authentication service unavailable') return 'scan_auth_unavailable'
    if (error === 'Authenticated scan quota unavailable') return 'scan_quota_unavailable'
    return 'scan_unavailable'
  }
  if (status === 500 && (error === 'Insert returned no data' || error === 'Database error \u2014 check Neon configuration')) return 'scan_save_failed'
  return 'scan_error_action'
}

// The landing page has two forms. Both buttons share the same in-flight request lock.
function useScanSubmission() {
  const lock = useRef(false)
  const [activeForm, setActiveForm] = useState<string | null>(null)
  function begin(form: string) {
    if (lock.current) return false
    lock.current = true
    setActiveForm(form)
    return true
  }
  function finish() {
    lock.current = false
    setActiveForm(null)
  }
  return { activeForm, begin, finish }
}

const PageScan = createContext<ReturnType<typeof useScanSubmission> | null>(null)

export function ScanFormProvider({ children }: { children: ReactNode }) {
  const submission = useScanSubmission()
  return <PageScan.Provider value={submission}>{children}</PageScan.Provider>
}

const REGION_KEYS = {
  HK: 'hk',
  TW: 'tw',
  SG: 'sg',
  JP: 'jp',
  KR: 'kr',
  US: 'us',
  UK: 'uk',
  EU: 'eu',
  AU: 'au',
  CA: 'ca',
  global: 'global',
} as const

export function ScanForm({ lang }: ScanFormProps) {
  const t = useTranslations('home')
  const router = useRouter()
  const instanceId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const urlId = `scan-url-${instanceId}`
  const urlErrorId = `scan-url-error-${instanceId}`
  const optionsId = `scan-options-${instanceId}`
  const industryId = `scan-industry-${instanceId}`
  const regionId = `scan-region-${instanceId}`
  const urlInputRef = useRef<HTMLInputElement>(null)
  const [url, setUrl] = useState('')
  const [industry, setIndustry] = useState('')
  const [region, setRegion] = useState('')
  const [isExpanded, setIsExpanded] = useState(false)
  const [urlError, setUrlError] = useState('')
  const [status, setStatus] = useState('')
  const [statusIsError, setStatusIsError] = useState(false)
  const [hasFailed, setHasFailed] = useState(false)
  const [openingResult, setOpeningResult] = useState(false)
  const pageScan = useContext(PageScan)
  const standaloneScan = useScanSubmission()
  const submission = pageScan ?? standaloneScan
  const isSubmitting = submission.activeForm === urlId
  const busy = submission.activeForm !== null

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    if (hasFailed) trackFunnelEvent({ name: 'scan_retry_clicked', locale: lang === 'zh-HK' ? 'zh-HK' : 'en' })
    setUrlError('')
    setStatus('')
    setStatusIsError(false)

    let normalizedUrl: string
    try {
      normalizedUrl = normalizeSubmittedUrl(url)
    } catch (error) {
      setUrlError(error instanceof Error && error.message === 'empty_url' ? t('url_required') : t('url_invalid'))
      setHasFailed(true)
      urlInputRef.current?.focus()
      return
    }

    if (!submission.begin(urlId)) return
    setOpeningResult(false)
    setStatusIsError(false)
    setStatus(t('scan_loading'))

    try {
      const response = await fetch('/api/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: normalizedUrl,
          industry: industry || undefined,
          region: region || undefined,
        }),
      })

      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null)
        setStatusIsError(true)
        setStatus(t(getScanErrorKey(response.status, payload)))
        setHasFailed(true)
        submission.finish()
        return
      }
      const data: unknown = await response.json()
      const id = getScanResultId(data)
      setOpeningResult(true)
      trackFunnelEvent({
        name: 'scan_completed',
        locale: lang === 'zh-HK' ? 'zh-HK' : 'en',
        scanId: id,
      })
      setStatus(t('scan_complete'))
      router.push(`/${lang}/result/${id}`)
    } catch {
      setStatusIsError(true)
      setStatus(t('scan_error_action'))
      setHasFailed(true)
      submission.finish()
    }
  }

  return (
    <form className="w-full" onSubmit={handleSubmit} noValidate>
      <label htmlFor={urlId} className="mb-2 block text-sm font-semibold text-foreground">
        {t('website_url')}
      </label>
      <div className="flex flex-col gap-3 sm:flex-row">
        <input
          ref={urlInputRef}
          id={urlId}
          type="url"
          name="url"
          autoComplete="url"
          inputMode="url"
          value={url}
          onChange={(event) => {
            setUrl(event.target.value)
            if (urlError) setUrlError('')
          }}
          placeholder={t('placeholder')}
          disabled={busy}
          aria-invalid={Boolean(urlError)}
          aria-describedby={urlErrorId}
          className="h-12 min-w-0 flex-1 rounded-xl border-2 border-border bg-card px-4 text-base text-foreground shadow-sm outline-none transition-shadow placeholder:text-muted-foreground focus:border-primary focus:ring-4 focus:ring-primary/15 disabled:cursor-wait disabled:opacity-70"
        />
        <button
          data-cta="primary"
          type="submit"
          disabled={busy}
          className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-6 text-sm font-bold text-primary-foreground shadow-md shadow-primary/20 transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:translate-y-0 disabled:cursor-wait disabled:opacity-70"
        >
          {isSubmitting ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : null}
          {busy ? t('scanning') : t(getScanSubmitLabelKey(hasFailed))}
        </button>
      </div>
      <p id={urlErrorId} className={`mt-2 min-h-6 text-sm ${urlError ? 'font-medium text-destructive' : 'text-muted-foreground'}`}>
        {urlError || t('scan_homepage_scope')}
      </p>

      {isSubmitting && !openingResult && <ScanProgress />}

      <button
        type="button"
        hidden={isSubmitting}
        aria-expanded={isExpanded}
        aria-controls={optionsId}
        onClick={() => setIsExpanded((value) => !value)}
        className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg px-1 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <ChevronDown
          aria-hidden="true"
          className={`size-4 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
        />
        {t('personalise_toggle')}
      </button>

      <div id={optionsId} hidden={!isExpanded || isSubmitting} className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={industryId} className="mb-1.5 block text-sm font-medium text-foreground">
            {t('industry_placeholder')}
          </label>
          <select
            id={industryId}
            name="industry"
            value={industry}
            onChange={(event) => setIndustry(event.target.value)}
            disabled={busy}
            className="h-12 w-full rounded-xl border border-border bg-card px-3 text-sm text-foreground outline-none transition-shadow focus:border-primary focus:ring-4 focus:ring-primary/15"
          >
            <option value="">{t('select_not_specified')}</option>
            {INDUSTRY_CODES.map((value) => (
              <option key={value} value={value}>{t(value === 'energy_utilities' ? 'industry_energy' : `industry_${value}`)}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={regionId} className="mb-1.5 block text-sm font-medium text-foreground">
            {t('region_placeholder')}
          </label>
          <select
            id={regionId}
            name="region"
            value={region}
            onChange={(event) => setRegion(event.target.value)}
            disabled={busy}
            className="h-12 w-full rounded-xl border border-border bg-card px-3 text-sm text-foreground outline-none transition-shadow focus:border-primary focus:ring-4 focus:ring-primary/15"
          >
            <option value="">{t('select_not_specified')}</option>
            {SCAN_REGIONS.map((value) => (
              <option key={value} value={value}>{t(`region_${REGION_KEYS[value]}`)}</option>
            ))}
          </select>
        </div>
      </div>

      <p
        role="status"
        aria-live="polite"
        className={`mt-3 min-h-6 text-sm font-medium ${statusIsError ? 'text-destructive' : 'text-muted-foreground'}`}
      >
        {status}
      </p>
    </form>
  )
}
