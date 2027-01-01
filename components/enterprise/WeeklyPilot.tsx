'use client'

import {useEffect,useRef,useState} from 'react'
import {useLocale,useTranslations} from 'next-intl'
import {pilotBrief} from '@/lib/integrations/weekly-review/pilot-brief'
import {createReference,readReference,type ReferenceCheck} from '@/lib/integrations/weekly-review/contract-recheck'
import {checklistFile,readChecklist,type ChecklistStatus} from '@/lib/integrations/weekly-review/pilot-checklist'
import {readDelivery,type SetIssue} from '@/lib/integrations/weekly-review/delivery-set'
import {matches} from '@/lib/integrations/weekly-review/contract'
import {aliasGroups,checkMappedSample,inspectProfile,mappedLimit,mappedSample,profileLimit,sampleProfile,
  type MappingProfile} from '@/lib/integrations/weekly-review/sandbox-mapping'
import {pilotGates,pilotReport,type PilotContext,type PilotEvidence} from '@/lib/integrations/weekly-review/pilot'
import {catalogueLimit,expectedCatalogue,verifyContract} from '@/lib/integrations/weekly-review/sandbox-catalogue'
import {inspectInterop,interopLimit} from '@/lib/integrations/weekly-review/sandbox-interop'
import {runLocalInterop} from '@/lib/integrations/weekly-review/sandbox-peer'
import {controlNames,exerciseControls} from '@/lib/integrations/weekly-review/sandbox-playback'
import {readCapture,checkIntake,intakeText} from '@/lib/integrations/weekly-review/intake'
import {checkOrigin,compareRevision} from '@/lib/integrations/weekly-review/provenance'
import {governanceReport,pendingChoice,pilotAcceptance,type Delivery,type FollowUps,type PilotEntry} from '@/lib/integrations/weekly-review/pilot-governance'
import {WeeklyIntake} from './WeeklyIntake'
import {canReview,pilotHandover,requiredRecheck,validFindings} from '@/lib/integrations/weekly-review/pilot-handover'
import {compareHandover,handoverLimit,pairComparison,type Freshness} from '@/lib/integrations/weekly-review/handover-freshness'
import type {Finding,PilotReviewer} from '@/lib/integrations/weekly-review/pilot-governance'

type Props={
  clientId:string;revision:number;diagnosticAt:string;binding:PilotContext['binding'];busy:boolean
  download:(data:object,name:string)=>void
}
type Comparison=ReturnType<typeof checkMappedSample>
const button='inline-flex min-h-11 items-center justify-center rounded-lg border border-border bg-card px-3 font-semibold disabled:opacity-60'
const fileLabel=button+' relative cursor-pointer focus-within:ring-2'
const fileStyle='absolute inset-0 w-full cursor-pointer opacity-0'

export function WeeklyPilot({clientId,revision,diagnosticAt,binding,busy,download}:Props) {
  const t=useTranslations('weeklyReview')
  const locale=useLocale()
  const [profile,setProfile]=useState<MappingProfile|null>(sampleProfile)
  const [problem,setProblem]=useState<string>()
  const [trial,setTrial]=useState<Comparison>()
  const [report,setReport]=useState<ReturnType<typeof pilotReport>>()
  const [evidence,setEvidence]=useState<PilotEvidence>({})
  const [files,setFiles]=useState<Delivery>({})
  const [setIssue,showIssue]=useState<SetIssue>()
  const [actions,setActions]=useState<FollowUps>({})
  const [history,setHistory]=useState<PilotEntry[]>([])
  const [reviewers,setReviewers]=useState<PilotReviewer[]>([])
  const [changed,setChanged]=useState(false)
  const [freshness,setFreshness]=useState<Freshness>()
  const [fileCheck,setFileCheck]=useState<ReferenceCheck>()
  const [listCheck,setListCheck]=useState<ChecklistStatus>()
  function resetFiles(next:Delivery={}){
    setListCheck(undefined)
    setFileCheck(undefined)
    showIssue(undefined)
    setFreshness(undefined)
    setChanged(false)
    setFiles(next)
    setActions({})
  }
  const catalogue=useRef<string|null>(null)
  const trace=useRef<string|null>(null)
  const [working,setWorking]=useState(false)
  const [stale,setStale]=useState(false)
  const turn=useRef(0)
  useEffect(()=>{
    const invalidate=()=>{turn.current++;catalogue.current=null;trace.current=null}
    const until=Date.parse(binding.validUntil)
    const expire=()=>{if(Date.now()>=until){invalidate();setStale(true)}}
    const timer=setTimeout(expire,Math.max(0,until-Date.now()))
    document.addEventListener('visibilitychange',expire)
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',expire);invalidate()}
  },[binding.validUntil])

  function replace(next:MappingProfile|null,issue?:string) {
    resetFiles()
    setProfile(next)
    setProblem(issue)
    setTrial(undefined)
    catalogue.current=null
    trace.current=null
    setEvidence({})
    setReport(null)
  }

  async function importProfile(file:File) {
    const id=++turn.current
    setWorking(true)
    replace(null)
    try {
      const result=inspectProfile(file.size>profileLimit ? null : await file.text())
      if(id===turn.current) replace(result.profile,result.issue ?? undefined)
    } catch {if(id===turn.current) replace(null,'format')}
    finally {if(id===turn.current) setWorking(false)}
  }

  async function prepare(action:'kit'|'compare'|'export'|'template'|'validate'|'run'|'replay'|'controls'|'verify'|'refresh'|
    'contract'|'capture'|'register'|'origin'|'candidate'|'adopt'|'dismiss'|'save'|'assessment'|'review'|'handover'|'brief'|'checkFile'|'assign'|
    'comparisonFile'|'checkOriginals'|'checklist'|'checkListFile',
    selected?:File|File[],findings?:Finding[],confirmed:number[]=[],assignee?:string|null,backup?:string) {
    if (!profile || busy || working || stale) return
    const group=Array.isArray(selected)?selected:null
    const file=Array.isArray(selected)?undefined:selected
    if(group && (action!=='contract' || files.contract?.status==='matched')) return
    if(['checkOriginals','origin','candidate','adopt','dismiss'].includes(action)) setFileCheck(undefined)
    setListCheck(undefined)
    setFreshness(undefined)
    const id=++turn.current
    setWorking(true)
    let next=evidence
    if(action==='kit' || action==='compare' || action==='validate') {
      next={}
      catalogue.current=null
      if(action!=='validate') setTrial(undefined)
    } else if(action==='run') next={catalogue:evidence.catalogue}
    else if(action==='replay') next={catalogue:evidence.catalogue,local:evidence.local}
    if(next!==evidence) {trace.current=null;setEvidence(next);setReport(null)}
    if(next!==evidence || action==='controls' || action==='contract') resetFiles()
    if(action==='capture') resetFiles({contract:files.contract})
    try {
      // Files and individual hashes stay local. The comparison code is scoped to the current validation.
      const batch=group?await readDelivery(group,profile):null
      if(id!==turn.current) return
      if(batch && batch.status!=='matched'){showIssue(batch);return}
      const limit=action==='checkFile'?handoverLimit:action==='validate'?catalogueLimit:action==='replay'?interopLimit:mappedLimit
      const text=action==='checkOriginals'||action==='checkListFile'?null:file && (action==='contract' || action==='capture' || action==='candidate' || action==='origin')
        ? await intakeText(file,action==='candidate'?'contract':action) :
        file && file.size<=limit ? await file.text() : null
      if (id!==turn.current) return
      const incoming=!batch && (action==='contract' || action==='candidate')?await checkIntake(text,profile):undefined
      const capture=action==='capture' && files.contract?await readCapture(text,files.contract,profile):undefined
      const origin=action==='origin' && files.contract && files.capture?await checkOrigin(text,files.contract,files.capture):undefined
      const pairCheck=batch?await pairComparison(binding,batch.files):next===evidence && !['contract','adopt','controls'].includes(action)
        ?await pairComparison(binding,capture?{contract:files.contract,capture}:files):undefined
      if (id!==turn.current) return
      const choice=action==='save'?pendingChoice(files,actions):null
      if(action==='save' && history[0]?.renewing && (history[0].current || history[0].renewalOwner!=='mine')) return
      const snapshotBefore=pilotAcceptance(report??null,files,actions,history)
      if(action==='save' && (!choice || !pairCheck || !snapshotBefore || Date.parse(snapshotBefore.reviewUntil)<=Date.now())) return
      if(action==='assign' && (!pairCheck || assignee===undefined || !history[0]?.authored ||
        !snapshotBefore?.checks.saved || history[0].review)) return
      if(action==='refresh') setChanged(false)
      if(action==='review'){
        if(!pairCheck || !snapshotBefore || !canReview(history[0],snapshotBefore) || !findings || !validFindings(history[0],findings,confirmed)) return
      }
      const assignmentVersion=history[0]?.assignment?.version??0
      const write=action==='assign'?{op:'assignPilotReviewer',expectedRevision:history[0].version,choice:{assignee,assignmentVersion,backup}}:
        action==='review'?{op:'recordPilotReview',expectedRevision:history[0].version,
          choice:{findings,recheck:requiredRecheck(history[0]),assignmentVersion}}:
        choice?{op:'recordPilotFollowup',expectedRevision:history[0]?.version??0,choice:{...choice,
          renewalVersion:history[0]?.renewalVersion??undefined,reviewUntil:snapshotBefore?.reviewUntil}}:null
      const send=(save:boolean)=>fetch('/api/dashboard/clients/'+encodeURIComponent(clientId)+'/weekly-review',{
        method:'POST',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...(save?write:{op:'preparePilot'}),pairCheck,
          revision,diagnosticAt,runVersion:binding.runVersion,
          reviewVersion:binding.reviewVersion,validationVersion:binding.validationVersion}),
      })
      let res=await send(!!write)
      if(id!==turn.current) return
      // Refresh the observation after a concurrent write. Never repeat the write.
      if(write){
        setChanged(res.status===409)
        if(res.status===409) res=await send(false)
      }
      if(!res.ok) throw Error('Unavailable')
      const context:PilotContext=await res.json()
      if(id!==turn.current) return
      if(!matches(binding,context.binding) || Date.parse(binding.validUntil)<=Date.now()) throw Error('Expired')
      const records=context.history??[]
      setHistory(records)
      setReviewers(context.reviewers??[])
      if(action==='kit') {
        download(mappedSample(binding,profile),'weekly-sandbox-mapped.json')
        return
      }
      const verdict=action==='compare'?checkMappedSample(text,binding,profile):trial
      if(!verdict) return
      if(action==='template' && verdict.passed) {
        download(expectedCatalogue(profile),'weekly-tool-catalogue.json')
        return
      }
      if(action==='validate' && verdict.passed) {
        const check=verifyContract(text,profile)
        next={catalogue:check}
        catalogue.current=check.passed?text:null
      }
      if(action==='run' && next.catalogue?.passed && catalogue.current) {
        const result=await runLocalInterop(binding,profile,catalogue.current)
        if(id!==turn.current) return
        next={...next,local:result.verdict}
        if(result.trace && Date.parse(binding.validUntil)>Date.now()) download(result.trace,'weekly-sandbox-exchange.json')
      }
      if(action==='replay' && next.local?.passed) {
        const replay=inspectInterop(text,binding,profile)
        next={...next,replay}
        trace.current=replay.passed?text:null
      }
      // Recheck the queue before each drill and invalidate the result if new work appears.
      const ready=pilotReport(context,verdict,Date.now(),next)
      if(!ready) throw Error('Invalid evidence')
      if(!ready.controlledTest.permitted) next={...next,controls:undefined}
      else if(action==='controls' && catalogue.current && trace.current) {
        const controls=await exerciseControls(binding,profile,catalogue.current,trace.current)
        if(id!==turn.current) return
        next={...next,controls}
      }
      const snapshot=pilotReport(context,verdict,Date.now(),next)
      if(!snapshot) throw Error('Invalid evidence')
      setTrial(verdict)
      setEvidence(next)
      setReport(snapshot)
      if(snapshot.localReview!=='complete') resetFiles()
      else if(action==='candidate' && incoming) setFiles({...files,candidate:incoming})
      else if(action==='dismiss') setFiles({...files,candidate:undefined})
      else if(action==='adopt' && files.contract && files.candidate &&
        compareRevision(files.contract,files.candidate).status==='newer') resetFiles({contract:files.candidate})
      else if(incoming) resetFiles({contract:incoming})
      else if(capture || batch){
        const delivery=batch?.files??{contract:files.contract,capture}
        resetFiles(delivery)
        const latest=records[0]
        if(latest?.current && latest.pair==='matched' && delivery.contract?.status==='matched' &&
          latest.contractRevision===delivery.contract.revision && latest.source===delivery.contract.source){
          setActions(Object.fromEntries(pilotGates.map((gate,i)=>[gate,latest.actions[i]])))
        }
      }
      else if(origin) setFiles({...files,origin})
      else if(action==='comparisonFile' || action==='checkOriginals'){
        const output=action==='comparisonFile'?await createReference(files):null
        const status=action==='checkOriginals' && file?await readReference(file,files):undefined
        if(id!==turn.current || Date.now()>=Date.parse(binding.validUntil)) return
        if(output) download(output,'weekly-contract-comparison.json')
        else setFileCheck(status??{status:'unavailable',differences:[]})
      }
      else if(action==='checklist' || action==='checkListFile'){
        const result=pilotHandover(snapshot,files,actions,records)
        if(!result) return
        const review={snapshot:result,files,pairCheck,result:fileCheck?.status}
        const output=action==='checklist'?await checklistFile(review):null
        const status=action==='checkListFile' && file?await readChecklist(file,review):undefined
        if(id!==turn.current || Date.now()>=Date.parse(binding.validUntil)) return
        if(output) download(output,'weekly-pilot-checklist.json')
        else setListCheck(status??'unavailable')
      }
      else if(action==='checkFile' || action==='handover' || action==='brief'){
        const result=pilotHandover(snapshot,files,actions,records)
        if(action==='checkFile') setFreshness(compareHandover(text,result))
        else if(result && action==='brief'){
          const html=pilotBrief(result,locale,key=>t(key))
          if(!html) return
          const link=document.createElement('a')
          link.href=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}))
          link.download='weekly-pilot-brief-'+locale+'.html'
          link.click()
          setTimeout(()=>URL.revokeObjectURL(link.href),2000)
        }
        else if(result) download(result,'weekly-pilot-handover.json')
      }
      else if(action==='assessment'){
        const result=pilotAcceptance(snapshot,files,actions,records)
        if(result) download(result,'weekly-pilot-acceptance.json')
      } else if(action==='register'){
        const register=governanceReport(snapshot,files,actions)
        if(register) download(register,'weekly-pilot-governance.json')
      }
      if(action==='verify' && next.catalogue && 'findings' in next.catalogue) {
        download(next.catalogue,'weekly-contract-verification.json')
      }
      if(action==='export') download(snapshot,'weekly-pilot-readiness.json')
    } catch {
      if(id===turn.current) setStale(true)
    } finally {if(id===turn.current) setWorking(false)}
  }

  if(stale) return <p role="alert" className="text-sm text-tone-warning-fg">{t('pilotStale')}</p>
  const disabled=busy || working
  return <section data-testid="weekly-pilot" className="min-w-0 space-y-4 border-t border-border pt-4" aria-busy={working}>
    <div className="space-y-1">
      <h5 className="font-semibold">{t('pilotTitle')}</h5>
      <p className="text-xs text-muted-foreground">{t('pilotScope')}</p>
    </div>
    <div className="space-y-2">
      <h6 className="font-semibold">{t('pilotMapping')}</h6>
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={disabled} type="button"
          onClick={()=>download(sampleProfile,'weekly-mapping-profile.json')}>{t('profileTemplate')}</button>
        <label className={fileLabel}>{t('profilePick')}
          <input type="file" accept=".json,application/json" disabled={disabled} className={fileStyle}
            onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file) void importProfile(file)}}/>
        </label>
        {profile!==sampleProfile && <button className={button} type="button" disabled={disabled}
          onClick={()=>replace(sampleProfile)}>{t('profileReset')}</button>}
      </div>
      <p className="text-xs">{t('profileRules')}</p>
      {problem && <p role="alert" className="text-tone-warning-fg">{t('profileRejected',{reason:t('aliasGroup.'+problem)})}</p>}
      {profile && <details className="rounded-lg bg-muted/60 px-3" data-testid="pilot-aliases">
        <summary className="cursor-pointer py-3 font-semibold">{t(profile===sampleProfile?'profileDefault':'profileLoaded')}</summary>
        {aliasGroups.map(group=><div key={group} className="border-t border-border py-2">
          <h6 className="text-xs font-semibold">{t('aliasGroup.'+group)}</h6>
          <dl className="grid gap-x-5 sm:grid-cols-2">{Object.entries(profile.aliases[group]).map(([name,value])=>
            <div key={name} className="flex min-w-0 flex-wrap justify-between gap-x-2 py-1 font-mono text-xs [overflow-wrap:anywhere]">
              <dt>{name}</dt><dd className="text-primary-accessible">→ {value}</dd>
            </div>)}</dl>
        </div>)}
      </details>}
    </div>
    <div className="space-y-2">
      <h6 className="font-semibold">{t('pilotSandbox')}</h6>
      <p className="text-xs">{t('pilotInstructions')}</p>
      <div className="flex flex-wrap gap-2">
        <button className={button} type="button" disabled={disabled || !profile} onClick={()=>prepare('kit')}>{t('pilotSample')}</button>
        <label className={fileLabel}>{t('pilotCompare')}
          <input type="file" accept=".json,application/json" disabled={disabled || !profile} className={fileStyle}
            onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file) void prepare('compare',file)}}/>
        </label>
      </div>
      {trial && <div data-testid="pilot-result" className="space-y-1 rounded-lg bg-muted/60 p-3">
        <p role="status" className={trial.passed?'text-tone-success-fg':'text-tone-warning-fg'}>{t('mappingStatus.'+trial.status)}</p>
        {trial.passed && <p className="text-xs">{t('pilotCoverage',{actions:trial.actions,connections:trial.connections,
          recovery:trial.recovery,controls:trial.controls,extraHolds:trial.extraHolds})}</p>}
      </div>}
    </div>
    {trial?.passed && <section className="space-y-2 border-t border-border pt-3" data-testid="catalogue-review">
      <h6 className="font-semibold">{t('catalogueTitle')}</h6>
      <p className="text-xs">{t('catalogueHelp')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={disabled} className={button} onClick={()=>prepare('template')}>{t('catalogueDownload')}</button>
        <label className={fileLabel}>{t('catalogueLoad')}
          <input type="file" accept=".json,application/json" className={fileStyle} disabled={disabled}
            onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file) void prepare('validate',file)}}/>
        </label>
      </div>
      {evidence.catalogue && <div role="status" className="rounded-lg bg-muted/60 p-3 text-xs">
        {evidence.catalogue.passed ? <strong className="text-tone-success-fg">{t('catalogueMatch')}</strong> :
          <ul className="list-inside list-disc text-tone-warning-fg">
            {evidence.catalogue.issues.map(issue=><li key={issue}>{t('schemaIssue.'+issue)}</li>)}
          </ul>}
      </div>}
      {evidence.catalogue && 'findings' in evidence.catalogue && <div className="space-y-2" data-testid="contract-findings">
        <dl className="grid gap-2 text-xs sm:grid-cols-2">
          {evidence.catalogue.boundaries.map(row=><div key={row.name} className="flex justify-between gap-2 rounded-lg border border-border p-2">
            <dt>{t('boundaryName.'+row.name)}</dt><dd className="font-semibold">{t('boundaryState.'+row.status)}</dd>
          </div>)}
        </dl>
        <ul className="text-xs">{evidence.catalogue.findings.map((item,i)=><li key={i} className="py-1">
          {t('boundaryName.'+item.boundary)} · <code>{item.field}</code> · {t('contractRule.'+item.rule)}
        </li>)}</ul>
        <button className={button} type="button" disabled={disabled} onClick={()=>prepare('verify')}>{t('verificationExport')}</button>
      </div>}
    </section>}
    {trial?.passed && evidence.catalogue?.passed && <section className="space-y-2 border-t border-border pt-3" data-testid="interop-review">
      <h6 className="font-semibold">{t('interopTitle')}</h6>
      <p className="text-xs">{t('interopHelp')}</p>
      <div className="flex flex-wrap gap-2">
        <button className={button} type="button" disabled={disabled} onClick={()=>prepare('run')}>{t('interopRun')}</button>
        {evidence.local?.passed && <label className={fileLabel}>{t('interopLoad')}
          <input type="file" accept=".json,application/json" className={fileStyle} disabled={disabled}
            onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file) void prepare('replay',file)}}/>
        </label>}
      </div>
      <div className="grid gap-2 sm:grid-cols-2" role="status">
        {(['local','replay'] as const).map(key=>{
          const result=evidence[key]
          return <div className="space-y-1 rounded-lg bg-muted/60 p-3 text-xs" key={key}>
            <p className="font-semibold">{t(key==='local'?'interopLocal':'interopFile')}</p>
            {result?.passed ? <p className="text-tone-success-fg">{t('interopCounts',{
              connections:result.connections,submissions:result.submissions,reads:result.reads,
            })}</p> : <p className={result?'text-tone-warning-fg':'text-muted-foreground'}>
              {t('interopStatus.'+(result?.status ?? 'missing'))}</p>}
          </div>
        })}
      </div>
      <p className="text-xs text-muted-foreground">{t('interopLimit')}</p>
    </section>}
    {report && evidence.replay?.passed && <section data-testid="pilot-controls" className="space-y-2 border-t border-border pt-3">
      <h6 className="font-semibold">{t('drillTitle')}</h6>
      <p className="text-xs">{t('drillScope')}</p>
      <button className={button} type="button" disabled={disabled || !report.controlledTest.permitted}
        onClick={()=>prepare('controls')}>{t('drillRun')}</button>
      {!report.controlledTest.permitted && <button className={button} type="button" disabled={disabled}
        onClick={()=>prepare('refresh')}>{t('drillRefresh')}</button>}
      <p role="status" className="text-xs font-semibold">{t('drillStatus.'+report.controlledTest.status)}</p>
      {evidence.controls && <ul className="grid gap-2 text-xs sm:grid-cols-2">
        {controlNames.map(name=><li key={name} className="flex justify-between gap-2 rounded-lg bg-muted/60 p-2">
          <span>{t('drillCase.'+name)}</span>
          <strong className={evidence.controls?.checks[name]?'text-tone-success-fg':'text-tone-warning-fg'}>
            {t(evidence.controls?.checks[name]?'validationYes':'validationNo')}
          </strong>
        </li>)}
      </ul>}
    </section>}
    {report?.localReview==='complete' && <WeeklyIntake local={report} files={files} actions={actions} setIssue={setIssue} fileCheck={fileCheck}
      history={history} changed={changed} freshness={freshness} reviewers={reviewers} listCheck={listCheck}
      assign={(id,backup)=>prepare('assign',undefined,undefined,[],id,backup)}
      disabled={disabled} prepare={prepare} clear={()=>resetFiles()}
      setActions={values=>{setFreshness(undefined);setListCheck(undefined);setActions(values)}}/>}
    <section data-testid="pilot-readiness" className="space-y-2 rounded-xl border border-border p-3">
      <h6 className="font-semibold text-tone-warning-fg">{t('pilotHold')}</h6>
      {report && <>
        <p>{t('pilotReview.'+report.localReview)}</p>
        <p className="text-xs tabular-nums">{t('pilotActivity',report.queue)}</p>
        <p className="text-xs text-muted-foreground">{t('releaseValid',{date:report.validUntil.slice(0,16).replace('T',' ')})}</p>
      </>}
      {report?.localReview!=='complete' && <ul className="grid gap-x-5 gap-y-1 text-xs sm:grid-cols-2">
        {pilotGates.map(gate=><li key={gate} className="flex items-baseline gap-2">
          <span aria-hidden="true" className="size-2 shrink-0 rounded-full border border-current"/>{t('pilotGate.'+gate)}
        </li>)}
      </ul>}
      {report && <button className={button} type="button" disabled={disabled}
        onClick={()=>prepare('export')}>{t('pilotExport')}</button>}
    </section>
  </section>
}
