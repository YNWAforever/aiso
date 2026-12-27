'use client'

import {useState} from 'react'
import {useTranslations} from 'next-intl'
import {reviewFindings,type Finding,type PilotEntry} from '@/lib/integrations/weekly-review/pilot-governance'
import {validFindings,type pilotHandover} from '@/lib/integrations/weekly-review/pilot-handover'
import type {Freshness} from '@/lib/integrations/weekly-review/handover-freshness'

type Props={
  entry?:PilotEntry
  handover:NonNullable<ReturnType<typeof pilotHandover>>
  eligible:boolean
  disabled:boolean
  refresh:()=>Promise<void>
  review:(findings:Finding[],confirmed:number[])=>Promise<void>
  freshness?:Freshness
  compare:(file:File)=>Promise<void>
  download:()=>Promise<void>
}
const button='inline-flex min-h-11 items-center justify-center rounded-lg border border-border bg-card px-3 font-semibold disabled:opacity-60'

export function WeeklyPeerReview({entry,handover,eligible,disabled,refresh,review,download,freshness,compare}:Props){
  const t=useTranslations('weeklyReview')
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
        {entry && !entry.authored && !eligible && handover.independent==='waiting' && <p>{t('peer.match')}</p>}
      </div>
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
      {handover.rechecks.length>0 && <div data-testid="exception-rechecks" className="space-y-2 text-xs">
        <p className="font-semibold">{t('freshness.rechecks')}</p>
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
        <p className="text-xs">{t('freshness.window',{checked:stamp(handover.observedAt),until:stamp(handover.reviewUntil)})}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={disabled} onClick={download}>{t('peer.download')}</button>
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
