'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { guidedExecutiveReportHref } from '@/lib/operating-loop/links'
import { projectLoad } from '@/lib/integrations/weekly-review/planning'
import type { ExceptionSummary, Monitor, Workload } from '@/lib/integrations/weekly-review/types'

export function WeeklyRanking({ data, clientId, showAll }: { data: Monitor; clientId: string; showAll: () => void }) {
  const t = useTranslations('weeklyReview'), lang = useLocale()
  if (!data.ranking.length) return null
  return <section className="space-y-2 rounded-xl border border-border p-4" data-testid="weekly-ranking">
    <h3 className="font-semibold">{t('rankTitle')}</h3>
    <p className="text-xs text-muted-foreground">{t('rankInfo')}</p>
    <ol className="divide-y divide-border">
      {data.ranking.map((item, index) => {
        const draft = item.stage === 'review' || item.stage === 'accepted'
        const href = draft ? guidedExecutiveReportHref(lang, clientId, item.id) : '#weekly-' + item.id
        return <li key={item.id} className="flex items-start gap-3 py-3">
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-tone-info-soft text-sm font-bold text-tone-info-fg">{index+1}</span>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <a className="text-sm font-semibold text-primary-accessible underline underline-offset-4"
                href={href} onClick={() => { if (!draft) showAll() }}>{t('workAction.' + item.action)}</a>
              <span className={'text-xs font-semibold ' + (item.priority < 2 ? 'text-tone-warning-fg' : 'text-muted-foreground')}>
                {t('rankReason.' + item.reason)}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              {draft ? t(item.stage === 'accepted' ? 'rankAccepted' : 'rankReview') + ' · ' + item.date :
                t('due', { date: item.date })} · {t('rankCoverage', { classified: item.classified, available: item.available })}
              {' · '}{t('rankRef', { id: item.id.slice(0, 8) })}
            </p>
            <p className="text-xs text-muted-foreground">{item.comparable < 3 ? t('rankLimited') :
              t('rankHistory', { higher: item.higher, lower: item.lower, count: item.comparable })}</p>
          </div>
        </li>
      })}
    </ol>
  </section>
}

export function WeeklyForecast({ members }: { members: Workload[] }) {
  const t = useTranslations('weeklyReview')
  const [extra, setExtra] = useState(0)
  return <details data-testid="weekly-forecast" className="rounded-xl border border-border px-4 py-1 text-sm">
    <summary className="cursor-pointer py-3 font-semibold">{t('forecastTitle')}</summary>
    <p className="text-xs text-muted-foreground">{t('forecastInfo')}</p>
    <label className="my-3 flex flex-wrap items-center justify-between gap-2 font-medium">
      {t('forecastExtra')}
      <select value={extra} onChange={e => setExtra(Number(e.currentTarget.value))}
        className="min-h-11 min-w-24 rounded-lg border border-border bg-card px-2">
        {[0,1,2,3,4,5,10].map(n => <option value={n} key={n}>{n}</option>)}
      </select>
    </label>
    <ul className="max-h-[36rem] divide-y divide-border overflow-auto">
      {members.map(member => {
        const { weeks, arrivals } = member.forecast
        const series = projectLoad({ ...member.forecast, open: member.open, limit: member.limit }, extra)
        return <li className="space-y-2 py-3" key={member.id}>
          <div className="flex flex-wrap items-center justify-between gap-1">
            <h4 className="font-semibold">{member.name}</h4>
            <span className="text-xs text-muted-foreground">{weeks ?
              t('forecastBase', { count: arrivals, weeks }) : t('forecastScheduled')}</span>
          </div>
          <div className="grid grid-cols-3 gap-2 tabular-nums">{series.map(point =>
            <div key={point.days} className={'space-y-1 rounded-lg p-2 sm:p-3 ' +
              (point.excess ? 'bg-tone-warning-soft text-tone-warning-fg' : 'bg-muted/60')}>
              <p className="text-xs">{t('forecastDays', { days: point.days })}</p>
              <p className="font-semibold">{t('forecastOpen', { count: point.projected })}</p>
              <p className="text-xs">{point.excess ? t('forecastExcess', { count: point.excess }) :
                t(point.excess === null ? 'forecastUnlimited' : 'forecastWithin')}</p>
            </div>)}
          </div>
        </li>
      })}
    </ul>
  </details>
}

export function WeeklyResponse({ summary }: { summary: ExceptionSummary }) {
  const t = useTranslations('weeklyReview')
  return <section data-testid="weekly-response" className="space-y-3 rounded-xl bg-muted/60 p-4">
    <h3 className="font-semibold">{t('responseTitle')}</h3>
    <p className="text-xs text-muted-foreground">{t('responseTarget')}</p>
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {(['open','unassigned','overdue','timely','verified','closed'] as const).map(key => {
        const labels = { open:'responseOpen',unassigned:'responseUnassigned',overdue:'responseOverdue',
          timely:'responseTimely',verified:'responseVerified',closed:'responseClosed' }
        return <div key={key}><dt className="text-xs text-muted-foreground">{t(labels[key])}</dt>
          <dd className="mt-1 font-semibold tabular-nums">{key !== 'timely' ? summary[key] :
            summary.timed ? summary.timely + ' / ' + summary.timed : t('responseNone')}</dd>
        </div>
      })}
    </dl>
  </section>
}
