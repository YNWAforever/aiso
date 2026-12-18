'use client'
import { useLocale, useTranslations } from 'next-intl'
import { cohortRates, type ActivationCohortsResponse } from '@/lib/admin/activation-cohorts-model'

export type ActivationCohortsState =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'ready'; result: ActivationCohortsResponse }

export function ActivationCohorts({
  state,
  onRetry,
}: {
  state: ActivationCohortsState
  onRetry: () => void
}) {
  const t = useTranslations('adminDirectory.activation.cohorts')
  const locale = useLocale()
  const missing = () => <span><span aria-hidden="true">{'\u2014'}</span><span className="sr-only">{t('missing')}</span></span>
  const weekDate = (week: string) => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${week}T00:00:00.000Z`))
  const timestamp = (value: string) => new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(new Date(value))
  const rateText = (count: number, total: number, rate: number | null) => (
    rate === null ? `${count} / ${total}` : `${count} / ${total} (${Math.round(rate * 100)}%)`
  )
  const retryClass = 'inline-flex min-h-11 min-w-11 items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600'
  return <details className="min-w-0 max-w-full rounded-xl border border-slate-200 bg-white p-4 text-slate-900">
    <summary className="min-h-11 min-w-0 cursor-pointer list-inside break-words py-3 font-medium focus-visible:outline-2 focus-visible:outline-blue-600">
      <span className="block">{t('title')}</span>
      <span className="block text-sm font-normal text-slate-600">{t('range')}</span>
    </summary>
    {state.status === 'loading' ? <p role="status">{t('loading')}</p>
      : state.status === 'unavailable' ? <div className="space-y-3"><p role="alert">{t('unavailable')}</p>
        <button type="button" onClick={onRetry} className={retryClass}>{t('retry')}</button></div>
      : <>
        <p className="mt-3 min-w-0 break-words">
          <time dateTime={state.result.observedAt}>{t('observedAt', { time: timestamp(state.result.observedAt) })}</time>
        </p>
        {state.result.rows.length === 0 ? <p className="mt-3 break-words">{t('empty')}</p>
          : <ul className="mt-4 grid min-w-0 gap-3">{state.result.rows.map(row => {
            const rates = cohortRates(row)
            const completion = rates.completion === null ? String(row.completed) : rateText(row.completed, row.matureRuns, rates.completion)
            return <li key={row.week} className="min-w-0 rounded-xl border border-slate-200 p-4">
              <article className="min-w-0">
                <h3 className="break-words text-base font-semibold"><time dateTime={row.week}>{weekDate(row.week)}</time></h3>
                <dl className="mt-3 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <div className="min-w-0"><dt className="text-xs font-medium text-slate-600">{t('brands')}</dt><dd className="break-words">{row.brands}</dd></div>
                  <div className="min-w-0"><dt className="text-xs font-medium text-slate-600">{t('firstUseful')}</dt><dd className="break-words">{rateText(row.usefulWithin7d, row.brands, rates.firstUseful)}</dd></div>
                  <div className="min-w-0"><dt className="text-xs font-medium text-slate-600">{t('median')}</dt><dd className="break-words">{row.medianHours === null ? missing() : row.medianHours}</dd></div>
                  <div className="min-w-0"><dt className="text-xs font-medium text-slate-600">{t('noStart')}</dt><dd className="break-words">{rateText(row.noStart, row.brands, rates.noStart)}</dd></div>
                  <div className="min-w-0"><dt className="text-xs font-medium text-slate-600">{t('matureRuns')}</dt><dd>{row.matureRuns}</dd></div>
                  <div className="min-w-0"><dt className="text-xs font-medium text-slate-600">{t('stillMaturing')}</dt><dd>{row.maturingRuns}</dd></div>
                  <div className="min-w-0">
                    <dt className="text-xs font-medium text-slate-600">{t('completed')}</dt>
                    <dd className="break-words">
                      {completion}
                      {row.unknown > 0 && <p className="mt-1 text-sm text-slate-600">{t('unknownRate')}</p>}
                      <p className="mt-2 text-sm"><span className="text-xs font-medium text-slate-600">{t('allAbsent')}</span> {row.allAbsent}</p>
                    </dd>
                  </div>
                  <div className="min-w-0"><dt className="text-xs font-medium text-slate-600">{t('unknown')}</dt><dd>{row.unknown}</dd></div>
                  <div className="min-w-0"><dt className="text-xs font-medium text-slate-600">{t('pending')}</dt><dd>{row.pending}</dd></div>
                  <div className="min-w-0"><dt className="text-xs font-medium text-slate-600">{t('partial')}</dt><dd>{row.partial}</dd></div>
                  <div className="min-w-0"><dt className="text-xs font-medium text-slate-600">{t('failed')}</dt><dd>{row.failed}</dd></div>
                  <div className="min-w-0"><dt className="text-xs font-medium text-slate-600">{t('blocked')}</dt><dd>{row.blocked}</dd></div>
                </dl>
              </article>
            </li>
          })}</ul>}
      </>}
    <p className="mt-3 min-w-0 break-words text-sm text-slate-600">{t('limitation')}</p>
  </details>
}
