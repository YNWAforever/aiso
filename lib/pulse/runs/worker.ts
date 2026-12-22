import 'server-only'
import { after } from 'next/server'
import { currentPulseModel } from '../aio-keys'
import { db } from '@/lib/db'
import { currentScanWeek,selectPendingClientPage,type CandidateCursor } from '@/lib/pulse/schedule'
import { pulseManifestFor } from '@/lib/pulse/manifest'
import { outreachManifestFor } from '@/lib/outreach/manifest'
import { isOutreachEntitled } from '@/lib/outreach/allowance'
import { isFeatureEnabled } from '@/lib/flags'
import { checkOutreachPages } from '@/lib/outreach/page-checks'
import { computeWeeklySummary } from '@/lib/pulse/summary'
import { claimDueItems,commitAttempt,createOrResumeRun,readRunCoverage } from './store'
import { processLeasedItem } from './service'
import {classifySavedAnswers} from './classification'
import { hasDueItems,listPendingRunPage,readPulseTarget,unblockConfiguredItems,type DueRun } from './queue'
import { hasReservedRecheckRun } from './recheck-guard'
import type { LeasedItem,RunCoverage } from './schema'
import type { WeeklyEnqueue } from './dispatch'
import { pilotAllowsClient, pulseExecutionGate } from '@/lib/pulse/pilot/gate'
import { PILOT_MODEL, PILOT_PLATFORM, PILOT_QUESTIONS_PER_BRAND } from '@/lib/pulse/pilot/contract'

export type PulseWorkerPorts={
  refresh?:(run:DueRun)=>Promise<string[]>
  now:()=>number
  initialize:(deadlineAt:number,enqueue?:WeeklyEnqueue)=>Promise<{runs:DueRun[];exhausted:boolean;failures:number;enqueue?:WeeklyEnqueue}>
  page:(after:string|null)=>Promise<{runs:DueRun[];cursor:string|null;exhausted:boolean}>
  unblock:(run:DueRun)=>Promise<void>
  claim:(run:DueRun,owner:string,deadlineAt:number)=>Promise<LeasedItem[]>
  process:(item:LeasedItem,deadlineAt:number)=>Promise<string>
  classify?:(run:DueRun,deadlineAt:number)=>Promise<number>
  block:(item:LeasedItem)=>Promise<string>
  coverage:(run:DueRun)=>Promise<RunCoverage>
  summarize:(run:DueRun)=>Promise<unknown>
  due:(run:DueRun)=>Promise<boolean>
  /** Called once when an outreach run is terminal (instead of summarize), with the worker's deadline. Absent: nothing to do. */
  checkOutreachPages?:(run:DueRun,deadlineAt:number)=>Promise<unknown>
  /** Recheck runs only: whether the run has a valid immutable header and reservation. */
  authorized?:(run:DueRun)=>Promise<boolean>
}
/**
 * How far past the worker's deadline the after() page check may still read. The cron
 * gives the worker 45 s (lib/pulse/runs/cron.ts) inside cron/pulse's 60 s maxDuration
 * (vercel.json); after() work runs in that remaining time.
 */
export const OUTREACH_PAGE_CHECK_AFTER_GRACE_MS=15_000
/**
 * An outreach run with nothing left to collect or classify and at least one saved answer.
 * A saved answer whose classification ran out of attempts is settled for outreach (ruling R4):
 * the page check reads its citations, not its classification. Mirrored in schedule.ts.
 */
export function isOutreachRunTerminal(coverage:RunCoverage):boolean{
  return coverage.pending===0&&coverage.classified+(coverage.classificationExhausted??0)===coverage.succeeded&&coverage.succeeded>0
}
async function initializeWeekly(deadlineAt:number,enqueue?:WeeklyEnqueue){
  const gate=pulseExecutionGate()
  if(gate.state==='blocked')return {runs:[],exhausted:false,failures:0}
  const pilot=gate.state==='pilot'
  const scanWeek=pilot?currentScanWeek():(enqueue?.scanWeek??currentScanWeek())
  let after:CandidateCursor|null=pilot?null:(enqueue?.after??null),exhausted=false,failures=0
  const failedClientIds:string[]=[]
  const runs:DueRun[]=[]
  // A retried client did not say which run it needed, so it gets both; each is
  // idempotent per brand-week and neither is created without questions.
  const prepare=async(clientId:string,want:{monitor:boolean;outreach:boolean}={monitor:true,outreach:true})=>{
    try{
      const target=await readPulseTarget(clientId)
      if(!target?.allowedPlatforms.length)return
      if(pilot){
        if(!pilotAllowsClient(gate,clientId)||!want.monitor||!target.allowedPlatforms.includes(PILOT_PLATFORM))return
        const run=await createOrResumeRun(target,{scanWeek,manifest:pulseManifestFor([PILOT_PLATFORM])})
        if(run)runs.push({...target,allowedPlatforms:[PILOT_PLATFORM],id:run.id,scanWeek:run.scanWeek,purpose:'canonical'})
        return
      }
      if(want.monitor){
        const run=await createOrResumeRun(target,{scanWeek,manifest:pulseManifestFor(target.allowedPlatforms)})
        if(run)runs.push({...target,id:run.id,scanWeek:run.scanWeek,purpose:'canonical'})
      }
      const manifest=outreachManifestFor(target.allowedPlatforms)
      if(want.outreach&&isOutreachEntitled(target)&&manifest.length){
        const run=await createOrResumeRun(target,{scanWeek,manifest,purpose:'outreach'})
        if(run)runs.push({...target,id:run.id,scanWeek:run.scanWeek,purpose:'outreach'})
      }
    }catch{failures++;failedClientIds.push(clientId)}
  }
  for(const clientId of (pilot?[]:enqueue?.failedClientIds??[])){
    if(Date.now()+15_000<deadlineAt)await prepare(clientId)
    else failedClientIds.push(clientId)
  }
  while(Date.now()+15_000<deadlineAt){
    const page=await selectPendingClientPage(db(),{limit:pilot?2:5,after,scanWeek,deadlineMs:deadlineAt-15_000,
      ...(pilot?{clientIds:gate.clientIds,maxQuestions:PILOT_QUESTIONS_PER_BRAND}:{})})
    let pageConsumed=true
    for(const candidate of page.items){
      if(Date.now()+15_000>=deadlineAt){pageConsumed=false;break}
      await prepare(candidate.clientId,{monitor:candidate.monitorPending??true,outreach:candidate.outreachPending??false})
    }
    if(!pageConsumed)break
    after=page.nextCursor;exhausted=page.exhausted
    if(exhausted || !after)break
  }
  return {runs,exhausted,failures,enqueue:{scanWeek,after,failedClientIds:[...new Set(failedClientIds)],complete:exhausted&&!failedClientIds.length}}
}
const defaultPorts:PulseWorkerPorts={
  refresh:async run=>{
    const gate=pulseExecutionGate()
    if(gate.state==='blocked')return []
    if(gate.state==='pilot'){
      if(run.purpose!=='canonical'||!pilotAllowsClient(gate,run.clientId))return []
      const target=await readPulseTarget(run.clientId)
      return target?.accountId===run.accountId&&target.allowedPlatforms.includes(PILOT_PLATFORM)?[PILOT_PLATFORM]:[]
    }
    if(run.purpose==='recheck'&&!isFeatureEnabled('pulse_answer_recheck'))return []
    const target=await readPulseTarget(run.clientId)
    return target?.accountId===run.accountId&&(run.purpose!=='outreach'||isOutreachEntitled(target))?target.allowedPlatforms:[]
  },
  now:()=>Date.now(),initialize:initializeWeekly,page:listPendingRunPage,unblock:unblockConfiguredItems,
  claim:(run,owner,deadlineAt)=>claimDueItems(run,run.id,{owner,leaseUntil:new Date(deadlineAt),limit:5}),
  process:processLeasedItem,classify:(run,deadlineAt)=>classifySavedAnswers(run,run.id,deadlineAt),block:item=>commitAttempt(item,{kind:'blocked',errorCode:'PLAN_HAS_NO_PLATFORMS'}),
  coverage:run=>readRunCoverage(run,run.id),summarize:run=>computeWeeklySummary(db(),{accountId:run.accountId,clientId:run.clientId,scanWeek:run.scanWeek}),due:hasDueItems,authorized:run=>hasReservedRecheckRun(run,run.id),
  checkOutreachPages:async (run,workerDeadlineAt)=>{
    if(pulseExecutionGate().state!=='unrestricted'||run.purpose!=='outreach')return
    const scope={accountId:run.accountId,clientId:run.clientId},runId=run.id
    // After the response: page reads and model calls never hold up the worker. The check
    // stops reading on the worker's budget plus the after() grace, so it ends cleanly
    // instead of being cut off; anything left is picked up by the daily repair sweep.
    const deadlineAt=workerDeadlineAt+OUTREACH_PAGE_CHECK_AFTER_GRACE_MS
    try{after(async()=>{try{await checkOutreachPages(scope,runId,{deadlineAt})}catch{console.error('[outreach] page check failed; the repair sweep will retry')}})}
    catch{console.error('[outreach] page check not scheduled; the repair sweep will retry')}
  }}

/** Provider replacement for isolated acceptance; persistence stays real. */
export function pulseWorkerPorts():PulseWorkerPorts{return {...defaultPorts}}

export async function consumeDuePulseWork(options:{deadlineAt:number;owner:string;mode:'weekly'|'repair';afterRunId?:string|null;enqueue?:WeeklyEnqueue},ports:PulseWorkerPorts=defaultPorts){
  if(!options.owner || options.deadlineAt<=ports.now())throw new Error('Invalid worker budget')
  const gate=pulseExecutionGate()
  if(gate.state==='blocked')return {outcome:'blocked' as const,processed:0,remaining:0,unclassified:0,failed:0,blocked:0,errors:0,
    runIds:[],coverage:{},hasDue:false,mode:options.mode,empty:true,traversalComplete:true,nextRunCursor:null,enqueue:options.enqueue}
  let processed=0,remaining=0,unclassified=0,failed=0,blocked=0,errors=0,hasDue=false,traversalComplete=true
  const seen=new Set<string>(),coverages:Record<string,RunCoverage>={}
  let seededRuns:DueRun[]=[],enqueue=options.enqueue
  if(options.mode==='weekly'||enqueue){
    const seeded=await ports.initialize(options.deadlineAt,enqueue)
    seededRuns=seeded.runs;errors+=seeded.failures;traversalComplete=seeded.exhausted&&(seeded.enqueue?.complete??true);enqueue=seeded.enqueue
  }
  let after:string|null=options.afterRunId??null,runTraversalComplete=false
  const processRun=async(run:DueRun)=>{
    const purpose=run.purpose??'canonical'
    if(gate.state==='pilot'&&(purpose!=='canonical'||!pilotAllowsClient(gate,run.clientId)))return
    // Rollback stops future recheck claims/continuation without touching evidence.
    if(purpose==='recheck'&&!isFeatureEnabled('pulse_answer_recheck'))return
    if(purpose==='recheck'&&ports.authorized&&!(await ports.authorized(run)))return
    if(seen.has(run.id))return
    seen.add(run.id)
    try{
      await ports.unblock(run)
      // Authorized unblock runs first so restored provider config can resume
      // the original run; skip only when no exact eligible work remains.
      if(purpose==='recheck'&&!(await ports.due(run)))return
      while(ports.now()+10_000<options.deadlineAt){
        if(purpose==='recheck'&&!isFeatureEnabled('pulse_answer_recheck'))break
        const items=await ports.claim(run,options.owner,options.deadlineAt)
        if(!items.length)break
        run.allowedPlatforms=await ports.refresh?.(run)??run.allowedPlatforms
        const manifest=gate.state==='pilot'?pulseManifestFor([PILOT_PLATFORM]):(purpose==='outreach'?outreachManifestFor:pulseManifestFor)(run.allowedPlatforms)
        const allowed=new Set(manifest.map(v=>v.model))
        // Rechecks replay the exact baseline platform/model request: never remap
        // a legacy Google model or substitute a different one.
        const canProcess=(item:LeasedItem)=>gate.state==='pilot'
          ? run.allowedPlatforms.includes(PILOT_PLATFORM)&&item.platform===PILOT_PLATFORM&&currentPulseModel(item.model)===PILOT_MODEL
          : purpose==='recheck'
            ? isFeatureEnabled('pulse_answer_recheck')&&manifest.some(v=>v.platform===item.platform&&v.model===item.model)
            : allowed.has(currentPulseModel(item.model))
        const outcomes=await Promise.allSettled(items.map(item=>canProcess(item)?ports.process(item,options.deadlineAt):ports.block(item)))
        processed+=outcomes.filter(r=>r.status==='fulfilled' && r.value==='committed').length
        if(outcomes.some(r=>r.status==='rejected')){errors++;break}
      }
      if(purpose==='recheck'&&!isFeatureEnabled('pulse_answer_recheck'))return
      run.allowedPlatforms=await ports.refresh?.(run)??run.allowedPlatforms
      if(run.allowedPlatforms.length)await ports.classify?.(run,options.deadlineAt)
      const coverage=await ports.coverage(run)
      coverages[run.id]=coverage;remaining+=coverage.pending;failed+=coverage.failed;blocked+=coverage.blocked
      unclassified+=coverage.succeeded-coverage.classified
      // Only canonical runs feed weekly brand numbers. Outreach runs get their
      // cited-page check once terminal; retests and rechecks get neither.
      if(purpose==='outreach'){if(isOutreachRunTerminal(coverage))await ports.checkOutreachPages?.(run,options.deadlineAt)}
      else if(purpose==='canonical'&&coverage.status==='completed'&&coverage.succeeded>0)await ports.summarize(run)
      hasDue=await ports.due(run)||hasDue
    }catch{errors++;hasDue=true}
  }
  // Stream inventory pages. Never keep reading every unseen run after the
  // deadline; the persisted rotation cursor gives the next brand a turn.
  for(const run of seededRuns){
    if(ports.now()+10_000>=options.deadlineAt)break
    await processRun(run)
  }
  while(ports.now()+10_000<options.deadlineAt){
    const page=await ports.page(after)
    let consumed=true
    for(const run of page.runs){
      if(ports.now()+10_000>=options.deadlineAt){consumed=false;break}
      await processRun(run);after=run.id
    }
    if(!consumed)break
    if(page.exhausted){runTraversalComplete=true;after=null;break}
    after=page.cursor
    if(!after)break
  }
  traversalComplete=traversalComplete&&runTraversalComplete
  const outcome: 'complete'|'partial'|'failed'|'blocked' = errors||remaining||unclassified||!traversalComplete?'partial':failed?'failed':blocked?'blocked':'complete'
  return {outcome,processed,remaining,unclassified,failed,blocked,errors,runIds:[...seen],coverage:coverages,
    hasDue:hasDue||!traversalComplete,mode:options.mode,empty:seen.size===0,traversalComplete,nextRunCursor:after,enqueue}
}
