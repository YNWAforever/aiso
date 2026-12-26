'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { guidedExecutiveReportHref } from '@/lib/operating-loop/links'
import { projectLoad, type Ranked, type Vote } from '@/lib/integrations/weekly-review/planning'
import type { ClaimForecast, ExceptionSummary, Monitor, Workload } from '@/lib/integrations/weekly-review/types'
import { WeeklyTrend } from '@/components/enterprise/WeeklyInsights'
import { ExceptionForecast } from './WeeklyOutlook'

export function WeeklyRanking({ data, clientId, showAll, busy, rate }: {
  data: Monitor; clientId: string; showAll: () => void; busy: boolean; rate: (item: Ranked, vote: Vote) => void
}) {
  const t = useTranslations('weeklyReview'), lang = useLocale()
  const signed = new Intl.NumberFormat(lang, { signDisplay: 'exceptZero', maximumFractionDigits: 3 })
  if (!data.ranking.length) return null
  return <section className="space-y-2 rounded-xl border border-border p-4" data-testid="weekly-ranking">
    <h3 className="font-semibold">{t('rankTitle')}</h3>
    <p className="text-xs text-muted-foreground">{t(data.rankPolicy.profile==='evidence'?'optimiseEvidence':'rankInfo')}
      {' · '}{t('profile.'+data.rankPolicy.profile)}</p>
    <details className="rounded-lg bg-muted/60 px-3 text-sm" data-testid="ranking-sensitivity">
      <summary className="cursor-pointer py-3 font-semibold">{t('sensitivityTitle')}</summary>
      <p className="text-xs text-muted-foreground">{t('sensitivityHelp')}</p>
      <dl className="divide-y divide-border">
        {data.ranking.map(({id,action,reliability:r},i) =>
          <div key={id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <dt className="max-w-lg">{i+1} · {t('workAction.'+action)}</dt>
            <dd className="text-xs tabular-nums">
              <strong className={r.best===r.worst?'':'text-tone-warning-fg'}>
                {r.best===r.worst ? t('positionUnchanged') : t('positionRange',{best:r.best,worst:r.worst})}
              </strong>
              <p>{t('positionNoVotes',{n:r.withoutVotes})} · {t('historyChecks',{n:r.historyChecks})}</p>
            </dd>
          </div>)}
      </dl>
    </details>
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
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-xs tabular-nums">{t('rankSignal', {
                count: item.votes.votes, delta: signed.format(item.adjustment), score: signed.format(item.calibrated),
              })}</span>
              {data.canManage && item.jobId && <div role="group" aria-label={t('voteTitle')} className="flex gap-1">
                {(['raise','right','lower'] as const).map(vote =>
                  <button key={vote} aria-pressed={item.votes.mine === vote} disabled={busy || item.votes.mine === vote}
                    onClick={() => rate(item, vote)}
                    className="min-h-11 rounded-lg border border-border px-2 text-xs font-semibold enabled:hover:bg-muted aria-pressed:border-primary aria-pressed:bg-tone-info-soft aria-pressed:text-tone-info-fg">
                    {t('vote.' + vote)}
                  </button>)}
              </div>}
            </div>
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

export function WeeklyResponse({ summary, busy, save, record }: {
  record:(choice:ClaimForecast)=>void
  summary: ExceptionSummary; busy: boolean; save: (hours: number) => void
}) {
  const t = useTranslations('weeklyReview')
  const [target, setTarget] = useState(summary.target)
  return <section data-testid="weekly-response" className="space-y-3 rounded-xl bg-muted/60 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{t('responseTitle')}</h3>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label className="flex flex-wrap items-center gap-2">{t('responseTarget')}
          <select value={target} onChange={e => setTarget(Number(e.currentTarget.value))} disabled={busy}
            className="min-h-11 rounded-lg border border-border bg-card px-2">
            {[4,8,24,48].map(hours => <option key={hours} value={hours}>{t('responseHours', { hours })}</option>)}
          </select>
        </label>
        <button disabled={busy || target === summary.target} onClick={() => save(target)}
          className="min-h-11 rounded-lg border border-border bg-card px-3 font-semibold disabled:opacity-60">{t('saveTarget')}</button>
      </div>
    </div>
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
    {(summary.minutes !== null || summary.oldest !== null) && <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {summary.minutes !== null && <span>{t('responseAverage', { minutes: summary.minutes })}</span>}
      {summary.oldest !== null && <span>{t('responseWaiting', { minutes: summary.oldest })}</span>}
    </div>}
    {summary.breakdown.length > 0 && <ul className="divide-y divide-border rounded-lg bg-card px-3 text-sm">
      {summary.breakdown.map(row => <li key={row.category} className="flex flex-wrap items-center justify-between gap-2 py-3">
        <strong>{t('caseGroup.' + row.category)}</strong>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
          <span>{t('responseOpen')} {row.open}</span>
          <span className={row.overdue ? 'font-semibold text-tone-warning-fg' : ''}>{t('responseOverdue')} {row.overdue}</span>
          {row.timed > 0 && <span>{t('responseTimely')} {row.timely} / {row.timed}</span>}
          {row.minutes !== null && <span>{t('responseAverage', { minutes: row.minutes })}</span>}
        </div>
      </li>)}
    </ul>}
    <WeeklyTrend rows={summary.trend} />
    <ExceptionForecast summary={summary} busy={busy} record={record} />
  </section>
}
