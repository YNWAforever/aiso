'use client'

import {useEffect,useState} from 'react'
import {useTranslations} from 'next-intl'
import type {pilotReport} from '@/lib/integrations/weekly-review/pilot'
import {criteria,followUps,pilotAcceptance,type Delivery,type FollowUps,type PilotEntry} from '@/lib/integrations/weekly-review/pilot-governance'
import type {Finding,PilotReviewer} from '@/lib/integrations/weekly-review/pilot-governance'
import {nextExpiryChange} from '@/lib/integrations/weekly-review/pilot-expiry'
import {canReview,pilotHandover,reviewState} from '@/lib/integrations/weekly-review/pilot-handover'
import {WeeklyPeerReview} from './WeeklyPeerReview'
import type {Freshness} from '@/lib/integrations/weekly-review/handover-freshness'
import type {SetIssue} from '@/lib/integrations/weekly-review/delivery-set'
import {canCompare,type ReferenceCheck} from '@/lib/integrations/weekly-review/contract-recheck'
import {pilotChecklist,type ChecklistStatus} from '@/lib/integrations/weekly-review/pilot-checklist'

type Props={
  local:NonNullable<ReturnType<typeof pilotReport>>
  files:Delivery
  actions:FollowUps
  setActions:(actions:FollowUps)=>void
  disabled:boolean
  history:PilotEntry[]
  reviewers:PilotReviewer[]
  assign:(id:string|null,backup?:string)=>Promise<void>
  changed:boolean
  freshness?:Freshness
  fileCheck?:ReferenceCheck
  listCheck?:ChecklistStatus
  prepare:(action:'contract'|'capture'|'register'|'origin'|'candidate'|'adopt'|'dismiss'|'save'|'assessment'|'refresh'|'review'|'handover'|'brief'|'checkFile'|
    'comparisonFile'|'checkOriginals'|'checklist'|'checkListFile',
    file?:File|File[],findings?:Finding[],confirmed?:number[])=>Promise<void>
  setIssue?:SetIssue
  clear:()=>void
}
const button='inline-flex min-h-11 items-center rounded-lg border border-border bg-card px-3 font-semibold disabled:opacity-60'

export function WeeklyIntake({local,files,actions,setActions,disabled,prepare,clear,history,changed,freshness,reviewers,assign,setIssue,fileCheck,listCheck}:Props){
  const t=useTranslations('weeklyReview')
  const [tick,setTick]=useState(0)
  const now=Math.max(tick,Date.parse(local.observedAt))
  const assessment=pilotAcceptance(local,files,actions,history,now)
  const deadline=Math.min(nextExpiryChange(assessment?.reviewUntil??local.validUntil,now),...[files.contract,files.candidate,files.origin].map(item=>
    item && 'validUntil' in item?Date.parse(item.validUntil):Infinity).filter(value=>value>now))
  useEffect(()=>{
    if(!deadline || deadline>=Date.parse(local.validUntil)) return
    const expire=()=>{if(Date.now()>=deadline) setTick(Date.now())}
    const timer=setTimeout(expire,Math.max(0,deadline-Date.now()))
    document.addEventListener('visibilitychange',expire)
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',expire)}
  },[deadline,local.validUntil])
  const handover=pilotHandover(local,files,actions,history,now)
  if(!assessment || !handover) return null
  const checklist=pilotChecklist(handover,fileCheck?.status,now)
  const verified=listCheck==='current' && checklist.next!=='owners'?'expired':listCheck
  const reissue=assessment.checks.saved && (handover.independent==='inactive' || handover.independent==='returned')
  const {register:report,comparison,provenance}=assessment
  const {contract,capture,status,playback}=report.review
  const error=contract.status!=='matched'?contract.status:capture.status
  const pick=(kind:'contract'|'capture'|'candidate'|'origin')=><label className={button+' relative overflow-hidden focus-within:ring-2'}>
    {kind==='candidate'?t('assurance.compare'):kind==='origin'?t('assurance.pick'):t('intake.'+kind)}
    <input type="file" accept=".json,application/json" disabled={disabled} className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file) void prepare(kind,file)}}/>
  </label>
  return <>
    <section data-testid="intake" className="space-y-3 border-t border-border pt-3">
      <h6 className="font-semibold">6. {t('intake.title')}</h6>
      <p className="text-xs">{t('intake.scope')}</p>
      <div className="flex flex-wrap gap-2">
        {contract.status==='matched'?pick('candidate'):pick('contract')}
        {!files.contract && <label className={button+' relative overflow-hidden focus-within:ring-2'}>
          {t('deliverySet.pick')}
          <input type="file" multiple accept=".json,application/json" disabled={disabled}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            onChange={e=>{const group=Array.from(e.currentTarget.files??[]);e.currentTarget.value='';if(group.length) void prepare('contract',group)}}/>
        </label>}
        {contract.status==='matched' && !comparison && pick('capture')}
        {files.contract && <button type="button" disabled={disabled} onClick={clear}
          className="min-h-11 px-2 underline">{t('intake.clear')}</button>}
      </div>
      <div role="status" className="space-y-1 rounded-lg bg-muted/60 p-3 text-xs">
        <p className="font-semibold">{t('intake.state.'+status)}</p>
        {contract.source && <p>{t('intake.source.'+contract.source)} · {t('intake.summary',{
          revision:contract.revision!,pages:contract.pages,
        })}</p>}
        {capture.status==='matched' && <p>{t('intake.counts')}</p>}
        {error!=='missing' && error!=='matched' && <p className="text-tone-warning-fg">
          {t.has('intake.issue.'+error)?t('intake.issue.'+error):t('interopStatus.'+error)}
        </p>}
        {contract.findings.map((item,i)=><p key={i} className="break-words">{t('boundaryName.'+item.boundary)} ·
          {' '}<code>{item.field}</code> · {t('contractRule.'+item.rule)}</p>)}
      </div>
      {setIssue && <div role="alert" className="space-y-1 text-xs text-foreground">
        <b>{t('deliverySet.error.'+setIssue.status)}</b>
        {setIssue.status==='catalogue' && <>
          {setIssue.issues.map(issue=><p key={issue}>{t('schemaIssue.'+issue)}</p>)}
          {setIssue.findings.map((item,i)=><p key={i} className="break-words">{t('boundaryName.'+item.boundary)} ·
            {' '}<code>{item.field}</code> · {t('contractRule.'+item.rule)}</p>)}
        </>}
      </div>}
      <p className="text-xs text-muted-foreground">{t('intake.help')} {!files.contract && t('deliverySet.help')}</p>
      {files.contract && <p className="text-xs" data-testid="delivery-next">{t('intake.owner.'+report.intake.owner)} · {t('deliverySet.next.'+report.intake.next)}</p>}
      {files.contract && <div data-testid="delivery-catalogue" className="space-y-1 text-xs">
        <p className="font-semibold">{t('deliverySet.coverage.'+report.intake.catalogue.status)}</p>
        {report.intake.catalogue.status==='matched' && <>
          <p>{report.intake.catalogue.boundaries.map(name=>t('boundaryName.'+name)).join(' · ')}</p>
          <p>{t('deliverySet.scope')}</p>
        </>}
      </div>}
      {capture.status==='matched' && <details data-testid="capture-playback" className="rounded-lg bg-muted/60 p-3 text-xs">
        <summary className="cursor-pointer font-semibold">{t('brief.capture')} · {playback.passed.length} / 8 · {t('brief.'+playback.status)}</summary>
        <ul className="mt-2 grid gap-2 sm:grid-cols-2">{[...playback.passed,...playback.missing].map(key=>
          <li key={key}>{t('drillCase.'+key)} · {t(playback.passed.includes(key)?'assurance.yes':'assurance.no')}</li>)}</ul>
      </details>}
      {comparison && <div data-testid="revision" className="space-y-2 rounded-lg border border-border p-3 text-xs">
        {'from' in comparison && <p className="font-semibold">{t('assurance.delta',{from:comparison.from!,to:comparison.to!})}</p>}
        <p role="status">{t('assurance.comparison.'+comparison.status)}</p>
        {comparison.status==='rejected' && comparison.findings.map((item,i)=><p key={i} className="break-words">
          {t('boundaryName.'+item.boundary)} · <code>{item.field}</code> · {t('contractRule.'+item.rule)}</p>)}
        {comparison.status==='newer' && <p>
          {[comparison.pagesChanged && t('assurance.pages'),comparison.expiryChanged && t('assurance.expiry')].filter(Boolean).join(' · ') ||
            t('assurance.unchanged')} · {t('assurance.date',{date:comparison.candidateUntil.slice(0,16).replace('T',' ')})}
        </p>}
        <div className="flex flex-wrap gap-2">
          {comparison.status==='newer' && <button type="button" className={button} disabled={disabled}
            onClick={()=>prepare('adopt')}>{t('assurance.adopt')}</button>}
          <button type="button" className={button} disabled={disabled}
            onClick={()=>prepare('dismiss')}>{t('assurance.dismiss')}</button>
        </div>
      </div>}
      {capture.status==='matched' && !comparison && <div data-testid="origin" className="space-y-2 border-t border-border pt-3">
        <h6 className="font-semibold">{t('assurance.title')}</h6>
        <p className="text-xs">{t('assurance.help')}</p>
        {pick('origin')}
        <p role="status" className="text-xs font-medium">{t('assurance.origin.'+provenance.status)}</p>
      </div>}
      {canCompare(files,now) && <div className="space-y-2 rounded-lg border border-border p-3 text-xs" data-testid="contract-compare">
        <h6 className="font-semibold">{t('evidenceCheck.title')}</h6>
        <p>{t('evidenceCheck.help')}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={disabled} onClick={()=>prepare('comparisonFile')}>{t('evidenceCheck.save')}</button>
          <label className={button+' relative overflow-hidden focus-within:ring-2'}>{t('evidenceCheck.load')}
            <input type="file" accept=".json,application/json" disabled={disabled}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file) void prepare('checkOriginals',file)}}/>
          </label>
        </div>
        <p role="status" className="font-semibold">{t('evidenceCheck.status.'+(fileCheck?.status??'unchecked'))}</p>
        {!!fileCheck?.differences.length && <ul className="divide-y divide-border" data-testid="file-differences">
          {fileCheck.differences.map(({role,change})=><li key={role} className="flex flex-wrap justify-between gap-1 py-2">
            <b>{t('evidenceCheck.role.'+role)}</b> <span>{t('evidenceCheck.difference.'+change)}</span>
          </li>)}
        </ul>}
      </div>}
    </section>
    <section data-testid="governance" className="space-y-3 border-t border-border pt-3">
      <h6 className="font-semibold">{t('intake.governance')}</h6>
      <p className="text-xs">{t('assurance.scope')}</p>
      <div className="divide-y divide-border">
        {report.rows.map(row=><div key={row.gate} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <div className="min-w-0 space-y-1">
            <label htmlFor={'pilot-'+row.gate} className="font-medium">{t('pilotGate.'+row.gate)}</label>
            <p className="text-xs text-muted-foreground">{t('intake.owner.'+row.owner)}</p>
          </div>
          <select disabled={disabled} value={row.followUp} id={'pilot-'+row.gate}
            className="min-h-11 max-w-full rounded-lg border border-border bg-card px-2 text-sm"
            onChange={event=>{
              const value=followUps.find(item=>item===event.target.value)
              if(value) setActions({...actions,[row.gate]:value})
            }}>
            {followUps.map(value=><option value={value} key={value}>{t('intake.action.'+value)}</option>)}
          </select>
        </div>)}
      </div>
      <p className="text-xs">{t('intake.expires',{time:assessment.reviewUntil.slice(0,16).replace('T',' ')})}</p>
      <button type="button" className={button} disabled={disabled} onClick={()=>prepare('register')}>{t('intake.export')}</button>
    </section>
    <section data-testid="pilot-history" className="space-y-3 border-t border-border pt-3">
      <h6 className="font-semibold">{t('assurance.history')}</h6>
      <p className="text-xs">{t('intake.registerHelp')}</p>
      {changed && <p className="text-xs text-tone-warning-fg" role="alert">{t('assurance.changed')}</p>}
      <p className="text-xs text-muted-foreground">{t('freshness.privacy')}</p>
      <button type="button" className={button} disabled={disabled || !assessment.checks.revision || !assessment.checks.pair ||
        ['renew','renewing','takeOver','owned'].includes(handover.next) || handover.pair==='different' || (assessment.checks.saved && !reissue)}
        onClick={()=>prepare('save')}>{t(reissue?'peer.resubmit':'assurance.save')}</button>
      <div aria-live="polite" className="space-y-2 text-xs">
        {!history.length && <p>{t('assurance.empty')}</p>}
        {history.map(entry=><details key={entry.version} className="rounded-lg bg-muted/60 p-3">
          <summary className="cursor-pointer font-semibold">
            {t('assurance.version',{version:entry.version,revision:entry.contractRevision})}
            <span className="mt-1 block font-normal">
              {t('intake.source.'+entry.source)} · {t(entry.current?'assurance.current':'assurance.previous')} ·
              {' '}{t('assurance.recorded',{date:entry.recordedAt.slice(0,16).replace('T',' ')})}
            </span>
          </summary>
          <p className="mt-2 font-medium">{t('peer.status.'+reviewState(entry))}
            {entry.review && ' · '+t('assurance.recorded',{date:entry.review.recordedAt.slice(0,16).replace('T',' ')})}
          </p>
          {entry.renewedFrom && <p className="mt-1">{t('assignment.renewed',{n:entry.renewedFrom})}</p>}
          <dl className="mt-2 space-y-2">{report.rows.map((row,i)=><div key={row.gate} className="flex flex-wrap justify-between gap-1">
            <dt>{t('pilotGate.'+row.gate)}</dt><dd>{t('intake.action.'+entry.actions[i])}
              {entry.review && ' · '+t('peer.finding.'+entry.review.findings[i])}</dd>
          </div>)}</dl>
        </details>)}
      </div>
    </section>
    <section data-testid="pilot-acceptance" className="space-y-3 border-t border-border pt-3">
      <h6 className="font-semibold">{t('assurance.assessment')}</h6>
      <p role="status" className="text-sm font-semibold text-tone-warning-fg">{t('assurance.result.'+assessment.exercise)}</p>
      <dl className="grid gap-2 text-xs sm:grid-cols-2">{criteria.map(key=><div key={key}
        className="flex flex-wrap items-center justify-between gap-1 rounded-lg bg-muted/60 p-2">
        <dt>{t('assurance.check.'+key)}</dt>
        <dd className="font-semibold">{t(assessment.checks[key]?'assurance.yes':'assurance.no')}</dd>
      </div>)}</dl>
      <button type="button" className={button} disabled={disabled} onClick={()=>prepare('assessment')}>{t('assurance.export')}</button>
      <details className="rounded-lg bg-muted/60 p-3 text-xs" data-testid="pilot-checklist">
        <summary className="cursor-pointer font-semibold">{t('evidenceCheck.checklist')}</summary>
        <p className="mt-2 font-medium">{t('evidenceCheck.next.'+checklist.next)}</p>
        <p className="mt-1">{t('evidenceCheck.pending')}</p>
        <ul className="my-2 divide-y divide-border">{checklist.decisions.map(row=><li key={row.gate}
          className="flex flex-wrap justify-between gap-1 py-2">
          <span>{t('pilotGate.'+row.gate)}</span><span>{t('intake.owner.'+row.owner)} · {t('intake.action.'+row.followUp)}</span>
        </li>)}</ul>
        <div className="flex flex-wrap gap-2">
          <button className={button} type="button" disabled={disabled} onClick={()=>prepare('checklist')}>{t('evidenceCheck.export')}</button>
          <label className={button+' relative overflow-hidden focus-within:ring-2'}>{t('evidenceCheck.verify')}
            <input type="file" accept=".json,application/json" disabled={disabled}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file) void prepare('checkListFile',file)}}/>
          </label>
        </div>
        <p className="mt-2">{t('evidenceCheck.checkHelp')}</p>
        {verified && <p role="status" className="mt-2 font-semibold" data-testid="checklist-result">{t('evidenceCheck.checked.'+verified)}</p>}
      </details>
    </section>
    <WeeklyPeerReview key={[history[0]?.version,history[0]?.authored,history[0]?.assignment?.version,
      history[0]?.assignment?.state,handover.independent,handover.pair,assessment.checks.revision].join('-')}
      reviewers={reviewers} assign={assign} observedAt={local.observedAt}
      entry={history[0]} handover={handover} eligible={canReview(history[0],assessment)}
      disabled={disabled} refresh={()=>prepare('refresh')} review={(values,confirmed)=>prepare('review',undefined,values,confirmed)}
      freshness={tick>Date.parse(local.observedAt)?undefined:freshness} compare={file=>prepare('checkFile',file)}
      download={()=>prepare('handover')} brief={()=>prepare('brief')}/>
  </>
}
