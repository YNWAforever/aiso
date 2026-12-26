'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { calibratedForecast, correctionResults, forecastConfidence, forecastDrift, forecastReliability, methodAccuracy, observedCalibration, recalibration } from '@/lib/integrations/weekly-review/outlook'
import { trialAdvice, type TrialReason } from '@/lib/integrations/weekly-review/accuracy'
import type { RankProfile } from '@/lib/integrations/weekly-review/planning'
import type { ClaimForecast, Customers, ExceptionSummary, Monitor } from '@/lib/integrations/weekly-review/types'

const control='min-h-11 rounded-lg border border-border bg-card px-3 font-semibold disabled:opacity-60'

function RankingOutcomes({results}:{results:import('@/lib/integrations/weekly-review/ranking-outcomes').DecisionOutcomes}) {
  const t=useTranslations('weeklyReview')
  return <section data-testid="ranking-outcomes" className="space-y-2 rounded-lg bg-card p-3 text-xs">
    <h5 className="font-semibold">{t('rankOutcomesTitle')}</h5>
    <div className="grid gap-2 sm:grid-cols-2">
      {(['trial','decision'] as const).map(key=>{
        const stats=results[key]
        return <div key={key} className="space-y-1 rounded-lg bg-muted/60 p-2 tabular-nums">
          <h6 className="font-semibold">{t(key==='trial'?'outcomesTrial':'outcomesAfter')}</h6>
          {stats.started ? <>
            <p>{t('outcomesStarted',{n:stats.started})}</p>
            <p>{t('strategyMeasures',stats)}</p>
            {stats.higher>0 && <p>{t('outcomesLatest',stats)}</p>}
          </> : <p>{t('outcomesEmpty')}</p>}
        </div>
      })}
    </div>
    {results.actions.map(({action,trial,decision})=>{
      const ratio=(s:typeof trial)=>s.higher+s.unchanged+s.lower ?
        s.higher+' / '+(s.higher+s.unchanged+s.lower) : t('notComparable')
      return <p key={action}>{t('workAction.'+action)} · {t('outcomesComparable',{trial:ratio(trial),after:ratio(decision)})}</p>
    })}
    <p className="text-muted-foreground">{t('outcomesScope')}</p>
  </section>
}

function TrialResults({score}:{score:Monitor['accuracy']['trial']}) {
  const t=useTranslations('weeklyReview')
  const advice=trialAdvice(score)
  const percent=new Intl.NumberFormat(useLocale(),{style:'percent',maximumFractionDigits:1})
  const changed=score.gained+score.lost
  const signal=changed<3?'limited':score.gained===score.lost?'even':score.gained>score.lost?'ahead':'behind'
  return <div className="space-y-1 rounded-lg bg-card p-3 text-xs" data-testid="trial-results">
    <p className="font-semibold">{t('trialSignal.'+signal)} · {t('trialSample',{...score})}</p>
    <p className="tabular-nums">{t('trialCompared',{...score})}</p>
    <p className="text-muted-foreground">{t('trialExcluded',{...score})}</p>
    <p className="text-muted-foreground">{t('trialCriteria')}</p>
    {score.weeks!==undefined && <div className="space-y-1 border-t border-border pt-2">
      <p className="font-semibold">{t('decisionAdvice.'+advice.state)}</p>
      <p>{t('decisionSample',{n:advice.changed,weeks:score.weeks})}</p>
      {advice.range && <p>{t('decisionRange',{low:percent.format(advice.range.lower),high:percent.format(advice.range.upper)})}</p>}
      <p className="text-muted-foreground">{t('decisionBasis')}</p>
    </div>}
  </div>
}

export function RankingPolicy({data,busy,save,finish}:{
  data:Monitor; busy:boolean; save:(profile:RankProfile,days:number)=>void
  finish:(decision:'keep'|'restore',reason:TrialReason)=>void
}) {
  const t=useTranslations('weeklyReview')
  const [selected,select]=useState(data.rankPolicy.profile)
  const [confirming,confirm]=useState('')
  const [days,setDays]=useState(0)
  const [decision,choose]=useState<'keep'|'restore'>()
  const [reason,setReason]=useState<TrialReason|''>('')
  const [snapshot,setSnapshot]=useState('')
  const changed=snapshot!==JSON.stringify(data.accuracy.trial)
  const advice=trialAdvice(data.accuracy.trial)
  const preview=data.rankOptions.find(option=>option.profile===selected)
  if (!preview || !data.manager) return null
  const current=data.rankHistory[0]
  const trial=current?.kind==='trial' ? current : null
  const due=trial?.reviewAt && trial.reviewAt<=data.asOf
  const periods=[7,14,21].filter(n=>data.scheduleUntil && Date.parse(data.scheduleUntil)>Date.parse(data.asOf)+n*86400000)
  const signature=JSON.stringify([data.revision,data.rankPolicy.version,preview,days])
  const reviewing=signature===confirming
  const evidence=data.accuracy.optimisation
  return <details data-testid="rank-policy" className="rounded-lg border border-border px-3 text-sm">
    <summary className="cursor-pointer py-3 font-semibold">{t('optimiseTitle')} · {t('profile.'+data.rankPolicy.profile)}
      {trial && <span className={due?'text-tone-warning-fg':'text-muted-foreground'}> · {t(due?'trialDue':'trialRunning')}</span>}
    </summary>
    {trial?.reviewAt && trial.previous && <section className="mb-3 space-y-2 rounded-xl bg-tone-info-soft p-3" data-testid="policy-trial">
      <h4 className="font-semibold">{t('trialDate',{date:trial.reviewAt.slice(0,16).replace('T',' ')})}</h4>
      <p>{t('trialChange',{from:t('profile.'+trial.previous),to:t('profile.'+trial.profile)})}</p>
      <p className="text-xs">{t('trialHelp')}</p>
      <TrialResults score={data.accuracy.trial}/>
      <div className="flex flex-wrap gap-2">
        {decision ? <>
          <p className="w-full font-semibold">{t('trialDecision',{profile:t('profile.'+(decision==='keep'?trial.profile:trial.previous))})}</p>
          <label className="grid w-full gap-1">{t('decisionReason')}
            <select value={reason} className={control+' w-full min-w-0'} disabled={busy || changed}
              onChange={e=>setReason(e.target.value as TrialReason|'')}>
              <option value="">{t('decisionChoose')}</option>
              {advice.state===decision && <option value="evidence">{t('decisionWhy.evidence')}</option>}
              <option value="continuity">{t('decisionWhy.continuity')}</option>
              <option value="judgement">{t('decisionWhy.judgement')}</option>
            </select>
          </label>
          {changed && <p role="alert">{t('decisionChanged')}</p>}
          <button className={control} disabled={busy} onClick={()=>choose(undefined)}>{t('cancel')}</button>
          <button className={control} disabled={busy || !reason || changed}
            onClick={()=>reason && finish(decision,reason)}>{t('trialConfirm')}</button>
        </> : <>
          {(['keep','restore'] as const).map(option=><button key={option} className={control} disabled={busy}
            onClick={()=>{choose(option);confirm('');setReason('');setSnapshot(JSON.stringify(data.accuracy.trial))}}>
            {t(option==='keep'?'trialKeep':'trialRestore')}</button>)}
        </>}
      </div>
    </section>}
    <p className="text-xs text-muted-foreground">{t('optimiseHelp')}</p>
    <section data-testid="policy-history" className="my-3 space-y-2 rounded-lg bg-muted/60 p-3">
      <h4 className="font-semibold">{t('policyVersions')}</h4>
      <p className="text-xs text-muted-foreground">{t('policyVersionsHelp')}</p>
      <ol className="max-h-80 divide-y divide-border overflow-auto">
        {data.rankHistory.map(entry=>{
          const score=data.accuracy.scores.find(row=>row.version===entry.version)
          const active=entry.version===data.rankPolicy.version
          return <li key={entry.version} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="space-y-1">
              <p className="font-semibold">{t('policyNumber',{version:entry.version})} · {t('profile.'+entry.profile)}
                {entry.kind!=='manual' && ' · '+t('policyEvent.'+entry.kind)}
                {active && <span className="text-primary-accessible"> · {t('policyActive')}</span>}</p>
              {entry.recordedAt && <p className="text-xs text-muted-foreground">{entry.manager} · <time dateTime={entry.recordedAt}>
                {t('policyDate',{date:entry.recordedAt.slice(0,16).replace('T',' ')})}</time></p>}
              <p className="text-xs">{t('policySample',{started:score?.started ?? 0,matched:score?.matched ?? 0})}</p>
              {entry.reason && <p className="text-xs font-semibold">{t('decisionReason')} · {t('decisionWhy.'+entry.reason)}</p>}
              {entry.result && <TrialResults score={entry.result}/>}
              {entry.outcomes && <div data-testid={'ranking-outcomes-'+entry.version}><RankingOutcomes results={entry.outcomes}/></div>}
              {!!score?.matched && <p className="text-xs tabular-nums">{t('policyScore',{...score})}</p>}
            </div>
            {!active && entry.profile!==data.rankPolicy.profile &&
              <button type="button" disabled={busy} className={control} onClick={()=>{select(entry.profile);confirm('')}}>
                {t('policyReuse',{n:entry.version})}
              </button>}
          </li>
        })}
      </ol>
    </section>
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
      <label className="flex w-full flex-wrap items-center gap-2">{t('trialLabel')}
        <select className={control} value={days} disabled={busy} onChange={e=>{setDays(Number(e.target.value));confirm('')}}>
          <option value={0}>{t('trialOff')}</option>
          {periods.map(n=><option key={n} value={n}>{t('trialDays',{n})}</option>)}
        </select>
      </label>
      {days>0 && <p className="text-xs">{t('trialHelp')}</p>}
      {reviewing && <p className="w-full text-xs">{t('optimiseConfirmHelp')}</p>}
      {reviewing && <button disabled={busy} className={control} onClick={()=>confirm('')}>{t('cancel')}</button>}
      <button disabled={busy || !!decision || (days>0 && !periods.includes(days))} className={control+' text-primary-accessible'} onClick={()=>{
        if (!reviewing) return confirm(signature)
        confirm('')
        save(selected,days)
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
  const number=new Intl.NumberFormat(useLocale(),{maximumFractionDigits:1})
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
    <section className="space-y-2 border-t border-border py-3" data-testid="strategy-outcomes">
      <h5 className="font-semibold">{t('strategyResults')}</h5>
      <p className="text-xs text-muted-foreground">{t('strategyBasis')}</p>
      {r.strategies.map(row=><div key={row.strategy} className="space-y-1 rounded-lg bg-muted/60 p-3 text-xs tabular-nums">
        <h6 className="text-sm font-semibold">{t(row.strategy==='legacy'?'strategyLegacy':row.strategy)}
          {' · '+t('ownerTransfers',{n:row.total})}</h6>
        <p>{t('strategyTimely',{completion:row.onTime+row.late ? row.onTime+' / '+(row.onTime+row.late) : t('notComparable'),
          starts:row.elapsed ? row.started+' / '+row.elapsed : t('notComparable')})}</p>
        <p>{t('strategyWork',{grouped:row.grouped,pending:row.pending,overdue:row.overdue,
          reassigned:row.reassigned,replanned:row.replanned})}</p>
        {row.onTime+row.late>0 && <p>{t('strategyMeasures',row.outcomes)}</p>}
      </div>)}
    </section>
    <section className="space-y-2 border-t border-border py-3" data-testid="owner-performance">
      <h5 className="font-semibold">{t('ownerPerformance')}</h5>
      <p className="text-xs text-muted-foreground">{t('ownerPerformanceHelp')}</p>
      <ul className="max-h-96 divide-y divide-border overflow-auto">
        {r.owners.map(owner=><li key={owner.id} className="space-y-2 py-2">
          <p className="font-semibold">{owner.name} · {t('ownerTransfers',{n:owner.total})}</p>
          <dl className="grid grid-cols-2 gap-2 text-xs tabular-nums md:grid-cols-4">
            <div><dt className="text-muted-foreground">{t('ownerTimely')}</dt>
              <dd>{owner.onTime+owner.late ? owner.onTime+' / '+(owner.onTime+owner.late) : t('notComparable')}</dd></div>
            <div><dt className="text-muted-foreground">{t('ownerStart')}</dt>
              <dd>{owner.elapsed ? owner.started+' / '+owner.elapsed : t('notComparable')}</dd></div>
            <div><dt className="text-muted-foreground">{t('ownerMedian')}</dt>
              <dd>{owner.turnaroundMinutes===null ? t('notComparable') : owner.turnaroundMinutes<60 ?
                t('minutesShort',{n:owner.turnaroundMinutes}) :
                t('ownerHours',{n:number.format(owner.turnaroundMinutes/60)})}</dd></div>
            <div><dt className="text-muted-foreground">{t('ownerOpen')}</dt>
              <dd className={owner.overdue?'font-semibold text-tone-warning-fg':''}>{owner.pending+owner.overdue} / {owner.overdue}</dd></div>
          </dl>
          <p className="text-xs text-muted-foreground">{t('ownerChanges',{n:owner.reassigned,m:owner.replanned})}</p>
        </li>)}
      </ul>
    </section>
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
  const adjusted=choice && recalibration(choice,summary.forecasts)
  const [review,setReview]=useState('')
  const confirming=!!adjusted && JSON.stringify(adjusted)===review
  const corrections=correctionResults(summary.forecasts)
  const confidence=choice && forecastConfidence(choice,summary.forecasts)
  const percent=new Intl.NumberFormat(useLocale(),{style:'percent',maximumFractionDigits:1})
  const result=observedCalibration(summary.forecasts)
  const reliability=forecastReliability(summary.forecasts)
  const drift=forecastDrift(summary.forecasts,summary.tomorrow)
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
      {confidence && <section data-testid="forecast-confidence" className="space-y-2 rounded-lg bg-card p-3">
        <h5 className="font-semibold">{t('confidenceFor',{method:t('method.'+choice.method)})}</h5>
        <p className={confidence.above ? 'text-tone-warning-fg':''}>{t('rangeState.'+confidence.state)}</p>
        {confidence.interval && <>
          <p className="text-xs tabular-nums">{t('reliableRanges',{covered:confidence.covered,ranged:confidence.ranged,high:confidence.above,low:confidence.below})}</p>
          <p className="text-xs">{t('coverageInterval',{low:percent.format(confidence.interval.lower),high:percent.format(confidence.interval.upper)})}</p>
        </>}
        <p className="text-xs text-muted-foreground">{t('confidenceMethod')}</p>
      </section>}
      {adjusted && summary.canRecord && <section data-testid="forecast-adjustment" className="space-y-2 rounded-lg bg-card p-3">
        <h5 className="font-semibold">{t('adjustTitle')} · {choice.predicted} → {adjusted.predicted}</h5>
        <p className="text-xs">{t(adjusted.predicted>choice.predicted?'adjustUp':'adjustDown')}</p>
        <p className="text-xs text-muted-foreground">{t('adjustScope')}</p>
        {confirming ? <div className="flex flex-wrap gap-2">
          <button className={control} disabled={busy} onClick={()=>setReview('')}>{t('cancel')}</button>
          <button className={control} disabled={busy} onClick={()=>save(adjusted)}>{t('adjustConfirm',{n:adjusted.predicted})}</button>
        </div> : <button className={control} disabled={busy} onClick={()=>setReview(JSON.stringify(adjusted))}>{t('adjustReview')}</button>}
      </section>}
      {saved ? <p className="text-tone-success-fg">{t('calibrationRecorded')}</p> : !summary.canRecord ?
        <p className="text-tone-warning-fg">{t('calibrationExpiry')}</p> :
        !confirming && <button className={control+' text-primary-accessible'} disabled={busy} onClick={()=>save(choice)}>{t('calibrationSave')}</button>}
    </div>}
    {corrections.total>0 && <section data-testid="adjustment-results" className="space-y-1 border-b border-border py-3 text-xs">
      <h5 className="font-semibold">{t('adjustResults')}</h5>
      <p>{t('adjustCounts',corrections)}</p>
      {summary.forecasts.filter(row=>row.basePrediction!==undefined).map(row=><p key={row.startsOn}>
        {row.startsOn} · {row.basePrediction} → {row.predicted} · {row.actual===null?t('calibrationPending'):t('calibrationActual',{n:row.actual})}
      </p>)}
    </section>}
    {(result.completed>0 || !!summary.progress?.length) && <section className="mt-3 space-y-2 rounded-xl border border-border p-3" data-testid="method-accuracy">
      <h5 className="font-semibold">{t('methodTitle')}</h5>
      {summary.progress?.map(row=>{
        const point=summary.forecasts.find(f=>f.startsOn===row.startsOn)!
        const high=point.radius!==null && row.observed>point.predicted+point.radius
        return <div className="rounded-lg bg-muted/60 p-2 text-xs" key={row.startsOn}>
          <p>{t('methodProgress',{...row,n:point.predicted})}</p>
          {row.observed>point.predicted && <p className="text-tone-warning-fg">{t(high?'methodAbove':'methodExceeded')}</p>}
        </div>
      })}
      <p className="text-xs text-muted-foreground">{t('methodScope')}</p>
      {methodAccuracy(summary.forecasts,reliability.dates).map(row=><div key={row.method} className="space-y-1 border-t border-border pt-2 text-xs">
        <strong>{t('method.'+row.method)} · {t('methodCounts',{under:row.under,over:row.over,exact:row.exact})}</strong>
        <p>{t('calibrationScore',{n:row.completed,mae:format.format(row.mae!),bias:format.format(row.bias!)})}</p>
        {row.paired>0 && <p>{t('reliabilityWins',{n:row.paired,better:row.improved,worse:row.worse,same:row.paired-row.improved-row.worse})}</p>}
        {row.completed<3 && <p className="text-tone-warning-fg">{t('reliabilityLimited')}</p>}
      </div>)}
    </section>}
    {result.completed>0 && <section className="my-3 space-y-2 rounded-xl bg-muted/60 p-3 text-xs" data-testid="forecast-drift">
      <h5 className="text-sm font-semibold">{t('driftTitle')} · {t('driftState.'+drift.state)}</h5>
      {drift.direction!=='none' && <p className="font-semibold text-tone-warning-fg">{t('driftDirection.'+drift.direction)}</p>}
      {drift.delta!==null && <p>{t('driftMetrics',{prior:format.format(drift.previous.mae!),
        recent:format.format(drift.recent.mae!),bias:format.format(drift.recent.bias!),delta:format.format(drift.delta)})}</p>}
      <ol className="divide-y divide-border">{drift.periods.map(row=>
        <li key={row.startsOn} className="flex flex-wrap justify-between gap-1 py-2 tabular-nums">
          <span>{row.startsOn} · {t('method.'+row.method)}</span>
          <span>{t('driftResult',{predicted:row.predicted,actual:row.actual!,error:row.predicted-row.actual!})}</span>
        </li>)}</ol>
      {drift.mixed && <p>{t('driftMixed')}</p>}
      <p className="text-muted-foreground">{t('driftScope')}</p>
    </section>}
    {result.completed>0 && <div className="space-y-1 py-2 text-xs">
      <p>{t('calibrationScore',{n:result.completed,mae:format.format(result.mae!),bias:format.format(result.bias!)})}</p>
      {result.ranged>0 && <p>{t('calibrationCoverage',{n:result.covered,total:result.ranged})}</p>}
    </div>}
    {summary.forecasts.length>0 && <section data-testid="forecast-reliability" className="my-3 space-y-2 rounded-lg border border-border p-3">
      <h5 className="font-semibold">{t('reliabilityTitle')}</h5>
      <p className="text-xs text-muted-foreground">{t('reliabilityBasis',{used:reliability.completed,skipped:reliability.overlap})}</p>
      {reliability.paired>0 ? <>
        <dl className="grid grid-cols-2 gap-2">
          {(['forecastError','baselineError'] as const).map(key=><div key={key} className="rounded-lg bg-muted/60 p-2">
            <dt className="text-xs">{t(key)}</dt>
            <dd className="font-semibold tabular-nums">{format.format(reliability[key]!)}</dd>
          </div>)}
        </dl>
        <p className="text-xs">{t('reliabilityWins',{n:reliability.paired,better:reliability.improved,worse:reliability.worse,
          same:reliability.paired-reliability.improved-reliability.worse})}</p>
      </> : <p className="text-xs">{t('noBaseline')}</p>}
      {reliability.ranged>0 && <p className="text-xs">{t('reliableRanges',{covered:reliability.covered,
        ranged:reliability.ranged,low:reliability.lower,high:reliability.higher})}</p>}
      {reliability.completed<3 && <p className="text-xs text-tone-warning-fg">{t('reliabilityLimited')}</p>}
    </section>}
    <dl className="max-h-60 divide-y divide-border overflow-auto text-xs tabular-nums">
      {summary.forecasts.map(row=><div key={row.startsOn} className="flex flex-wrap justify-between gap-1 py-3">
        <dt>{row.startsOn} · {t('method.'+row.method)}
          {reliability.dates.includes(row.startsOn) && <span className="text-primary-accessible"> · {t('reliabilityUsed')}</span>}</dt>
        <dd>{t('calibrationPoint',{n:row.predicted})}{row.radius!==null && ' ('+limits(row)+')'} · {row.actual===null
          ? t('calibrationPending') : t('calibrationActual',{n:row.actual})}
          {row.standard!==null && ' · '+t('weeklyBenchmark',{n:row.standard})}</dd>
      </div>)}
    </dl>
  </details>
}
