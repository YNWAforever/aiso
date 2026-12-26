'use client'

import { useLocale, useTranslations } from 'next-intl'
import type { Customers, ExceptionSummary, Monitor, RecoveryRecord } from '@/lib/integrations/weekly-review/types'

function duration(minutes: number, t: ReturnType<typeof useTranslations>) {
  if (minutes < 60) return t('minutesShort',{ n:minutes })
  if (minutes < 1440) return t('hoursShort',{ n:Math.floor(minutes/60),m:minutes%60 })
  return t('daysShort',{ n:Math.floor(minutes/1440),h:Math.floor(minutes%1440/60) })
}

export function WeeklyAccuracy({ stats }: { stats: Monitor['accuracy'] }) {
  const t = useTranslations('weeklyReview')
  const lang = useLocale()
  if (!stats.tracked) return null
  const decisive = stats.correct + stats.reversed
  return <section data-testid="weekly-accuracy" className="space-y-3 rounded-xl border border-border p-4">
    <h3 className="font-semibold">{t('accuracyTitle')}</h3>
    <div className="grid gap-2 sm:grid-cols-3">
      <div className="rounded-lg bg-tone-info-soft p-3 text-tone-info-fg">
        <p className="text-xs">{t('pairAccuracy')}</p>
        <p className="mt-1 text-lg font-bold tabular-nums">{decisive
          ? (decisive >= 3 ? new Intl.NumberFormat(lang,{ style:'percent' }).format(stats.correct/decisive) + ' · ' : '')
            + stats.correct + ' / ' + decisive
          : t('notComparable')}</p>
        {decisive > 0 && decisive < 3 && <p className="text-xs">{t('rankLimited')}</p>}
      </div>
      {stats.bands.map(row => <div key={String(row.first)} className="rounded-lg bg-muted/60 p-3">
        <p className="text-xs text-muted-foreground">{t(row.first ? 'topImproved' : 'othersImproved')}</p>
        <p className="mt-1 text-lg font-bold tabular-nums">{row.measured
          ? row.improved + ' / ' + row.measured : t('notComparable')}</p>
      </div>)}
    </div>
    <p className="text-sm">{t('rankTracking', { tracked:stats.tracked, awaiting:stats.awaiting, missing:stats.inconclusive })}</p>
    {stats.votesHelped + stats.votesHurt > 0 && <p className="text-sm">{t('voteImpact',{
      improved:stats.votesHelped, worse:stats.votesHurt,
    })}</p>}
    <div className="space-y-1 text-xs text-muted-foreground">
      <p>{t('pairExplanation')}</p>
      <p>{t('excludedPairs',{ pending:stats.pending, tied:stats.tied, missing:stats.insufficient })}</p>
    </div>
  </section>
}

export function WeeklyTrend({ rows }: { rows: ExceptionSummary['trend'] }) {
  const t = useTranslations('weeklyReview')
  if (!rows.some(row => row.claims)) return null
  return <section data-testid="weekly-trend" className="space-y-2">
    <h4 className="text-sm font-semibold">{t('claimTrend')}</h4>
    <ol className="grid grid-cols-2 gap-2 md:grid-cols-4">
      {rows.map(row => <li key={row.week} className="space-y-2 rounded-lg bg-card p-3 text-xs tabular-nums">
        <time className="font-semibold" dateTime={row.week}>{row.week}</time>
        {row.coverage === 'none' ? <p className="text-muted-foreground">{t('outsideGrant')}</p> : <>
          <p>{t('claimsCount',{ n:row.claims })}{row.coverage === 'partial' && ' · ' + t('partWeek')}</p>
          {row.timed ? <>
            <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-primary" style={{ width:100*row.timely/row.timed + '%' }} />
            </div>
            <p>{t('responseTimely')} {row.timely} / {row.timed}</p>
            {row.minutes !== null && <p className="text-muted-foreground">{t('claimMean',{ time:duration(row.minutes,t) })}</p>}
          </> : <p className="text-muted-foreground">{t('responseNone')}</p>}
        </>}
      </li>)}
    </ol>
  </section>
}

export function RecoveryOutcomes({ summary }: { summary: Customers['summary'] }) {
  const t = useTranslations('weeklyReview')
  if (!summary.episodes) return null
  return <section data-testid="recovery-outcomes" className="space-y-3 rounded-xl bg-muted/60 p-4 text-sm">
    <h3 className="font-semibold">{t('recoveryOutcomes')}</h3>
    <p>{t('episodeTotals', { resolved:summary.resolved, episodes:summary.episodes, repeats:summary.repeats })}</p>
    {summary.meanMinutes !== null && <>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {(['meanMinutes','withinWeek','sustained','relapsed','unobserved'] as const).map(key =>
          <div key={key}><dt className="text-xs text-muted-foreground">{t('recoveryMeasure.' + key)}</dt>
            <dd className="mt-1 font-semibold tabular-nums">{key === 'meanMinutes'
              ? duration(summary.meanMinutes!,t) : summary[key] + ' / ' + summary.resolved}</dd></div>)}
      </dl>
      <p className="text-xs text-muted-foreground">{t('followupRule')}</p>
    </>}
  </section>
}

export function RecoverySignals({ plan }: { plan: RecoveryRecord }) {
  const t = useTranslations('weeklyReview')
  const labels = { overdue:'overdue',escalations:'escalations',exceptions:'exceptions',blocked:'blockedMeasures',
    unmeasured:'unmeasured',awaiting:'counts.drafts',dueSoon:'dueSoon' }
  return <div className="space-y-1 py-1 text-xs">
    <p>{t('checksSinceStart',{ n:plan.checks,time:duration(plan.elapsedMinutes,t) })}</p>
    {plan.checks > 0 && <ul className="flex flex-wrap gap-x-4 gap-y-1">
      {(Object.keys(labels) as (keyof typeof labels)[]).map(key => {
        const [a,b] = plan.signals[key]
        return a === b ? null : <li key={key}>{t(labels[key])} <strong>{a} → {b}</strong></li>
      })}
    </ul>}
  </div>
}
