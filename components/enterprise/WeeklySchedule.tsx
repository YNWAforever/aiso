'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import type { Monitor, TrackedWork } from '@/lib/integrations/weekly-review/types'
import { adviseTransfers, bookingLimit, compareSchedules, previewBookings, proposeAllocation, transferOptions, transferAdvice, type Booking, type WorkingHours, type Transfer } from '@/lib/integrations/weekly-review/optimizer'
import { WeeklyUtilisation } from './WeeklyOutlook'

const control = 'min-h-11 rounded-lg border border-border bg-card px-3 text-sm font-medium disabled:opacity-60'
const times = Array.from({ length: 48 }, (_, i) =>
  String(Math.floor(i / 2)).padStart(2, '0') + (i % 2 ? ':30' : ':00'))
const display = (start: string) => start.slice(0,16).replace('T',' ') + ' UTC'

export function WeeklySchedule({ data, showAll }: { data: Monitor; showAll: () => void }) {
  const t = useTranslations('weeklyReview')
  if (!data.schedule.length) return null
  const work = new Map(data.items.map(item => [item.id, item]))
  return <section data-testid="weekly-schedule" className="space-y-2 rounded-xl border border-border p-4">
    <h3 className="font-semibold">{t('scheduleTitle')}</h3>
    <ul className="max-h-80 divide-y divide-border overflow-auto text-sm">
      {data.schedule.map(slot => {
        const item = slot.workId && work.get(slot.workId)
        return <li key={slot.ownerId + slot.start} className="flex flex-wrap items-center justify-between gap-x-4 py-2">
          <div>
            <time dateTime={slot.start} className="font-medium tabular-nums">{display(slot.start)}</time>
            {slot.elapsed && <span className="text-xs font-semibold text-tone-warning-fg"> · {t('slotElapsed')}</span>}
            <p className="text-muted-foreground">{slot.name}</p>
          </div>
          {item ? <a href={'#weekly-' + item.id} onClick={showAll} className="py-3 text-primary-accessible underline">
            {t('workAction.' + item.action)}
          </a> : <span className="text-muted-foreground">{t('reserved')}</span>}
        </li>
      })}
    </ul>
  </section>
}

export function SlotSuggestions({ data, busy, book, batch, transfer }: {
  data: Monitor; busy: boolean; book: (item: TrackedWork, start: string) => void
  batch: (hours: WorkingHours, slots: Booking[]) => void
  transfer:(hours:WorkingHours,choice:Transfer|Transfer[])=>void
}) {
  const t = useTranslations('weeklyReview')
  const [hours, setHours] = useState({ start:1, end:10, weekends:false, compact:false, earliest:false })
  const strategy=hours.earliest?'earliest':hours.compact?'compact':'spread'
  const changeStrategy=(next:string)=>setHours({...hours,compact:next==='compact',earliest:next==='earliest'})
  const [reviewed, review] = useState('')
  const [preferred,prefer]=useState('')
  const preview = previewBookings(data,hours)
  const { suggestions,slots,blocks } = preview
  const allocation=proposeAllocation(data,hours,preview)
  const options=allocation.length ? transferOptions(data,hours,preview) : []
  const choice=options.find(row=>row.ownerId===preferred) ?? options[0]
  const advice=choice && transferAdvice(data,choice)
  const groupId=JSON.stringify([data.revision,hours,allocation])
  const allocating=allocation.length>1 && reviewed===groupId
  const loads=data.assignees.map(member=>{
    const change=allocation.filter(a=>a.ownerId===member.id).length-allocation.filter(a=>a.previousOwner===member.id).length
    return { ...member,after:member.open+change }
  })
  const spread=(numbers:number[])=>Math.max(...numbers)-Math.min(...numbers)
  const transferId=JSON.stringify([data.revision,hours,choice])
  const moving=!!choice && reviewed===transferId
  const bundle = slots.slice(0,bookingLimit)
  const signature = JSON.stringify([data.revision,hours,bundle])
  const confirming = reviewed === signature
  const plans=!moving && !allocating && !confirming && suggestions.length ? adviseTransfers(data,hours) : null
  const work = new Map(data.items.map(item => [item.id,item]))
  if (!data.canManage || (!suggestions.length && !data.schedule.length && !data.assignees.length)) return null
  return <details data-testid="weekly-suggestions" className="rounded-xl border border-border px-4 py-1 text-sm">
    <summary className="cursor-pointer py-3 font-semibold">{t(suggestions.length ? 'slotSuggestions' : 'utilTitle')}</summary>
    {suggestions.length>0 && <p className="text-xs text-muted-foreground">{t(hours.earliest?'earliestRule':hours.compact ? 'compactRule' : 'suggestionRule')}</p>}
    <div className="flex flex-wrap items-end gap-3 py-3">
      {suggestions.length>0 && <label className="grid gap-1">{t('slotStrategy')}
        <select className={control} value={strategy} disabled={busy} onChange={e => changeStrategy(e.target.value)}>
          <option value="spread">{t('spread')}</option>
          <option value="compact">{t('compact')}</option>
          <option value="earliest">{t('earliest')}</option>
        </select>
      </label>}
      {(['start','end'] as const).map(key => <label className="grid gap-1" key={key}>
        {t(key === 'start' ? 'windowFrom' : 'windowUntil')}
        <select className={control} value={hours[key]} disabled={busy}
          onChange={e => setHours({ ...hours, [key]:Number(e.target.value) })}>
          {Array.from({ length:25 },(_,i) => i).filter(i => key === 'start' ? i < hours.end : i > hours.start)
            .map(i => <option key={i} value={i}>{String(i).padStart(2,'0')}:00</option>)}
        </select>
      </label>)}
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" className="size-4" checked={hours.weekends} disabled={busy}
          onChange={e => setHours({ ...hours, weekends:e.target.checked })} />{t('weekends')}
      </label>
    </div>
    {plans && <section data-testid="transfer-advice" className="my-3 space-y-2 rounded-lg bg-muted/60 p-3">
      <h5 className="font-semibold">{t('planAdvice')} · {t(plans.best.strategy)}</h5>
      <p className="text-xs">{t('planBasis.'+plans.basis)}</p>
      <div className="grid gap-2 sm:grid-cols-3">
        {plans.plans.map(row=><button key={row.strategy} type="button" disabled={busy} aria-pressed={strategy===row.strategy}
          onClick={()=>{changeStrategy(row.strategy);prefer('');review('')}}
          className="space-y-1 rounded-lg border border-border bg-card p-2 text-left text-xs aria-pressed:border-primary">
          <strong className="block">{t(row.strategy)}</strong>
          <span className="block">{t('planNumbers',row)}</span>
          <span className="block">{t('scheduleBuffer',{hours:Math.floor(row.minimum/60),minutes:row.minimum%60})}</span>
          <span className="block">{row.resolved?t('planHistory',row):t('planNoHistory')}</span>
        </button>)}
      </div>
      <p className="text-xs text-muted-foreground">{t('planScope')}</p>
    </section>}
    {!moving && !allocating && !confirming && slots.length>0 && <section className="my-3 space-y-2" data-testid="compare-schedules">
      <h5 className="font-semibold">{t('scheduleCompare')}</h5>
      <p className="text-xs text-muted-foreground">{t('scheduleBasis')}</p>
      <div className="grid gap-2 sm:grid-cols-3">
        {compareSchedules(data,hours).map(row=><button key={row.strategy} disabled={busy} type="button"
          aria-pressed={strategy===row.strategy} onClick={()=>changeStrategy(row.strategy)}
          className="space-y-1 rounded-lg border border-border p-3 text-left text-xs tabular-nums aria-pressed:border-primary aria-pressed:bg-muted">
          <strong className="block text-sm">{t(row.strategy)}</strong>
          <span className="block">{t('scheduleNumbers',{placed:row.placed,tight:row.tight,blocks:row.blocks})}</span>
          {row.minimum!==null && <span className="block">{t('scheduleBuffer',{hours:Math.floor(row.minimum/60),minutes:row.minimum%60})}</span>}
        </button>)}
      </div>
    </section>}
    <WeeklyUtilisation data={data} hours={hours} slots={allocating ? allocation : moving ? [choice] : confirming ? bundle : slots} showTitle={suggestions.length>0} />
    {allocating && <section data-testid="allocation" className="space-y-3 rounded-xl border border-border p-4">
      <h4 className="font-semibold">{t('allocationTitle',{n:allocation.length})}</h4>
      <p className="text-xs">{t('allocationSpread',{before:spread(loads.map(row=>row.open)),after:spread(loads.map(row=>row.after)),
        placed:allocation.filter(move=>!slots.some(slot=>slot.workId===move.workId)).length})}</p>
      <dl className="flex flex-wrap gap-3">
        {loads.map(member=>{
          return member.open!==member.after && <div key={member.id} className="rounded-lg bg-muted/60 p-2">
            <dt className="text-xs">{member.name}</dt>
            <dd className="font-semibold">{t('openCount')} · {member.open} → {member.after}</dd>
          </div>
        })}
      </dl>
      <ol className="divide-y divide-border">{allocation.map(move=>
        <li key={move.workId} className="space-y-1 py-2">
          <p className="font-semibold">{t('workAction.'+work.get(move.workId)!.action)} · {t('rankRef',{id:move.workId.slice(0,8)})}</p>
          <p>{work.get(move.workId)!.owner} → {data.assignees.find(m=>m.id===move.ownerId)?.name}
            {' · '}<time dateTime={move.start}>{display(move.start)}</time></p>
          <p className="text-xs text-muted-foreground">{t('due',{date:move.due})} · {t('moveWhy.'+move.reason)}</p>
        </li>)}
      </ol>
      <p className="text-xs">{t('allocationHelp')}</p>
      <div className="flex flex-wrap gap-2">
        <button disabled={busy} className={control} onClick={()=>review('')}>{t('cancel')}</button>
        <button disabled={busy} className={control+' text-primary-accessible'} onClick={()=>{
          review('')
          transfer(hours,allocation)
        }}>{t('allocationConfirm',{n:allocation.length})}</button>
      </div>
    </section>}
    {choice && !confirming && !allocating && <div data-testid="capacity-move" className="mb-3 space-y-2 rounded-lg border border-border p-3">
      <h4 className="font-semibold">{t('moveHeading')}</h4>
      {options.length>1 && <label className="flex flex-wrap items-center gap-2">
        {t('moveCompare')}
        <select className={control} value={choice.ownerId} disabled={busy || moving}
          onChange={e=>{review('');prefer(e.target.value)}}>
          {options.map(option=><option key={option.ownerId} value={option.ownerId}>
            {data.assignees.find(m=>m.id===option.ownerId)?.name} · {display(option.start)}
          </option>)}
        </select>
      </label>}
      <p className="text-xs text-muted-foreground">{t('moveWhy.'+choice.reason)}</p>
      <p>{t('workAction.'+work.get(choice.workId)!.action)} · {t('due',{date:choice.due})}</p>
      {advice && <section data-testid="allocation-advice" className="space-y-1 rounded-lg bg-muted/60 p-3 text-xs">
        <p className="font-semibold">{t('allocationHint.'+advice.warning)}</p>
        <p>{t('moveSpare',{hours:Math.floor(advice.spareMinutes/60),minutes:advice.spareMinutes%60})}
          {' · '}{advice.remaining===null?t('moveUnlimited'):t('moveRemaining',{n:advice.remaining})}</p>
        <p>{advice.completed ? t('moveTrack',{met:advice.onTime,n:advice.completed}) : t('moveNoHistory')}</p>
        {options.length>1 && <p>{t('moveOptionsHelp')}</p>}
      </section>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-semibold">{work.get(choice.workId)!.owner} → {data.assignees.find(m=>m.id===choice.ownerId)?.name}</p>
          <time dateTime={choice.start} className="tabular-nums">{display(choice.start)}</time>
        </div>
        <div className="flex flex-wrap gap-2">
          {moving && <button disabled={busy} className={control} onClick={()=>review('')}>{t('cancel')}</button>}
          <button disabled={busy} className={control+' text-primary-accessible'} onClick={()=>{
            if (!moving) return review(transferId)
            review('')
            transfer(hours,choice)
          }}>{t(moving?'moveConfirm':'moveReview')}</button>
          {!moving && allocation.length>1 && <button className={control} disabled={busy} onClick={()=>review(groupId)}>
            {t('allocationReview',{n:allocation.length})}</button>}
        </div>
      </div>
      {moving && <p className="text-xs">{t('moveEffect',{before:choice.targetOpen,after:choice.targetOpen+1})}</p>}
    </div>}
    {!moving && !allocating && suggestions.length>0 && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 p-3">
      <p>{confirming ? t('reviewBatch',{count:bundle.length}) :
        t('slotSummary',{ count:slots.length, total:suggestions.length, blocks, minutes:slots.length*30 })}</p>
      {bundle.length>1 && <div className="flex flex-wrap gap-2">
        {confirming && <button disabled={busy} className={control} onClick={() => review('')}>{t('cancel')}</button>}
        <button disabled={busy} className={control+' text-primary-accessible'} onClick={() => {
          if (!confirming) return review(signature)
          review('')
          batch(hours,bundle)
        }}>{t(confirming ? 'confirmSlots' : 'reviewSlots',{count:bundle.length})}</button>
      </div>}
    </div>}
    <ul className="max-h-96 divide-y divide-border overflow-auto">
      {!moving && !allocating && suggestions.filter(s => !confirming || bundle.some(slot=>slot.workId===s.id)).map(suggestion => {
        const item = work.get(suggestion.id)!
        const { start } = suggestion
        return <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="space-y-1">
            <h4 className="font-semibold">{t('workAction.' + item.action)}</h4>
            <p className="text-xs text-muted-foreground">{item.owner} · {t('due',{ date:item.due })} · {t('rankRef',{ id:item.id.slice(0,8) })}</p>
          </div>
          {start ? <div className="flex flex-wrap items-center gap-3">
            <time className="tabular-nums" dateTime={start}>{display(start)}</time>
            {!confirming && <button className={control + ' text-primary-accessible'} disabled={busy}
              onClick={() => book(item,start)}>{t('useSuggestion')}</button>}
          </div> : <p className="text-xs text-tone-warning-fg">{t('noSuggestion.' + suggestion.reason)}</p>}
        </li>
      })}
    </ul>
  </details>
}

export function ScheduleControl({ item, data, busy, save }: {
  item: TrackedWork; data: Monitor; busy: boolean; save: (start: string | null) => void
}) {
  const t = useTranslations('weeklyReview')
  const [editing, edit] = useState(false)
  const [date, setDate] = useState(item.scheduledAt?.slice(0,10) ?? data.today)
  const [time, setTime] = useState('')
  const [now, setNow] = useState(0)
  const last = item.due < data.lastDue ? item.due : data.lastDue
  const unavailable = new Set(data.schedule.filter(slot => slot.ownerId === item.ownerId)
    .map(slot => slot.start.slice(0,16) + 'Z'))
  const start = (value: string) => date + 'T' + value + 'Z'
  const expiry = data.scheduleUntil ? Date.parse(data.scheduleUntil) : 0
  const free = (value: string) => {
    const instant = Date.parse(start(value))
    return instant > now && instant + 30 * 60000 <= expiry && !unavailable.has(start(value))
  }
  if (last < data.today && !item.scheduledAt) return null
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    {item.scheduledAt && <time dateTime={item.scheduledAt} className="font-semibold">{display(item.scheduledAt)}</time>}
    {!editing ? <>
      {last >= data.today && <button className={control} disabled={busy} onClick={() => {
        setNow(Date.now())
        edit(true)
      }}>{t(item.scheduledAt ? 'moveSlot' : 'addSlot')}</button>}
      {item.scheduledAt && <button className={control} disabled={busy} onClick={() => save(null)}>{t('releaseSlot')}</button>}
    </> : <form className="flex w-full flex-wrap items-end gap-2 rounded-lg bg-muted/60 p-3" onSubmit={e => {
      e.preventDefault()
      if (!busy && free(time)) save(start(time))
    }}>
      <label className="grid gap-1">{t('slotDate')}
        <input className={control} required type="date" min={data.today} max={last} value={date}
          onChange={e => { setDate(e.target.value); setTime('') }} />
      </label>
      <label className="grid gap-1">{t('slotTime')}
        <select className={control} required value={time} onChange={e => setTime(e.target.value)}>
          <option value="">—</option>
          {times.map(value => <option key={value} disabled={!free(value)}>{value}</option>)}
        </select>
      </label>
      {date >= data.today && date <= last && !times.some(free) &&
        <p role="status" className="text-xs text-tone-warning-fg">{t('noSlots')}</p>}
      <button className={control} disabled={busy || !time || !free(time)}>{t('saveSlot')}</button>
      <button type="button" className={control} disabled={busy} onClick={() => edit(false)}>{t('cancel')}</button>
    </form>}
  </div>
}
