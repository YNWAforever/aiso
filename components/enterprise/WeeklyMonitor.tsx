'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Activity, RefreshCw } from 'lucide-react'
import { guidedExecutiveReportHref } from '@/lib/operating-loop/links'
import { compareWeeks } from '@/lib/integrations/weekly-review/outcomes'
import type { Coordination, Monitor, TrackedWork, WeeklySnapshot, WorkAction } from '@/lib/integrations/weekly-review/types'
import { WeeklyAssignment } from '@/components/enterprise/WeeklyAssignment'
import { WeeklyTeam } from '@/components/enterprise/WeeklyTeam'
import { WeeklyEffectiveness } from '@/components/enterprise/WeeklyEffectiveness'
import { WeeklyRanking, WeeklyForecast, WeeklyResponse } from '@/components/enterprise/WeeklyPlanning'
import { WeeklySchedule, ScheduleControl, SlotSuggestions } from '@/components/enterprise/WeeklySchedule'
import { WeeklyAccuracy, WeeklyPrevention } from '@/components/enterprise/WeeklyInsights'
import { AllocationEfficiency, RankingPolicy } from './WeeklyOptimisation'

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

function WorkCard({ item, clientId, data, busy, advance }: {
  item: TrackedWork; clientId: string; data: Monitor; busy: boolean
  advance: (op: WorkAction | Coordination['op'] | 'scheduleWork' | 'unscheduleWork',
    plan?: { ownerId: string; due: string } | { start: string }) => void
}) {
  const t = useTranslations('weeklyReview'), lang = useLocale()
  const [selectedId, select] = useState('')
  const selected = item.measurements.find(m => m.reportId === selectedId) ?? item.measurements.at(-1)
  const canAct = data.canManage && (data.manager || item.mine)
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
    <WeeklyAssignment key={item.revision} data={data} item={item} busy={busy} save={advance} />
    {canAct && item.stage !== 'done' && <ScheduleControl key={'slot-' + item.revision} item={item} data={data}
      busy={busy} save={start => start ? advance('scheduleWork', { start }) : advance('unscheduleWork')} />}
    {item.measurements.length > 1 && <div className="space-y-2">
      <h4 className="font-semibold">{t('weeks')}</h4>
      <p className="text-xs text-muted-foreground">{t('weekStart')} · {t('coverageLabel')} · {t('conversions')}</p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {item.measurements.map(({ reportId, facts }, index) => {
          const previous = item.measurements[index-1]?.facts
          const missed = previous ? Math.round((Date.parse(facts.start) - Date.parse(previous.start)) / 604800000) - 1 : 0
          const v = facts.visibility
          return <button key={reportId} aria-pressed={selected?.reportId === reportId}
            onClick={() => select(reportId)}
            className="space-y-1 rounded-lg border border-border px-3 py-2 text-left text-sm aria-pressed:border-primary aria-pressed:bg-tone-info-soft">
            {missed > 0 && <p className="text-xs text-muted-foreground">{t('missingWeeks', { count: missed })}</p>}
            <p className="font-semibold">{facts.start}</p>
            <p className="tabular-nums">{v.present === null ? t('notComparable') : v.present + ' / ' + v.classified} · {facts.conversions}</p>
            {v.classified > 0 && v.present !== null && v.available === v.included &&
              <span aria-hidden className="block h-1.5 overflow-hidden rounded-full bg-border">
                <span className="block h-full rounded-full bg-primary" style={{ width: 100 * v.present / v.classified + '%' }} />
              </span>}
          </button>
        })}
      </div>
    </div>}
    {(item.held || item.unmeasured) && <p className="text-sm text-tone-warning-fg">
      {t(item.held ? 'measurementHeld' : 'outcomeDue')}
    </p>}
    {selected && <p className="text-sm text-muted-foreground">{t(selected.automatic ? 'weekRecorded' : 'manualRecord')}
      {' · '}{date.format(new Date(selected.recordedAt))}</p>}
    {selected ? <Outcome before={item.baseline} after={selected.facts} /> :
      item.stage === 'done' && <p className="text-sm">{t('waitingReport')}</p>}
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {canAct && <button disabled={busy} className={button} onClick={() => {
        select('')
        advance(op)
      }}>{t(item.measured ? 'captureNext' : op)}</button>}
      <a className={link} href={guidedExecutiveReportHref(lang, clientId, item.artifactId)}>{t('sourceReport')}</a>
      {selected && <a className={link} href={guidedExecutiveReportHref(lang, clientId, selected.reportId)}>{t('nextReport')}</a>}
    </div>
  </article>
}

export function WeeklyMonitor({ clientId }: { clientId: string }) {
  const t = useTranslations('weeklyReview'), lang = useLocale()
  const [data, setData] = useState<Monitor>()
  const [error, setError] = useState<'notReady' | 'workConflict' | 'error' | 'capacityFull' | 'slotConflict' | 'batchConflict'>()
  const [busy, setBusy] = useState(false)
  const [mine, setMine] = useState(false)
  const [saved, setSaved] = useState<'limitSaved' | 'policySaved' | 'targetSaved' | 'voteSaved' | 'batchBooked' | 'moveSaved' | 'allocationSaved' | 'optimiseSaved'>()
  const active = useRef(false)
  const anchored = useRef(false)
  const load = useCallback(async (body?: { op: string; [field: string]: unknown }) => {
    if (active.current) return
    active.current = true
    setBusy(true)
    setSaved(undefined)
    try {
      const response = await fetch('/api/dashboard/clients/' + encodeURIComponent(clientId) + '/weekly-review' + (body ? '' : '?monitor=1'), {
        cache: 'no-store', redirect: 'error',
        ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      })
      const result = await response.json()
      if (!response.ok) {
        if (result.error === 'FOLLOWUP_NOT_READY') { setError('notReady'); return }
        if (result.error === 'WEEKLY_CAPACITY_REACHED') { setError('capacityFull'); return }
        setData(undefined)
        setError(response.status !== 409 ? 'error' : body?.op === 'bookSlots' ? 'batchConflict'
          : body?.op === 'scheduleWork' ? 'slotConflict' : 'workConflict')
        return
      }
      setData(result)
      if (body?.op === 'bookSlots') setSaved('batchBooked')
      if (body?.op === 'transferAndBook') setSaved('moveSaved')
      if (body?.op === 'allocateTeam') setSaved('allocationSaved')
      if (body?.op === 'setTarget') setSaved('targetSaved')
      if (body?.op === 'setRankPolicy' || body?.op === 'finishRankTrial') setSaved('optimiseSaved')
      if (body?.op === 'rankFeedback') setSaved('voteSaved')
      if (body?.op === 'setPolicy' || body?.op === 'setCapacity') setSaved(body.op === 'setPolicy' ? 'policySaved' : 'limitSaved')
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
  const visible = data?.items.filter(item => !mine || item.mine) ?? []
  const escalations = data?.items.filter(item => item.attention && item.attention !== 'acknowledged').length ?? 0
  return <section id="weekly-monitor" data-testid="weekly-monitor" data-print-hide className="space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-6 print:hidden">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-lg font-bold"><Activity size={20} aria-hidden className="text-primary-accessible" />{t('monitor')}</h2>
      <div className="flex flex-wrap gap-3">
        {data?.manager && <a href={'/' + lang + '/dashboard?view=brands#weekly-customers'} className={link}>{t('viewCustomers')}</a>}
        <button className={button} disabled={busy} onClick={() => load()}><RefreshCw size={15} aria-hidden />{t('refresh')}</button>
      </div>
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
      <WeeklyPrevention data={data} clientId={clientId} showAll={() => setMine(false)} />
      <WeeklyRanking data={data} clientId={clientId} showAll={() => setMine(false)} busy={busy}
        rate={(item, vote) => load({ op: 'rankFeedback', revision: data.revision, jobId: item.jobId,
          version: item.decisionVersion, voteVersion: item.votes.version, vote })} />
      <WeeklyAccuracy stats={data.accuracy} />
      {data.manager && data.active && <RankingPolicy data={data} busy={busy}
        key={data.revision+'-'+data.rankPolicy.version}
        save={(profile,days)=>load({op:'setRankPolicy',revision:data.revision,rankVersion:data.rankPolicy.version,profile,days})}
        finish={(decision,reason)=>load({op:'finishRankTrial',revision:data.revision,rankVersion:data.rankPolicy.version,
          decision,reason,snapshot:data.accuracy.trial})} />}
      {data.manager && data.active && <WeeklyTeam data={data} busy={busy}
        setLimit={(memberId, capacityVersion, limit) => load({ op: 'setCapacity', revision: data.revision, memberId, capacityVersion, limit })}
        save={policy => load({ op: 'setPolicy', revision: data.revision, policyVersion: policy.version,
          autoMeasure: policy.autoMeasure, reminderDays: policy.reminderDays })} />}
      {saved && <p role="status" className="text-sm text-tone-success-fg">{t(saved)}</p>}
      {data.manager && data.assignees.length > 0 && <WeeklyForecast members={data.assignees} />}
      <WeeklySchedule data={data} showAll={() => setMine(false)} />
      <AllocationEfficiency results={data.allocationResults} />
      <SlotSuggestions data={data} busy={busy}
        transfer={(window,choice)=>load({op:Array.isArray(choice)?'allocateTeam':'transferAndBook',revision:data.revision,window,choice})}
        batch={(window,slots) => load({ op:'bookSlots',revision:data.revision,window,slots })}
        book={(item,start) => load({ op:'scheduleWork',
        workId:item.id, revision:data.revision, version:item.version, expectedRevision:item.revision, start })} />
      {data.exceptions && <WeeklyResponse key={data.revision + '-' + data.exceptions.targetVersion}
        record={choice=>load({op:'recordForecast',revision:data.revision,choice})}
        summary={data.exceptions} busy={busy} save={hours => load({ op:'setTarget', revision:data.revision,
          hours, targetVersion:data.exceptions?.targetVersion })} />}
      {data.attention.length > 0 && <div id="weekly-exceptions" className="scroll-mt-20">
        <h3 className="font-semibold">{t('attention')}</h3>
        {data.manager && <p className="text-xs text-muted-foreground">{t('exceptionHelp')}</p>}
        <ul className="divide-y divide-border">{data.attention.map(job => <li key={job.jobId + job.occurrence}
          className="flex flex-wrap items-center justify-between gap-x-4 py-2">
          <div className="text-sm">
            <p>{t(job.state === 'measurement' ? 'measurementHeld' : ['queued','submitting','waiting','reading'].includes(job.state) ? 'delayed' : 'status.' + job.state)}</p>
            <time className="text-xs text-muted-foreground" dateTime={job.updated}>{new Date(job.updated).toLocaleString(lang)}</time>
            {data.manager && <span className="text-xs"> · {t('caseTarget', { hours: job.hours })}</span>}
            {job.late && <p className="text-xs font-semibold text-tone-warning-fg">{t('responseLate')}</p>}
            {!job.late && data.manager && job.respondBy && <p className="text-xs font-semibold text-tone-warning-fg">
              {t('claimBy',{time:new Date(job.respondBy).toLocaleString(lang)})}
            </p>}
            <p className="my-1 font-medium">{job.owner ? t('exceptionOwner', { name: job.owner }) : t('exceptionOpen')}</p>
            {job.history.length > 0 && <details className="py-2">
              <summary className="cursor-pointer">{t('exceptionHistory')}</summary>
              {job.history.map(entry => <p key={entry.at} className="mt-1 text-xs text-muted-foreground">
                {t(entry.kind === 'take' ? 'takenBy' : 'releasedBy', { name: entry.actor })} · {new Date(entry.at).toLocaleString(lang)}
              </p>)}
            </details>}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {data.manager && (!job.owner || job.mine) && <button disabled={busy} className={button} onClick={() => load({
              op: job.mine ? 'releaseException' : 'takeException', revision: data.revision,
              jobId: job.jobId, occurrence: job.occurrence, caseVersion: job.caseVersion,
            })}>{t(job.mine ? 'releaseException' : 'takeException')}</button>}
            <a className={link} href={guidedExecutiveReportHref(lang, clientId, job.artifactId)}>{t('openJob')}</a>
          </div>
        </li>)}</ul>
      </div>}
      {data.effectiveness.length > 0 && <WeeklyEffectiveness groups={data.effectiveness} />}
      {data.items.length ? <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{t('queue')}
            {escalations > 0 && <span className="ml-2 text-sm text-tone-warning-fg">{t('alertCount', { count: escalations })}</span>}
          </h3>
          <div className="flex gap-1">{[false, true].map(value =>
            <button key={String(value)} aria-pressed={mine === value} onClick={() => setMine(value)}
              className="min-h-11 rounded-lg px-3 text-sm font-semibold aria-pressed:bg-tone-info-soft aria-pressed:text-tone-info-fg">
              {t(value ? 'myWork' : 'allWork')}
            </button>)}</div>
        </div>
        {!visible.length && <p className="text-sm">{t('noMine')}</p>}
        {visible.map(item => <WorkCard key={item.id} item={item} clientId={clientId} busy={busy}
          data={data} advance={(op, plan) => load({ op, workId: item.id, revision: data.revision,
            version: item.version, expectedRevision: item.revision, ...plan })} />)}
        {data.more && <p className="text-sm">{t('more')}</p>}
      </> : <p className="text-sm text-muted-foreground">{t('emptyQueue')}</p>}
      <a className={link} href={guidedExecutiveReportHref(lang, clientId)}>{t('openReports')}</a>
    </>}
  </section>
}
