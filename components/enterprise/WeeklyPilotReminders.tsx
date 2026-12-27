'use client'

import {useCallback,useEffect,useRef,useState} from 'react'
import {useLocale,useTranslations} from 'next-intl'
import type {PilotInbox} from '@/lib/integrations/weekly-review/pilot-reminders'
import {expiryState,nextExpiryChange} from '@/lib/integrations/weekly-review/pilot-expiry'
import {guidedAssistantConnectionsHref} from '@/lib/operating-loop/links'

const control='inline-flex min-h-11 items-center rounded-lg border border-border bg-card px-3 font-semibold disabled:opacity-60'

/** An account-wide, read-only list independent of the current customer recovery filter. */
export function WeeklyPilotReminders(){
  const t=useTranslations('weeklyReview.inbox'),lang=useLocale()
  const [data,setData]=useState<PilotInbox>()
  const [mine,setMine]=useState(false)
  const [page,setPage]=useState(0)
  const [error,setError]=useState(false)
  const [busy,setBusy]=useState(false)
  const [clock,setClock]=useState(0)
  const request=useRef<AbortController|null>(null)
  const refresh=useCallback(async()=>{
    if(document.hidden) return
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
    }catch{
      if(!controller.signal.aborted){setData(undefined);setError(true)}
    }finally{if(!controller.signal.aborted) setBusy(false)}
  },[page,mine])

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
    setData(undefined)
    setPage(index)
    setMine(own)
  }
  return <section className="space-y-3 rounded-xl border border-border p-4 text-sm" data-testid="pilot-reminders"
    aria-busy={busy}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{t('title')}</h3>
      <div className="flex flex-wrap gap-3">
        <label className="inline-flex min-h-11 items-center gap-2">
          <input type="checkbox" className="h-4 w-4" checked={mine} onChange={event=>move(0,event.target.checked)}/>
          {t('mine')}
        </label>
        <button type="button" className={control} disabled={busy} onClick={()=>refresh()}>{t('refresh')}</button>
      </div>
    </div>
    {error && <p role="alert">{t('error')}</p>}
    {data && !data.rows.length && <p role="status">{t('empty')}</p>}
    <ul className="divide-y divide-border">
      {data?.rows.map(row=>{
        const urgency=expiryState(row.reviewUntil,clock)
        const task=urgency==='expired'?'renew':row.task
        return <li key={row.clientId} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <div className="min-w-0 space-y-1">
            <p className="break-words font-semibold">{row.name} · {t('entry',{n:row.version})}</p>
            <p>{t('task.'+task)}{row.mine && <span className="ml-2 font-semibold">{t('yours')}</span>}</p>
            {!!row.open && <p className="text-xs text-tone-warning-fg">{t(row.carried?'carried':'open',{n:row.open})}</p>}
            <p className={'text-xs tabular-nums '+(urgency==='later'?'text-muted-foreground':'font-semibold text-tone-warning-fg')}>
              {t('time.'+urgency,{date:row.reviewUntil.slice(0,16).replace('T',' ')})}
            </p>
          </div>
          <a className={control} href={guidedAssistantConnectionsHref(lang,row.clientId)}>{t('openReview')}</a>
        </li>
      })}
    </ul>
    {(page>0 || data?.more) && <div className="flex flex-wrap gap-2">
      <button type="button" className={control} disabled={busy || !page} onClick={()=>move(page-1)}>{t('previous')}</button>
      <button type="button" className={control} disabled={busy || !data?.more} onClick={()=>move(page+1)}>{t('next')}</button>
    </div>}
  </section>
}
