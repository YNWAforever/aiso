'use client'

import {useState} from 'react'
import {useTranslations} from 'next-intl'
import {reviewFindings,type Finding,type PilotEntry} from '@/lib/integrations/weekly-review/pilot-governance'
import {validFindings,type pilotHandover} from '@/lib/integrations/weekly-review/pilot-handover'

type Props={
  entry?:PilotEntry
  handover:NonNullable<ReturnType<typeof pilotHandover>>
  eligible:boolean
  disabled:boolean
  refresh:()=>Promise<void>
  review:(findings:Finding[])=>Promise<void>
  download:()=>Promise<void>
}
const button='inline-flex min-h-11 items-center justify-center rounded-lg border border-border bg-card px-3 font-semibold disabled:opacity-60'

export function WeeklyPeerReview({entry,handover,eligible,disabled,refresh,review,download}:Props){
  const t=useTranslations('weeklyReview')
  const [values,setValues]=useState<(Finding|'')[]>(()=>handover.decisions.map(()=>''))
  return <>
    <section data-testid="peer-review" className="space-y-3 border-t border-border pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h6 className="font-semibold">{t('peer.title')}</h6>
        <button type="button" className={button} disabled={disabled} onClick={refresh}>{t('peer.refresh')}</button>
      </div>
      <div className="space-y-1 rounded-lg bg-muted/60 p-3 text-xs" role="status">
        {entry && <p>{t('assurance.version',{version:entry.version,revision:entry.contractRevision})} · {t('intake.source.'+entry.source)}</p>}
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
              }}>
              <option value="">{t('peer.choose')}</option>
              {reviewFindings.map(value=><option key={value} value={value}
                disabled={value==='clear' && entry.actions[i]!=='request'}>{t('peer.finding.'+value)}</option>)}
            </select>
          </div>)}
        </div>
        <button type="button" className={button} disabled={disabled || !validFindings(entry,values)}
          onClick={()=>{if(validFindings(entry,values)) void review(values)}}>{t('peer.record')}</button>
      </>}
    </section>
    <section data-testid="pilot-handover" className="space-y-3 border-t border-border pt-3">
      <h6 className="font-semibold">{t('peer.handover')}</h6>
      <p role="status" className="font-medium">{t('peer.next.'+handover.next)}</p>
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
      <button type="button" className={button} disabled={disabled} onClick={download}>{t('peer.download')}</button>
    </section>
  </>
}
