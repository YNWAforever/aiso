import {parseStrictJson} from '@/lib/security/strict-json'
import type {ReviewAdapter} from './adapter'
import type {CompatibilityBinding} from './compatibility'
import {matches,record} from './contract'
import {recommend,type Counts} from './project'
import {classifyRead} from './read-decision'
import {validateCatalogue} from './sandbox-catalogue'
import {currentEvidence,inspectInterop,inspectSessions,probeCounts} from './sandbox-interop'
import type {MappingProfile} from './sandbox-mapping'

type Case = 0|1
type Phase = 'ready'|'waiting'|'paused'|'resuming'|'complete'|'stopped'
type VerifiedSessions={calls:{response:{result?:{structuredContent:Record<string,unknown>}}}[]}[]

/** Replay one fixed synthetic job. No tool dispatch, network, account data or runtime registration. */
export function openPlayback(binding:CompatibilityBinding,profile:MappingProfile,catalogue:string,trace:string,
  job:Case,clock:()=>number=Date.now) {
  if ((job!==0 && job!==1) || !validateCatalogue(catalogue,profile).passed ||
    !inspectInterop(trace,binding,profile,clock()).passed) return null

  const parsed=parseStrictJson(trace) as {sessions:VerifiedSessions}
  const scope={...binding}
  return playback(parsed.sessions,profile,job,()=>currentEvidence(scope,clock()))
}

// Only extract fields after the entire two-session sequence passes strict validation.
function playback(sessions:VerifiedSessions,profile:MappingProfile,job:Case,valid:()=>boolean) {
  const [first,second]=sessions
  const ack=first.calls[job].response.result!.structuredContent
  const initial=first.calls[2+job].response.result?.structuredContent
  const final=second.calls[1-job].response.result!.structuredContent
  const a=structuredClone(profile.aliases)
  const expected=structuredClone(probeCounts[job])
  const reference=ack[a.reply.reference] as string
  let phase:Phase='ready', submissions=0, reads=0

  function stop(){phase='stopped'}
  function active(){
    if (!valid()) stop()
    return phase!=='stopped' && phase!=='complete'
  }
  function checkReference(value:string) {
    if(value!==reference) stop()
    return active()
  }
  const adapter:ReviewAdapter={
    capability:'weekly-review-v1',fields:['present','classified','unknown','included','available'],units:0,remaining:1,
    async submit(input:Counts){
      if(!active() || phase!=='ready') return null
      if(!matches(expected,input)) {stop();return null}
      submissions++
      phase='waiting'
      return {status:'accepted',reference}
    },
    async read(ticket:string){
      if (!checkReference(ticket) || (phase!=='waiting' && phase!=='resuming') || reads>=2) return null
      reads++
      if (reads===1) {
        if (!initial) {phase='paused';return null}
        if (initial[a.reply.status]!==a.states.running || initial[a.reply.reference]!==reference) {stop();return null}
        return {status:'running',reference}
      }
      const proposal=final[a.reply.result]
      if(!record(proposal) || final[a.reply.reference]!==reference || final[a.reply.status]!==a.states.done) {
        stop()
        return null
      }
      const action=Object.keys(a.actions).find(key=>a.actions[key as keyof typeof a.actions]===proposal[a.proposal.action])
      const result={action,evidence:proposal[a.proposal.evidence],owner:proposal[a.proposal.owner]}
      const reply={status:'done',reference,result}
      if(classifyRead(reply,reference,recommend(expected),reads,matches).state!=='draft') {stop();return null}
      phase='complete'
      return reply
    },
  }
  return {
    adapter,stop,
    resume(ticket:string){
      if(!checkReference(ticket) || phase!=='paused') return false
      phase='resuming'
      return true
    },
    stats:()=>({phase,submissions,reads}),
  }
}

export const controlNames=['projection','singleSubmit','completion','readLimit','reconciliation','isolation','stop','expiry'] as const
export type ControlVerdict={passed:boolean;checks:Record<typeof controlNames[number],boolean>}

/** Independent one-job trials. No transcript, reference or user-provided identifier leaves this function. */
export async function exerciseControls(binding:CompatibilityBinding,profile:MappingProfile,catalogue:string,trace:string,
  now=Date.now()):Promise<ControlVerdict> {
  return runControls((job,clock)=>openPlayback(binding,profile,catalogue,trace,job,clock),now,Date.parse(binding.validUntil))
}

/** Captures have their own validity window. They never acquire a local grant or enter a transport. */
export function exerciseCaptureControls(sessions:unknown,profile:MappingProfile,issuedAt:string,validUntil:string,now:number){
  const copy=structuredClone(sessions)
  const mapping=structuredClone(profile)
  const start=Date.parse(issuedAt),end=Date.parse(validUntil)
  const valid=start<=now && now<end && inspectSessions(copy,mapping,'capture').passed
  return runControls((job,clock)=>valid?playback(copy as VerifiedSessions,mapping,job,()=>{
    const time=clock()
    return start<=time && time<end
  }):null,now,end)
}

async function runControls(create:(job:Case,clock:()=>number)=>ReturnType<typeof openPlayback>,
  now:number,deadline:number):Promise<ControlVerdict>{
  const checks={projection:false,singleSubmit:false,completion:false,readLimit:false,
    reconciliation:false,isolation:false,stop:false,expiry:false}
  const failed=()=>({passed:false,checks})
  try {
    let time=now
    const open=(job:Case)=>create(job,()=>time)
    const ticket=(ack:unknown)=>record(ack) && typeof ack.reference==='string'?ack.reference:null
    const [a,b]=probeCounts
    const invalid=open(0)
    if(!invalid) return failed()
    const widened={...a,extra:'not-permitted'}
    checks.projection=await invalid.adapter.submit(widened)===null && invalid.stats().submissions===0 &&
      invalid.stats().phase==='stopped'

    const run=open(0)
    if(!run) return failed()
    const attempts=await Promise.all([run.adapter.submit(a),run.adapter.submit(a)])
    const one=ticket(attempts[0])
    if(!one) return failed()
    checks.singleSubmit=attempts[1]===null && run.stats().submissions===1
    const waiting=await run.adapter.read(one)
    const done=await run.adapter.read(one)
    checks.completion=matches({status:'running',reference:one},waiting) &&
      matches({status:'done',reference:one,result:recommend(a)},done)
    checks.readLimit=await run.adapter.read(one)===null && run.stats().reads===2

    const interrupted=open(1)
    if(!interrupted) return failed()
    const two=ticket(await interrupted.adapter.submit(b))
    if(!two) return failed()
    checks.reconciliation=await interrupted.adapter.read(two)===null && interrupted.stats().phase==='paused' &&
      await interrupted.adapter.read(two)===null && await interrupted.adapter.submit(b)===null &&
      interrupted.stats().reads===1 && interrupted.resume(two) && !interrupted.resume(two) &&
      matches({status:'done',reference:two,result:recommend(b)},await interrupted.adapter.read(two)) &&
      interrupted.stats().submissions===1 && interrupted.stats().reads===2

    const crossed=open(0)
    if(!crossed) return failed()
    await crossed.adapter.submit(a)
    checks.isolation=one!==two && await crossed.adapter.read(two)===null && crossed.stats().phase==='stopped' &&
      await crossed.adapter.read(one)===null && crossed.stats().reads===0
    const stopped=open(0)
    if(!stopped) return failed()
    await stopped.adapter.submit(a)
    stopped.stop()
    checks.stop=await stopped.adapter.read(one)===null && await stopped.adapter.submit(a)===null &&
      !stopped.resume(one) && stopped.stats().reads===0
    const expired=open(0)
    if(!expired) return failed()
    await expired.adapter.submit(a)
    time=deadline
    checks.expiry=await expired.adapter.read(one)===null && expired.stats().phase==='stopped' && expired.stats().reads===0
    return {passed:controlNames.every(key=>checks[key]),checks}
  } catch {return failed()}
}
