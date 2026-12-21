'use client'

import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, FileText } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { PrintButton, PrintThemeGuard } from '@/components/reports/PrintButton'
import { ReportLogo } from '@/components/reports/ReportLogo'
import { trackGuidedEvent } from '@/lib/funnel-client'
import type { ActionLink } from '@/lib/operating-loop/contracts'
import type { ReportDocumentState, ReportSection } from '@/lib/operating-loop/reports'
import { accessibleReportPrimaryColor, reportInitialsForeground } from '@/lib/reports/colors'

const STATE_TONE: Record<ReportDocumentState, string> = {
  draft: 'border-border bg-muted text-muted-foreground',
  ready: 'border-tone-info/30 bg-tone-info-soft text-tone-info-fg',
  published: 'border-tone-success/30 bg-tone-success-soft text-tone-success-fg',
  shared: 'border-tone-success/30 bg-tone-success-soft text-tone-success-fg',
  approved: 'border-tone-success/30 bg-tone-success-soft text-tone-success-fg',
  revoked: 'border-tone-warning/40 bg-tone-warning-soft text-tone-warning-fg',
}

/** Document chrome accepts only same-origin API proxies for logo/contact links. */
function safeDocumentPath(value: string | null | undefined): string | null {
  return value && value.startsWith('/api/') && !value.startsWith('//') ? value : null
}

function hexColor(value: string | null | undefined): string | null {
  return typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value) ? value : null
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0]?.toUpperCase())
    .join('') || 'FA'
}

function valueText(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  return null
}

function SectionBody({ section }: { section: ReportSection }) {
  const data = section.data
  if (data === undefined || data === null) {
    return section.emptyState
      ? <div className="rounded-xl border border-dashed border-border bg-muted/30 p-4">
          <p className="text-sm font-semibold text-foreground">{section.emptyState.title}</p>
          {section.emptyState.body && <p className="mt-1 text-sm text-muted-foreground">{section.emptyState.body}</p>}
        </div>
      : null
  }
  const scalar = valueText(data)
  if (scalar !== null) return <p className="whitespace-pre-wrap break-words text-sm text-foreground">{scalar}</p>
  if (Array.isArray(data)) {
    const items = data.map(valueText).filter((value): value is string => value !== null)
    if (items.length) {
      return <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
        {items.map((item, index) => <li key={index} className="break-words">{item}</li>)}
      </ul>
    }
  }
  if (typeof data === 'object') {
    const entries = Object.entries(data as Record<string, unknown>)
      .map(([key, value]) => [key, valueText(value)] as const)
      .filter((entry): entry is readonly [string, string] => entry[1] !== null)
    if (entries.length) {
      return <dl className="grid gap-2 text-sm sm:grid-cols-2">
        {entries.map(([key, value]) => <div key={key} className="min-w-0">
          <dt className="text-xs font-semibold text-muted-foreground">{key}</dt>
          <dd className="break-words text-foreground">{value}</dd>
        </div>)}
      </dl>
    }
  }
  return section.emptyState
    ? <p className="text-sm text-muted-foreground">{section.emptyState.title}</p>
    : null
}

export interface ReportDocumentPreparedBy {
  name: string
  /** Optional same-origin `/api/...` logo proxy path; other values are ignored. */
  logoUrl?: string | null
  /** Optional safe contact action (same-origin `/api/...` path only). Hidden in print. */
  contact?: { label: string; href: string } | null
}

/**
 * The single document chrome for every report type: one title (h1), brand
 * header, prepared-by identity, period/state/watermark meta, the only print
 * control and the only safe action area. Bodies render sections only.
 */
export function ReportDocument({
  locale, mode, reportType, telemetry = true, title, brand, preparedBy, periodLabel, publishedAt, evidenceAt, meta,
  state, sections = [], actions, watermark, returnHref, printable = true, accentColor, printZoom, children,
}: {
  locale: string
  mode: 'preview' | 'edit' | 'public' | 'print'
  /** When provided, emits the redacted guided report-document view beacon. */
  reportType?: 'scan' | 'monthly' | 'combined' | 'executive'
  /** False for previews or fixtures that must not emit a journey beacon. */
  telemetry?: boolean
  title: string
  brand: { name: string; domain?: string | null }
  preparedBy?: ReportDocumentPreparedBy | null
  periodLabel?: string
  /** UTC medium date, rendered as the localized "Published …" line. */
  publishedAt?: string | null
  /** UTC medium date, rendered as the localized "Evidence captured …" line. */
  evidenceAt?: string | null
  /** Extra localized meta lines (for example a combined report's generated date). */
  meta?: readonly string[]
  state: ReportDocumentState
  sections?: readonly ReportSection[]
  actions?: readonly ActionLink[]
  watermark?: 'sample' | null
  returnHref?: string
  printable?: boolean
  /** Optional brand color for the header accent rule; non-hex values are ignored. */
  accentColor?: string | null
  /** A4 single-page zoom for scan reports (applied to the whole document in print only). */
  printZoom?: number
  children?: ReactNode
}) {
  const t = useTranslations('operatingLoop')
  const pageT = useTranslations('reportPage')
  const isPublic = mode === 'public'
  const showPrint = printable && mode !== 'edit'
  const trackedDocumentView = useRef<string | null>(null)
  useEffect(() => {
    if (!telemetry || !reportType) return
    const key = `${reportType}:${mode}`
    if (trackedDocumentView.current === key) return
    trackedDocumentView.current = key
    trackGuidedEvent({
      name: 'guided_report_document_viewed',
      locale: locale === 'zh-HK' ? 'zh-HK' : 'en',
      reportType,
      mode,
    })
  }, [locale, mode, reportType, telemetry])

  const accent = hexColor(accentColor)
  const primary = accessibleReportPrimaryColor(accent ?? '#1D4ED8')
  const onPrimary = reportInitialsForeground(primary)
  const logo = safeDocumentPath(preparedBy?.logoUrl)
  const contactHref = safeDocumentPath(preparedBy?.contact?.href)
  const contact = preparedBy?.contact && contactHref ? { label: preparedBy.contact.label, href: contactHref } : null
  const dateFormatter = new Intl.DateTimeFormat(locale === 'zh-HK' ? 'zh-HK' : 'en', { dateStyle: 'medium', timeZone: 'UTC' })
  const formatDate = (value: string | null | undefined) => {
    if (!value) return null
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? dateFormatter.format(new Date(parsed)) : null
  }
  const published = formatDate(publishedAt)
  const evidence = formatDate(evidenceAt)
  const metaLines = [periodLabel, published ? pageT('published', { date: published }) : null, evidence ? pageT('evidence', { date: evidence }) : null, ...(meta ?? [])]
    .filter((line): line is string => Boolean(line))
  const style: CSSProperties = {
    ...(printZoom && Number.isFinite(printZoom) ? ({ '--print-zoom': String(printZoom) } as CSSProperties) : {}),
    ...(accent ? ({ '--report-accent': accent } as CSSProperties) : {}),
  }
  const showActionArea = showPrint || Boolean(contact) || (!isPublic && Boolean(actions?.length))

  return (
    <article
      lang={locale}
      style={Object.keys(style).length ? style : undefined}
      data-report-document={mode}
      data-testid="report-document"
      className="mx-auto w-full min-w-0 max-w-5xl space-y-6 break-words text-foreground print:max-w-none print:space-y-0 print:p-0"
    >
      {printZoom && Number.isFinite(printZoom) ? (
        <style>{'@media print { @page { size: A4; margin: 12mm; } [data-report-document] { zoom: var(--print-zoom, 1); } }'}</style>
      ) : null}
      <PrintThemeGuard />
      {!isPublic && returnHref && (
        <div className="print:hidden">
          <Link href={returnHref} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary-accessible underline underline-offset-4">
            <ArrowLeft aria-hidden="true" className="size-4" />
            {t('reports.backToReports')}
          </Link>
        </div>
      )}
      <header
        style={accent ? { borderTopColor: accent, borderTopWidth: '4px' } : undefined}
        className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-border bg-card p-5 shadow-e1 sm:p-6 print:rounded-none print:border-0 print:p-0 print:pb-4 print:shadow-none"
      >
        <div className="min-w-0">
          {preparedBy && (
            <p className="mb-4 flex min-w-0 items-center gap-3 text-sm font-medium text-muted-foreground">
              <span
                className="relative flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl text-sm font-bold print:hidden"
                style={{ backgroundColor: primary, color: onPrimary }}
              >
                <span aria-hidden="true">{initials(preparedBy.name)}</span>
                {logo && <ReportLogo src={logo} alt={preparedBy.name} />}
              </span>
              <span className="min-w-0 break-words">{t('reports.preparedBy', { agency: preparedBy.name })}</span>
            </p>
          )}
          <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <FileText aria-hidden="true" className="size-4 text-primary-accessible print:hidden" />
            {brand.name}
          </p>
          {brand.domain && <p className="mt-0.5 break-all text-sm text-muted-foreground">{brand.domain}</p>}
          <h1 className="mt-3 break-words text-2xl font-black tracking-tight sm:text-3xl print:text-2xl">{title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            {metaLines.map((line, index) => <span key={`${index}:${line}`} className="text-muted-foreground">{line}</span>)}
            <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold print:hidden ${STATE_TONE[state]}`}>
              {t(`reports.states.${state}`)}
            </span>
            {watermark === 'sample' && (
              <span className="inline-flex items-center rounded-full border border-tone-warning/40 bg-tone-warning-soft px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-tone-warning-fg">
                {t('reports.sampleWatermark')}
              </span>
            )}
          </div>
        </div>
        {showActionArea && (
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            {contact && (
              <a
                href={contact.href}
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-background px-4 py-2 text-sm font-semibold text-foreground shadow-e1 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                {contact.label}
              </a>
            )}
            {!isPublic && actions?.map(action => (
              <Link
                key={`${action.href}:${action.label}`}
                href={action.href}
                className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-background px-4 py-2 text-sm font-semibold text-foreground shadow-e1 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                {action.label}
              </Link>
            ))}
            {showPrint && <PrintButton />}
          </div>
        )}
      </header>
      {children
        ? <div className="min-w-0 space-y-6 print:space-y-0">{children}</div>
        : sections.length > 0 && (
            <div className="min-w-0 space-y-6 print:space-y-4">
              {sections.map(section => (
                <section key={section.id} aria-labelledby={`report-section-${section.id}`} className="min-w-0 break-inside-avoid rounded-2xl border border-border bg-card p-5 shadow-e1 sm:p-6 print:rounded-none print:border-0 print:p-0 print:py-3 print:shadow-none">
                  <h2 id={`report-section-${section.id}`} className="text-lg font-bold text-foreground">{section.title}</h2>
                  <div className="mt-3 min-w-0">
                    <SectionBody section={section} />
                  </div>
                </section>
              ))}
            </div>
          )}
    </article>
  )
}
