'use client'

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ArrowDown, Check, LockKeyhole, RefreshCw, RotateCcw, X } from 'lucide-react'
import { guidedActionsHref, guidedAssistantConnectionsHref, guidedExecutiveReportHref } from '@/lib/operating-loop/links'
import { decisions, type Connection, type GrantInput, type Release, type Review } from '@/lib/integrations/weekly-review/types'
import { WeeklyAnswers } from '@/components/enterprise/WeeklyAnswers'
import { useWeeklyRequest } from './useWeeklyRequest'
import { WeeklyContract, ReadinessReceipt, ReleaseReview, SandboxOnboarding } from '@/components/enterprise/WeeklyContract'

const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border px-4 text-sm font-semibold hover:bg-muted disabled:opacity-60'
const primary = button + ' border-transparent bg-primary text-primary-foreground hover:bg-primary/90'
const link = 'inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary-accessible underline underline-offset-4'
const field = 'mt-1 block w-full rounded-lg border border-border bg-background p-3 text-base font-normal'

function useWeekly<T>(clientId: string, release?: Release) {
  const endpoint = '/api/dashboard/clients/' + encodeURIComponent(clientId) + '/weekly-review'
  const [data, setData] = useState<T>()
  const [error, setError] = useState<'invalid' | 'conflict' | 'forbidden' | 'error' | 'capacityFull'>()
  const artifactId = release?.artifactId, hash = release?.hash
  const send = useCallback(async (signal: AbortSignal, body?: object) => {
    const identity=artifactId && hash ? {artifactId,hash} : undefined
    try {
      const url = !body && identity ? endpoint + '?' + new URLSearchParams(identity) : endpoint
      const res = await fetch(url, {
        cache: 'no-store', redirect: 'error', signal,
        ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...identity, ...body }) }),
      })
      const result=await res.json()
      if (signal.aborted) return
      if (!res.ok) {
        if (res.status === 409 && result.error === 'WEEKLY_CAPACITY_REACHED') {
          setError('capacityFull')
          return
        }
        setError(res.status === 409 ? 'conflict' : res.status === 400 ? 'invalid' :
          res.status === 401 || res.status === 403 ? 'forbidden' : 'error')
        if (res.status !== 400) setData(undefined)
        return
      }
      setData(result)
      setError(undefined)
    } catch { if (!signal.aborted) { setData(undefined); setError('error') } }
  }, [endpoint, artifactId, hash])
  const { busy, request } = useWeeklyRequest(send)
  return { data, busy, error, request }
}

function Frame({ title, label, error, children, refresh }: {
  title: string; label?: string; error?: 'invalid' | 'conflict' | 'forbidden' | 'error' | 'capacityFull'
  children: ReactNode; refresh: () => void
}) {
  const t = useTranslations('weeklyReview')
  return (
    <section data-print-hide data-testid="weekly-panel" aria-label={title}
      className="min-w-0 space-y-5 rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-sm [overflow-wrap:anywhere] sm:p-7 print:hidden">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-bold tracking-tight sm:text-xl">
          <LockKeyhole className="size-5 shrink-0 text-primary-accessible" aria-hidden />{title}
        </h2>
        {label && <span className="rounded-full bg-muted px-3 py-1 text-sm font-medium">{label}</span>}
      </header>
      {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm">
        {t(error)}<button className={button} onClick={refresh}><RefreshCw size={16} aria-hidden />{t('refresh')}</button>
      </div>}
      {children ?? (!error && <p role="status">{t('loading')}</p>)}
    </section>
  )
}

function stamp(date: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Hong_Kong' })
    .format(new Date(date)) + ' HKT'
}

function Permissions({data,busy,request}:{data:Connection;busy:boolean;request:(body:object)=>Promise<void>}) {
  const t=useTranslations('weeklyReview')
  const [pending,setPending]=useState<{op:'revoke'}|{op:'grant';settings:GrantInput}>()
  const dialog=useRef<HTMLDialogElement>(null)
  const title=useId()
  const description=useId()
  useEffect(()=>{
    if (!pending) return
    const element=dialog.current!
    element.showModal()
    return ()=>element.close()
  },[pending])
  const cancel=()=>{
    dialog.current?.close()
    setPending(undefined)
  }
  return <>
    <form className="space-y-4" onSubmit={event => {
      event.preventDefault()
      const values = new FormData(event.currentTarget)
      const pages = String(values.get('pages')).split(/\r?\n/).map(v => v.trim()).filter(Boolean)
      const settings={pages,currency:String(values.get('currency')),simulate:values.has('simulate')}
      if (data.enabled) setPending({op:'grant',settings})
      else void request({op:'grant',revision:data.revision,settings})
    }}>
      <fieldset disabled={!data.manager || busy} className="min-w-0 space-y-4">
        <p className="text-sm">{t('scope')}</p>
        <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
          <label className="text-sm font-medium">{t('pages')}
            <textarea name="pages" rows={3} required className={field} spellCheck={false}
              defaultValue={data.settings?.pages.join('\n')} placeholder={'https://' + data.domain + '/'} />
          </label>
          <label className="text-sm font-medium">{t('currencyLabel')}
            <input name="currency" required className={field + ' uppercase'} maxLength={3} pattern="[a-zA-Z]{3}"
              defaultValue={data.settings?.currency ?? 'HKD'} />
          </label>
        </div>
        <div className="space-y-2 rounded-xl bg-muted/60 px-4 py-3 text-sm">
          <label className="flex min-h-11 items-center gap-3 font-semibold">
            <input type="checkbox" name="simulate" className="size-5 shrink-0 accent-primary" defaultChecked={data.settings?.simulate} />
            {t('consent')}
          </label>
          <p>{t('disclosure')}</p><p className="text-muted-foreground">{t('excluded')}</p>
        </div>
        {data.enabled && <p className="text-sm">{t('change')}</p>}
        {data.manager && <div className="flex flex-wrap gap-3">
          <button className={primary}>{t(data.active ? 'renew' : 'save')}</button>
          {data.enabled && <button type="button" className={button} onClick={() => setPending({op:'revoke'})}>
            {t('revoke')}
          </button>}
        </div>}
      </fieldset>
    </form>
    {pending && <dialog ref={dialog} aria-labelledby={title} aria-describedby={description} onCancel={cancel}
      data-testid="permission-confirm"
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md space-y-4 overflow-auto rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-xl backdrop:bg-black/50">
      <h3 id={title} className="text-lg font-bold">{t(pending.op==='grant'?'replaceTitle':'revokeTitle')}</h3>
      <p className="break-words text-sm font-semibold [overflow-wrap:anywhere]">{data.domain}</p>
      <p className="text-sm" id={description}>{t('permissionImpact')}</p>
      {pending.op==='grant' && <div className="space-y-1 rounded-lg bg-muted/70 p-3 text-sm">
        <p className="font-medium">{pending.settings.currency.toUpperCase()} · {t(pending.settings.simulate?'simulation':'local')}</p>
        <ul className="max-h-32 overflow-y-auto [overflow-wrap:anywhere]">{pending.settings.pages.map((page,i)=><li key={i}>{page}</li>)}</ul>
      </div>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={cancel}>{t('cancel')}</button>
        <button type="button" className={primary} disabled={busy} onClick={()=>{
          cancel()
          void request({...pending,revision:data.revision})
        }}>{t(pending.op==='grant'?'confirmReplace':'confirmRevoke')}</button>
      </div>
    </dialog>}
  </>
}

export function WeeklyConnection({ clientId }: { clientId: string }) {
  return <ConnectionPanel key={clientId} clientId={clientId}/>
}

function ConnectionPanel({clientId}:{clientId:string}) {
  const { data, busy, error, request } = useWeekly<Connection>(clientId)
  const t = useTranslations('weeklyReview'), lang = useLocale()
  const mode = data?.active ? (data.settings?.simulate ? 'simulation' : 'local') : data?.enabled ? 'expired' : 'inactive'
  return (
    <Frame title={t('connection')} label={data && t(mode)} error={error} refresh={() => request()}>
      {data && <div className="space-y-4">
        <p className="text-sm text-muted-foreground">{data.domain}
          {data.active && data.expires && <> · {t('granted', { owner: data.owner ?? '', date: stamp(data.expires, lang) })}</>}
        </p>
        <Permissions key={data.revision+'-'+data.manager} data={data} busy={busy} request={request} />
        {data.preflight && <details data-testid="weekly-checks" className="group rounded-xl border border-border px-4">
          <summary className="cursor-pointer py-3 text-sm font-semibold">{t('offlineTools')}</summary>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-3">
          <div role="status">
            <p className="font-semibold">{t('preflight')}</p>
            <p className={data.preflight === 'ready' ? 'text-sm text-tone-success-fg' : 'text-sm text-tone-warning-fg'}>
              {t('checks.' + data.preflight)}
            </p>
          </div>
          <button className={button} disabled={busy} onClick={() => request()}>
            <RefreshCw aria-hidden size={16} />{t('checkAgain')}
          </button>
          {data.manager && <div className="flex w-full flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
            <div className="text-sm">
              <p className="text-muted-foreground">{t('testHelp')}</p>
              {data.diagnostic && <div role="status">
                {data.diagnostic.matches && <>
                  <p className="font-semibold">{t('testCases', { passed: data.diagnostic.passed, total: data.diagnostic.total, protocol: data.diagnostic.protocol })}</p>
                  <p>{t('guards', { passed: data.diagnostic.guards })}</p>
                  {data.diagnostic.recoveryPassed !== null && <p>{t('rehearsal', {
                    passed:data.diagnostic.recoveryPassed, total:data.diagnostic.recoveryTotal,
                  })}</p>}
                </>}
                <p className="text-xs text-muted-foreground">{t('lastCheck', { date: stamp(data.diagnostic.checkedAt, lang) })}</p>
                {!data.diagnostic.matches && <p className="text-tone-warning-fg">{t('contractChanged')}</p>}
                {data.diagnostic.status !== 'ready' && <p className="text-tone-warning-fg">{t('diagnosticError')}</p>}
                <ReadinessReceipt check={data.diagnostic} />
              </div>}
            </div>
            <button className={button} disabled={busy} onClick={() => request({ op: 'diagnose' })}>{t('diagnose')}</button>
          </div>}
          {data.manager && <ReleaseReview report={data.releaseReview} busy={busy}
            sandbox={data.sandbox} runs={data.diagnostic?.runs ?? []}
            history={data.diagnostic?.decisions ?? []}
            decide={decision=>request({op:'decideSandbox',revision:data.revision,decision,
              runVersion:data.diagnostic?.runs?.[0]?.version,diagnosticAt:data.diagnostic?.checkedAt,
              reviewVersion:data.diagnostic?.decisions?.[0]?.version ?? 0})}
            rehearse={()=>request({op:'rehearseSandbox',revision:data.revision,
              runVersion:data.diagnostic?.runs?.[0]?.version ?? 0,diagnosticAt:data.diagnostic?.checkedAt})}
            run={()=>request({op:'reviewRelease',revision:data.revision})} />}
          {data.manager && <SandboxOnboarding key={[data.revision,data.diagnostic?.checkedAt,data.diagnostic?.decisions?.[0]?.version].join('/')}
            clientId={clientId} data={data} busy={busy} />}
          {data.manager && <WeeklyContract />}
          </div>
        </details>}
        {!data.manager && <p>{t('manager')}</p>}
        <a className={link} href={guidedExecutiveReportHref(lang, clientId)}>{t('reports')}</a>
      </div>}
    </Frame>
  )
}

type Active = Extract<Review, { hold: null }>
function Evidence({ data }: { data: Active }) {
  const t = useTranslations('weeklyReview'), lang = useLocale()
  const v = data.facts.visibility, fmt = new Intl.NumberFormat(lang)
  const series = [
    ['mentioned', v.present ?? 0, 'bg-primary'],
    ['absent', v.classified - (v.present ?? 0), 'bg-teal-600'],
    ['unknownLabel', v.unknown, 'bg-slate-400'],
  ] as const
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t('periodLabel', { start: data.start, end: data.end })}</p>
      <dl className="grid grid-cols-2 gap-4 border-y border-border py-4 sm:grid-cols-4">
        {(['clicks','impressions','sessions','conversions'] as const).map(name => <div key={name}>
          <dt className="text-sm text-muted-foreground">{t(name)}</dt>
          <dd className="mt-1 text-2xl font-bold tabular-nums">{fmt.format(data.facts[name])}</dd>
        </div>)}
      </dl>
      <div>
        <p className="text-lg font-semibold">{v.present === null ? t('unclassified') :
          t('presence', { present: v.present, classified: v.classified })}</p>
        <p className="text-sm text-muted-foreground">{t('unknown', { count: v.unknown })} · {t('coverage', { included: v.included, available: v.available })}
          {v.included < v.available && <strong className="text-tone-warning-fg"> · {t('partial')}</strong>}
        </p>
      </div>
      {v.included > 0 && <>
        <div aria-hidden className="flex h-2.5 overflow-hidden rounded-full">
          {series.map(([name, n, tone]) => <span key={name} className={tone} style={{ width: n / v.included * 100 + '%' }} />)}
        </div>
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {series.map(([name, n, tone]) => (v.present !== null || name === 'unknownLabel') &&
            <li className="flex items-center gap-2" key={name}>
              <span className={'size-2 rounded-full ' + tone} />{t(name)} <strong>{n}</strong>
            </li>)}
        </ul>
      </>}
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <p className="max-w-2xl text-sm text-muted-foreground">{t('note')}</p>
        <a href="#weekly-evidence" className={link}>{t('evidence')}<ArrowDown size={15} aria-hidden /></a>
      </div>
    </div>
  )
}

type ReviewProps={
  clientId: string; release: Release; permissionsHref?: string
}

export function WeeklyReview(props:ReviewProps) {
  return <ReportPanel key={[props.clientId,props.release.artifactId,props.release.hash].join('/')} {...props}/>
}

function ReportPanel({clientId,release,permissionsHref}:ReviewProps) {
  const { data, error, busy, request } = useWeekly<Review>(clientId, release)
  const t = useTranslations('weeklyReview'), lang = useLocale()
  useEffect(() => {
    if (!data || data.hold || !['queued','submitting','reading','waiting'].includes(data.status)) return
    // The worker owns advancement. A dormant tab can only read the current state.
    const timer = setTimeout(() => { if (!document.hidden) void request() }, 2000)
    return () => clearTimeout(timer)
  }, [data, request])
  const manage = <a className={link} href={permissionsHref ?? guidedAssistantConnectionsHref(lang, clientId)}>{t('manage')}</a>
  const icons = { accept: Check, return: RotateCcw, dismiss: X }
  return (
    <Frame title={t('title')} label={data?.hold === null ? t('private') + ' · ' + t(data.simulate ? 'simulation' : 'local') : t('private')}
      error={error} refresh={() => request()}>
      {data && (data.hold ? <div className="text-sm"><p>{t('hold.' + data.hold)}</p>{manage}</div> :
        <div className="space-y-5">
          <Evidence data={data} />
          {data.proposal && <div className="space-y-3 rounded-xl bg-muted/70 p-4 sm:p-5">
            <p className="text-sm font-semibold text-primary-accessible">{t('owner')} · {t('revision', { version: data.version })}</p>
            <h3 className="text-lg font-bold">{t('action.' + data.proposal.action,
              { count: data.facts.visibility.classified - (data.facts.visibility.present ?? 0) })}</h3>
            {data.canDecide && <div className="flex flex-wrap gap-2">
              {decisions.map(decision => {
                const Icon = icons[decision]
                return <button key={decision} className={decision === 'accept' ? primary : button + ' bg-card'}
                  disabled={busy || data.history[0]?.decision === decision}
                  onClick={() => request({ op: 'decide', revision: data.revision, version: data.version, decision })}>
                  <Icon size={16} aria-hidden />{t(decision)}
                </button>
              })}
            </div>}
            <p className="text-sm text-muted-foreground">{t(data.canDecide ? 'human' : 'reviewer')}</p>
          </div>}
          {data.superseded ? <p role="status" className="text-sm text-muted-foreground">{t('superseded')}</p> :
            data.workId ? <a className={link} href={guidedActionsHref(lang, clientId) + '#weekly-' + data.workId}>
              {t('openWork')}
            </a> :
            data.history[0]?.decision === 'accept' && <div className="flex flex-wrap items-center gap-3">
              {data.canRequest && <button className={primary} disabled={busy}
                onClick={() => request({ op: 'createWork', revision: data.revision, version: data.version })}>
                {t('createWork')}
              </button>}
              <p className="max-w-xl text-sm text-muted-foreground">{t(data.canRequest ? 'workHelp' : 'workPending')}</p>
            </div>}
          {data.hasSample && <WeeklyAnswers key={data.revision} clientId={clientId} release={release} review={data} />}
          {data.history.length > 0 && <div aria-live="polite">
            <h3 className="font-semibold">{t('history')}</h3>
            <ol className="mt-2 max-h-64 divide-y divide-border overflow-auto text-sm">
              {data.history.map(item => <li key={item.version} className="flex flex-wrap justify-between gap-1 py-2">
                <span><strong>{t('result.' + item.decision)}</strong> · {item.reviewer}</span>
                <span className="text-muted-foreground">{t('revision', { version: item.version })} · {stamp(item.time, lang)}</span>
              </li>)}
            </ol>
          </div>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {data.status === 'ready' ? data.canRequest ?
              <button disabled={busy} className={primary} onClick={() => request({ op: 'request', revision: data.revision })}>{t('ready')}</button> :
              <p className="text-sm">{t('editor')}</p> :
              data.status !== 'draft' && <div className="space-y-2 text-sm">
                <p role="status" className="font-semibold">{t('status.' + data.status)}</p>
                <p className="text-muted-foreground">{data.updatedAt && stamp(data.updatedAt, lang)}
                  {data.polls > 0 && <> · {t('progress', { count: data.polls })}</>}</p>
                {data.recovery && <div className="space-y-2">
                  <p>{t(data.recovery === 'check' ? 'checkHelp' : 'closeHelp')}</p>
                  <div className="flex flex-wrap gap-2">
                    {data.recovery === 'check' && <button disabled={busy} className={primary}
                      onClick={() => request({ op: 'check', revision: data.revision, polls: data.polls })}>{t('checkReceipt')}</button>}
                    <button disabled={busy} className={button}
                      onClick={() => request({ op: 'close', revision: data.revision, polls: data.polls })}>{t('closeJob')}</button>
                  </div>
                </div>}
              </div>}
            {manage}
          </div>
        </div>)}
    </Frame>
  )
}
