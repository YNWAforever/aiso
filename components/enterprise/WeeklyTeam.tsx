'use client'

import { useTranslations } from 'next-intl'
import { useState } from 'react'
import type { Monitor, ReviewPolicy } from '@/lib/integrations/weekly-review/types'

export function WeeklyTeam({ data, busy, save, setLimit }: {
  data: Monitor; busy: boolean; save: (policy: ReviewPolicy) => void
  setLimit: (id: string, version: number, maximum: number | null) => void
}) {
  const t = useTranslations('weeklyReview')
  const [editing, edit] = useState(false)
  const { policy } = data
  const ranked = [...data.assignees].sort((a,b) => b.open - a.open || b.overdue - a.overdue)
  const maximum = Math.max(...ranked.map(person => person.open), 1)
  return <div className="grid items-start gap-4 lg:grid-cols-2">
    <section className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t('workload')}</h3>
        <button onClick={() => edit(!editing)} aria-expanded={editing} className="min-h-11 text-sm font-semibold text-primary-accessible underline">
          {t(editing ? 'cancel' : 'changeLimit')}
        </button>
      </div>
      <p className="text-xs text-muted-foreground">{t(editing ? 'capacityHelp' : 'teamScope')}</p>
      <ul className="max-h-64 divide-y divide-border overflow-auto">
        {ranked.map(person => <li key={person.id} className="space-y-1.5 py-2 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="font-semibold">{person.name}</span>
            <span className="tabular-nums">{person.limit === null ? t('openCount') + ' · ' + person.open :
              t('capacityUsed', { open: person.open, limit: person.limit })}</span>
          </div>
          <div aria-hidden className="flex h-1.5 overflow-hidden rounded-full bg-muted">
            <span className="bg-amber-600" style={{ width: person.overdue / Math.max(1, person.open, person.limit ?? maximum) * 100 + '%' }} />
            <span className="bg-primary" style={{ width: (person.open - person.overdue) / Math.max(1, person.open, person.limit ?? maximum) * 100 + '%' }} />
          </div>
          <p className="text-xs text-muted-foreground">
            {t('overdue')} {person.overdue} · {t('dueSoon')} {person.dueSoon} · {t('escalations')} {person.escalations}
          </p>
          {person.limit !== null && person.open >= person.limit && <p className="text-xs font-semibold text-tone-warning-fg">
            {t(person.open > person.limit ? 'limitOver' : 'limitReached')}
          </p>}
          {editing && <form key={person.capacityVersion} className="flex flex-wrap items-center gap-2" onSubmit={event => {
            event.preventDefault()
            const value = String(new FormData(event.currentTarget).get('maximum'))
            const next = value === '' ? null : Number(value)
            if (next !== person.limit) setLimit(person.id, person.capacityVersion, next)
          }}>
            <input type="number" min={0} max={10000} name="maximum" aria-label={t('capacityLabel', { name: person.name })}
              className="min-h-11 w-24 rounded-md border border-border bg-background px-2" defaultValue={person.limit ?? ''} />
            <button className="min-h-11 rounded-md border border-border px-3 text-sm font-semibold" disabled={busy}>{t('saveLimit')}</button>
          </form>}
        </li>)}
      </ul>
    </section>
    <form key={data.revision + '-' + policy.version} className="space-y-3 rounded-xl bg-muted/60 p-4 text-sm"
      onSubmit={event => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        save({ version: policy.version, autoMeasure: form.has('autoMeasure'), reminderDays: Number(form.get('days')) })
      }}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">{t('automationTitle')}</h3>
        <span className="rounded-full bg-card px-3 py-1 text-xs font-semibold">{t(policy.autoMeasure ? 'autoOn' : 'autoOff')}</span>
      </header>
      <label className="flex min-h-11 items-center gap-2 font-medium">
        <input className="size-5 shrink-0 accent-primary" type="checkbox" name="autoMeasure" defaultChecked={policy.autoMeasure} />
        {t('autoEnable')}
      </label>
      <p className="text-muted-foreground">{t('autoHelp')}</p>
      <label className="flex flex-wrap items-center justify-between gap-2">
        {t('reminderDays')}
        <select className="min-h-11 rounded-lg border border-border bg-card px-2" name="days" defaultValue={policy.reminderDays}>
          {[1,2,3,7].map(days => <option value={days} key={days}>{t('days', { count: days })}</option>)}
        </select>
      </label>
      <button disabled={busy} className="min-h-11 rounded-lg border border-border bg-card px-4 font-semibold hover:bg-muted disabled:opacity-60">
        {t('policySave')}
      </button>
    </form>
  </div>
}
