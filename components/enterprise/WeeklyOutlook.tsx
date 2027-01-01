'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { adaptiveOutlook, calibratedForecast, utilisation } from '@/lib/integrations/weekly-review/outlook'
import type { Booking, WorkingHours } from '@/lib/integrations/weekly-review/optimizer'
import type { ClaimForecast, ExceptionSummary, Monitor } from '@/lib/integrations/weekly-review/types'
import { ForecastCalibration } from './WeeklyOptimisation'

function LoadBar({ reserved, suggested, capacity }: { reserved:number; suggested:number; capacity:number }) {
  return <div aria-hidden className="flex h-2 overflow-hidden rounded-full bg-border">
    <span className="bg-primary" style={{width:100*reserved/capacity+'%'}} />
    <span className="bg-tone-warning-fg" style={{width:100*suggested/capacity+'%'}} />
  </div>
}

export function WeeklyUtilisation({ data,hours,slots,showTitle }: {
  data:Monitor; hours:WorkingHours; slots:Booking[]; showTitle:boolean
}) {
  const t=useTranslations('weeklyReview'), locale=useLocale()
  const rows=utilisation(data,hours,slots)
  const percentages=new Intl.NumberFormat(locale,{style:'percent',maximumFractionDigits:1})
  const date=new Intl.DateTimeFormat(locale,{month:'short',day:'numeric',timeZone:'UTC'})
  return <section className="mb-3 space-y-2 rounded-xl bg-muted/60 p-3" data-testid="weekly-utilisation">
    {showTitle && <h4 className="font-semibold">{t('utilTitle')}</h4>}
    <p className="text-xs text-muted-foreground">{t('utilHours')}</p>
    {rows.length===0 && <p>{t('utilEmpty')}</p>}
    <div className="max-h-96 space-y-2 overflow-auto">
      {rows.map(row=><details key={row.id} className="rounded-lg bg-card px-3">
        <summary className="cursor-pointer py-3">
          <strong>{row.name}</strong> · {t('utilRate',{percent:percentages.format(row.reserved/row.available)})}
          <div className="my-2"><LoadBar reserved={row.reserved} suggested={row.suggested} capacity={row.available} /></div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums">
            <span className="text-primary-accessible">{t('utilBooked')} {row.reserved} / {row.available}</span>
            <span className="text-tone-warning-fg">{t('utilPreview')} {row.suggested}</span>
            <span>{t('utilFree')} {row.free}</span>
          </div>
        </summary>
        <div className="grid grid-cols-2 gap-2 pb-3 sm:grid-cols-4 lg:grid-cols-7">
          {row.days.map(day=><div key={day.date} className="space-y-1 rounded-lg bg-muted/60 p-2 text-xs">
            <time dateTime={day.date} className="font-semibold">{date.format(new Date(day.date))}</time>
            {day.capacity>0 ? <>
              <LoadBar reserved={day.booked} suggested={day.planned} capacity={day.capacity} />
              <p>{t('utilBooked')} {day.booked} / {day.capacity}</p>
              <p>{t('utilPreview')} {day.planned}</p>
            </> : <p className="text-muted-foreground">{t('utilNone')}</p>}
          </div>)}
        </div>
      </details>)}
    </div>
  </section>
}

export function ExceptionForecast({ summary,busy,record }: { summary:ExceptionSummary; busy:boolean; record:(choice:ClaimForecast)=>void }) {
  const t=useTranslations('weeklyReview')
  const locale=useLocale()
  const value=new Intl.NumberFormat(locale,{maximumFractionDigits:2})
  const {validation}=summary
  const [capacity,setCapacity]=useState('')
  const demand=adaptiveOutlook(summary)
  const forecast=calibratedForecast(summary)
  const active=summary.deadlines.at(-1)?.due || summary.overdue
  if (!demand && !active && !summary.trend.some(row=>row.claims)) return null
  const gap=demand && /^\d{1,5}$/.test(capacity) ? Math.max(0,demand.estimate-Number(capacity)) : null
  return <section data-testid="weekly-demand" className="space-y-3 rounded-lg bg-card p-3 text-sm">
    <h4 className="font-semibold">{t('firstDeadlines')}</h4>
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {summary.deadlines.map(({hours,due})=><div key={hours} className="rounded-lg bg-muted/60 p-2">
        <dt className="text-xs">{t('dueWithin',{hours})}</dt>
        <dd className="font-bold tabular-nums">{due}</dd>
      </div>)}
    </dl>
    <p className="text-xs text-muted-foreground">{t('deadlineHelp')}</p>
    <h4 className="border-t border-border pt-3 font-semibold">{t('demandTitle')}</h4>
    {!demand ? <p className="text-xs text-muted-foreground">{t('demandMissing')}</p> : <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <strong className="text-lg">{t('demandExpected',{n:demand.estimate})}</strong>
          <p className="text-xs text-muted-foreground">{t('demandRange',{n:demand.weeks,low:demand.low,high:demand.high})}</p>
        </div>
        <label className="grid gap-1 text-xs">{t('demandCapacity')}
          <input type="number" min={0} max={99999} step={1} value={capacity}
            className="min-h-11 w-32 rounded-lg border border-border bg-card px-2 text-sm"
            onChange={e=>setCapacity(e.target.value)} />
        </label>
      </div>
      {gap!==null && <p role="status" className={'font-medium '+(gap?'text-tone-warning-fg':'text-tone-success-fg')}>
        {gap ? t('demandShortfall',{n:gap}) : t('demandCovered')}
      </p>}
      {gap!==null && forecast && forecast.radius!==null && <p className="text-xs text-muted-foreground">
        {t('rangeStress',{upper:forecast.predicted+forecast.radius,shortfall:Math.max(0,forecast.predicted+forecast.radius-Number(capacity))})}
      </p>}
      <section className="space-y-2 rounded-lg bg-muted/60 p-3" data-testid="adaptive-forecast">
        <h5 className="font-semibold">{t('adaptiveTitle',{method:t('method.'+demand.method)})}</h5>
        <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {(['mean','recent','weighted'] as const).map(method=>{
            const mae=method==='mean'?validation?.mae:method==='recent'?validation?.baselineMae:validation?.weightedMae
            return <div key={method} className={'rounded-lg border bg-card p-2 '+(method===demand.method?'border-primary':'border-border')}>
              <dt className="text-xs">{t('method.'+method)}</dt>
              <dd className="text-lg font-semibold">{method==='mean'?demand.standard:demand.alternatives[method]}</dd>
              {mae!==undefined && <dd className="text-xs text-muted-foreground">{t('methodError',{n:value.format(mae)})}</dd>}
            </div>
          })}
        </dl>
        <p className="text-xs text-muted-foreground">{t('methodRule')}</p>
      </section>
      <div className="space-y-1 text-xs text-muted-foreground">
        {demand.timed>0 && <p>{t('demandLate',{late:demand.late,n:demand.timed})}</p>}
        {demand.backtest && <p>{t('demandPrevious',demand.backtest)}</p>}
        <p>{t('demandRule')}</p>
      </div>
    </>}
    <ForecastCalibration summary={summary} busy={busy} save={record} />
    <details className="border-t border-border" data-testid="forecast-validation">
      <summary className="cursor-pointer py-3 font-semibold">{t('forecastValidation')}</summary>
      {validation ? <div className="space-y-3">
        <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {(['mae','baselineMae','bias','wape'] as const).map(key=><div key={key} className="rounded-lg bg-muted/60 p-2">
            <dt className="text-xs">{t('errorMetric.'+key)}</dt>
            <dd className="mt-1 font-semibold tabular-nums">{key!=='wape' ? value.format(validation[key])
              : validation.wape===null ? t('notComparable') : new Intl.NumberFormat(locale,
                {style:'percent',maximumFractionDigits:1}).format(validation.wape)}</dd>
          </div>)}
        </dl>
        <p>{t('forecastUnder',{n:validation.under,total:validation.windows.length})}</p>
        <p className="text-xs text-muted-foreground">{t('forecastValidationHelp')}</p>
        <dl className="max-h-56 divide-y divide-border overflow-auto text-xs tabular-nums">
          {[...validation.windows].reverse().map(row=><div key={row.start} className="flex flex-wrap justify-between gap-1 py-2">
            <dt>{row.start} – {row.end}</dt>
            <dd>{t('forecastRow',row)}</dd>
          </div>)}
        </dl>
      </div> : <p className="text-xs text-muted-foreground">{t('forecastNotReady')}</p>}
    </details>
  </section>
}
