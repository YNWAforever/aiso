'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import type { Monitor, TrackedWork } from '@/lib/integrations/weekly-review/types'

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
