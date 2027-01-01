'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ArrowUpRight, RefreshCw } from 'lucide-react'
import { RecoveryOutcomes, RecoverySignals } from '@/components/enterprise/WeeklyInsights'
import type { CustomerRow, Customers, RecoveryGroup, RecoveryActionEvent } from '@/lib/integrations/weekly-review/types'
import type { Step } from '@/lib/integrations/weekly-review/recovery-advice'
import { guidedActionsHref, guidedExecutiveReportHref, guidedAssistantConnectionsHref } from '@/lib/operating-loop/links'
import { prioritiseRecovery } from '@/lib/integrations/weekly-review/recovery-advice'
import {WeeklyPilotReminders} from './WeeklyPilotReminders'

const button = 'inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm font-semibold hover:bg-muted disabled:opacity-60'

const planKey = (row: CustomerRow) => [row.clientId, row.revision, row.recovery?.version].join('/')
const batchLimit = 10
type RecoveryAction = { op:'startRecovery' } | { op:'checkRecovery'; batch?:boolean } |
  { op:'trackRecovery'; kind:RecoveryActionEvent['kind']; step:Step } |
  { op:'captureCheckpoint'; days:number } | { op:'setFollowup'; hours:number|null }

function FollowupControl({ followup,busy,save }:{
  followup: NonNullable<CustomerRow['followup']>; busy:boolean; save:(hours:number|null)=>void
}) {
  const t=useTranslations('weeklyReview')
  const [lead,setLead]=useState(followup.hours ?? 48)
  return <div className="mt-2 space-y-1 border-t border-border pt-2" data-testid="followup-control">
    <p className="font-medium">{followup.owner
      ? t('followupOwned',{name:followup.owner,hours:followup.hours!}) : t('followupOpen')}</p>
    {(!followup.owner || followup.mine) && <>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex flex-wrap items-center gap-2 text-xs">{t('leadLabel')}
          <select className="min-h-11 rounded-lg border border-border bg-card px-2" disabled={busy}
            value={lead} onChange={e=>setLead(Number(e.target.value))}>
            {[24,48,72,120].map(hours=><option key={hours} value={hours}>{t('responseHours',{hours})}</option>)}
          </select>
        </label>
        <button className={button+' bg-card'} disabled={busy || followup.hours===lead}
          onClick={()=>save(lead)}>{t(followup.mine?'changeLead':'takeFollowup')}</button>
        {followup.mine && <button className={button} disabled={busy} onClick={()=>save(null)}>{t('leaveFollowup')}</button>}
      </div>
      <p className="text-xs text-muted-foreground">{t('followupHelp')}</p>
    </>}
  </div>
}

function RecoveryAdvice({rows,busy,begin}:{rows:CustomerRow[];busy:boolean;begin:(row:CustomerRow,step:Step)=>void}) {
  const t=useTranslations('weeklyReview'),lang=useLocale()
  const recommendations=prioritiseRecovery(rows)
  if (!recommendations.length) return null
  return <section data-testid="recovery-advice" className="space-y-2 rounded-xl border border-border p-4">
    <h3 className="font-semibold">{t('adviceTitle')}</h3>
    <p className="text-xs text-muted-foreground">{t('adviceHelp')}</p>
    <ol className="max-h-96 divide-y divide-border overflow-auto">
      {recommendations.map(({row,advice:a})=>{
        const plan='#recovery-'+row.clientId
        const href=a.step==='access' ? guidedAssistantConnectionsHref(lang,row.clientId)
          : a.step==='awaiting' ? guidedExecutiveReportHref(lang,row.clientId)
          : a.count===null ? plan : guidedActionsHref(lang,row.clientId)+(a.step==='exceptions'?'#weekly-exceptions':'#weekly-monitor')
        return <li key={row.clientId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 text-sm">
          <div className="max-w-2xl space-y-1">
            <h4 className="font-semibold">{row.name} · <span className={a.priority===0?'text-tone-warning-fg':'text-primary-accessible'}>
              {t(a.returned?'adviceAgain':'advicePriority.'+a.priority)}
            </span></h4>
            <p>{t('adviceStep.'+a.step)}</p>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {a.count!==null && <span>{t('adviceCount',{n:a.count})}</span>}
              {a.lastCheck!==null && <span>{t('adviceLast',{n:a.lastCheck})}</span>}
              {a.observations>0 && <span>{t('adviceHistory',{n:a.recurring,total:a.observations})}</span>}
              {a.step==='access' && row.expiry && <span>{t('expiryDate',{date:row.expiry.slice(0,10)})}</span>}
            </div>
          </div>
          <div className="flex flex-wrap gap-x-3">
            {row.actions[0]?.kind!=='begin' && <button type="button" className={button} disabled={busy}
              onClick={()=>begin(row,a.step)}>{t('actionBegin')}</button>}
            {href!==plan && <a href={href} className="inline-flex min-h-11 items-center gap-1 font-semibold text-primary-accessible underline">
              {t('adviceInspect')}<ArrowUpRight size={15} aria-hidden />
            </a>}
            <a href={plan} className="inline-flex min-h-11 items-center font-semibold text-primary-accessible underline">
              {t('adviceCustomer')}
            </a>
          </div>
        </li>
      })}
    </ol>
  </section>
}

function ActionHistory({row,busy,close}:{row:CustomerRow;busy:boolean;close:(kind:'complete'|'cancel')=>void}) {
  const t=useTranslations('weeklyReview')
  const [choice,select]=useState<'complete'|'cancel'>()
  const current=row.actions[0]
  if (!current) return null
  return <section className="space-y-2 rounded-xl border border-border p-3 text-sm lg:col-span-3" data-testid="recovery-actions">
    <h4 className="font-semibold">{t('actionHistory')}</h4>
    {current.kind==='begin' && <>
      <p>{t('adviceStep.'+current.step)}</p>
      <p className="text-xs text-muted-foreground">{t('actionHelp')}</p>
      {current.canClose && <div className="flex flex-wrap gap-2">
        {choice ? <>
          <p className="w-full">{t('actionConfirm.'+choice)}</p>
          <button disabled={busy} className={button} onClick={()=>select(undefined)}>{t('cancel')}</button>
          <button disabled={busy} className={button} onClick={()=>{select(undefined);close(choice)}}>{t('actionSave')}</button>
        </> : <>
          <button disabled={busy} className={button} onClick={()=>select('complete')}>{t('actionComplete')}</button>
          <button disabled={busy} className={button} onClick={()=>select('cancel')}>{t('actionCancel')}</button>
        </>}
      </div>}
    </>}
    <ol className="max-h-60 divide-y divide-border overflow-auto text-xs">
      {row.actions.map(event=><li key={event.version} className="space-y-1 py-2">
        <div className="flex flex-wrap justify-between gap-1">
          <strong>{t('actionState.'+event.kind)} · {event.actor}</strong>
          <time dateTime={event.at}>{t('policyDate',{date:new Date(event.at).toISOString().slice(0,16).replace('T',' ')})}</time>
        </div>
        {event.kind!=='begin' && <p>{t('adviceStep.'+event.step)}</p>}
        <p>{t('actionNumber',{n:event.startVersion})} · {t('health.'+event.health)}
          {event.initial!==null && event.count!==null && ' · '+(event.kind==='begin'
            ? t('adviceCount',{n:event.initial}) : t('actionSignal',{initial:event.initial,now:event.count}))}</p>
      </li>)}
    </ol>
  </section>
}

export function WeeklyCustomers() {
  const t = useTranslations('weeklyReview'), lang = useLocale()
  const [data, setData] = useState<Customers>()
  const [page, setPage] = useState(0)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [captured, setCaptured] = useState<number>()
  const [group, setGroup] = useState<RecoveryGroup>('all')
  const [selected, select] = useState<string[]>([])
  const [notice, setNotice] = useState('')
  const saving = useRef(false)
  const flight = useRef<AbortController | null>(null)
  const refresh = useCallback(async (index: number, filter: RecoveryGroup) => {
    if (saving.current) return
    flight.current?.abort()
    const controller = new AbortController()
    flight.current = controller
    setBusy(true)
    try {
      const res = await fetch('/api/dashboard/weekly-reviews?page=' + index + '&group=' + filter,
        { cache: 'no-store', redirect: 'error', signal: controller.signal })
      if (!res.ok) throw Error()
      const result: Customers = await res.json()
      if (controller.signal.aborted) return
      setPage(index)
      setGroup(filter)
      select(prev => prev.filter(key => result.rows.some(row => planKey(row) === key)))
      setData(result)
      setFailed(false)
    } catch {
      if (!controller.signal.aborted) { setData(undefined); setFailed(true) }
    } finally { if (!controller.signal.aborted) setBusy(false) }
  }, [])
  function navigate(index: number, filter = group) {
    select([])
    setNotice('')
    void refresh(index, filter)
  }
  async function recover(rows: CustomerRow[], action:RecoveryAction) {
    if (saving.current || busy || !rows.length || rows.length > batchLimit) return
    saving.current = true
    setBusy(true)
    setCaptured(undefined)
    setNotice('')
    const counts = { saved: 0, stale: 0, failed: 0 }
    for (const row of rows) {
      try {
        const res = await fetch('/api/dashboard/clients/' + encodeURIComponent(row.clientId) + '/weekly-review', {
          method: 'POST', cache: 'no-store', redirect: 'error', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ op:action.op, revision:row.revision,recoveryVersion:row.recovery?.version ?? 0,
            ...(action.op==='trackRecovery' && {kind:action.kind,step:action.step,actionVersion:row.actions[0]?.version ?? 0}),
            ...(action.op==='captureCheckpoint' && {days:action.days}),
            ...(action.op==='setFollowup' && {hours:action.hours,followupVersion:row.followup?.version}) }),
        })
        if (res.status === 409) counts.stale++
        else if (res.ok) counts.saved++
        else counts.failed++
      } catch { counts.failed++ }
    }
    saving.current = false
    select([])
    if (action.op==='checkRecovery' && action.batch) setNotice(t('batchReport',counts))
    else if (counts.failed) setNotice(t('error'))
    else if (action.op==='trackRecovery') setNotice(t(counts.stale?'actionConflict':'actionSaved'))
    else if (action.op==='setFollowup') setNotice(t(counts.stale?'followupConflict':'followupSaved'))
    else if (action.op==='captureCheckpoint') setNotice(t(counts.stale?'checkpointConflict':'checkpointSaved'))
    else if (counts.stale) setNotice(t('recoveryConflict'))
    await refresh(page, group)
  }
  async function capture() {
    if (saving.current || busy) return
    saving.current = true
    setBusy(true)
    setCaptured(undefined)
    setNotice('')
    try {
      const res = await fetch('/api/dashboard/weekly-reviews', { method: 'POST', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'captureHealth' }) })
      if (!res.ok) throw Error()
      setCaptured((await res.json()).captured)
      setFailed(false)
    } catch { setData(undefined); setFailed(true); return }
    finally { saving.current = false; setBusy(false) }
    await refresh(page,group)
  }
  useEffect(() => {
    const check = () => { if (!document.hidden) void refresh(page, group) }
    const initial = !flight.current ? setTimeout(check, 0) : undefined
    const timer = setInterval(check, 60000)
    window.addEventListener('focus', check)
    window.addEventListener('pageshow', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearTimeout(initial)
      clearInterval(timer)
      window.removeEventListener('focus', check)
      window.removeEventListener('pageshow', check)
      document.removeEventListener('visibilitychange', check)
      flight.current?.abort()
    }
  }, [page, group, refresh])
  const date = new Intl.DateTimeFormat(lang, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
  return <section data-print-hide data-testid="weekly-customers" id="weekly-customers"
    className="scroll-mt-20 space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-6 print:hidden">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold">{t('portfolio')}</h2>
      <div className="flex flex-wrap gap-2">
        {data && <button className={button} disabled={busy} onClick={capture}>{t('healthSave')}</button>}
        <button className={button} disabled={busy} onClick={() => navigate(page)}><RefreshCw size={15} aria-hidden />{t('refresh')}</button>
      </div>
    </header>
    {captured !== undefined && !failed && <p role="status" className="text-sm text-muted-foreground">
      {captured ? t('healthSaved', { count: captured }) : t('healthUnchanged')}
    </p>}
    {notice && <p role="status" className="text-sm font-medium">{notice}</p>}
    {failed ? <p role="alert">{t('error')}</p> : !data ? <p role="status">{t('loading')}</p> : <>
      <WeeklyPilotReminders/>
      {data.summary.actionOutcomes.length>0 && <details className="rounded-xl bg-muted/60 px-4 text-sm" data-testid="action-outcomes">
        <summary className="cursor-pointer py-3 font-semibold">{t('stepOutcomes')}</summary>
        <p className="text-xs text-muted-foreground">{t('stepScope')}</p>
        <ul className="divide-y divide-border">{data.summary.actionOutcomes.map(({median,...row})=>
          <li className="space-y-1 py-3 tabular-nums" key={row.step}>
            <h4 className="font-semibold">{t('adviceStep.'+row.step)}</h4>
            <p>{t('stepCounts',row)}{median!==null && ' · '+t('stepMedian',{n:median})}</p>
            {!!row.completed && <p>{t('stepChanges',{...row})}</p>}
            {row.cleared+row.reduced>0 && (data.summary.actionDurability.some(s=>s.step===row.step)
              ? <div className="space-y-2 pt-2" data-testid="action-durability">
                <h5 className="font-semibold">{t('durableSteps')}</h5>
                <div className="grid gap-2 md:grid-cols-3">
                  {data.summary.actionDurability.filter(s=>s.step===row.step).map(point=>
                    <div className="space-y-1 rounded-lg bg-card p-3 text-xs" key={point.days}>
                      <strong>{t('durableDay',{days:point.days,held:point.held,total:point.total})}</strong>
                      <p>{t('durableBreakdown',point)}</p>
                    </div>)}
                </div>
                <p className="text-xs text-muted-foreground">{t('durableScope')}</p>
              </div> : <p>{t('stepLater',row)}</p>)}
          </li>)}</ul>
      </details>}
      <div className="flex flex-wrap gap-2">
        {(['all','start','active','due','recovered','watch','mine','actions','lasting','setbacks'] as const).map(filter =>
          <button key={filter} aria-pressed={group === filter} disabled={busy}
            className={button + ' aria-pressed:bg-tone-info-soft aria-pressed:text-tone-info-fg aria-pressed:border-primary'}
            onClick={() => navigate(0, filter)}>
            {t(filter==='lasting' || filter==='setbacks'?'outcomeFilter.'+filter:filter==='actions'?'trackedActions':filter==='mine'?'myFollowups':filter==='watch' ? 'watchTitle' : 'portfolioGroup.' + filter)} <span className="tabular-nums">{data.summary[filter]}</span>
          </button>)}
      </div>
      <RecoveryAdvice rows={data.rows} busy={busy} begin={(row,step)=>recover([row],{op:'trackRecovery',kind:'begin',step})} />
      <RecoveryOutcomes summary={data.summary} />
      {selected.length > 0 && <div className="flex flex-wrap gap-2">
        <button disabled={busy} className={button + ' text-primary-accessible'}
          onClick={() => recover(data.rows.filter(row => selected.includes(planKey(row))), {op:'checkRecovery',batch:true})}>
          {t('checkSelected', { count: selected.length })}
        </button>
        <button disabled={busy} className={button} onClick={() => select([])}>{t('cancel')}</button>
      </div>}
      {!data.rows.length && <p>{t(group === 'all' ? 'emptyCustomers' : 'noMatches')}</p>}
      <ul className="divide-y divide-border border-y border-border">
        {data.rows.map(row => {
          const connected = row.state === 'active' || row.state === 'expiring'
          const plan = row.recovery
          const ongoing = plan && plan.state !== 'recovered'
          const needsPlan = row.health === 'attention' || row.health === 'watch'
          const due = row.watch==='due' ? row.durability.find(point=>point.state==='pending') : undefined
          return <li key={row.clientId} id={'recovery-'+row.clientId}
            className="grid scroll-mt-20 items-center gap-3 py-4 target:bg-muted/40 lg:grid-cols-[1.2fr_3fr_auto]">
            <div>
              <h3 className="mb-1 font-semibold">{row.name}</h3>
              <span className={'inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ' +
                ({ attention: 'bg-tone-danger-soft text-tone-danger-fg', watch: 'bg-tone-warning-soft text-tone-warning-fg',
                  clear: 'bg-tone-success-soft text-tone-success-fg', quiet: 'bg-muted text-muted-foreground',
                  setup: 'bg-tone-info-soft text-tone-info-fg' })[row.health]}>{t('health.' + row.health)}</span>
              <p className={'text-sm ' + (row.state === 'active' ? 'text-tone-success-fg' : 'text-tone-warning-fg')}>
                {t('connectionState.' + row.state)}
              </p>
              {connected && row.expiry && <p className="text-xs text-muted-foreground">
                {t('expiryDate', { date: date.format(new Date(row.expiry)) })}
              </p>}
            </div>
            {connected ? <div>
              <dl className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {(['open','overdue','escalations','exceptions','awaiting','measured'] as const).map(field => {
                  const label = { open: 'openCount', overdue: 'overdue', escalations: 'escalations',
                    exceptions: 'exceptions', awaiting: 'counts.drafts', measured: 'measuredCount' }[field]
                  return <div key={field} className="flex flex-col justify-end">
                    <dt className="text-xs text-muted-foreground">{t(label)}</dt>
                    <dd className={'text-lg font-semibold tabular-nums ' +
                      (['overdue','escalations','exceptions'].includes(field) && row[field] ? 'text-tone-warning-fg' : '')}>{row[field]}</dd>
                  </div>
                })}
              </dl>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>{t('automationTitle')} · {t(row.automation ? 'autoOn' : 'autoOff')}</span>
                {row.dueSoon > 0 && <strong>{t('dueSoon')} {row.dueSoon}</strong>}
                {row.unmeasured > 0 && <strong>{t('unmeasured')} {row.unmeasured}</strong>}
                {row.blocked > 0 && <strong className="text-tone-danger-fg">{t('blockedMeasures')} {row.blocked}</strong>}
              </div>
              {row.lastMeasurement && <p className="mt-2 text-xs text-muted-foreground">
                {t('lastOutcome')} · {date.format(new Date(row.lastMeasurement))}
              </p>}
              {row.history.length === 0 ? <p className="mt-2 text-xs text-muted-foreground">{t('healthFirst')}</p> :
                <details className="mt-2 text-sm">
                  <summary className="cursor-pointer py-2 font-medium">
                    {t('healthHistory')} · {t('healthDirection.' + row.direction)}
                  </summary>
                  <ul className="divide-y divide-border sm:hidden">
                    {row.history.map(point => <li key={point.week} className="space-y-1 py-2 text-xs tabular-nums">
                      <div className="flex flex-wrap justify-between gap-1 font-semibold">
                        <time dateTime={point.week}>{point.week}</time><span>{t('health.' + point.health)}</span>
                      </div>
                      <p>{t('overdue')} {point.overdue} · {t('escalations')} {point.escalations} · {t('exceptions')} {point.exceptions}</p>
                    </li>)}
                  </ul>
                  <table className="hidden w-full text-right text-xs tabular-nums sm:table [&_th]:px-1 [&_td]:px-1">
                    <thead><tr className="border-b border-border">
                      <th className="w-[30%] py-2 text-left">{t('weekStart')}</th>
                      <th className="text-left">{t('healthLabel')}</th>
                      <th>{t('overdue')}</th><th>{t('escalations')}</th><th>{t('exceptions')}</th>
                    </tr></thead>
                    <tbody>{row.history.map(point => <tr key={point.week} className="border-b border-border">
                      <td className="py-2 text-left">{point.week}</td>
                      <td className="text-left">{t('health.' + point.health)}</td>
                      <td>{point.overdue}</td><td>{point.escalations}</td><td>{point.exceptions}</td>
                    </tr>)}</tbody>
                  </table>
                </details>}
            </div> : <div />}
            <a className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary-accessible underline"
              href={connected ? guidedActionsHref(lang, row.clientId) + '#weekly-monitor' : guidedExecutiveReportHref(lang, row.clientId)}>
              {t(connected ? 'openQueue' : 'manage')}<ArrowUpRight aria-hidden size={16} />
            </a>
            {connected && row.improvements.length>0 && <section data-testid="customer-improvements" className="space-y-2 rounded-lg bg-muted/60 p-3 text-xs lg:col-span-3">
              <h4 className="text-sm font-semibold">{t('improvementTitle')}</h4>
              {row.improvements.map(item=><div key={item.step} className="space-y-1">
                <strong>{t('adviceStep.'+item.step)}</strong>
                <p>{t('improvementState.'+item.state)} · {t('improvementFigures',{initial:item.initial,final:item.final,
                  current:item.current ?? t('notComparable')})}</p>
                {item.heldDays>0 && <p>{t('improvementThrough',{days:item.heldDays})}</p>}
                {item.nextCheck && <p>{t('improvementNext',{date:date.format(new Date(item.nextCheck))})}</p>}
              </div>)}
            </section>}
            {connected && row.actions.length>0 && <ActionHistory row={row} busy={busy} key={row.actions[0].version}
              close={kind=>recover([row],{op:'trackRecovery',kind,step:row.actions[0].step})} />}
            {connected && (plan || needsPlan) && <section data-testid="customer-recovery"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/60 p-4 text-sm lg:col-span-3">
              <div className="max-w-2xl space-y-1">
                <h4 className="font-semibold">{t('recoveryTitle')}</h4>
                {row.watch && <p data-testid="relapse-warning" className="font-medium text-tone-warning-fg">{t('watchReason.'+row.watch)}</p>}
                {plan && <>
                  <p>{t('recoveryOwner', { owner: plan.owner, date: date.format(new Date(plan.started)) })}</p>
                  <RecoverySignals plan={plan} checkpoints={row.durability} />
                  {plan.initial !== plan.lastHealth && <p>{t('recoveryChange', {
                    before: t('health.' + plan.initial), now: t('health.' + plan.lastHealth),
                  })}</p>}
                  {ongoing ? <p className={plan.overdue ? 'font-semibold text-tone-warning-fg' : ''}>
                    {t('recoveryNext', { date: plan.due })}</p> :
                    <p className="font-semibold text-tone-success-fg">{t('recoveryDone', { date: date.format(new Date(plan.lastCheck)) })}</p>}
                  {row.followup && <FollowupControl key={row.followup.version} followup={row.followup} busy={busy}
                    save={hours=>recover([row],{op:'setFollowup',hours})} />}
                </>}
                {(ongoing || needsPlan) && <p className="text-xs text-muted-foreground">{t('recoveryNote')}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {ongoing && <label className="flex min-h-11 items-center gap-2">
                  <input type="checkbox" className="size-4" aria-label={t('selectPlan', { name: row.name })}
                    checked={selected.includes(planKey(row))}
                    disabled={busy || (selected.length >= batchLimit && !selected.includes(planKey(row)))}
                    onChange={e => select(e.target.checked ? [...selected, planKey(row)] : selected.filter(k => k !== planKey(row)))} />
                  {t('selectBatch', { limit: batchLimit })}
                </label>}
                {due && <button disabled={busy} className={button + ' bg-card'}
                  onClick={()=>recover([row],{op:'captureCheckpoint',days:due.days})}>{t('saveCheckpoint',{days:due.days})}</button>}
                {(ongoing || needsPlan) && <button disabled={busy} className={button + ' bg-card'}
                  onClick={() => recover([row], {op:ongoing?'checkRecovery':'startRecovery'})}>{t(ongoing ? 'checkRecovery' : 'startRecovery')}</button>}
              </div>
            </section>}
          </li>
        })}
      </ul>
      {(page > 0 || data.more) && <div className="flex items-center justify-between gap-2 text-sm">
        <button className={button} disabled={!page || busy} onClick={() => navigate(page-1)}>{t('previous')}</button>
        <span>{t('pageNumber', { number: page + 1 })}</span>
        <button className={button} disabled={!data.more || busy} onClick={() => navigate(page+1)}>{t('next')}</button>
      </div>}
    </>}
  </section>
}
