'use client'

import {useEffect,useState} from 'react'
import {useTranslations} from 'next-intl'
import type {pilotReport} from '@/lib/integrations/weekly-review/pilot'
import {followUps,governanceReport,type Delivery,type FollowUps} from '@/lib/integrations/weekly-review/pilot-governance'

type Props={
  local:NonNullable<ReturnType<typeof pilotReport>>
  files:Delivery
  actions:FollowUps
  setActions:(actions:FollowUps)=>void
  disabled:boolean
  prepare:(action:'contract'|'capture'|'register',file?:File)=>Promise<void>
  clear:()=>void
}
const button='inline-flex min-h-11 items-center rounded-lg border border-border bg-card px-3 font-semibold disabled:opacity-60'

export function WeeklyIntake({local,files,actions,setActions,disabled,prepare,clear}:Props){
  const t=useTranslations('weeklyReview')
  const [tick,setTick]=useState(0)
  const deadline=files.contract?.status==='matched'?Date.parse(files.contract.validUntil):null
  useEffect(()=>{
    if(!deadline || deadline>=Date.parse(local.validUntil)) return
    const timer=setTimeout(()=>setTick(Date.now()),Math.max(0,deadline-Date.now()))
    return ()=>clearTimeout(timer)
  },[deadline,local.validUntil])
  const report=governanceReport(local,files,actions,Math.max(tick,Date.parse(local.observedAt)))
  if(!report) return null
  const {contract,capture,status}=report.review
  const error=contract.status!=='matched'?contract.status:capture.status
  const pick=(kind:'contract'|'capture')=><label className={button+' relative overflow-hidden focus-within:ring-2'}>
    {t('intake.'+kind)}
    <input type="file" accept=".json,application/json" disabled={disabled} className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file) void prepare(kind,file)}}/>
  </label>
  return <>
    <section data-testid="intake" className="space-y-3 border-t border-border pt-3">
      <h6 className="font-semibold">6. {t('intake.title')}</h6>
      <p className="text-xs">{t('intake.scope')}</p>
      <div className="flex flex-wrap gap-2">
        {pick('contract')}
        {contract.status==='matched' && pick('capture')}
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
      <p className="text-xs text-muted-foreground">{t('intake.help')}</p>
    </section>
    <section data-testid="governance" className="space-y-3 border-t border-border pt-3">
      <h6 className="font-semibold">{t('intake.governance')}</h6>
      <p className="text-xs">{t('intake.registerHelp')}</p>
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
      <p className="text-xs">{t('intake.expires',{time:report.reviewUntil.slice(0,16).replace('T',' ')})}</p>
      <button type="button" className={button} disabled={disabled} onClick={()=>prepare('register')}>{t('intake.export')}</button>
    </section>
  </>
}
