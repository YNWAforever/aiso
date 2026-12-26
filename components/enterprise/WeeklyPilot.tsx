'use client'

import {useEffect,useRef,useState} from 'react'
import {useTranslations} from 'next-intl'
import {matches} from '@/lib/integrations/weekly-review/contract'
import {aliasGroups,checkMappedSample,inspectProfile,mappedLimit,mappedSample,profileLimit,sampleProfile,
  type MappingProfile} from '@/lib/integrations/weekly-review/sandbox-mapping'
import {pilotGates,pilotReport,type PilotContext} from '@/lib/integrations/weekly-review/pilot'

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
  const [profile,setProfile]=useState<MappingProfile|null>(sampleProfile)
  const [problem,setProblem]=useState<string>()
  const [trial,setTrial]=useState<Comparison>()
  const [report,setReport]=useState<ReturnType<typeof pilotReport>>()
  const [working,setWorking]=useState(false)
  const [stale,setStale]=useState(false)
  const turn=useRef(0)
  useEffect(()=>{
    const invalidate=()=>{turn.current++}
    const timer=setTimeout(()=>{invalidate();setStale(true)},Math.max(0,Date.parse(binding.validUntil)-Date.now()))
    return ()=>{clearTimeout(timer);invalidate()}
  },[binding.validUntil])

  function replace(next:MappingProfile|null,issue?:string) {
    setProfile(next)
    setProblem(issue)
    setTrial(undefined)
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

  async function prepare(action:'kit'|'compare'|'export',file?:File) {
    if (!profile || busy || working || stale) return
    const id=++turn.current
    setWorking(true)
    if(action!=='export') { setTrial(undefined);setReport(null) }
    try {
      // A profile, a sandbox file and its results are never part of this request.
      const text=file && file.size<=mappedLimit ? await file.text() : null
      if (id!==turn.current) return
      const res=await fetch('/api/dashboard/clients/'+encodeURIComponent(clientId)+'/weekly-review',{
        method:'POST',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({op:'preparePilot',revision,diagnosticAt,runVersion:binding.runVersion,
          reviewVersion:binding.reviewVersion,validationVersion:binding.validationVersion}),
      })
      if(!res.ok) throw Error('Unavailable')
      const context:PilotContext=await res.json()
      if(id!==turn.current) return
      if(!matches(binding,context.binding) || Date.parse(binding.validUntil)<=Date.now()) throw Error('Expired')
      if(action==='kit') {
        download(mappedSample(binding,profile),'weekly-sandbox-mapped.json')
        return
      }
      const verdict=action==='compare'?checkMappedSample(text,binding,profile):trial
      if(!verdict) return
      const snapshot=pilotReport(context,verdict)
      if(!snapshot) throw Error('Invalid evidence')
      setTrial(verdict)
      setReport(snapshot)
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
    <section data-testid="pilot-readiness" className="space-y-2 rounded-xl border border-border p-3">
      <h6 className="font-semibold text-tone-warning-fg">{t('pilotHold')}</h6>
      {report && <>
        <p>{t('pilotReview.'+report.localReview)}</p>
        <p className="text-xs tabular-nums">{t('pilotActivity',report.queue)}</p>
        <p className="text-xs text-muted-foreground">{t('releaseValid',{date:report.validUntil.slice(0,16).replace('T',' ')})}</p>
      </>}
      <ul className="grid gap-x-5 gap-y-1 text-xs sm:grid-cols-2">
        {pilotGates.map(gate=><li key={gate} className="flex items-baseline gap-2">
          <span aria-hidden="true" className="size-2 shrink-0 rounded-full border border-current"/>{t('pilotGate.'+gate)}
        </li>)}
      </ul>
      {report && <button className={button} type="button" disabled={disabled}
        onClick={()=>prepare('export')}>{t('pilotExport')}</button>}
    </section>
  </section>
}
