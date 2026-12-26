'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import type { Coordination, Monitor, TrackedWork } from '@/lib/integrations/weekly-review/types'

const button = 'inline-flex min-h-11 items-center rounded-lg border border-border px-3 text-sm font-semibold hover:bg-muted disabled:opacity-60'
const field = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-border bg-card px-3 text-base font-normal'
type Props = {
  data: Monitor; item: TrackedWork; busy: boolean
  save: (op: Coordination['op'], plan?: { ownerId: string; due: string }) => void
}

export function WeeklyAssignment({ data, item, busy, save }: Props) {
  const t = useTranslations('weeklyReview'), lang = useLocale()
  const [editing, setEditing] = useState(false)
  const canRequest = data.canManage && (data.manager || item.mine)
  const eligible = data.assignees.some(person => person.id === item.ownerId)
  const date = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'long', timeZone: 'UTC' })
  return <>
    {item.attention && <div className={'flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm ' +
      (item.attention === 'acknowledged' ? 'bg-muted text-muted-foreground' : 'bg-tone-warning-soft text-tone-warning-fg')}>
      <span role="status">{t('queueNotice.' + item.attention)}</span>
      {data.manager && item.attention !== 'acknowledged' && <button className={button + ' bg-card text-foreground'}
        disabled={busy} onClick={() => save('acknowledgeWork')}>{t('acknowledgeWork')}</button>}
    </div>}
    {item.stage !== 'done' && (editing && data.manager ?
      <form className="grid gap-3 rounded-xl bg-muted/60 p-3 sm:grid-cols-2" onSubmit={event => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        save('assignWork', { ownerId: String(fields.get('ownerId')), due: String(fields.get('due')) })
      }}>
        <label className="min-w-0 text-sm font-semibold">{t('assignedTo')}
          <select name="ownerId" required defaultValue={eligible ? item.ownerId : ''} className={field}>
            {!eligible && <option value="" disabled>{t('unassigned')}</option>}
            {data.assignees.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
        </label>
        <label className="min-w-0 text-sm font-semibold">{t('deadline')}
          <input type="date" name="due" className={field} min={data.today} max={data.lastDue} required
            defaultValue={item.overdue ? data.today : item.due} />
        </label>
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <button className={button + ' bg-primary text-primary-foreground hover:bg-primary/90'} disabled={busy}>{t('savePlan')}</button>
          <button type="button" className={button} onClick={() => setEditing(false)}>{t('cancel')}</button>
        </div>
      </form> :
      <div className="flex flex-wrap gap-2">
        {data.manager && <button disabled={busy} className={button} onClick={() => setEditing(true)}>{t('managePlan')}</button>}
        {canRequest && !item.attention && <button disabled={busy} className={button} onClick={() => save('escalateWork')}>{t('escalateWork')}</button>}
      </div>)}
    {item.changes.length > 0 && <details className="text-sm">
      <summary className="cursor-pointer py-2 font-medium">{t('changes')}</summary>
      <ol className="max-h-56 divide-y divide-border overflow-auto">{item.changes.map(change => {
        const label = change.kind !== 'assigned' ? change.kind :
          change.previousOwner === change.owner ? 'due' : change.previousDue === change.due ? 'owner' : 'assigned'
        return <li key={change.recordedAt} className="py-2">
          <p>{t('assignmentEvent.' + label, { actor: change.actor, before: change.previousOwner ?? '', owner: change.owner,
            oldDate: change.previousDue ?? '', date: change.due })}</p>
          <time dateTime={change.recordedAt} className="text-xs text-muted-foreground">{date.format(new Date(change.recordedAt))}</time>
        </li>
      })}</ol>
    </details>}
  </>
}
