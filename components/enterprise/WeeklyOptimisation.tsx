'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { calibratedForecast, observedCalibration } from '@/lib/integrations/weekly-review/outlook'
import type { RankProfile } from '@/lib/integrations/weekly-review/planning'
import type { ClaimForecast, Customers, ExceptionSummary, Monitor } from '@/lib/integrations/weekly-review/types'

const control='min-h-11 rounded-lg border border-border bg-card px-3 font-semibold disabled:opacity-60'

export function RankingPolicy({data,busy,save}:{
  data:Monitor; busy:boolean; save:(profile:RankProfile)=>void
}) {
  const t=useTranslations('weeklyReview')
  const [selected,select]=useState(data.rankPolicy.profile)
  const [confirming,confirm]=useState('')
  const preview=data.rankOptions.find(option=>option.profile===selected)
  if (!preview || !data.manager) return null
  const signature=JSON.stringify([data.revision,data.rankPolicy.version,preview])
  const reviewing=signature===confirming
  const evidence=data.accuracy.optimisation
  return <details data-testid="rank-policy" className="rounded-lg border border-border px-3 text-sm">
    <summary className="cursor-pointer py-3 font-semibold">{t('optimiseTitle')} · {t('profile.'+data.rankPolicy.profile)}</summary>
    <p className="text-xs text-muted-foreground">{t('optimiseHelp')}</p>
    {data.rankPolicy.profile!=='evidence' && <div className="mt-2 rounded-lg bg-muted/60 p-3">
      <p className="text-xs">{t('profileEvidence',{gains:evidence.gains,losses:evidence.losses,weeks:evidence.weeks})}</p>
      {evidence.suggestion ? <>
        <p className="mt-1 text-xs">{t('profileReason',{n:evidence.laterLosses})}</p>
        <button type="button" className="min-h-11 font-semibold text-primary-accessible underline" disabled={busy}
          onClick={()=>{select(evidence.suggestion!);confirm('')}}>
          {t('profileSuggestion',{name:t('profile.'+evidence.suggestion)})}
        </button>
      </> : <p className="mt-1 text-xs text-muted-foreground">{t('profileHold')}</p>}
    </div>}
    <label className="my-2 flex flex-wrap items-center justify-between gap-2">{t('optimiseLabel')}
      <select disabled={busy} className={control} value={selected} onChange={e=>{
        select(e.target.value as RankProfile)
        confirm('')
      }}>
        {data.rankOptions.map(({profile})=><option key={profile} value={profile}>{t('profile.'+profile)}</option>)}
      </select>
    </label>
    <dl className="divide-y divide-border">
      {preview.rows.map((row,i)=><div key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <dt>{t('workAction.'+row.action)} <span className="text-xs text-muted-foreground">{t('rankRef',{id:row.id.slice(0,8)})}</span></dt>
        <dd className="font-semibold tabular-nums">{row.previous} → {i+1}</dd>
      </div>)}
    </dl>
    {selected!==data.rankPolicy.profile && <div className="flex flex-wrap items-center gap-2 py-3">
      {reviewing && <p className="w-full text-xs">{t('optimiseConfirmHelp')}</p>}
      {reviewing && <button disabled={busy} className={control} onClick={()=>confirm('')}>{t('cancel')}</button>}
      <button disabled={busy} className={control+' text-primary-accessible'} onClick={()=>{
        if (!reviewing) return confirm(signature)
        confirm('')
        save(selected)
      }}>{t(reviewing?'optimiseConfirm':'optimiseReview')}</button>
    </div>}
  </details>
}

export function RecoveryCauses({rows}:{rows:Customers['summary']['causes']}) {
  const t=useTranslations('weeklyReview')
  const label={overdue:'overdue',escalations:'escalations',exceptions:'exceptions',blocked:'blockedMeasures',
    unmeasured:'unmeasured',awaiting:'counts.drafts',dueSoon:'dueSoon',other:'causeOther'}
  return <details data-testid="recovery-causes" className="rounded-lg bg-card px-3">
    <summary className="cursor-pointer py-3 font-semibold">{t('causeTitle')}</summary>
    <p className="text-xs text-muted-foreground">{t('causeHelp')}</p>
    <ul className="divide-y divide-border">{rows.map(row=><li key={row.signal} className="space-y-2 py-3">
      <h5 className="font-semibold">{t(label[row.signal])}</h5>
      <div className="grid grid-cols-2 gap-2 text-xs tabular-nums md:grid-cols-4">
        <span>{t('causeVerified',{n:row.verified,total:row.started})}</span>
        {row.minutes!==null && <span>{t('causeTime',{n:row.minutes})}</span>}
        {row.elapsed>0 && <>
          <span>{t('causeSustained',{n:row.sustained,total:row.elapsed})}</span>
          <span>{row.repeated===null ? t('causeUnavailable'):t('causeRepeated',{n:row.repeated,total:row.observed})}</span>
        </>}
      </div>
      <p className="text-xs text-muted-foreground">{row.elapsed
        ? t('causeFollowup',{relapsed:row.relapsed,unknown:row.unknown}) : t('cohortWait')}</p>
    </li>)}</ul>
  </details>
}

export function AllocationEfficiency({results:r}:{results:Monitor['allocationResults']}) {
  const t=useTranslations('weeklyReview')
  if (!r?.total) return null
  return <details data-testid="allocation-efficiency" className="rounded-xl border border-border px-4 text-sm">
    <summary className="cursor-pointer py-3 font-semibold">{t('allocationEfficiency',{n:r.total})}</summary>
    <div className="grid gap-2 md:grid-cols-2">
      <div className="rounded-xl bg-muted/60 p-3">
        <p>{t('allocationTimely')}</p>
        <strong className="text-lg">{r.onTime+r.late ? r.onTime+' / '+(r.onTime+r.late) : t('notComparable')}</strong>
      </div>
      <div className="rounded-xl bg-muted/60 p-3">
        <p>{t('allocationStarted')}</p>
        <strong className="text-lg">{r.elapsed ? r.started+' / '+r.elapsed : t('notComparable')}</strong>
      </div>
    </div>
    <dl className="grid grid-cols-2 gap-2 py-3 sm:grid-cols-4">
      {(['pending','overdue','reassigned','replanned'] as const).map(key=><div key={key}>
        <dt className="text-xs text-muted-foreground">{t('moveState.'+key)}</dt>
        <dd className="font-semibold">{r[key]}</dd>
      </div>)}
    </dl>
    <p className="pb-3 text-xs text-muted-foreground">{t('efficiencyHelp')}</p>
  </details>
}

function limits(forecast:ClaimForecast) {
  return Math.max(0,forecast.predicted-forecast.radius!)+'–'+(forecast.predicted+forecast.radius!)
}

export function ForecastCalibration({summary,busy,save}:{
  summary:ExceptionSummary; busy:boolean; save:(forecast:ClaimForecast)=>void
}) {
  const t=useTranslations('weeklyReview')
  const format=new Intl.NumberFormat(useLocale(),{maximumFractionDigits:2})
  const choice=calibratedForecast(summary)
  const result=observedCalibration(summary.forecasts)
  const saved=summary.forecasts.some(row=>row.startsOn===summary.tomorrow)
  if (!choice && !summary.forecasts.length) return null
  return <details className="border-t border-border" data-testid="forecast-calibration">
    <summary className="cursor-pointer py-3 font-semibold">{t('calibrationTitle')}</summary>
    {choice && <div className="space-y-2 rounded-xl bg-muted/60 p-3">
      <p className="font-semibold">{t('calibrationPeriod',{date:choice.startsOn})}</p>
      <p>{t('calibrationEstimate',{n:choice.predicted,method:t('method.'+choice.method)})}</p>
      {choice.radius!==null ? <>
        <p className="font-semibold">{t('calibrationBand',{range:limits(choice),n:choice.samples})}</p>
        <p className="text-xs text-muted-foreground">{t('calibrationHelp')}</p>
      </> : <p className="text-xs">{t('forecastNotReady')}</p>}
      {saved ? <p className="text-tone-success-fg">{t('calibrationRecorded')}</p> : !summary.canRecord ?
        <p className="text-tone-warning-fg">{t('calibrationExpiry')}</p> :
        <button className={control+' text-primary-accessible'} disabled={busy} onClick={()=>save(choice)}>{t('calibrationSave')}</button>}
    </div>}
    {result.completed>0 && <div className="space-y-1 py-2 text-xs">
      <p>{t('calibrationScore',{n:result.completed,mae:format.format(result.mae!),bias:format.format(result.bias!)})}</p>
      {result.ranged>0 && <p>{t('calibrationCoverage',{n:result.covered,total:result.ranged})}</p>}
    </div>}
    <dl className="max-h-60 divide-y divide-border overflow-auto text-xs tabular-nums">
      {summary.forecasts.map(row=><div key={row.startsOn} className="flex flex-wrap justify-between gap-1 py-3">
        <dt>{row.startsOn} · {t('method.'+row.method)}</dt>
        <dd>{t('calibrationPoint',{n:row.predicted})}{row.radius!==null && ' ('+limits(row)+')'} · {row.actual===null
          ? t('calibrationPending') : t('calibrationActual',{n:row.actual})}</dd>
      </div>)}
    </dl>
  </details>
}
