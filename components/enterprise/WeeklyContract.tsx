'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import type { Connection, SandboxDecision, SandboxRun, SandboxVerdict, SandboxValidation } from '@/lib/integrations/weekly-review/types'
import { contractBytes, inspectContract, template } from '@/lib/integrations/weekly-review/contract'
import { acceptanceBytes, acceptanceExample, inspectAcceptance } from '@/lib/integrations/weekly-review/acceptance'
import { exampleReplay, exampleSuite, exampleSession, inspectSession, inspectSuite, replayTranscript, suiteBytes } from '@/lib/integrations/weekly-review/replay'
import { onboardingPacket, verifyOnboarding, onboardingBytes, type PacketBinding } from '@/lib/integrations/weekly-review/onboarding'
import { compatibilitySample, type CompatibilityBinding } from '@/lib/integrations/weekly-review/compatibility'
import { inspectConformance } from '@/lib/integrations/weekly-review/conformance'
import { WeeklyPilot } from './WeeklyPilot'

function downloadJson(value: object, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function SandboxOnboarding({clientId,data,busy}:{clientId:string;data:Connection;busy:boolean}) {
  const t=useTranslations('weeklyReview')
  const [working,setWorking]=useState(false)
  const [stale,setStale]=useState(false)
  const [result,setResult]=useState<ReturnType<typeof verifyOnboarding>>()
  const [saved,setSaved]=useState<SandboxValidation[]>([])
  const [comparison,setComparison]=useState<{version:number;binding:CompatibilityBinding} & ReturnType<typeof inspectConformance>>()
  const sequence=useRef(0)
  useEffect(()=>()=>{sequence.current++},[])
  const decision=data.diagnostic?.decisions?.[0]
  const runs=data.diagnostic?.runs ?? []
  if (!data.active || !data.manager || !data.diagnostic?.matches || !decision?.eligible ||
    decision.decision!=='accept' || decision.runVersion!==runs[0]?.version || !runs[0]?.passed || !runs[1]?.passed) return null
  const bindingRequest={op:'prepareOnboarding',revision:data.revision,diagnosticAt:data.diagnostic.checkedAt,
    reviewVersion:decision.version,runVersion:decision.runVersion}
  const previous=data.diagnostic.validations ?? []
  const history=(saved[0]?.version ?? 0)>(previous[0]?.version ?? 0)?saved:previous
  const latest=history[0]
  const report=latest?.version===comparison?.version?comparison?.report:undefined
  const proof=report && comparison?.proof
  async function prepare(file?:File,op:'prepareOnboarding'|'validateSandbox'|'prepareCompatibility'='prepareOnboarding') {
    const current=++sequence.current
    setStale(false)
    setWorking(true)
    if (op==='prepareOnboarding') setResult(undefined)
    else setComparison(undefined)
    try {
      // Only version metadata goes to the local route. File content never enters a request.
      const response=await fetch('/api/dashboard/clients/'+encodeURIComponent(clientId)+'/weekly-review',{
        method:'POST',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(op==='prepareOnboarding'?bindingRequest:{...bindingRequest,op,validationVersion:latest?.version ?? 0}),
      })
      if (!response.ok) throw Error()
      if (op==='validateSandbox') {
        const responseBody:{validations:SandboxValidation[];validUntil:string}=await response.json()
        if (sequence.current!==current || !(Date.parse(responseBody.validUntil)>Date.now())) throw Error()
        setSaved(responseBody.validations)
        return
      }
      if (op==='prepareCompatibility') {
        const binding:CompatibilityBinding=await response.json()
        if (sequence.current!==current || binding.validationVersion!==latest?.version || !(Date.parse(binding.validUntil)>Date.now())) throw Error()
        if (!file) downloadJson(compatibilitySample(binding),'weekly-compatibility-sample.json')
        else {
          const text=file.size>onboardingBytes ? null : await file.text()
          if (sequence.current===current) setComparison({version:binding.validationVersion,binding,...inspectConformance(text,binding)})
        }
        return
      }
      const binding:PacketBinding=await response.json()
      if (sequence.current!==current || !(Date.parse(binding.validUntil)>Date.now())) throw Error()
      if (!file) downloadJson(onboardingPacket(binding),'weekly-onboarding.json')
      else {
        const text=file.size>onboardingBytes ? null : await file.text()
        if (sequence.current===current) setResult(verifyOnboarding(text,binding))
      }
    } catch { if (sequence.current===current) setStale(true) }
    finally { if (sequence.current===current) setWorking(false) }
  }
  const button='min-h-11 rounded-lg border border-border bg-card px-3 font-semibold disabled:opacity-60'
  return <section data-testid="sandbox-onboarding" className="w-full space-y-3 rounded-xl border border-border p-4 text-sm">
    <h5 className="font-semibold">{t('onboardTitle')}</h5>
    <p className="text-xs text-muted-foreground">{t('onboardHelp')}</p>
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" disabled={working || busy} className={button} onClick={()=>prepare()}>{t('onboardDownload')}</button>
      <label className={button+' relative inline-flex cursor-pointer items-center focus-within:ring-2'}>
        {t('onboardCheck')}
        <input type="file" accept="application/json,.json" disabled={working || busy} className="absolute inset-0 w-full cursor-pointer opacity-0"
          onChange={e=>{const file=e.target.files?.[0];e.target.value='';if (file) void prepare(file)}} />
      </label>
    </div>
    {stale && <p role="alert" className="text-tone-warning-fg">{t('onboardStale')}</p>}
    {result && <div className="space-y-1 rounded-lg bg-muted/60 p-3">
      <p role="status" className={result.passed?'text-tone-success-fg':'text-tone-warning-fg'}>{t('onboardStatus.'+result.status)}</p>
      <button type="button" className="min-h-11 font-semibold text-primary-accessible underline"
        onClick={()=>downloadJson(result,'weekly-onboarding-result.json')}>{t('onboardSave')}</button>
    </div>}
    <section data-testid="sandbox-validation" className="space-y-2 border-t border-border pt-3">
      <h6 className="font-semibold">{t('sandboxValidationTitle')}</h6>
      <p className="text-xs text-muted-foreground">{t('validationScope')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy || working || stale}
          onClick={()=>prepare(undefined,'validateSandbox')}>{t('validationRun')}</button>
        {latest && !stale && <button type="button" className={button} disabled={busy || working}
          onClick={()=>downloadJson({format:'weekly-sandbox-validation.v1',protocol:data.diagnostic?.protocol,
            mode:'offline',externalSpend:0,liveRelease:'blocked',vendorConnected:false,liveVerified:false,
            version:latest.version,recordedAt:latest.recordedAt,passed:latest.passed,checks:latest.checks},
          'weekly-sandbox-validation.json')}>{t('validationExport')}</button>}
      </div>
      {latest && !stale && <>
        <p role="status" className="font-semibold">{t(latest.passed?'validationPassed':'validationFailed')}</p>
        <ul className="grid gap-2 text-xs sm:grid-cols-2">
          {Object.entries(latest.checks).map(([name,ok])=><li key={name} className="flex justify-between gap-2 rounded-lg bg-muted/60 p-2">
            {t('validationCheck.'+name)} <strong className={ok?'text-tone-success-fg':'text-tone-warning-fg'}>{t(ok?'validationYes':'validationNo')}</strong>
          </li>)}
        </ul>
        <ol className="space-y-1 text-xs text-muted-foreground">{history.map(row=><li key={row.version}>
          {t('validationRecord',{n:row.version,date:new Date(row.recordedAt).toISOString().slice(0,16).replace('T',' '),
            status:t(row.passed?'validationYes':'validationNo')})}
        </li>)}</ol>
      </>}
    </section>
    {latest?.passed && !stale && <section data-testid="sandbox-compatibility" className="space-y-2 border-t border-border pt-3">
      <h6 className="font-semibold">{t('compatTitle')}</h6>
      <p className="text-xs text-muted-foreground">{t('compatScope')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || working} className={button}
          onClick={()=>prepare(undefined,'prepareCompatibility')}>{t('compatSample')}</button>
        <label className={button+' relative inline-flex cursor-pointer items-center focus-within:ring-2'}>
          {t('compatCompare')}
          <input type="file" accept="application/json,.json" disabled={working || busy} className="absolute inset-0 w-full cursor-pointer opacity-0"
            onChange={e=>{const file=e.target.files?.[0];e.target.value='';if (file) void prepare(file,'prepareCompatibility')}} />
        </label>
      </div>
      {report && <>
        <p role="status" className={report.passed?'text-tone-success-fg':'text-tone-warning-fg'}>{t('compatStatus.'+report.status)}</p>
        {(report.passed || report.status==='mismatch') && <>
          <p className="text-xs">{t('compatCounts',report.counts)}</p>
          <dl className="grid gap-2 text-xs sm:grid-cols-2">
            {Object.entries(report.checks).map(([key,ok])=><div className="flex justify-between gap-2 rounded-lg bg-muted/60 p-2" key={key}>
              <dt>{t('compatCheck.'+key)}</dt>
              <dd className={ok?'text-tone-success-fg':'text-tone-warning-fg'}>{t(ok?'validationYes':'validationNo')}</dd>
            </div>)}
          </dl>
        </>}
        <button className={button} disabled={busy || working} type="button"
          onClick={()=>downloadJson(report,'weekly-compatibility-result.json')}>{t('compatExport')}</button>
      </>}
      {proof && <div data-testid="sandbox-conformance" className="space-y-2 rounded-xl border border-border p-3">
        <h6 className="flex flex-wrap items-center justify-between gap-2 font-semibold">
          {t('conformanceTitle')} <span className="whitespace-nowrap">{t(proof.passed?'validationYes':'validationNo')}</span>
        </h6>
        <p className="text-xs text-muted-foreground">{t('conformanceScope')}</p>
        <dl className="grid gap-2 text-xs sm:grid-cols-2">
          {Object.entries(proof.checks).map(([key,ok])=><div className="flex justify-between gap-2 rounded-lg bg-muted/60 p-2" key={key}>
            <dt>{t('negativeCase.'+key)}</dt>
            <dd className={ok?'text-tone-success-fg':'text-tone-warning-fg'}>{t(ok?'validationYes':'validationNo')}</dd>
          </div>)}
        </dl>
        <button className={button} disabled={busy || working} type="button"
          onClick={()=>downloadJson(proof,'weekly-conformance-result.json')}>{t('conformanceExport')}</button>
      </div>}
      <p className="text-xs text-muted-foreground">{t('compatLimit')}</p>
    </section>}
    {proof?.passed && comparison && !stale && <WeeklyPilot key={comparison.version} binding={comparison.binding}
      clientId={clientId} revision={data.revision} diagnosticAt={data.diagnostic.checkedAt}
      busy={busy || working} download={downloadJson}/>}
    <p className="text-xs font-medium text-tone-warning-fg">{t('onboardBlocked')}</p>
  </section>
}

export function ReadinessReceipt({ check }: { check: NonNullable<Connection['diagnostic']> }) {
  const t = useTranslations('weeklyReview')
  if (!check.matches || check.recoveryPassed === null) return null
  const receipt = {
    format:'weekly-readiness.v1', mode:'offline', liveVerified:false, externalSpend:0,
    protocol:check.protocol, checkedAt:check.checkedAt, status:check.status,
    actions:{ passed:check.passed, total:check.total }, guards:{ passed:check.guards,total:3 },
    recovery:{ passed:check.recoveryPassed,total:check.recoveryTotal },
  }
  return <button type="button" className="min-h-11 text-sm font-semibold text-primary-accessible underline"
    onClick={() => downloadJson(receipt,'weekly-readiness.json')}>{t('readinessReceipt')}</button>
}

function SandboxAcceptance({ report,runs,history,busy,decide }:{
  report:Connection['releaseReview']; runs:SandboxRun[]; history:SandboxDecision[]; busy:boolean
  decide:(decision:SandboxVerdict)=>void
}) {
  const t=useTranslations('weeklyReview')
  const [pending,setPending]=useState<SandboxVerdict>()
  const latest=history[0]
  const repeated=runs.length>=2 && runs.slice(0,2).every(r=>r.passed)
  const active=latest?.eligible && latest.runVersion===runs[0].version &&
    (latest.decision==='return' || repeated) ? latest : null
  const download=()=>{
    if (!active || !report?.offlinePassed) return
    downloadJson({format:'weekly-local-acceptance.v1',protocol:report.protocol,mode:'in-process',
      decision:active.decision,version:active.version,recordedAt:active.recordedAt,runVersion:active.runVersion,
      validUntil:report.validUntil,checks:report.checks,runs:runs.slice(0,2),
      externalSpend:0,vendorConnected:false,liveVerified:false,liveRelease:'blocked'},'weekly-local-acceptance.json')
  }
  const button='min-h-11 rounded-lg border border-border bg-card px-3 font-semibold disabled:opacity-60'
  return <section data-testid="local-acceptance" className="space-y-3 rounded-xl border border-border p-4">
    <h5 className="font-semibold">{t('acceptanceDecisionTitle')}</h5>
    <p className="text-xs text-muted-foreground">{t('acceptanceScope')}</p>
    <p role="status" className="font-medium">{active ? t('localVerdict.'+active.decision)
      : latest ? t('verdictStale') : t('verdictPending')}</p>
    {report?.offlinePassed && <div className="flex flex-wrap items-center gap-2">
      {pending ? <>
        <p className="w-full">{t('confirmVerdict.'+pending,{n:runs[0].version})}</p>
        <button type="button" className={button} onClick={()=>setPending(undefined)} disabled={busy}>{t('cancel')}</button>
        <button type="button" className={button+' text-primary-accessible'} disabled={busy}
          onClick={()=>{setPending(undefined);decide(pending)}}>{t('saveVerdict')}</button>
      </> : <>
        {active?.decision!=='accept' && <button type="button" className={button} disabled={busy || !repeated}
          onClick={()=>setPending('accept')}>{t('acceptLocal')}</button>}
        {active?.decision!=='return' && <button type="button" className={button} disabled={busy}
          onClick={()=>setPending('return')}>{t('returnLocal')}</button>}
        {active && <button className="min-h-11 font-semibold text-primary-accessible underline" type="button"
          onClick={download}>{t('downloadVerdict')}</button>}
      </>}
    </div>}
    {!report?.offlinePassed && <p className="text-xs">{t('verdictRecheck')}</p>}
    {history.length>0 && <ol className="max-h-56 divide-y divide-border overflow-auto text-xs">
      {history.map(event=><li key={event.version} className="flex flex-wrap justify-between gap-2 py-2">
        <span>{t('verdictItem',{version:event.version,name:event.reviewer,run:event.runVersion})}</span>
        <span>{t('localVerdict.'+event.decision)} · {t('policyDate',{
          date:new Date(event.recordedAt).toISOString().slice(0,19).replace('T',' '),
        })}</span>
      </li>)}
    </ol>}
  </section>
}

export function ReleaseReview({ report,busy,run,sandbox,rehearse,runs,history,decide }:{
  report:Connection['releaseReview']; busy:boolean; run:()=>void
  sandbox:Connection['sandbox']; rehearse:()=>void; runs:SandboxRun[]
  history:SandboxDecision[]; decide:(decision:SandboxVerdict)=>void
}) {
  const t=useTranslations('weeklyReview')
  const repeated=runs.length>=2 && runs[0].passed && runs[1].passed
  return <section data-testid="weekly-release" className="w-full space-y-2 border-t border-border py-3 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="font-semibold">{t('releaseTitle')}</h4>
      <button type="button" disabled={busy} className="min-h-11 rounded-lg border border-border px-3 font-semibold"
        onClick={run}>{t('reviewRelease')}</button>
    </div>
    <p className="text-xs text-muted-foreground">{t('releaseRule')}</p>
    {report && <>
      <p className="font-semibold" role="status">{t(report.offlinePassed?'releasePassed':'releasePending')}</p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {Object.entries(report.checks).map(([key,passed])=>
          <li key={key} className="flex flex-wrap justify-between gap-2 rounded-lg bg-muted/60 p-2">
            {t('releaseGate.'+key)}
            <strong className={passed?'text-tone-success-fg':'text-tone-warning-fg'}>{t(passed?'releaseOK':'releaseMissing')}</strong>
          </li>)}
      </ul>
      {report.validUntil && <p className="text-xs">{t('releaseValid',{date:report.validUntil.slice(0,16).replace('T',' ')})}</p>}
      <button type="button" className="min-h-11 font-semibold text-primary-accessible underline"
        onClick={()=>downloadJson(report,'weekly-release-review.json')}>{t('releaseSave')}</button>
      {report.offlinePassed && <section className="space-y-3 rounded-lg border border-border p-3" data-testid="weekly-sandbox">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h5 className="font-semibold">{t('sandboxTitle')}</h5>
          <button type="button" disabled={busy} className="min-h-11 rounded-lg border border-border px-3 font-semibold"
            onClick={rehearse}>{t('sandboxRun')}</button>
        </div>
        <p className="text-xs text-muted-foreground">{t('sandboxHelp')}</p>
        {sandbox && <>
          <p role="status" className="font-semibold">{t(sandbox.passed?'sandboxPassed':'sandboxFailed')}</p>
          <p className="text-xs">{t('sandboxTotals',{submissions:sandbox.submissions,reads:sandbox.reads,negotiations:sandbox.negotiations})}</p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {Object.entries(sandbox.checks).map(([key,passed])=><li key={key}
              className="flex flex-wrap justify-between gap-2 rounded-lg bg-muted/60 p-2">
              {t('sandboxGate.'+key)}<strong className={passed?'text-tone-success-fg':'text-tone-warning-fg'}>
                {t(passed?'releaseOK':'releaseMissing')}</strong>
            </li>)}
          </ul>
          <button type="button" className="min-h-11 font-semibold text-primary-accessible underline"
            onClick={()=>downloadJson(sandbox,'weekly-sandbox-rehearsal.json')}>{t('sandboxSave')}</button>
        </>}
      </section>}
    </>}
    {runs.length>0 && <section data-testid="sandbox-history" className="space-y-2 rounded-xl bg-muted/60 p-3">
      <h5 className="font-semibold">{t('runsTitle')}</h5>
      <p>{t(repeated?'runsRepeated':'runsSingle')}</p>
      <ol className="divide-y divide-border">
        {runs.map(entry=><li key={entry.version} className="flex flex-wrap justify-between gap-2 py-2 text-xs">
          <time dateTime={entry.recordedAt}>{t('runTimestamp',{n:entry.version,
            date:new Date(entry.recordedAt).toISOString().slice(0,19).replace('T',' ')})}</time>
          <span>{t('sandboxTotals',{submissions:entry.submissions,reads:entry.reads,negotiations:entry.negotiations})}</span>
          <strong>{t(entry.passed?'releaseOK':'releaseMissing')}</strong>
        </li>)}
      </ol>
      <p className="text-xs text-muted-foreground">{t('runsHelp')}</p>
      {report?.offlinePassed && <button type="button" className="min-h-11 font-semibold text-primary-accessible underline"
        onClick={()=>downloadJson({format:'weekly-sandbox-history.v1',protocol:report.protocol,
          reviewedAt:report.reviewedAt,validUntil:report.validUntil,mode:'in-process',vendorConnected:false,
          externalSpend:0,liveVerified:false,liveRelease:'blocked',repeated,runs},'weekly-sandbox-history.json')}>
        {t('runsDownload')}
      </button>}
    </section>}
    {runs.length>0 && <SandboxAcceptance key={[runs[0].recordedAt,history[0]?.version,report?.reviewedAt].join('/')}
      report={report} runs={runs} busy={busy} history={history} decide={decide} />}
    <p className="text-xs font-semibold text-tone-warning-fg">{t('releaseBlocked')}</p>
  </section>
}

function OfflineSuite({ recovery=false }: { recovery?: boolean }) {
  const t = useTranslations('weeklyReview')
  const [report, setReport] = useState<ReturnType<typeof inspectSuite> | ReturnType<typeof inspectAcceptance>>()
  const selection = useRef(0)
  const prefix = recovery ? 'acceptance' : 'suite'
  return <details data-testid={'weekly-'+prefix} className="w-full border-t border-border text-sm">
    <summary className="cursor-pointer py-3 font-semibold">{t(prefix+'Title')}</summary>
    <p className="text-muted-foreground">{t(prefix+'Help')}</p>
    <div className="flex flex-wrap items-center gap-3 py-2">
      <button type="button" className="min-h-11 font-semibold text-primary-accessible underline"
        onClick={() => recovery ? downloadJson(acceptanceExample(),'weekly-acceptance.json') :
          downloadJson(exampleSuite, 'weekly-offline-suite.json')}>{t(prefix+'Example')}</button>
      <label className="relative inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-border px-3 font-semibold focus-within:ring-2">
        {t(prefix+'File')}
        <input type="file" accept="application/json,.json" className="absolute inset-0 w-full cursor-pointer opacity-0"
          onChange={async event => {
            const id = ++selection.current
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            setReport(undefined)
            if (!file) return
            if (file.size > (recovery ? acceptanceBytes : suiteBytes)) return setReport(null)
            try {
              const result = (recovery ? inspectAcceptance : inspectSuite)(await file.text())
              if (selection.current === id) setReport(result)
            } catch { if (selection.current === id) setReport(null) }
          }} />
      </label>
    </div>
    {report === null && <p role="alert" className="text-tone-warning-fg">{t(prefix+'Invalid')}</p>}
    {report && <div className="rounded-xl bg-muted/60 p-4">
      <p role="status" className="font-semibold">{t(prefix+(report.passed ? 'Pass' : 'Fail'))}</p>
      <ul className="my-2 divide-y divide-border">
        {report.checks.map(check => <li key={check.name} className="flex flex-wrap justify-between gap-2 py-2">
          <span>{t((recovery?'acceptanceCase.':'workAction.') + check.name)}</span>
          <strong className={check.verdict === 'matched' ? 'text-tone-success-fg' : 'text-tone-warning-fg'}>
            {check.verdict === 'matched' ? t('suiteMatched') : t((recovery?'acceptanceResult.':'replayResult.') + check.verdict)}
          </strong>
        </li>)}
      </ul>
      <button type="button" className="min-h-11 font-semibold text-primary-accessible underline"
        onClick={() => downloadJson(report, recovery ? 'weekly-acceptance-result.json' : 'weekly-offline-receipt.json')}>{t(prefix+'Receipt')}</button>
    </div>}
  </details>
}

function FileCheck({ mode }: { mode: 'contract' | 'replay' | 'session' }) {
  const t = useTranslations('weeklyReview')
  const [result, setResult] = useState<{ status:string; session?:ReturnType<typeof inspectSession> }>()
  const selection = useRef(0)
  function download() {
    downloadJson({ replay:exampleReplay, contract:template, session:exampleSession }[mode],
      'weekly-review-offline-'+mode+'.json')
  }
  return <details data-testid={'weekly-'+mode} className="w-full border-t border-border text-sm">
    <summary className="cursor-pointer py-3 font-semibold">{t(mode==='contract' ? 'contractReview' : mode+'Title')}</summary>
    <p className="text-muted-foreground">{t(mode+'Info')}</p>
    <div className="flex flex-wrap gap-3 py-2">
      <button type="button" onClick={download} className="min-h-11 font-semibold text-primary-accessible underline">{t(mode+'Download')}</button>
      <label className="relative inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-border px-3 font-semibold focus-within:ring-2">
        {t(mode+'Pick')}
        <input type="file" className="absolute inset-0 w-full cursor-pointer opacity-0" accept="application/json,.json"
          onChange={async event => {
            const id = ++selection.current
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            setResult(undefined)
            if (!file) return
            if (file.size > (mode==='session' ? suiteBytes : contractBytes)) return setResult({status:'size'})
            try {
              const text = await file.text()
              if (selection.current !== id) return
              if (mode==='session') {
                const session = inspectSession(text)
                setResult({status:session.status,session})
              } else setResult({status:(mode==='replay' ? replayTranscript : inspectContract)(text)})
            } catch { if (selection.current === id) setResult({status:mode==='session' ? 'format' : 'invalid'}) }
          }} />
      </label>
    </div>
    {result && <p role="status" className={result.status === 'matched' ? 'text-tone-success-fg' : 'text-tone-warning-fg'}>
      {t(mode+'Result.' + result.status)}
    </p>}
    {result?.session && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 px-3">
      <span>{t('sessionChecks',{n:result.session.checked})}</span>
      <button type="button" className="min-h-11 font-semibold text-primary-accessible underline"
        onClick={() => downloadJson(result.session!,'weekly-session-result.json')}>{t('sessionSave')}</button>
    </div>}
  </details>
}

export function WeeklyContract() {
  return <><FileCheck mode="contract" /><FileCheck mode="replay" /><OfflineSuite /><FileCheck mode="session" /><OfflineSuite recovery /></>
}
