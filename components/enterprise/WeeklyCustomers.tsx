'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ArrowUpRight, RefreshCw } from 'lucide-react'
import type { CustomerRow, Customers } from '@/lib/integrations/weekly-review/types'
import { guidedActionsHref, guidedExecutiveReportHref } from '@/lib/operating-loop/links'

const button = 'inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm font-semibold hover:bg-muted disabled:opacity-60'

export function WeeklyCustomers() {
  const t = useTranslations('weeklyReview'), lang = useLocale()
  const [data, setData] = useState<Customers>()
  const [page, setPage] = useState(0)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [captured, setCaptured] = useState<number>()
  const [conflict, setConflict] = useState(false)
  const saving = useRef(false)
  const flight = useRef<AbortController | null>(null)
  const refresh = useCallback(async (index: number) => {
    if (saving.current) return
    flight.current?.abort()
    const controller = new AbortController()
    flight.current = controller
    setConflict(false)
    setBusy(true)
    try {
      const res = await fetch('/api/dashboard/weekly-reviews?page=' + index,
        { cache: 'no-store', redirect: 'error', signal: controller.signal })
      if (!res.ok) throw Error()
      const result = await res.json()
      if (controller.signal.aborted) return
      setPage(index)
      setData(result)
      setFailed(false)
    } catch {
      if (!controller.signal.aborted) { setData(undefined); setFailed(true) }
    } finally { if (!controller.signal.aborted) setBusy(false) }
  }, [])
  async function recover(row: CustomerRow, start: boolean) {
    if (saving.current || busy) return
    saving.current = true
    setBusy(true)
    setCaptured(undefined)
    let stale = false
    try {
      const res = await fetch('/api/dashboard/clients/' + encodeURIComponent(row.clientId) + '/weekly-review', {
        method: 'POST', cache: 'no-store', redirect: 'error', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: start ? 'startRecovery' : 'checkRecovery', revision: row.revision,
          recoveryVersion: row.recovery?.version ?? 0 }),
      })
      stale = res.status === 409
      if (!res.ok && !stale) throw Error()
    } catch {
      setData(undefined)
      setFailed(true)
      setBusy(false)
      return
    } finally { saving.current = false }
    await refresh(page)
    setConflict(stale)
  }
  async function capture() {
    if (saving.current || busy) return
    saving.current = true
    setBusy(true)
    setCaptured(undefined)
    try {
      const res = await fetch('/api/dashboard/weekly-reviews', { method: 'POST', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'captureHealth' }) })
      if (!res.ok) throw Error()
      setCaptured((await res.json()).captured)
      setFailed(false)
    } catch { setData(undefined); setFailed(true) }
    finally { saving.current = false; setBusy(false) }
  }
  useEffect(() => {
    const check = () => { if (!document.hidden) void refresh(page) }
    const initial = setTimeout(check, 0)
    const timer = setInterval(check, 60000)
    window.addEventListener('focus', check)
    return () => {
      clearTimeout(initial)
      clearInterval(timer)
      window.removeEventListener('focus', check)
      flight.current?.abort()
    }
  }, [page, refresh])
  const date = new Intl.DateTimeFormat(lang, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
  return <section data-print-hide data-testid="weekly-customers" id="weekly-customers"
    className="scroll-mt-20 space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-6 print:hidden">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold">{t('portfolio')}</h2>
      <div className="flex flex-wrap gap-2">
        {data && <button className={button} disabled={busy} onClick={capture}>{t('healthSave')}</button>}
        <button className={button} disabled={busy} onClick={() => refresh(page)}><RefreshCw size={15} aria-hidden />{t('refresh')}</button>
      </div>
    </header>
    {captured !== undefined && !failed && <p role="status" className="text-sm text-muted-foreground">
      {captured ? t('healthSaved', { count: captured }) : t('healthUnchanged')}
    </p>}
    {conflict && !failed && <p role="status" className="text-sm text-tone-warning-fg">{t('recoveryConflict')}</p>}
    {failed ? <p role="alert">{t('error')}</p> : !data ? <p role="status">{t('loading')}</p> : <>
      {!data.rows.length && <p>{t('emptyCustomers')}</p>}
      <ul className="divide-y divide-border border-y border-border">
        {data.rows.map(row => {
          const connected = row.state === 'active' || row.state === 'expiring'
          const plan = row.recovery
          const ongoing = plan && plan.state !== 'recovered'
          const needsPlan = row.health === 'attention' || row.health === 'watch'
          return <li key={row.clientId} className="grid items-center gap-3 py-4 lg:grid-cols-[1.2fr_3fr_auto]">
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
            {connected && (plan || needsPlan) && <section data-testid="customer-recovery"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/60 p-4 text-sm lg:col-span-3">
              <div className="max-w-2xl space-y-1">
                <h4 className="font-semibold">{t('recoveryTitle')}</h4>
                {plan && <>
                  <p>{t('recoveryOwner', { owner: plan.owner, date: date.format(new Date(plan.started)) })}</p>
                  {plan.initial !== plan.lastHealth && <p>{t('recoveryChange', {
                    before: t('health.' + plan.initial), now: t('health.' + plan.lastHealth),
                  })}</p>}
                  {ongoing ? <p className={plan.overdue ? 'font-semibold text-tone-warning-fg' : ''}>
                    {t('recoveryNext', { date: plan.due })}</p> :
                    <p className="font-semibold text-tone-success-fg">{t('recoveryDone', { date: date.format(new Date(plan.lastCheck)) })}</p>}
                </>}
                {(ongoing || needsPlan) && <p className="text-xs text-muted-foreground">{t('recoveryNote')}</p>}
              </div>
              {(ongoing || needsPlan) && <button disabled={busy} className={button + ' bg-card'}
                onClick={() => recover(row, !ongoing)}>{t(ongoing ? 'checkRecovery' : 'startRecovery')}</button>}
            </section>}
          </li>
        })}
      </ul>
      {(page > 0 || data.more) && <div className="flex items-center justify-between gap-2 text-sm">
        <button className={button} disabled={!page || busy} onClick={() => refresh(page-1)}>{t('previous')}</button>
        <span>{t('pageNumber', { number: page + 1 })}</span>
        <button className={button} disabled={!data.more || busy} onClick={() => refresh(page+1)}>{t('next')}</button>
      </div>}
    </>}
  </section>
}
