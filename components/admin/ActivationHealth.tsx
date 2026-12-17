'use client'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import type { ActivationHealthRow, ActivationPage } from '@/lib/admin/activation-health-model'

const link = 'inline-flex min-h-11 min-w-11 items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600'

function weekDate(week: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${week}T00:00:00.000Z`))
}

function timestamp(value: string, locale: string) {
  return `${new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(value))} UTC`
}

function statusKey(row: ActivationHealthRow) {
  if (row.state === 'configure') return row.active === 0 ? 'statuses.configure' : 'statuses.configureReview'
  return `statuses.${row.state}`
}

export function ActivationHealth({ result, runsHref }: { result: ActivationPage; runsHref: string }) {
  const t = useTranslations('adminDirectory.activation')
  const locale = useLocale()
  const week = result.rows[0]?.week
  const missing = () => <span><span aria-hidden="true">—</span><span className="sr-only">{t('missing')}</span></span>
  const measure = (value: number | null) => value === null ? missing() : String(value)
  const savedExpected = (row: ActivationHealthRow) => row.saved === null || row.expected === null
    ? missing() : t('savedExpected', { saved: row.saved, expected: row.expected })
  const hint = (row: ActivationHealthRow) => row.state === 'blocked' ? t(`reasons.${row.reason ?? 'unknown'}`) : t(`hints.${row.state}`)
  const usefulTime = (value: string | null) => value ? <time dateTime={value}>{timestamp(value, locale)}</time> : missing()
  return <div className="min-w-0 max-w-full space-y-4">
    <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
      {week && <p className="min-w-0 break-words font-medium">{t('week', { date: weekDate(week, locale) })}</p>}
      <Link href={runsHref} className={link}>{t('accountRuns')}</Link>
    </header>
    <ul className="grid min-w-0 gap-3">{result.rows.map(row => <li key={row.id} className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 text-slate-900">
      <article className="min-w-0">
        <h3 className="break-words text-base font-semibold">{row.brand}</h3>
        <dl className="mt-3 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="min-w-0"><dt className="text-xs font-medium text-slate-600">{t('thisWeek')}</dt><dd className="break-words">{t(statusKey(row))}</dd></div>
          <div className="min-w-0"><dt className="text-xs font-medium text-slate-600">{t('saved')}</dt><dd className="break-words">{savedExpected(row)}</dd></div>
          <div className="min-w-0"><dt className="text-xs font-medium text-slate-600">{t('unclassified')}</dt><dd>{measure(row.unresolved)}</dd></div>
          <div className="min-w-0"><dt className="text-xs font-medium text-slate-600">{t('latestUsable')}</dt><dd className="break-words">{usefulTime(row.last_useful_at)}</dd></div>
        </dl>
        <details className="mt-3">
          <summary className="min-h-11 min-w-0 cursor-pointer break-words py-3 font-medium focus-visible:outline-2 focus-visible:outline-blue-600" aria-label={t('detailsFor', { brand: row.brand, id: row.id })}>
            {row.brand} · {t('details')}
          </summary>
          <dl className="mt-2 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
            <div><dt className="text-xs font-medium text-slate-600">{t('activeQuestions')}</dt><dd>{measure(row.active)}</dd></div>
            <div><dt className="text-xs font-medium text-slate-600">{t('classified')}</dt><dd>{measure(row.classified)}</dd></div>
            <div className="min-w-0"><dt className="text-xs font-medium text-slate-600">{t('firstUsable')}</dt><dd className="break-words">{usefulTime(row.first_useful_at)}</dd></div>
          </dl>
          <p className="mt-3 break-words text-sm text-slate-600">{hint(row)}</p>
        </details>
      </article>
    </li>)}</ul>
  </div>
}
