'use client'
import {useEffect,useRef,useState} from 'react'
import { monitoringHref } from '@/lib/observations/links'
import {GuidedRunProgress} from '@/components/pulse/GuidedRunProgress'
import {derivePulseAvailability} from '@/lib/pulse/runs/availability'
import type {UserPulseRun} from '@/lib/pulse/runs/user-dispatch'
import {readMonitoringOptions,readMonitoringRun,type MonitoringOptions} from '@/lib/pulse/runs/read-view'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
type Options=MonitoringOptions
type Props = {
 clientId: string; lang: string; brandName?: string; requestedRun?: string
 canEditPrompts?: boolean
 onCanonicalProgress?: (run: UserPulseRun) => void
}
export function RunProgress(props:Props){return <Progress key={`${props.clientId}:${props.lang}:${props.requestedRun ?? ''}`} {...props}/>}
function Progress({clientId,lang,brandName,requestedRun,onCanonicalProgress,canEditPrompts}:Props){
 const copy=(lang==='zh-HK'?zh:en).runProgress,endpoint=`/api/dashboard/clients/${encodeURIComponent(clientId)}/pulse-runs`
 const [options,setOptions]=useState<Options|null>(null),[run,setRun]=useState<UserPulseRun|null>(null),[error,setError]=useState<string|null>(null),[repairOutcome,setRepairOutcome]=useState<{classified:number;unchanged:number;failed:number}|null>(null),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0)
 const availability=options?derivePulseAvailability({...options,currentCanonicalId:options.currentCanonicalId??null,legacyCurrentWeek:options.legacyCurrentWeek===true}):null
 const inFlight = useRef(false)
 const selectedRun = useRef<string | null>(requestedRun ?? null)
 const [pinnedRun, setPinnedRun] = useState(!!requestedRun)
 const guidanceUnavailable = options?.guidance?.state === 'unavailable'
 useEffect(() => {
  let active = true, delay = 2000, watch = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let controller: AbortController | undefined
  const requested = requestedRun ?? new URLSearchParams(window.location.search).get('run')
  if (!selectedRun.current && requested && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(requested)) {
   selectedRun.current = requested.toLowerCase()
  }
  const schedule = () => {
   timer = setTimeout(poll, delay)
   delay = Math.min(30_000, Math.round(delay * 1.7))
  }
  async function poll() {
   const request = new AbortController()
   controller = request
   const deadline = setTimeout(() => request.abort(), 15_000)
   try {
    const response = await fetch(endpoint, { cache: 'no-store', signal: request.signal })
    if (!response.ok) throw new Error(response.status === 403 ? 'UPGRADE_REQUIRED' : response.status === 401 ? 'UNAUTHORIZED' : 'unavailable')
    const next = readMonitoringOptions(await response.json())
    async function readRun(id: string) {
     if (next.latest?.id === id) return next.latest
     const selected = await fetch(endpoint + '/' + encodeURIComponent(id), { cache: 'no-store', signal: request.signal })
     if (!selected.ok) throw new Error(selected.status === 404 ? 'RUN_NOT_FOUND' : 'unavailable')
     const result = readMonitoringRun(await selected.json())
     if (result.id !== id) throw new Error('unavailable')
     return result
    }
    const target = selectedRun.current ?? next.currentCanonicalId
    const chosen = target ? await readRun(target) : next.guidance ? null : next.latest
    if (!active) return
    setPinnedRun(!!requestedRun || !!next.guidance && !!requested && requested.toLowerCase() === chosen?.id)
    setOptions(next)
    setRun(chosen)
    setError(null)
    const stillWorking = (candidate: UserPulseRun | null) => !!candidate && (candidate.coverage.pending > 0
      || (candidate.retryable && candidate.coverage.classified < candidate.coverage.succeeded))
    watch = stillWorking(chosen)
    if (onCanonicalProgress) {
     if (chosen?.purpose === 'canonical') onCanonicalProgress(chosen)
     const canonicalId = next.currentCanonicalId
     if (canonicalId && canonicalId !== chosen?.id) {
      const canonical = await readRun(canonicalId).catch(() => null)
      if (!active) return
      if (canonical?.purpose === 'canonical') {
       onCanonicalProgress(canonical)
       watch ||= stillWorking(canonical)
      }
     }
    }
    if (watch) schedule()
   } catch (error) {
    if (!active) return
    const reason = error instanceof Error ? error.message : ''
    const signIn = reason === 'UNAUTHORIZED', upgrade = reason === 'UPGRADE_REQUIRED', notFound = reason === 'RUN_NOT_FOUND'
    setError(signIn ? copy.sme.signInRequired : upgrade ? copy.sme.planRequired
     : notFound && onCanonicalProgress ? copy.sme.runUnavailable : copy.unavailable)
    if (watch && !signIn && !upgrade && !notFound) schedule()
   } finally { clearTimeout(deadline) }
  }
  void poll()
  return () => { active = false; controller?.abort(); clearTimeout(timer) }
 }, [endpoint, copy.unavailable, copy.sme, revision, requestedRun, onCanonicalProgress])
 async function start(kind:'initial'|'repair'|'retest'){
  if (guidanceUnavailable || (kind === 'initial' && options?.guidance && options.guidance.state !== 'ready')) return
  if(inFlight.current||error||!options||(kind==='initial'&&!availability?.canStart)||(kind==='retest'&&(!run||!Number.isSafeInteger(run.coverage.expected)||run.coverage.expected<=0||options.remaining<run.coverage.expected||!options.variants)))return
  inFlight.current=true;setBusy(true);setError(null)
  const sourceRunId=kind==='initial'?undefined:run?.id
  // A newly observed refusal can be repaired again. A replay of the same state keeps its intent.
   const observed = kind === 'repair' && run?.observedAt ? Date.parse(run.observedAt) : NaN
   const repairVersion = Number.isFinite(observed) ? `:${observed}` : ''
   const storageKey=`aiso:pulse:${clientId}:${kind}:${sourceRunId??options.week}${repairVersion}`
  let intentKey:string
  try{intentKey=localStorage.getItem(storageKey)??crypto.randomUUID();localStorage.setItem(storageKey,intentKey)}catch{intentKey=`${kind}:${sourceRunId??options.week}:${clientId}${repairVersion}`}
  try{const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind,intentKey,...(sourceRunId?{sourceRunId}:{})})});const result=await response.json();if(!response.ok){setError(copy.errors[result.error as keyof typeof copy.errors]??copy.unavailable);return}const accepted=readMonitoringRun(result.run);selectedRun.current=accepted.id;setRun(accepted);setRevision(value=>value+1)}catch{setError(copy.unavailable)}finally{inFlight.current=false;setBusy(false)}
 }
 async function repairLegacy(savedRunId?:string){
  if (guidanceUnavailable) return
  const observationIds=savedRunId?(run?.classificationRepairIds??[]):options?.legacyObservationIds
  if(inFlight.current||error||!observationIds||(!observationIds.length&&(!savedRunId||run?.coverage.status!=='completed')))return
  inFlight.current=true;setBusy(true);setError(null)
  const key='aiso:pulse:classification:'+clientId+':'+(savedRunId??'legacy')+':'+observationIds.join(',')
  let intentKey:string
  try{intentKey=localStorage.getItem(key)??crypto.randomUUID();localStorage.setItem(key,intentKey)}catch{intentKey='repair:'+clientId+':'+(savedRunId??options?.week)}
  try{const response=await fetch(endpoint+'/legacy-repair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({observationIds,intentKey,...(savedRunId?{runId:savedRunId}:{})})});const result=await response.json();if(!response.ok||![result.classified,result.unchanged,result.failed].every(n=>Number.isSafeInteger(n)&&n>=0))throw new Error('unavailable');setRepairOutcome(result);if(savedRunId)selectedRun.current=savedRunId;try{localStorage.removeItem(key)}catch{}setRevision(value=>value+1)}catch{setError(copy.unavailable)}finally{inFlight.current=false;setBusy(false)}
 }
 return <GuidedRunProgress lang={lang} clientId={clientId} brandName={brandName}
   options={options} guidance={options?.guidance} canEditPrompts={canEditPrompts} run={run}
   error={error} busy={busy} repairOutcome={repairOutcome} refresh={()=>setRevision(value=>value+1)}
   start={start} repair={repairLegacy} pinnedRun={pinnedRun}
   returnTo={onCanonicalProgress ? monitoringHref(lang, clientId, requestedRun ?? run?.id) : undefined} />
}
