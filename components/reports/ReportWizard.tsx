'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { ArrowLeft, ArrowRight, Check, FileText } from 'lucide-react'
import { ReportDocument } from '@/components/reports/ReportDocument'
import { guidedDurationBucket, trackGuidedEvent } from '@/lib/funnel-client'
import {
  guidedCombinedReportHref, guidedExecutiveReportHref, guidedMonthlyReportHref,
  guidedReportNewHref, hongKongMonthKey, isUuid,
} from '@/lib/operating-loop/links'
import {
  defaultSectionIds, REPORT_SECTION_OPTIONS, REPORT_TYPES, validateReportDraftInput,
  type ReportDraftInput, type ReportSection, type ReportType,
} from '@/lib/operating-loop/reports'
import { cn } from '@/lib/utils'

export interface ReportWizardBrand {
  id: string
  name: string
  domain?: string | null
}

export interface ReportWizardScan {
  id: string
  domain: string
  score: number | null
}

const STEPS = ['type', 'brand', 'sections', 'preview'] as const
type Step = (typeof STEPS)[number]

export function ReportWizard({
  locale, brands, scansByBrand = {}, initialBrandId, initialScanId, initialPeriod, initialType,
  availableTypes = REPORT_TYPES, onSubmit, telemetry = true,
}: {
  locale: string
  brands: readonly ReportWizardBrand[]
  scansByBrand?: Record<string, readonly ReportWizardScan[]>
  initialBrandId?: string
  initialScanId?: string
  initialPeriod?: string
  initialType?: ReportType
  availableTypes?: readonly ReportType[]
  onSubmit?: (input: ReportDraftInput) => Promise<void> | void
  telemetry?: boolean
}) {
  const t = useTranslations('operatingLoop')
  const router = useRouter()
  const types = availableTypes.length ? availableTypes : REPORT_TYPES
  const initialBrand = initialBrandId && brands.some(brand => brand.id === initialBrandId) ? initialBrandId : brands[0]?.id ?? ''
  const [step, setStep] = useState<Step>('type')
  const [type, setType] = useState<ReportType>(initialType && types.includes(initialType) ? initialType : types[0]!)
  const [brandId, setBrandId] = useState(initialBrand)
  const [period, setPeriod] = useState(initialPeriod ?? hongKongMonthKey())
  const [scanId, setScanId] = useState(initialScanId ?? '')
  const [title, setTitle] = useState('')
  const [sectionIds, setSectionIds] = useState<string[]>(() => defaultSectionIds(type))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const funnelLocale = locale === 'zh-HK' ? 'zh-HK' : 'en'
  const lastTrackedStep = useRef<Step | null>(null)
  const stepStartedAt = useRef<number | null>(null)

  useEffect(() => {
    if (!telemetry || lastTrackedStep.current === step) return
    const previous = lastTrackedStep.current
    lastTrackedStep.current = step
    const now = Date.now()
    const startedAt = stepStartedAt.current
    const durationBucket = previous && startedAt !== null ? guidedDurationBucket(now - startedAt) : undefined
    stepStartedAt.current = now
    trackGuidedEvent({
      name: 'guided_report_wizard_step',
      locale: funnelLocale,
      step,
      reportType: type,
      ...(durationBucket ? { durationBucket } : {}),
    })
  }, [step, type, funnelLocale, telemetry])

  const brand = brands.find(item => item.id === brandId)
  const brandScans = scansByBrand[brandId] ?? []
  const stepIndex = STEPS.indexOf(step)

  function chooseType(next: ReportType) {
    setType(next)
    setSectionIds(defaultSectionIds(next))
    setError(null)
  }

  const draft = useMemo<ReportDraftInput>(() => ({
    type,
    brandId,
    ...(type === 'monthly' ? { period } : {}),
    ...(type === 'scan' && scanId ? { scanId } : {}),
    ...(title.trim() ? { title: title.trim() } : {}),
    sectionIds,
  }), [type, brandId, period, scanId, title, sectionIds])

  function validate(current: Step): string | null {
    if (current === 'type' && !types.includes(type)) return 'reportType'
    if (current === 'brand') {
      if (!isUuid(brandId) || !brand) return 'reportBrand'
      if (type === 'monthly' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return 'reportPeriod'
      if (type === 'scan' && !scanId) return 'reportScan'
      const checked = validateReportDraftInput({ ...draft, brandId, scanId: type === 'scan' ? scanId : undefined })
      if (!checked.ok) return checked.error === 'period' ? 'reportPeriod' : checked.error === 'scan' ? 'reportScan' : 'reportBrand'
    }
    if (current === 'sections' && sectionIds.length === 0) return 'reportSections'
    return null
  }

  function next() {
    const failure = validate(step)
    if (failure) { setError(failure); return }
    setError(null)
    setStep(STEPS[Math.min(STEPS.length - 1, stepIndex + 1)]!)
  }

  function back() {
    setError(null)
    setStep(STEPS[Math.max(0, stepIndex - 1)]!)
  }

  async function submit() {
    const failure = validate('brand') ?? validate('sections')
    if (failure) { setError(failure); return }
    const checked = validateReportDraftInput(draft)
    if (!checked.ok) {
      setError(checked.error === 'period' ? 'reportPeriod' : checked.error === 'scan' ? 'reportScan' : checked.error === 'brand' ? 'reportBrand' : 'reportType')
      return
    }
    setPending(true)
    setError(null)
    try {
      if (onSubmit) {
        await onSubmit(checked.value)
        if (telemetry) {
          trackGuidedEvent({
            name: 'guided_report_wizard_completed',
            locale: funnelLocale,
            reportType: checked.value.type,
            durationBucket: guidedDurationBucket(stepStartedAt.current === null ? 0 : Date.now() - stepStartedAt.current),
          })
        }
        return
      }
      const input = checked.value
      const target = input.type === 'scan'
        ? guidedReportNewHref(locale, { brand: input.brandId, scanId: input.scanId, type: 'scan' })
        : input.type === 'monthly'
          ? guidedMonthlyReportHref(locale, input.brandId, input.period, { view: 'report' })
          : input.type === 'combined'
            ? guidedCombinedReportHref(locale, input.brandId)
            : guidedExecutiveReportHref(locale, input.brandId)
      router.push(target)
      if (telemetry) {
        trackGuidedEvent({
          name: 'guided_report_wizard_completed',
          locale: funnelLocale,
          reportType: input.type,
          durationBucket: guidedDurationBucket(stepStartedAt.current === null ? 0 : Date.now() - stepStartedAt.current),
        })
      }
    } catch {
      setError('reportCreate')
    } finally {
      setPending(false)
    }
  }

  const previewTitle = title.trim() || t(`reports.wizard.defaultTitle.${type}`, { brand: brand?.name ?? '' })
  const previewSections: ReportSection[] = REPORT_SECTION_OPTIONS
    .filter(option => sectionIds.includes(option.id))
    .map(option => ({
      id: option.id,
      kind: option.kind,
      title: t(option.labelKey),
      data: t('reports.wizard.previewBody'),
    }))

  return (
    <div className="min-w-0 space-y-5">
      <ol aria-label={t('reports.wizard.progressLabel')} className="flex flex-wrap gap-2 text-xs font-semibold">
        {STEPS.map((key, index) => (
          <li key={key} aria-current={key === step ? 'step' : undefined} className={cn(
            'inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 py-1',
            key === step ? 'border-primary bg-primary text-primary-foreground'
              : index < stepIndex ? 'border-tone-success/30 bg-tone-success-soft text-tone-success-fg'
                : 'border-border bg-card text-muted-foreground',
          )}>
            {index < stepIndex ? <Check aria-hidden="true" className="size-3.5" /> : <span aria-hidden="true">{index + 1}</span>}
            {t(`reports.wizard.steps.${key}`)}
          </li>
        ))}
      </ol>

      {error && <p role="alert" className="rounded-xl border border-tone-danger/40 bg-tone-danger-soft p-3 text-sm text-tone-danger-fg">{t(`reports.wizard.errors.${error}`)}</p>}

      <section aria-labelledby="report-wizard-step-title" className="min-w-0 space-y-4 rounded-2xl border border-border bg-card p-4 shadow-e1 sm:p-6">
        <h2 id="report-wizard-step-title" className="text-lg font-bold text-foreground">{t(`reports.wizard.headings.${step}`)}</h2>

        {step === 'type' && (
          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className="sr-only">{t('reports.wizard.headings.type')}</legend>
            {types.map(value => (
              <label key={value} className={cn(
                'flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors',
                type === value ? 'border-primary bg-primary/5' : 'border-border bg-background hover:bg-secondary',
              )}>
                <input type="radio" name="report-type" value={value} checked={type === value} onChange={() => chooseType(value)} className="mt-1" />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-foreground">{t(`reports.types.${value}`)}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">{t(`reports.typeDescriptions.${value}`)}</span>
                </span>
              </label>
            ))}
          </fieldset>
        )}

        {step === 'brand' && (
          <div className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-foreground">{t('reports.wizard.brandLabel')}</span>
              <select name="brand" value={brandId} onChange={event => { setBrandId(event.target.value); setScanId(''); setError(null) }}
                className="min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground">
                {brands.map(item => <option key={item.id} value={item.id}>{item.name}{item.domain ? ` · ${item.domain}` : ''}</option>)}
              </select>
            </label>
            {type === 'monthly' && (
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-foreground">{t('reports.wizard.periodLabel')}</span>
                <input type="month" name="period" value={period} onChange={event => setPeriod(event.target.value)}
                  className="min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground" />
              </label>
            )}
            {type === 'scan' && (
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-foreground">{t('reports.wizard.scanLabel')}</span>
                <select name="scanId" value={scanId} onChange={event => { setScanId(event.target.value); setError(null) }}
                  className="min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground">
                  <option value="">{t('reports.wizard.scanPlaceholder')}</option>
                  {brandScans.map(scan => <option key={scan.id} value={scan.id}>
                    {scan.domain}{scan.score != null ? ` · ${scan.score} / 100` : ''}
                  </option>)}
                </select>
                {brandScans.length === 0 && <span className="block text-xs text-muted-foreground">{t('reports.wizard.noScans')}</span>}
              </label>
            )}
            {(type === 'combined' || type === 'executive') && (
              <p className="text-sm text-muted-foreground">{t('reports.wizard.latestDataNote')}</p>
            )}
          </div>
        )}

        {step === 'sections' && (
          <div className="space-y-3">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-foreground">{t('reports.wizard.titleLabel')}</span>
              <input name="title" value={title} onChange={event => setTitle(event.target.value)} maxLength={160}
                placeholder={t(`reports.wizard.defaultTitle.${type}`, { brand: brand?.name ?? '' })}
                className="min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground" />
            </label>
            <fieldset className="grid gap-2 sm:grid-cols-2">
              <legend className="mb-1 text-sm font-medium text-foreground">{t('reports.wizard.sectionsLabel')}</legend>
              {REPORT_SECTION_OPTIONS.map(option => (
                <label key={option.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-background px-3 text-sm text-foreground">
                  <input
                    type="checkbox"
                    checked={sectionIds.includes(option.id)}
                    onChange={event => {
                      setSectionIds(current => event.target.checked
                        ? [...current, option.id]
                        : current.filter(id => id !== option.id))
                      setError(null)
                    }}
                  />
                  {t(option.labelKey)}
                </label>
              ))}
            </fieldset>
          </div>
        )}

        {step === 'preview' && (
          <div className="min-w-0 space-y-3">
            <p className="text-sm text-muted-foreground">{t('reports.wizard.previewNote')}</p>
            <ReportDocument
              locale={locale}
              mode="preview"
              reportType={type}
              telemetry={telemetry}
              title={previewTitle}
              brand={{ name: brand?.name ?? '', domain: brand?.domain }}
              periodLabel={type === 'monthly' ? period : undefined}
              state="draft"
              sections={previewSections}
              printable={false}
            />
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
          {stepIndex > 0 && (
            <button type="button" onClick={back} disabled={pending}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-4 text-sm font-semibold text-foreground hover:bg-secondary disabled:opacity-60">
              <ArrowLeft aria-hidden="true" className="size-4" />{t('reports.wizard.back')}
            </button>
          )}
          {step !== 'preview'
            ? <button type="button" onClick={next}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground hover:bg-primary-accessible">
                {t('reports.wizard.continue')}<ArrowRight aria-hidden="true" className="size-4" />
              </button>
            : <button type="button" onClick={() => void submit()} disabled={pending}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground hover:bg-primary-accessible disabled:opacity-60">
                <FileText aria-hidden="true" className="size-4" />
                {pending ? t('reports.wizard.creating') : t('reports.wizard.create')}
              </button>}
        </div>
      </section>
    </div>
  )
}
