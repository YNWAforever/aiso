import 'server-only'
import {createHash} from 'node:crypto'
import {db} from '@/lib/db'
import {resolveCommercialEntitlement,type CommercialAccount} from '@/lib/tier'
import {isFeatureEnabled} from '@/lib/flags'
import {MAX_PROMPTS} from '@/lib/pulse/limits'
import {pulseManifestFor} from '@/lib/pulse/manifest'
import {pulsePlatformsFor} from '@/lib/pulse/platforms'
import {isPromptLanguage,isPromptMarket} from '@/lib/prompts/context'
import {currentScanWeek} from '@/lib/pulse/schedule'
import {isoDate} from '@/lib/iso-date'
import {derivePulseAvailability} from './availability'
import {balanceRepairReady} from './queue'
import {AIO_PLATFORM} from '../aio-keys'
import { collectionReason } from './collection-reason'
import {createOrResumeRun} from './store'
import {coverageFromCounts,type MonitoringRunPurpose,type PulseScope,type PulseIntent,type RunCoverage} from './schema'
import {wakeAcceptedPulse} from './continuation'
import {groupQuestionModels,type StoredQuestionModel,type MonitoringQuestion} from './question-progress'
import {ANALYSIS_VERSION} from '@/lib/pulse/analysis-fallback'
import {pilotAllowsClient,pulseExecutionGate} from '@/lib/pulse/pilot/gate'
import {PILOT_MODEL,PILOT_PLATFORM} from '@/lib/pulse/pilot/contract'
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
export function parsePulseIntent(raw:unknown):PulseIntent {
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('INVALID_PULSE_INTENT')
 const value=raw as Record<string,unknown>
 if(!['initial','repair','retest'].includes(String(value.kind))||typeof value.intentKey!=='string'||!/^[a-zA-Z0-9:_-]{8,128}$/.test(value.intentKey)||(value.sourceRunId!==undefined&&(typeof value.sourceRunId!=='string'||!uuid.test(value.sourceRunId)))||(value.kind!=='initial'&&!value.sourceRunId))throw new Error('INVALID_PULSE_INTENT')
 return {kind:value.kind as PulseIntent['kind'],intentKey:value.intentKey,...(typeof value.sourceRunId==='string'?{sourceRunId:value.sourceRunId}:{})}
}
/** An operational answer-workload ceiling, separate from currency or a marketing plan quota. */
export function userPulseBudget(maxBrands:number,variants:number):number {
 const raw=process.env.PULSE_USER_ANSWERS_PER_WEEK
 if(raw!==undefined){if(!/^\d+$/.test(raw)||!Number.isSafeInteger(Number(raw)))throw new Error('PULSE_BUDGET_UNAVAILABLE');return Number(raw)}
 return Math.max(1,maxBrands)*MAX_PROMPTS*variants*2
}
export type UserPulseRun={id:string;week:string;purpose:MonitoringRunPurpose;sourceRunId:string|null;coverage:RunCoverage;reasons:string[];retryable:boolean;observedAt:string|null;classificationRepairIds?:string[];questions?:MonitoringQuestion[]}
export type PulseStartResult={run:UserPulseRun;coverage:RunCoverage}
export async function readUserPulseRun(scope:PulseScope,runId:string):Promise<UserPulseRun|null>{
 const [row]=await db()`select r.id,r.scan_week,r.purpose,r.source_run_id,greatest(r.updated_at,max(i.updated_at)) as updated_at,jsonb_array_length(r.manifest->'items') as manifest_expected,
   coalesce(jsonb_agg(jsonb_build_object('id',i.prompt_snapshot_id,'question',i.snapshot->>'question','model',case when i.platform=${AIO_PLATFORM} then coalesce(a.actual_model,i.model_id) else i.model_id end,
     'state',case when i.status='queued' and i.next_attempt_at>now() then 'retry_wait' when i.status='absent' then 'no_overview' when i.status<>'succeeded' then i.status
       when i.classification_status<>'classified' and i.classification_attempt_count>=3 and (i.classification_lease_until is null or i.classification_lease_until<now()) then 'unknown'
       when i.classification_status<>'classified' then 'assessing'
       when a.classification->>'brandMentioned'='true' then 'mentioned' when a.classification->>'brandMentioned'='false' then 'absent' else 'unknown' end,
     'observationId',m.id,'errorCode',case when i.status in ('failed','blocked','retry_wait') then a.error_code end)
     order by i.prompt_snapshot_id,i.model_id) filter(where i.id is not null),'[]'::jsonb) as question_models,
  count(i.id)::int as expected,count(i.id) filter(where i.status='running')::int as running,count(i.id) filter(where i.status='succeeded')::int as succeeded,
  count(i.id) filter(where i.status='absent')::int as absent,count(i.id) filter(where i.status='failed')::int as failed,count(i.id) filter(where i.status in ('queued','running','retry_wait'))::int as pending,
  count(i.id) filter(where i.status='blocked')::int as blocked,count(i.id) filter(where i.status='succeeded' and i.classification_status='classified')::int as classified,
  count(i.id) filter(where i.status='succeeded' and i.classification_status='classified' and (a.classification->>'brandMentioned')::boolean)::int as mentioned,
  coalesce(array_agg(distinct a.error_code) filter(where a.error_code is not null and i.status<>'succeeded'),'{}'::text[]) as errors,
  bool_or((i.status in ('queued','retry_wait') and i.attempt_count<3) or (i.status='succeeded' and i.classification_status<>'classified' and i.classification_attempt_count<3)
   or (i.status='blocked' and i.attempt_count<3 and (a.error_code in ('PROVIDER_NOT_CONFIGURED','PLAN_HAS_NO_PLATFORMS') or (i.platform=${AIO_PLATFORM} and a.error_code='PROVIDER_BALANCE_LOW')))) as retryable
  from pulse_runs r join clients c on c.id=r.client_id and c.account_id=r.account_id
  left join pulse_run_items i on i.run_id=r.id and i.account_id=r.account_id and i.client_id=r.client_id
  left join pulse_item_attempts a on a.item_id=i.id and a.account_id=r.account_id and a.client_id=r.client_id and a.attempt_number=i.attempt_count
  left join pulse_metrics m on m.run_item_id=i.id and m.client_id=r.client_id and m.scan_week=r.scan_week
  where r.id=${runId}::uuid and r.account_id=${scope.accountId} and r.client_id=${scope.clientId}::uuid and r.purpose in ('canonical','retest') group by r.id`
 if(!row)return null
 const repairRows=await db()`select m.id from pulse_metrics m
  join pulse_run_items i on i.id=m.run_item_id and i.client_id=m.client_id
  join pulse_item_attempts a on a.id=i.accepted_attempt_id and a.item_id=i.id and a.account_id=i.account_id and a.client_id=i.client_id
  where i.run_id=${runId}::uuid and i.account_id=${scope.accountId} and i.client_id=${scope.clientId}::uuid
   and i.status='succeeded' and i.classification_status<>'classified' and i.classification_attempt_count>=3
   and (i.classification_lease_until is null or i.classification_lease_until<now())
   and a.classifier_version is distinct from ${ANALYSIS_VERSION} and a.raw_answer=m.raw_answer and a.raw_answer ~ '[^[:space:]]'
   and not exists(select 1 from pulse_legacy_classification_attempts j where j.account_id=${scope.accountId} and j.client_id=${scope.clientId}::uuid and j.observation_id=m.id and j.context->>'version'=${ANALYSIS_VERSION})
  order by m.id limit 1`
 if(Number(row.expected)!==Number(row.manifest_expected))throw new Error('PULSE_STATUS_UNAVAILABLE')
 const coverage=coverageFromCounts({expected:Number(row.expected),succeeded:Number(row.succeeded),absent:Number(row.absent),failed:Number(row.failed),pending:Number(row.pending),blocked:Number(row.blocked),classified:Number(row.classified),mentioned:Number(row.mentioned)})
 if(coverage.status==='queued'&&Number(row.running)>0)coverage.status='running'
 // Safe categories only: never expose provider bodies, request IDs, credentials or arbitrary error strings.
 const codes=row.errors as string[]
  const reasons: string[] = [...new Set(codes.map(collectionReason))]
 if(coverage.classified<coverage.succeeded)reasons.push('classification_pending')
 return{id:String(row.id),week:isoDate(row.scan_week as string|Date,''),purpose:row.purpose as MonitoringRunPurpose,sourceRunId:row.source_run_id as string|null,coverage,reasons,questions:groupQuestionModels(row.question_models as StoredQuestionModel[]),retryable:row.retryable===true,classificationRepairIds:repairRows.map(r=>String(r.id)),observedAt:row.updated_at instanceof Date?row.updated_at.toISOString():typeof row.updated_at==='string'?row.updated_at:null}
}
export async function readUserPulseOptions(scope:PulseScope){
 const sql=db();const [client]=await sql`select a.plan,a.status,a.stripe_subscription_id,a.trial_ends_at,a.override_plan,a.override_expires_at from clients c join accounts a on a.id=c.account_id where c.id=${scope.clientId}::uuid and c.account_id=${scope.accountId} and c.status='active'`
 if(!client)throw new Error('PULSE_RUN_NOT_FOUND')
 const entitlement=resolveCommercialEntitlement(client as CommercialAccount),allVariants=pulseManifestFor(pulsePlatformsFor(entitlement.features.platform_access))
 const gate=pulseExecutionGate()
 const pilotOpts=gate.state==='pilot'&&pilotAllowsClient(gate,scope.clientId)
 const variants=pilotOpts?allVariants.filter(v=>v.platform===PILOT_PLATFORM&&v.model===PILOT_MODEL).slice(0,1):allVariants
 const week=currentScanWeek(),cap=userPulseBudget(entitlement.features.max_brands,variants.length)
 // Independent reads, so they go out together: run back to back over Neon's
 // HTTP driver they held the monitor panel on "loading" for ~4 s.
 const [prompts,[budget],runs,[canonical],[legacy],legacyRows]=await Promise.all([
  sql`select language,market from prompt_bank p join clients c on c.id=p.client_id where c.id=${scope.clientId}::uuid and c.account_id=${scope.accountId} and p.is_active and p.purpose='monitor' order by p.id limit ${MAX_PROMPTS+1}`,
  sql`select (coalesce((select sum(z.reserved_units) from pulse_run_reservations z join pulse_runs zr on zr.id=z.run_id and zr.account_id=z.account_id and zr.client_id=z.client_id where z.account_id=${scope.accountId} and z.scan_week=${week}::date and zr.purpose in ('canonical','retest')),0)+coalesce((select sum(jsonb_array_length(r.manifest->'items')) from pulse_runs r where r.account_id=${scope.accountId} and r.scan_week=${week}::date and r.purpose in ('canonical','retest') and not exists(select 1 from pulse_run_reservations z where z.run_id=r.id and z.account_id=r.account_id)),0))::int as reserved`,
  sql`select id,scan_week,purpose from pulse_runs where account_id=${scope.accountId} and client_id=${scope.clientId}::uuid and purpose in ('canonical','retest') order by created_at desc,id desc limit 10`,
  sql`select id from pulse_runs where account_id=${scope.accountId} and client_id=${scope.clientId}::uuid and purpose='canonical' and scan_week=${week}::date`,
  sql`select exists(select 1 from pulse_metrics m join clients c on c.id=m.client_id where c.id=${scope.clientId}::uuid and c.account_id=${scope.accountId} and m.run_item_id is null and m.scan_week=${week}::date and (m.raw_answer ~ '[^[:space:]]' or m.collection_outcome='declined')) as present,
    exists(select 1 from pulse_legacy_aio_dispatch d where d.account_id=${scope.accountId} and d.client_id=${scope.clientId}::uuid and d.scan_week=${week}::date) as dispatched`,
  sql`select m.id from pulse_metrics m join clients c on c.id=m.client_id where c.id=${scope.clientId}::uuid and c.account_id=${scope.accountId} and m.run_item_id is null and m.scan_week=${week}::date and m.raw_answer ~ '[^[:space:]]' and m.classification_status<>'classified' order by m.created_at,m.id limit 50`,
 ])
 if(!Number.isSafeInteger(Number(budget?.reserved))||Number(budget.reserved)<0)throw new Error('PULSE_BUDGET_UNAVAILABLE')
 const currentCanonicalId=canonical?.id??null
 const latest=runs[0]?await readUserPulseRun(scope,String(runs[0].id)):null
 const options={currentCanonicalId,legacyObservationIds:legacyRows.map(row=>String(row.id)),prompts:prompts.length,variants:variants.length,models:variants,expected:prompts.length*variants.length,contextConfirmed:prompts.length<=MAX_PROMPTS&&prompts.every(p=>isPromptLanguage(p.language)&&isPromptMarket(p.market)),remaining:Math.max(0,cap-Number(budget.reserved)),cap,week,latest,legacyCurrentWeek:legacy?.present===true,legacyDispatchPending:!currentCanonicalId && legacy?.present!==true && legacy?.dispatched===true,search:{requested:isFeatureEnabled('pulse_grounding')?'subject_to_allowance':'off',execution:'unknown',nativeVariants:variants.filter(v=>v.platform.startsWith('perplexity')).length},costEstimateUsd:null,nextDueAt:null,scheduleState:'unknown' as const,enabled:isFeatureEnabled('pulse_attempts')}
 return{...options,availability:derivePulseAvailability(options)}
}
export async function startOrResumeUserPulse(scope:PulseScope,intent:PulseIntent):Promise<PulseStartResult>{
 const gate=pulseExecutionGate()
 if(gate.state==='blocked')throw new Error(gate.code)
 if(gate.state==='pilot')throw new Error('PULSE_PILOT_SCOPE_DENIED')
 const options=await readUserPulseOptions(scope)
 if(!options.enabled)throw new Error('PULSE_WORKER_DISABLED')
 if(!options.variants)throw new Error('PULSE_ENTITLEMENT_CHANGED')
 // An initial click with historical raw evidence must lead to classification-only repair, never recollection.
 if(intent.kind==='initial'&&options.legacyCurrentWeek&&!options.currentCanonicalId)throw new Error('PULSE_LEGACY_REPAIR_REQUIRED')
 if(intent.kind==='initial'&&options.legacyDispatchPending)throw new Error('PULSE_LEGACY_DISPATCH_EXISTS')
 const source=intent.sourceRunId?await readUserPulseRun(scope,intent.sourceRunId):null
 if(intent.sourceRunId&&!source)throw new Error('PULSE_RUN_NOT_FOUND')
 const checkBalance=intent.kind==='repair' && !!source?.retryable && source.reasons.includes('provider_balance_low')
 const balanceReady=checkBalance && await balanceRepairReady(scope,source.id,options.models.map(m=>m.model),intent.intentKey)
 const requestHash=createHash('sha256').update(JSON.stringify(intent)).digest('hex')
 const run=await createOrResumeRun(scope,{scanWeek:intent.kind==='repair'?source!.week:options.week,manifest:options.models,intent,dispatch:{requestHash,reservationCap:options.cap,balanceReady,checkBalance}})
 if(!run)throw new Error('PULSE_RUN_NOT_FOUND')
 const result=await readUserPulseRun(scope,run.id)
 if(!result)throw new Error('PULSE_STATUS_UNAVAILABLE')
 return{run:result,coverage:result.coverage}
}
/** Wake only. The persisted run is independently discoverable by the existing repair inventory. */
export async function wakeUserPulse(scope:PulseScope,result:PulseStartResult){
 if(result.coverage.status!=='completed') await wakeAcceptedPulse({...scope,runId:result.run.id})
}
