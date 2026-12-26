'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Activity, RefreshCw } from 'lucide-react'
import { guidedExecutiveReportHref } from '@/lib/operating-loop/links'
import { compareWeeks } from '@/lib/integrations/weekly-review/outcomes'
import type { Monitor, TrackedWork, WeeklySnapshot, WorkAction } from '@/lib/integrations/weekly-review/types'

const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border px-4 text-sm font-semibold hover:bg-muted disabled:opacity-60'
const link = 'inline-flex min-h-11 items-center text-sm font-semibold text-primary-accessible underline underline-offset-4'

function Outcome({ before, after }: { before: WeeklySnapshot; after: WeeklySnapshot }) {
  const t = useTranslations('weeklyReview'), lang = useLocale()
  const delta = compareWeeks(before, after)
  const number = new Intl.NumberFormat(lang)
  const signed = new Intl.NumberFormat(lang, { signDisplay: 'exceptZero', maximumFractionDigits: 1 })
  const mentions = (week: WeeklySnapshot) => week.visibility.present === null ? t('notComparable') :
    week.visibility.present + ' / ' + week.visibility.classified
  const range = (week: WeeklySnapshot) => t('comparison', { start: week.start, end: week.end })
  const row = (name: string, a: string, b: string, difference: string) =>
    <tr key={name} className="border-b border-border">
      <th scope="row" className="py-2 text-left font-medium">{name}</th>
      <td>{a}</td><td>{b}</td><td className="font-semibold">{difference}</td>
    </tr>
  return <div className="space-y-3 rounded-xl bg-muted/60 p-4">
    <h4 className="font-semibold">{t('outcome')}</h4>
    <div className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
      <p>{t('baseline')} · {range(before)}</p><p>{t('followup')} · {range(after)}</p>
    </div>
    <table className="w-full table-fixed text-right text-xs tabular-nums sm:text-sm">
      <thead><tr className="border-b border-border">
        <th className="w-[32%] py-2 text-left">{t('metric')}</th><th>{t('baseline')}</th>
        <th>{t('followup')}</th><th>{t('difference')}</th>
      </tr></thead>
      <tbody>
        {row(t('coverageLabel'), mentions(before), mentions(after), delta.percentagePoints === null
          ? t('notComparable') : t('pp', { value: signed.format(delta.percentagePoints) }))}
        {row(t('unknowns'), number.format(before.visibility.unknown), number.format(after.visibility.unknown), signed.format(delta.unknowns))}
        {(['clicks','impressions','sessions','conversions'] as const).map(key =>
          row(t(key), number.format(before[key]), number.format(after[key]), signed.format(delta[key])))}
      </tbody>
    </table>
    {delta.percentagePoints === null && <p className="text-sm text-tone-warning-fg">{t('sampleWarning')}</p>}
    <p className="text-sm text-muted-foreground">{t('comparisonNote')}</p>
  </div>
}

function WorkCard({ item, clientId, canManage, busy, advance }: {
  item: TrackedWork; clientId: string; canManage: boolean; busy: boolean; advance: (op: WorkAction) => void
}) {
  const t = useTranslations('weeklyReview'), lang = useLocale()
  const op = item.stage === 'todo' ? 'startWork' : item.stage === 'in_progress' ? 'completeWork' : 'measureWork'
  const status = item.measured ? 'measured' : item.stage
  const date = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeZone: 'UTC' })
  return <article id={'weekly-' + item.id} className="scroll-mt-20 space-y-3 rounded-xl border border-border p-4 target:border-primary">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-base font-semibold">{t('workAction.' + item.action)}</h3>
      <span className={'rounded-full px-3 py-1 text-xs font-semibold ' + (item.stage === 'done'
        ? 'bg-tone-success-soft text-tone-success-fg' : 'bg-tone-info-soft text-tone-info-fg')}>{t('stage.' + status)}</span>
    </div>
    <p className="text-sm text-muted-foreground">{item.owner} · {t('due', { date: item.due })}
      {item.overdue && <strong className="text-tone-warning-fg"> · {t('overdue')}</strong>}
    </p>
    <ol className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {(['created', 'started', 'completed', 'measured'] as const).map(step => item[step] &&
        <li key={step}>{t(step, { date: date.format(new Date(item[step])) })}</li>)}
    </ol>
    {item.followup ? <Outcome before={item.baseline} after={item.followup} /> :
      item.stage === 'done' && <p className="text-sm">{t('waitingReport')}</p>}
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {!item.measured && canManage && <button disabled={busy} className={button} onClick={() => advance(op)}>{t(op)}</button>}
      <a className={link} href={guidedExecutiveReportHref(lang, clientId, item.artifactId)}>{t('sourceReport')}</a>
      {item.nextReportId && <a className={link} href={guidedExecutiveReportHref(lang, clientId, item.nextReportId)}>{t('nextReport')}</a>}
    </div>
  </article>
}

export function WeeklyMonitor({ clientId }: { clientId: string }) {
  const t = useTranslations('weeklyReview'), lang = useLocale()
  const [data, setData] = useState<Monitor>()
  const [error, setError] = useState<'notReady' | 'workConflict' | 'error'>()
  const [busy, setBusy] = useState(false)
  const active = useRef(false)
  const anchored = useRef(false)
  const load = useCallback(async (body?: object) => {
    if (active.current) return
    active.current = true
    setBusy(true)
    try {
      const response = await fetch('/api/dashboard/clients/' + encodeURIComponent(clientId) + '/weekly-review' + (body ? '' : '?monitor=1'), {
        cache: 'no-store', redirect: 'error',
        ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      })
      const result = await response.json()
      if (!response.ok) {
        if (result.error === 'FOLLOWUP_NOT_READY') { setError('notReady'); return }
        setData(undefined)
        setError(response.status === 409 ? 'workConflict' : 'error')
        return
      }
      setData(result)
      setError(undefined)
    } catch { setData(undefined); setError('error') }
    finally { setBusy(false); active.current = false }
  }, [clientId])
  useEffect(() => {
    const refresh = () => { if (!document.hidden) void load() }
    refresh()
    const timer = window.setInterval(refresh, 60000)
    window.addEventListener('focus', refresh)
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [load])
  useEffect(() => {
    if (anchored.current || !data) return
    const item = data.items.find(row => '#weekly-' + row.id === window.location.hash)
    if (item) document.getElementById('weekly-' + item.id)?.scrollIntoView()
    anchored.current = true
  }, [data])
  return <section data-testid="weekly-monitor" data-print-hide className="space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-6 print:hidden">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-lg font-bold"><Activity size={20} aria-hidden className="text-primary-accessible" />{t('monitor')}</h2>
      <button className={button} disabled={busy} onClick={() => load()}><RefreshCw size={15} aria-hidden />{t('refresh')}</button>
    </header>
    {error && <p role="alert" className="text-sm text-tone-warning-fg">{t(error)}</p>}
    {!data && !error && <p role="status">{t('loading')}</p>}
    {data && <>
      <dl className="grid grid-cols-2 gap-3 border-y border-border py-4 sm:grid-cols-5">
        {(['pending','stuck','reconcile','blocked','drafts'] as const).map(key => <div key={key}>
          <dt className="text-sm text-muted-foreground">{t('counts.' + key)}</dt>
          <dd className={'text-2xl font-semibold tabular-nums ' + (data.counts[key] && !['pending','drafts'].includes(key) ? 'text-tone-warning-fg' : '')}>{data.counts[key]}</dd>
        </div>)}
      </dl>
      {data.counts.stuck > 0 && <p className="text-xs text-muted-foreground">{t('countsHelp')}</p>}
      {data.attention.length > 0 && <div>
        <h3 className="font-semibold">{t('attention')}</h3>
        <ul className="divide-y divide-border">{data.attention.map(job => <li key={job.artifactId}
          className="flex flex-wrap items-center justify-between gap-x-4 py-2">
          <div className="text-sm">
            <p>{t(['queued','submitting','waiting','reading'].includes(job.state) ? 'delayed' : 'status.' + job.state)}</p>
            <time className="text-xs text-muted-foreground" dateTime={job.updated}>{new Date(job.updated).toLocaleString(lang)}</time>
          </div>
          <a className={link} href={guidedExecutiveReportHref(lang, clientId, job.artifactId)}>{t('openJob')}</a>
        </li>)}</ul>
      </div>}
      {data.items.length ? <>
        <h3 className="font-semibold">{t('queue')}</h3>
        {data.items.map(item => <WorkCard key={item.id} item={item} clientId={clientId} busy={busy}
          canManage={data.canManage} advance={op => load({ op, workId: item.id, revision: data.revision,
            version: item.version, expectedRevision: item.revision })} />)}
        {data.more && <p className="text-sm">{t('more')}</p>}
      </> : <p className="text-sm text-muted-foreground">{t('emptyQueue')}</p>}
      <a className={link} href={guidedExecutiveReportHref(lang, clientId)}>{t('openReports')}</a>
    </>}
  </section>
}
