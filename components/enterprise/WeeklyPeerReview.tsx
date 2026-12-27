'use client'

import {useState} from 'react'
import {useTranslations} from 'next-intl'
import {reviewFindings,type Finding,type PilotEntry,type PilotReviewer} from '@/lib/integrations/weekly-review/pilot-governance'
import {expiryState} from '@/lib/integrations/weekly-review/pilot-expiry'
import {validFindings,type pilotHandover} from '@/lib/integrations/weekly-review/pilot-handover'
import type {Freshness} from '@/lib/integrations/weekly-review/handover-freshness'

type Props={
  entry?:PilotEntry
  reviewers:PilotReviewer[]
  assign:(id:string|null,backup?:string)=>Promise<void>
  observedAt:string
  handover:NonNullable<ReturnType<typeof pilotHandover>>
  eligible:boolean
  disabled:boolean
  refresh:()=>Promise<void>
  review:(findings:Finding[],confirmed:number[])=>Promise<void>
  freshness?:Freshness
  compare:(file:File)=>Promise<void>
  download:()=>Promise<void>
  brief:()=>Promise<void>
}
const button='inline-flex min-h-11 items-center justify-center rounded-lg border border-border bg-card px-3 font-semibold disabled:opacity-60'

export function WeeklyPeerReview({entry,handover,eligible,disabled,refresh,review,download,brief,freshness,compare,
  reviewers,assign,observedAt}:Props){
  const t=useTranslations('weeklyReview')
  const [selected,setSelected]=useState('')
  const [backup,setBackup]=useState('')
  const pickPrimary=(id:string)=>{
    setSelected(id)
    if(id===backup) setBackup('')
  }
  const task=entry?.current?entry.assignment:null
  const urgency=expiryState(handover.reviewUntil,Date.parse(handover.observedAt))
  const assigned=task?.state==='assigned'
  const samePrimary=assigned && reviewers.some(person=>person.current && person.id===selected)
  const suggestion=reviewers.find(person=>person.suggested)
  const canAssign=entry?.authored && !entry.review && handover.checks.saved && handover.independent==='waiting'
  const [values,setValues]=useState<(Finding|'')[]>(()=>handover.decisions.map(()=>''))
  const [confirmed,setConfirmed]=useState<number[]>([])
  const stamp=(value:string)=>value.slice(0,16).replace('T',' ')
  return <>
    <section data-testid="peer-review" className="space-y-3 border-t border-border pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h6 className="font-semibold">{t('peer.title')}</h6>
        <button type="button" className={button} disabled={disabled} onClick={refresh}>{t('peer.refresh')}</button>
      </div>
      <div className="space-y-1 rounded-lg bg-muted/60 p-3 text-xs" role="status">
        {entry && <p>{t('assurance.version',{version:entry.version,revision:entry.contractRevision})} · {t('intake.source.'+entry.source)}</p>}
        <p data-testid="pair-match">{t('freshness.pair.'+handover.pair)}</p>
        <p className="font-semibold">{t('peer.status.'+handover.independent)}</p>
        {entry?.authored && handover.independent==='waiting' && <p>{t('peer.separation')}</p>}
        {entry && !entry.authored && !eligible && handover.independent==='waiting' && handover.pair!=='matched' && <p>{t('peer.match')}</p>}
      </div>
      {(task || canAssign) && <div data-testid="pilot-assignment" className="space-y-2">
        <p role="status" className="text-sm font-medium">{assigned
          ? task.mine?t('assignment.mine'):t('assignment.owner',{name:task.name??''})
          : t(task?.state==='inactive'?'assignment.inactive':'assignment.open')}</p>
        {task?.backup && <p className="text-xs font-medium">{!task.backup.active?t('cover.lost'):
          task.backup.mine?t('cover.mine'):t('cover.named',{name:task.backup.name??''})}</p>}
        {canAssign && <>
          {reviewers.length>0 && <div data-testid="reviewer-workload" className="space-y-2">
            <p className="font-medium">{t('assignment.workload')}</p>
            <ul className="max-h-60 divide-y divide-border overflow-auto rounded-lg bg-muted/60 px-3">
              {reviewers.map(person=><li key={person.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0 break-words">
                  <p className="font-medium">{person.name}</p>
                  <p className="text-xs">{t('assignment.totals',{work:person.work,reviews:person.assigned,urgent:person.urgent})}</p>
                </div>
                <div className="text-xs font-semibold">
                  {person.current && <p>{t('assignment.current')}</p>}
                  {person.maximum!==null && <p>{t('assignment.capacity',{n:person.maximum})}</p>}
                  {person.full && <p className="text-tone-warning-fg">{t('assignment.full')}</p>}
                  {person.suggested && <p className="text-tone-success-fg">{t('assignment.suggested')}</p>}
                </div>
              </li>)}
            </ul>
            {suggestion && <button type="button" className={button} disabled={disabled || selected===suggestion.id}
              onClick={()=>pickPrimary(suggestion.id)}>{t('assignment.select',{name:suggestion.name})}</button>}
          </div>}
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs" htmlFor="pilot-assignee">{t('assignment.reviewer')}</label>
            <select id="pilot-assignee" value={selected} disabled={disabled || !reviewers.length}
              className="min-h-11 min-w-0 max-w-full rounded-lg border border-border bg-card px-2 text-sm"
              onChange={event=>pickPrimary(event.target.value)}>
              <option value="">{t(reviewers.length?'assignment.choose':'assignment.none')}</option>
              {reviewers.map(person=><option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
            <label className="text-xs" htmlFor="pilot-backup">{t('cover.backup')}</label>
            <select id="pilot-backup" className="min-h-11 min-w-0 max-w-full rounded-lg border border-border bg-card px-2 text-sm"
              disabled={disabled || !selected || reviewers.length<2} value={backup} onChange={e=>setBackup(e.target.value)}>
              <option value="">{t('cover.none')}</option>
              {reviewers.filter(p=>p.id!==selected).map(person=><option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
            <button type="button" className={button} disabled={disabled || !selected || (samePrimary && !backup && !task?.backup)}
              onClick={()=>assign(selected,backup||undefined)}>{t(assigned?'assignment.change':'assignment.assign')}</button>
            {task && task.state!=='released' && <button type="button" className={button}
              disabled={disabled} onClick={()=>assign(null)}>{t('assignment.release')}</button>}
          </div>
          <p className="text-xs text-muted-foreground">{t(reviewers.length<2?'cover.gap':'cover.scope')}</p>
        </>}
      </div>}
      {eligible && entry && <>
        <p className="text-xs">{t('peer.scope')}</p>
        <div className="divide-y divide-border">
          {handover.decisions.map(({gate},i)=><div key={gate} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0">
              <label className="font-medium" htmlFor={'peer-'+gate}>{t('pilotGate.'+gate)}</label>
              <p className="text-xs text-muted-foreground" id={'assigned-'+gate}>{t('intake.action.'+entry.actions[i])}</p>
            </div>
            <select className="min-h-11 max-w-full rounded-lg border border-border bg-card px-2 text-sm"
              id={'peer-'+gate} value={values[i]} disabled={disabled} aria-describedby={'assigned-'+gate}
              onChange={event=>{
                const value=reviewFindings.find(option=>option===event.target.value)
                setValues(previous=>previous.map((v,j)=>i===j?value??'':v))
                setConfirmed(previous=>previous.filter(index=>index!==i))
              }}>
              <option value="">{t('peer.choose')}</option>
              {reviewFindings.map(value=><option key={value} value={value}
                disabled={value==='clear' && entry.actions[i]!=='request'}>{t('peer.finding.'+value)}</option>)}
            </select>
            {entry.prior && entry.prior.findings[i]!=='clear' && <label className="flex min-h-11 w-full items-center gap-2 rounded-lg bg-muted/60 px-3 text-xs">
              <input type="checkbox" className="h-4 w-4 shrink-0" disabled={disabled || !values[i]} checked={confirmed.includes(i)}
                onChange={event=>{
                  const checked=event.currentTarget.checked
                  setConfirmed(previous=>checked?[...previous,i].sort((a,b)=>a-b):previous.filter(index=>index!==i))
                }}/>
              {t('freshness.rechecked',{version:entry.prior.version,gate:t('pilotGate.'+gate),finding:t('peer.finding.'+entry.prior.findings[i])})}
            </label>}
          </div>)}
        </div>
        <button type="button" className={button} disabled={disabled || !validFindings(entry,values,confirmed)}
          onClick={()=>{if(validFindings(entry,values,confirmed)) void review(values,confirmed)}}>{t('peer.record')}</button>
      </>}
    </section>
    <section data-testid="pilot-handover" className="space-y-3 border-t border-border pt-3">
      <h6 className="font-semibold">{t('peer.handover')}</h6>
      <p role="status" className="font-medium">{t('peer.next.'+handover.next)}</p>
      {handover.renewal.fromVersion && <p className="text-xs">{t('assignment.renewed',{n:handover.renewal.fromVersion})}</p>}
      {handover.rechecks.length>0 && <div data-testid="exception-rechecks" className="space-y-2 text-xs">
        <p className="font-semibold">{t('freshness.rechecks')}</p>
        {handover.rechecks.some(row=>row.carried) && <p className="text-tone-warning-fg">{t('assignment.carried')}</p>}
        {handover.rechecks.map(row=><div key={row.gate} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 p-2">
          <div>
            <p className="font-medium">{t('pilotGate.'+row.gate)}</p>
            <p>{t('peer.from',{version:row.fromVersion})} · {t('peer.finding.'+row.previous)}</p>
          </div>
          <strong>{t('freshness.outcome.'+row.status)}</strong>
        </div>)}
      </div>}
      {handover.exceptions.length>0 && <div className="rounded-lg bg-muted/60 p-3 text-xs" data-testid="peer-exceptions">
        <p className="font-semibold">{t('peer.exceptions',{count:handover.exceptions.length})}</p>
        <ul className="mt-2 space-y-3">{handover.exceptions.map(item=><li key={item.gate}>
          <p className="font-medium">{t('pilotGate.'+item.gate)} · {t('intake.owner.'+item.owner)}</p>
          {item.finding && <p>{t('peer.from',{version:item.fromVersion!})} · {t('peer.finding.'+item.finding)}</p>}
          {item.followUp!=='request' && <p>{t('intake.action.'+item.followUp)}</p>}
          {item.selected!==item.followUp && <p>{t('peer.unsaved')} · {t('intake.action.'+item.selected)}</p>}
        </li>)}</ul>
      </div>}
      <p className="text-xs text-tone-warning-fg">{t('peer.pending')}</p>
      <div data-testid="freshness" className="space-y-2 border-t border-border pt-3">
        <p className="text-xs">{t('freshness.window',{checked:stamp(observedAt),until:stamp(handover.reviewUntil)})}</p>
        {urgency!=='later' && <p role="status" className="text-xs font-semibold text-tone-warning-fg">
          {t('inbox.time.'+urgency,{date:stamp(handover.reviewUntil)})}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={disabled || urgency==='expired' || handover.next==='renewing'} onClick={download}>{t('peer.download')}</button>
          <button type="button" className={button} disabled={disabled || urgency==='expired' || handover.renewal.pending}
            onClick={brief}>{t('brief.download')}</button>
          <label className={button+' relative overflow-hidden focus-within:ring-2'}>
            {t('freshness.pick')}
            <input type="file" accept=".json,application/json" disabled={disabled} className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file) void compare(file)}}/>
          </label>
        </div>
        <p className="text-xs text-muted-foreground">{t('freshness.scope')}</p>
        {freshness && <p role="status" className="text-sm font-semibold">{t('freshness.result.'+freshness)}</p>}
      </div>
    </section>
  </>
}
