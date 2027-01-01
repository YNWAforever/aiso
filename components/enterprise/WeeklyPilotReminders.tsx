'use client'

import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react'
import {useLocale,useTranslations} from 'next-intl'
import type {PilotInbox,PilotOperation,PilotReminder} from '@/lib/integrations/weekly-review/pilot-reminders'
import {expiryState,nextExpiryChange} from '@/lib/integrations/weekly-review/pilot-expiry'
import {operationsReport} from '@/lib/integrations/weekly-review/pilot-operations'
import {guidedAssistantConnectionsHref} from '@/lib/operating-loop/links'

const control='inline-flex min-h-11 items-center rounded-lg border border-border bg-card px-3 font-semibold disabled:opacity-60'

const rowKey=(row:PilotReminder)=>[row.clientId,row.revision,row.version,row.operationVersion].join('/')
const entryKey=(row:PilotReminder)=>[row.clientId,row.revision,row.version].join('/')
type NextControl='take'|'release'|'renew'|'cancel'|'connections'

function downloadSummary(inbox:PilotInbox,mine:boolean){
  const report=operationsReport(inbox,mine)
  const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}))
  const link=document.createElement('a')
  link.href=url
  link.download='weekly-pilot-operations.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}

/** Polling only reads. Ownership and renewal require separate, versioned manager actions. */
export function WeeklyPilotReminders(){
  const t=useTranslations('weeklyReview.inbox'),lang=useLocale()
  const [data,setData]=useState<PilotInbox>()
  const [mine,setMine]=useState(false)
  const [page,setPage]=useState(0)
  const [error,setError]=useState(false)
  const [busy,setBusy]=useState(false)
  const [saving,setSaving]=useState(false)
  const [notice,setNotice]=useState<{message:string;key?:string}>()
  const [confirm,setConfirm]=useState<string>()
  const writing=useRef(false)
  const panel=useRef<HTMLElement>(null)
  const pendingFocus=useRef<{entry:string;control:NextControl}|null>(null)
  // An action replaces its own button. Restore focus only for that entry and never
  // move it away from a control the user chose while the request was in flight.
  useLayoutEffect(()=>{
    const pending=pendingFocus.current
    if(!pending || busy || saving) return
    pendingFocus.current=null
    if(document.activeElement!==document.body) return
    const row=Array.from(panel.current?.querySelectorAll<HTMLElement>('[data-reminder]')??[])
      .find(element=>element.dataset.reminder===pending.entry)
    const target=row?.querySelector<HTMLElement>('[data-action="'+pending.control+'"]') ??
      row?.querySelector<HTMLElement>('[data-action="connections"]') ??
      panel.current?.querySelector<HTMLElement>('[data-action="refresh"]')
    target?.focus()
  },[busy,saving,data,confirm])
  function toggleRenewal(row:PilotReminder,open:boolean){
    pendingFocus.current={entry:entryKey(row),control:open?'cancel':'renew'}
    setConfirm(open?rowKey(row):undefined)
  }
  const [clock,setClock]=useState(0)
  const request=useRef<AbortController|null>(null)
  const refresh=useCallback(async(exportReport=false)=>{
    if(document.hidden || writing.current) return
    request.current?.abort()
    const controller=request.current=new AbortController()
    setClock(Date.now())
    setBusy(true)
    try{
      const response=await fetch('/api/dashboard/weekly-reviews?group=pilot&page='+page+'&mine='+Number(mine),
        {cache:'no-store',redirect:'error',signal:controller.signal})
      if(!response.ok) throw Error()
      const result:PilotInbox=await response.json()
      if(controller.signal.aborted) return
      setClock(Math.max(Date.now(),Date.parse(result.checkedAt)))
      setData(result)
      setError(false)
      if(exportReport) downloadSummary(result,mine)
    }catch{
      if(!controller.signal.aborted){setData(undefined);setError(true)}
    }finally{if(!controller.signal.aborted) setBusy(false)}
  },[page,mine])

  async function act(row:PilotReminder,kind:PilotOperation){
    if(writing.current || busy) return
    writing.current=true
    pendingFocus.current={entry:entryKey(row),control:kind==='take'?'release':kind==='release'?'take':'connections'}
    setSaving(true)
    setConfirm(undefined)
    setNotice(undefined)
    request.current?.abort()
    try{
      const res=await fetch('/api/dashboard/clients/'+encodeURIComponent(row.clientId)+'/weekly-review',{
        method:'POST',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({op:'managePilot',revision:row.revision,version:row.version,expectedRevision:row.operationVersion,kind}),
      })
      setNotice(res.ok?{message:t('saved.'+kind),key:rowKey({...row,operationVersion:row.operationVersion+1})}:
        {message:t(res.status===409?'conflict':'failed')})
    }catch{setNotice({message:t('failed')})}
    finally{
      writing.current=false
      setSaving(false)
      await refresh()
    }
  }

  useEffect(()=>{
    const check=()=>void refresh()
    const initial=setTimeout(check,0)
    const timer=setInterval(check,60000)
    document.addEventListener('visibilitychange',check)
    window.addEventListener('focus',check)
    return ()=>{
      clearTimeout(initial)
      clearInterval(timer)
      document.removeEventListener('visibilitychange',check)
      window.removeEventListener('focus',check)
      request.current?.abort()
    }
  },[refresh])
  useEffect(()=>{
    if(!data) return
    const next=Math.min(...data.rows.map(row=>nextExpiryChange(row.reviewUntil,clock)))
    if(!Number.isFinite(next)) return
    const timer=setTimeout(()=>void refresh(),Math.max(0,next-Date.now()))
    return ()=>clearTimeout(timer)
  },[data,clock,refresh])

  if(!error && !mine && page===0 && !data?.rows.length) return null
  const move=(index:number,own=mine)=>{
    request.current?.abort()
    setConfirm(undefined)
    setNotice(undefined)
    setData(undefined)
    setPage(index)
    setMine(own)
  }
  return <section ref={panel} className="space-y-3 rounded-xl border border-border p-4 text-sm" data-testid="pilot-reminders"
    aria-busy={busy || saving}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{t('title')}</h3>
      <div className="flex flex-wrap gap-3">
        <label className="inline-flex min-h-11 items-center gap-2">
          <input type="checkbox" className="h-4 w-4" disabled={saving} checked={mine} onChange={event=>move(0,event.target.checked)}/>
          {t('mine')}
        </label>
        <button type="button" className={control} data-action="refresh" disabled={busy || saving} onClick={()=>refresh()}>{t('refresh')}</button>
        <button type="button" className={control} disabled={busy || saving || !data} onClick={()=>refresh(true)}>{t('download')}</button>
      </div>
    </div>
    {error && <p role="alert">{t('error')}</p>}
    {notice && (!notice.key || data?.rows.some(row=>rowKey(row)===notice.key)) &&
      <p role="status" className="font-medium">{notice.message}</p>}
    {data && data.summary.total>0 && <div data-testid="pilot-operations" className="space-y-2">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(['overdue','soon','renewing','open'] as const).map(key=><div key={key} className="rounded-lg bg-muted/60 p-3">
          <dt className="text-xs text-muted-foreground">{t('summary.'+key)}</dt>
          <dd className={'text-xl font-semibold tabular-nums '+(key==='overdue' && data.summary.overdue?'text-tone-warning-fg':'')}>{data.summary[key]}</dd>
        </div>)}
      </dl>
      <p className="text-xs">{t('overview',{n:data.summary.total,checked:data.summary.checked,unowned:data.summary.unowned})}</p>
      <p className="text-xs font-medium">{t('coverage',{covered:data.summary.covered,exposed:data.summary.exposed})}</p>
    </div>}
    {data && !data.rows.length && <p role="status">{t('empty')}</p>}
    <ul className="divide-y divide-border">
      {data?.rows.map(row=>{
        const urgency=expiryState(row.reviewUntil,clock)
        const task=row.renewing?'renewing':urgency==='expired'?'renew':row.task
        return <li key={row.clientId} data-reminder={entryKey(row)} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <div className="min-w-0 space-y-1">
            <p className="break-words font-semibold">{row.name} · {t('entry',{n:row.version})}</p>
            <p>{t(row.standby?'standby':'task.'+task)}{row.mine && <span className="ml-2 font-semibold">{t('yours')}</span>}</p>
            {row.coverage!=='closed' && <p className="text-xs font-medium">{t('cover.'+row.coverage)}</p>}
            {!!row.open && <p className="text-xs text-tone-warning-fg">{t(row.carried?'carried':'open',{n:row.open})}</p>}
            {row.escalation!=='none' && <p className="text-xs font-semibold">{t('escalation.'+row.escalation)}</p>}
            <p className={'text-xs tabular-nums '+(urgency==='later'?'text-muted-foreground':'font-semibold text-tone-warning-fg')}>
              {t('time.'+urgency,{date:row.reviewUntil.slice(0,16).replace('T',' ')})}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {row.canTake && <button className={control} type="button" data-action="take" disabled={busy || saving}
              onClick={()=>act(row,'take')}>{t('take')}</button>}
            {row.canRelease && <button className={control} type="button" data-action="release" disabled={busy || saving}
              onClick={()=>act(row,'release')}>{t('release')}</button>}
            {row.canRenew && confirm!==rowKey(row) && <button className={control} type="button" data-action="renew" disabled={busy || saving}
              onClick={()=>toggleRenewal(row,true)}>{t(row.renewing?'takeOver':'renew')}</button>}
            <a className={control} data-action="connections" href={guidedAssistantConnectionsHref(lang,row.clientId)}>{t('openReview')}</a>
          </div>
          {row.canRenew && confirm===rowKey(row) && <div className="w-full space-y-2 rounded-lg border border-border p-3"
            role="group" aria-labelledby={'renewal-'+row.clientId}
            onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();toggleRenewal(row,false)}}}>
            <p id={'renewal-'+row.clientId}>{t('confirm')}</p>
            <div className="flex flex-wrap gap-2">
              <button className={control} data-action="cancel" type="button" disabled={busy || saving}
                onClick={()=>toggleRenewal(row,false)}>{t('cancel')}</button>
              <button className={control} type="button" disabled={busy || saving} onClick={()=>act(row,'renew')}>{t('start')}</button>
            </div>
          </div>}
        </li>
      })}
    </ul>
    {(page>0 || data?.more) && <div className="flex flex-wrap gap-2">
      <button type="button" className={control} disabled={busy || saving || !page} onClick={()=>move(page-1)}>{t('previous')}</button>
      <button type="button" className={control} disabled={busy || saving || !data?.more} onClick={()=>move(page+1)}>{t('next')}</button>
    </div>}
  </section>
}
