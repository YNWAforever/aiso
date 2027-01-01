'use client'

import { useLocale, useTranslations } from 'next-intl'
import { RecoveryCauses } from './WeeklyOptimisation'
import { guidedExecutiveReportHref } from '@/lib/operating-loop/links'
import type { Customers, DurabilityPoint, ExceptionSummary, Monitor, RecoveryRecord } from '@/lib/integrations/weekly-review/types'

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
  const validation = stats.validation
  const {gains}=stats
  const signed = new Intl.NumberFormat(lang,{signDisplay:'exceptZero',maximumFractionDigits:1})
  const { wins,sample,range,signal } = stats.confidence
  const percent = new Intl.NumberFormat(lang,{ style:'percent',maximumFractionDigits:1 })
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
    <div data-testid="weekly-confidence" className="space-y-2 rounded-lg border border-border p-3">
      <div className="flex flex-wrap justify-between gap-1 text-sm font-semibold">
        <h4>{t('confidenceTitle')}</h4>
        {range && <span className="tabular-nums">{percent.format(range.lower)} – {percent.format(range.upper)}</span>}
      </div>
      {range && <>
        <div className="relative h-2 rounded-full bg-muted" aria-hidden>
          <div className="absolute h-2 rounded-full bg-primary/50" style={{ left:range.lower*100+'%',width:(range.upper-range.lower)*100+'%' }} />
          <div className="absolute -top-1 left-1/2 h-4 border-l border-foreground" />
        </div>
        <div className="flex justify-between text-xs text-muted-foreground" aria-hidden>
          {[0,0.5,1].map(n => <span key={n}>{percent.format(n)}</span>)}
        </div>
        <p className="text-sm">{t('samplePairs',{ wins,sample })}</p>
      </>}
      <p className="text-xs text-muted-foreground">{t('confidenceState.'+signal)}</p>
    </div>
    <p className="text-sm">{t('rankTracking', { tracked:stats.tracked, awaiting:stats.awaiting, missing:stats.inconclusive })}</p>
    {decisive>0 && <section data-testid="rank-validation" className="space-y-2 rounded-lg border border-border p-3">
      <h4 className="text-sm font-semibold">{t('validationTitle')}</h4>
      {validation.matched ? <>
        <dl className="grid grid-cols-2 gap-3 text-xs">
          {(['ranked','baseline'] as const).map(key=><div key={key}>
            <dt>{t(key==='ranked'?'validationRanked':'validationBaseline')}</dt>
            <dd className="my-1 text-base font-semibold tabular-nums">{validation[key]} / {validation.matched}</dd>
            <div aria-hidden className="h-2 overflow-hidden rounded-full bg-border">
              <div className="h-full bg-primary" style={{width:100*validation[key]/validation.matched+'%'}} />
            </div>
          </div>)}
        </dl>
        <p className="text-xs">{t('validationDelta',{gained:validation.gained,lost:validation.lost})}</p>
          <details data-testid="ranking-gains" className="rounded-lg bg-muted/60 px-3 text-sm">
            <summary className="cursor-pointer py-3 font-semibold">
              {validation.matched<3 || gains.rate===null ? t('gainSmall',{net:signed.format(gains.net)}) :
                t('gainTitle',{points:signed.format(100*gains.rate),net:signed.format(gains.net)})}
            </summary>
            <div className="space-y-2 pb-3">
              <p className="text-xs text-muted-foreground">{t('gainBasis',{total:validation.matched,n:gains.changed})}</p>
              {gains.changedInterval ? <>
                <p>{t('gainRange',{low:percent.format(gains.changedInterval.lower),high:percent.format(gains.changedInterval.upper)})}</p>
                <p className="text-xs">{t('gainLater',{...gains.retested})}</p>
              </> : <p>{t('gainNoChanges')}</p>}
              <dl className="max-h-56 divide-y divide-border overflow-auto text-xs tabular-nums">
                {gains.weeks.map(week=><div key={week.week} className="flex flex-wrap justify-between gap-2 py-2">
                  <dt>{week.week}</dt><dd>{t('gainWeek',{...week})}</dd>
                </div>)}
              </dl>
            </div>
          </details>
      </> : <p className="text-sm">{t('validationEmpty')}</p>}
      <p className="text-xs text-muted-foreground">{t('validationHelp')}</p>
      <p className="text-xs text-muted-foreground">{t('validationExcluded',validation)}</p>
    </section>}
    {decisive>0 && <section data-testid="ranking-repeat" className="space-y-2 rounded-lg bg-muted/60 p-3">
      <h4 className="text-sm font-semibold">{t('repeatTitle')}</h4>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {(['consistent','changed','tied','waiting','inconclusive'] as const).map(key=>
          <div key={key}>
            <dt className="text-xs text-muted-foreground">{t('repeatState.'+key)}</dt>
            <dd className="font-semibold tabular-nums">{stats.later[key]}</dd>
          </div>)}
      </dl>
      <p className="text-xs text-muted-foreground">{t('repeatHelp')}</p>
    </section>}
    {stats.votesHelped + stats.votesHurt > 0 && <p className="text-sm">{t('voteImpact',{
      improved:stats.votesHelped, worse:stats.votesHurt,
    })}</p>}
    <div className="space-y-1 text-xs text-muted-foreground">
      <p>{t('pairExplanation')}</p>
      <p>{t('excludedPairs',{ pending:stats.pending, tied:stats.tied, missing:stats.insufficient })}</p>
    </div>
  </section>
}

export function WeeklyPrevention({ data, clientId, showAll }: {
  data: Monitor; clientId: string; showAll: () => void
}) {
  const t = useTranslations('weeklyReview'), lang = useLocale()
  if (!data.manager || !data.exceptions) return null
  const { approaching,warnings } = data.exceptions
  const tomorrow = new Date(Date.parse(data.today)+86400000).toISOString().slice(0,10)
  const unbooked = data.items.filter(item => item.stage !== 'done' && item.due>=data.today && item.due<=tomorrow &&
    (!item.scheduledAt || Date.parse(item.scheduledAt)+1800000<=Date.parse(data.asOf))).sort((a,b)=>a.due.localeCompare(b.due))
  if (!approaching && !warnings.length && !unbooked.length) return null
  const action = 'inline-flex min-h-11 items-center font-semibold text-primary-accessible underline'
  return <section data-testid="weekly-prevention" className="rounded-xl border border-border p-4 text-sm">
    <h3 className="font-semibold">{t('preventTitle')}</h3>
    <ul className="divide-y divide-border">
      {approaching>0 && <li className="flex flex-wrap items-center justify-between gap-x-3 py-1">
        <span className="text-tone-warning-fg">{t('claimRisk',{count:approaching})}</span>
        <a className={action} href="#weekly-exceptions">{t('reviewCases')}</a>
      </li>}
      {warnings.map(warning => <li key={warning.artifactId} className="flex flex-wrap items-center justify-between gap-x-3 py-2">
        <div>
          <p>{t('risk.'+warning.risk)}</p>
          <time className="text-xs text-muted-foreground" dateTime={warning.deadline}>
            {t(warning.risk==='draft' ? 'reviewUntil':'delayAt',{time:new Date(warning.deadline).toLocaleString(lang)})}
          </time>
        </div>
        <a href={guidedExecutiveReportHref(lang,clientId,warning.artifactId)} className={action}>{t('sourceReport')}</a>
      </li>)}
      {unbooked.length>0 && <li className="flex flex-wrap items-center justify-between gap-x-3 py-1">
        <span>{t('nearDeadline',{count:unbooked.length})}</span>
        <a href={'#weekly-'+unbooked[0].id} onClick={showAll} className={action}>{t('reviewSoonest')}</a>
      </li>}
    </ul>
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
    <RecoveryCauses rows={summary.causes} />
    {summary.meanMinutes !== null && <>
      <dl className="flex flex-wrap gap-x-8 gap-y-2">
        <div><dt className="text-xs text-muted-foreground">{t('recoveryMeasure.meanMinutes')}</dt>
          <dd className="font-semibold tabular-nums">{duration(summary.meanMinutes,t)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">{t('recoveryMeasure.withinWeek')}</dt>
          <dd className="font-semibold tabular-nums">{summary.withinWeek} / {summary.resolved}</dd></div>
      </dl>
      <h4 className="font-semibold">{t('durabilityTitle')}</h4>
      <div className="grid gap-2 sm:grid-cols-3" data-testid="durability">
        {summary.durability.map(point => <div key={point.days} className="space-y-2 rounded-lg bg-card p-3">
          <h5 className="font-semibold">{t('dayMark',{ days:point.days })}</h5>
          <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-1 lg:grid-cols-2">
            {(['sustained','relapsed','pending','unknown'] as const).map(key =>
              <div key={key} className="flex flex-wrap justify-between gap-x-1">
                <dt className="text-muted-foreground">{t('durable.' + key)}</dt>
                <dd className="font-semibold tabular-nums">{point[key]}</dd>
              </div>)}
          </dl>
        </div>)}
      </div>
      <p className="text-xs text-muted-foreground">{t('durabilityRule')}</p>
      <details className="rounded-lg bg-card px-3" data-testid="recovery-effectiveness">
        <summary className="cursor-pointer py-3 font-semibold">{t('cohortTitle')}</summary>
        <p className="mb-3 text-xs text-muted-foreground">{t('cohortHelp')}</p>
        {!summary.effectiveness.length && <p className="pb-3 text-xs">{t('cohortWait')}</p>}
        {[7,14,21].map(days=>{
          const rows=summary.effectiveness.filter(r=>r.days===days)
          if (!rows.length) return null
          return <section className="space-y-2 border-t border-border py-3" key={days}>
            <h5 className="font-semibold">{t('dayMark',{days})}</h5>
            <div className="grid gap-2 sm:grid-cols-2">
              {[true,false].map(assigned=>{
                const row=rows.find(entry=>entry.assigned===assigned)
                return <div className="space-y-1 rounded-lg bg-muted/60 p-3 text-xs" key={String(assigned)}>
                  <p className="font-semibold">{t(assigned?'cohortOwned':'cohortNone')}</p>
                  {row ? <>
                    <p className="text-sm tabular-nums">{t('durable.sustained')} {row.sustained} / {row.total}</p>
                    <div className="h-2 overflow-hidden rounded-full bg-border" aria-hidden>
                      <div className="h-full bg-primary" style={{width:100*row.sustained/row.total+'%'}} />
                    </div>
                    <p>{t('durable.relapsed')} {row.relapsed} · {t('durable.unknown')} {row.unknown}</p>
                  </> : <p>{t('cohortEmpty')}</p>}
                </div>
              })}
            </div>
          </section>
        })}
      </details>
    </>}
  </section>
}

export function RecoverySignals({ plan, checkpoints }: { plan: RecoveryRecord; checkpoints: DurabilityPoint[] }) {
  const t = useTranslations('weeklyReview')
  const next = checkpoints.find(point=>point.state==='pending')
  const labels = { overdue:'overdue',escalations:'escalations',exceptions:'exceptions',blocked:'blockedMeasures',
    unmeasured:'unmeasured',awaiting:'counts.drafts',dueSoon:'dueSoon' }
  return <div className="space-y-1 py-1 text-xs">
    <p>{t('checksSinceStart',{ n:plan.checks,time:duration(plan.elapsedMinutes,t) })}</p>
    {checkpoints.length > 0 && <ol className="flex flex-wrap gap-2 pt-1">
      {checkpoints.map(point => <li key={point.days} className="rounded-md bg-card px-2 py-1">
        {t('dayMark',{ days:point.days })} · <strong>{t('durable.'+point.state)}</strong>
      </li>)}
    </ol>}
    {next && <p className="text-muted-foreground">
      {t('nextWindow',{ start:new Date(next.opens).toISOString().slice(0,16).replace('T',' '),
        end:new Date(next.closes).toISOString().slice(0,16).replace('T',' ') })}
    </p>}
    {plan.checks > 0 && <ul className="flex flex-wrap gap-x-4 gap-y-1">
      {(Object.keys(labels) as (keyof typeof labels)[]).map(key => {
        const [a,b] = plan.signals[key]
        return a === b ? null : <li key={key}>{t(labels[key])} <strong>{a} → {b}</strong></li>
      })}
    </ul>}
  </div>
}
