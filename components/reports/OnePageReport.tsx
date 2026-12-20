import type { CSSProperties } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { CheckCircle2 } from 'lucide-react'
import type { HeatmapCheck } from '@/components/visuals/CheckHeatmap'
import { RevealHeatmap } from '@/components/visuals/reveal/RevealHeatmap'
import { RevealScoreRing } from '@/components/visuals/reveal/RevealScoreRing'
import { RevealObserver } from '@/components/visuals/reveal/RevealObserver'
import { getCheckActionCopy } from '@/lib/checkExplanations'
import { formatSignedScoreDelta } from '@/lib/score-display'
import { accessibleReportPrimaryColor, reportInitialsForeground } from '@/lib/reports/colors'
import type { ClientReportSnapshotV1, PublicClientReportSnapshot } from '@/lib/reports/types'
import { buildReportPage, reportPrintLayout, type ReportFixView } from '@/lib/view-models/report-page'
import { ReportTrend } from './ReportTrend'

export type OnePageReportBodyProps = {
  snapshot: ClientReportSnapshotV1 | PublicClientReportSnapshot
}

/**
 * The scan report body only: executive summary, score ring, trend, check
 * heatmap, top three fixes and methodology. The document title, brand,
 * prepared-by identity, dates, state and the print control are owned by
 * `ReportDocument`; this body never renders its own h1 or print button.
 */
export function OnePageReportBody({ snapshot }: OnePageReportBodyProps) {
  const t = useTranslations('reports')
  const page = useTranslations('reportPage')
  const checkNames = useTranslations('checks')
  const locale = useLocale()
  const view = buildReportPage(snapshot as ClientReportSnapshotV1)
  const primary = accessibleReportPrimaryColor(snapshot.branding.primaryColor)
  const onPrimary = reportInitialsForeground(primary)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
  const day = (iso: string) => date.format(new Date(iso))
  const heatmap: HeatmapCheck[] | null = view.heatmap?.map(tile => ({ ...tile, label: checkNames(tile.key) })) ?? null
  const delta = snapshot.score.delta
  const shortenFixes = reportPrintLayout(snapshot as ClientReportSnapshotV1).shortenFixes

  return (
    <div
      lang={snapshot.locale}
      className="one-page-report min-w-0 space-y-4 text-card-foreground print:space-y-0"
      style={{ '--report-primary': primary, '--report-on-primary': onPrimary } as CSSProperties}
      data-testid="one-page-report"
    >
      <RevealObserver />
      <p className="max-w-3xl whitespace-pre-wrap break-words rounded-2xl border border-border bg-card p-5 text-base leading-7 text-muted-foreground shadow-e1 sm:p-6 print:mt-0 print:rounded-none print:border-0 print:p-0 print:text-xs print:leading-5 print:shadow-none">
        <span className="sr-only">{t('executive_summary')}: </span>
        {snapshot.executiveSummary}
      </p>

      <div className="grid gap-4 md:grid-cols-2 print:grid-cols-3 print:gap-3 print:py-3">
        <section data-reveal aria-labelledby="report-score-heading" className="min-w-0 rounded-xl border border-border bg-card p-5 print:break-inside-avoid print:p-4">
          <h2 id="report-score-heading" className="text-sm font-semibold text-muted-foreground">{t('current_score')}</h2>
          <div className="mt-3 flex flex-wrap items-center gap-5 print:gap-3">
            <RevealScoreRing score={view.score.current} grade={view.score.grade} previous={view.score.previous} size="md" />
            <div className="min-w-0 flex-1 basis-40 space-y-2 text-sm leading-6 text-muted-foreground print:space-y-1 print:text-xs print:leading-5">
              <p className="font-semibold text-foreground">{t('grade', { grade: view.score.grade })}</p>
              <p>
                {view.comparisonState === 'baseline'
                  ? t('comparison_baseline')
                  : view.comparisonState === 'not_comparable'
                    ? t('comparison_not_comparable')
                    : t('comparison_delta', { delta: formatSignedScoreDelta(delta ?? 0) })}
              </p>
              {view.comparisonState === 'comparable' && snapshot.score.previousScanDate && (
                <p className="text-xs">{page('previous_scan', { date: day(snapshot.score.previousScanDate) })}</p>
              )}
              {view.comparisonState === 'comparable' && (
                <p className="text-xs">{page('changes_summary', view.changeCounts)}</p>
              )}
            </div>
          </div>
        </section>

        <section aria-labelledby="report-trend-heading" className="min-w-0 rounded-xl border border-border bg-card p-5 print:break-inside-avoid print:p-4">
          <h2 id="report-trend-heading" className="text-sm font-semibold text-muted-foreground">{page('trend_title')}</h2>
          <div className="mt-3">
            {view.trend
              ? <ReportTrend trend={view.trend} hasIncomparableScans={view.hasIncomparableScans} />
              : <p className="text-sm text-muted-foreground">{page('trend_none')}</p>}
          </div>
        </section>

        <section data-reveal aria-labelledby="report-heatmap-heading" className="min-w-0 rounded-xl border border-border bg-card p-5 print:break-inside-avoid print:p-4">
          <h2 id="report-heatmap-heading" className="text-sm font-semibold text-muted-foreground">{page('heatmap_title')}</h2>
          <div className="mt-3">
            {heatmap
              ? <RevealHeatmap checks={heatmap} />
              : <p className="text-sm text-muted-foreground">{page('heatmap_not_recorded')}</p>}
          </div>
        </section>

        <section aria-labelledby="report-fixes-heading" className="min-w-0 rounded-xl border border-border bg-card p-5 print:col-span-3 print:break-inside-avoid print:p-4">
          <h2 id="report-fixes-heading" className="text-sm font-semibold text-muted-foreground">{page('fixes_title')}</h2>
          {view.fixes.length ? (
            <ol className="mt-3 grid gap-4 print:grid-cols-3 print:gap-4">
              {view.fixes.map((fix, index) => <FixItem key={`${index}-${fix.key}`} fix={fix} index={index} locale={locale} shorten={shortenFixes} />)}
            </ol>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">{t('no_priority_fixes')}</p>
          )}
        </section>
      </div>

      <footer className="rounded-2xl border border-border bg-card p-5 shadow-e1 sm:p-6 print:rounded-none print:border-0 print:p-0 print:py-3 print:shadow-none">
        <p className="text-xs leading-5 text-muted-foreground">
          <span className="font-semibold text-foreground">{t('methodology')}: </span>
          {snapshot.methodology}
        </p>
      </footer>
    </div>
  )
}

function FixItem({ fix, index, locale, shorten }: { fix: ReportFixView; index: number; locale: string; shorten: boolean }) {
  const t = useTranslations('reports')
  const page = useTranslations('reportPage')
  const checkNames = useTranslations('checks')
  const action = fix.kind === 'check' ? getCheckActionCopy(fix.checkKey, locale) : null
  const title = fix.kind === 'check'
    ? action?.title ?? checkNames(fix.checkKey)
    : fix.titleCheckKey ? checkNames(fix.titleCheckKey) : fix.title
  const rationale = fix.kind === 'check' ? page(`fix_reason_${fix.reason}`, { check: checkNames(fix.checkKey) }) : fix.rationale
  const nextStep = fix.kind === 'check' ? action?.nextStep ?? null : fix.nextStep
  // Only an agency's own text can be long enough to need it (see reportPrintLayout).
  const cut = shorten && fix.kind === 'custom'

  return (
    <li className="flex min-w-0 items-start gap-3 print:break-inside-avoid">
      <span
        aria-hidden="true"
        className="flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold"
        style={{ backgroundColor: 'var(--report-primary)', color: 'var(--report-on-primary)' }}
      >
        {index + 1}
      </span>
      <div className="min-w-0">
        <h3 className="break-words font-semibold leading-6 print:text-sm">{title}</h3>
        <p className={`mt-1 break-words text-sm leading-6 text-muted-foreground print:text-xs print:leading-5 ${cut ? 'print:line-clamp-8' : ''}`}>{rationale}</p>
        {nextStep && (
          <p className="mt-1.5 flex min-w-0 items-start gap-2 text-sm leading-6 print:mt-1 print:text-xs print:leading-5">
            <CheckCircle2 aria-hidden="true" className="mt-1 size-4 shrink-0 text-primary-accessible" />
            <span className={`min-w-0 break-words ${cut ? 'print:line-clamp-3' : ''}`}><span className="font-medium">{page('next_step')}:</span> {nextStep}</span>
          </p>
        )}
        {cut && <p className="hidden text-xs italic text-muted-foreground print:block">{page('fix_shortened')}</p>}
        <p className="mt-1 text-xs font-medium text-muted-foreground">
          {t('expected_impact', { impact: t(`impact_${fix.impact}`) })}
        </p>
      </div>
    </li>
  )
}
