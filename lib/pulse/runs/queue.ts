import 'server-only'
import { db } from '@/lib/db'
import { resolveCommercialEntitlement,type CommercialAccount } from '@/lib/tier'
import { pulsePlatformsFor } from '@/lib/pulse/platforms'
import { aiOverviewCollectorConfig } from '../aio'
import { AIO_MODEL, AIO_PLATFORM, LEGACY_AIO_MODEL } from '../aio-keys'
import { remainingSearches } from '@/lib/integrations/serpapi/ai-overview'
import { pulseManifestFor } from '@/lib/pulse/manifest'
import { isoDate } from '@/lib/iso-date'
import { isOutreachEntitled } from '@/lib/outreach/allowance'
import { isFeatureEnabled } from '@/lib/flags'
import { hasReservedRecheckRun } from './recheck-guard'
import type { PulseRunPurpose, PulseScope } from './schema'
import { pulseExecutionGate, pilotAllowsClient } from '@/lib/pulse/pilot/gate'
import {
  PILOT_MODEL,
  PILOT_PLATFORM,
  PILOT_QUESTION_MAX_CHARS,
  PILOT_QUESTIONS_PER_BRAND,
} from '@/lib/pulse/pilot/contract'
import { readPilotBudget } from '@/lib/pulse/pilot/budget'
export type DueRun=PulseScope & {id:string;scanWeek:string;allowedPlatforms:string[];purpose?:PulseRunPurpose}

/** Machine-only discovery; reachable from authenticated cron, never a session API. */
export async function readPulseTarget(clientId:string){
  const rows=await db()`select c.account_id,c.id as client_id,a.plan,a.status,a.stripe_subscription_id,a.trial_ends_at,a.override_plan,a.override_expires_at
    from clients c join accounts a on a.id=c.account_id where c.id=${clientId}::uuid and c.status='active'`
  const row=rows[0]
  if(!row)return null
  const features=resolveCommercialEntitlement(row as CommercialAccount).features
  // citationOutreach is the plan feature only; isOutreachEntitled adds the flag.
  return {accountId:String(row.account_id),clientId:String(row.client_id),allowedPlatforms:pulsePlatformsFor(features.platform_access),citationOutreach:features.citation_outreach===true}
}

/** Machine-only inventory; saved answers and their derived rollup can need independent repair. */
export async function listPendingRunPage(after:string|null){
  const gate=pulseExecutionGate()
  if(gate.state==='blocked')return {runs:[],cursor:null,exhausted:true}
  const pilot=gate.state==='pilot'
  const pilotIds=pilot?[...gate.clientIds].map(id=>id.toLowerCase()):null
  const recheckEnabled=isFeatureEnabled('pulse_answer_recheck')
  const rows=recheckEnabled
    ? await db()`select r.id,r.account_id,r.client_id,r.scan_week,r.purpose,a.plan,a.status,a.stripe_subscription_id,
      a.trial_ends_at,a.override_plan,a.override_expires_at
    from pulse_runs r join accounts a on a.id=r.account_id join clients c on c.id=r.client_id and c.account_id=r.account_id
    where c.status='active' and (${after}::uuid is null or r.id>${after}::uuid)
      and (${pilotIds}::uuid[] is null or r.client_id = any(${pilotIds}::uuid[]))
      and (not ${pilot}::boolean or (
        r.purpose='canonical'
        and jsonb_typeof(r.manifest->'items')='array'
        and jsonb_array_length(r.manifest->'items') between 1 and ${PILOT_QUESTIONS_PER_BRAND}
        and not exists (select 1 from jsonb_array_elements(r.manifest->'items') m
          where m->>'platform' <> ${PILOT_PLATFORM} or m->>'model' <> ${PILOT_MODEL}
            or coalesce(char_length(btrim(m->>'question')),0)=0
            or char_length(m->>'question') > ${PILOT_QUESTION_MAX_CHARS})
      ))
      and (
        r.purpose in ('canonical','retest','outreach')
        or (r.purpose='recheck' and exists(
          select 1 from work_item_answer_rechecks h
          join pulse_run_reservations z on z.run_id=h.run_id and z.account_id=h.account_id and z.client_id=h.client_id
            and z.scan_week=h.scan_week and z.reserved_units=h.reserved_units
          where h.run_id=r.id and h.account_id=r.account_id and h.client_id=r.client_id and h.scan_week=r.scan_week
            and h.reserved_units>0 and z.reserved_units>0
            and case when jsonb_typeof(r.manifest->'items')='array'
              then jsonb_array_length(r.manifest->'items')<=h.reserved_units else false end
            and (select count(*) from pulse_run_items ci where ci.run_id=r.id and ci.account_id=r.account_id and ci.client_id=r.client_id)
              between 1 and h.reserved_units
        ))
      )
      and (exists(select 1 from pulse_run_items i where i.run_id=r.id and i.account_id=r.account_id and i.client_id=r.client_id
      and (i.status in ('queued','running','retry_wait')
         or (i.status='blocked' and i.attempt_count<3 and case when i.platform=${AIO_PLATFORM} then ${!!aiOverviewCollectorConfig()}::boolean else ${!!process.env.OPENROUTER_API_KEY?.trim()}::boolean end
           and exists(select 1 from pulse_item_attempts a where a.item_id=i.id and a.account_id=i.account_id and a.client_id=i.client_id
             and a.attempt_number=i.attempt_count and a.error_code in ('PROVIDER_NOT_CONFIGURED','PLAN_HAS_NO_PLATFORMS')))
        or (i.status='succeeded' and i.classification_status<>'classified'
          and (i.classification_attempt_count<3 or i.classification_lease_until is not null))))
        or (r.purpose='canonical' and r.status='completed' and exists(select 1 from pulse_run_items i where i.run_id=r.id and i.account_id=r.account_id and i.client_id=r.client_id and i.status='succeeded') and not exists(
          select 1 from pulse_weekly_summary s where s.client_id=r.client_id and s.scan_week=r.scan_week and s.platform is null
            and s.created_at >= (select max(latest.updated_at) from pulse_run_items latest
              where latest.run_id=r.id and latest.account_id=r.account_id and latest.client_id=r.client_id)
        ))) order by r.id limit 50`
    : await db()`select r.id,r.account_id,r.client_id,r.scan_week,r.purpose,a.plan,a.status,a.stripe_subscription_id,
      a.trial_ends_at,a.override_plan,a.override_expires_at
    from pulse_runs r join accounts a on a.id=r.account_id join clients c on c.id=r.client_id and c.account_id=r.account_id
    where c.status='active' and (${after}::uuid is null or r.id>${after}::uuid)
      and (${pilotIds}::uuid[] is null or r.client_id = any(${pilotIds}::uuid[]))
      and (not ${pilot}::boolean or (
        r.purpose='canonical'
        and jsonb_typeof(r.manifest->'items')='array'
        and jsonb_array_length(r.manifest->'items') between 1 and ${PILOT_QUESTIONS_PER_BRAND}
        and not exists (select 1 from jsonb_array_elements(r.manifest->'items') m
          where m->>'platform' <> ${PILOT_PLATFORM} or m->>'model' <> ${PILOT_MODEL}
            or coalesce(char_length(btrim(m->>'question')),0)=0
            or char_length(m->>'question') > ${PILOT_QUESTION_MAX_CHARS})
      ))
      and r.purpose in ('canonical','retest','outreach')
      and (exists(select 1 from pulse_run_items i where i.run_id=r.id and i.account_id=r.account_id and i.client_id=r.client_id
      and (i.status in ('queued','running','retry_wait')
         or (i.status='blocked' and i.attempt_count<3 and case when i.platform=${AIO_PLATFORM} then ${!!aiOverviewCollectorConfig()}::boolean else ${!!process.env.OPENROUTER_API_KEY?.trim()}::boolean end
           and exists(select 1 from pulse_item_attempts a where a.item_id=i.id and a.account_id=i.account_id and a.client_id=i.client_id
             and a.attempt_number=i.attempt_count and a.error_code in ('PROVIDER_NOT_CONFIGURED','PLAN_HAS_NO_PLATFORMS')))
        or (i.status='succeeded' and i.classification_status<>'classified'
          and (i.classification_attempt_count<3 or i.classification_lease_until is not null))))
        or (r.purpose='canonical' and r.status='completed' and exists(select 1 from pulse_run_items i where i.run_id=r.id and i.account_id=r.account_id and i.client_id=r.client_id and i.status='succeeded') and not exists(
          select 1 from pulse_weekly_summary s where s.client_id=r.client_id and s.scan_week=r.scan_week and s.platform is null
            and s.created_at >= (select max(latest.updated_at) from pulse_run_items latest
              where latest.run_id=r.id and latest.account_id=r.account_id and latest.client_id=r.client_id)
        ))) order by r.id limit 50`
  return {runs:rows.map(row=>{
    const features=resolveCommercialEntitlement(row as CommercialAccount).features,purpose=row.purpose as PulseRunPurpose
    // An outreach run whose brand lost the flag or the plan feature gets no platforms: every due item is blocked, nothing is spent.
    const allowedPlatforms=purpose==='outreach'&&!isOutreachEntitled({citationOutreach:features.citation_outreach})?[]:pulsePlatformsFor(features.platform_access)
    return {id:String(row.id),accountId:String(row.account_id),clientId:String(row.client_id),scanWeek:isoDate(row.scan_week as string|Date,''),allowedPlatforms,purpose}
  }),
    cursor:rows.length?String(rows.at(-1)!.id):null,exhausted:rows.length<50}
}

export async function unblockConfiguredItems(run:DueRun){
  const gate=pulseExecutionGate()
  if(gate.state==='blocked')return
  if(gate.state==='pilot'&&(run.purpose!=='canonical'||!pilotAllowsClient(gate,run.clientId)))return
  if(run.purpose==='recheck'){
    if(!isFeatureEnabled('pulse_answer_recheck'))return
    if(!(await hasReservedRecheckRun(run,run.id)))return
  }
  const allowed=gate.state==='pilot'
    ?[PILOT_MODEL]
    :pulseManifestFor(run.allowedPlatforms).map(v=>v.model)
      .filter(model=>model===AIO_MODEL ? !!aiOverviewCollectorConfig() : !!process.env.OPENROUTER_API_KEY?.trim())
  // Rechecks replay the exact baseline requested model: never requeue through
  // the legacy Google collector alias.
  if (gate.state!=='pilot'&&allowed.includes(AIO_MODEL) && run.purpose !== 'recheck') allowed.push(LEGACY_AIO_MODEL)
  if(!allowed.length)return
  await db()`update pulse_run_items i set status='queued',next_attempt_at=now(),updated_at=now()
    where i.account_id=${run.accountId} and i.client_id=${run.clientId}::uuid and i.run_id=${run.id}::uuid
      and i.status='blocked' and i.attempt_count<3 and i.model_id=any(${allowed}::text[])
      and exists(select 1 from pulse_item_attempts a where a.item_id=i.id and a.account_id=i.account_id and a.client_id=i.client_id and a.attempt_number=i.attempt_count
        and a.error_code in ('PROVIDER_NOT_CONFIGURED','PLAN_HAS_NO_PLATFORMS'))`
}

/** A positive balance read is free and only a newly submitted owner repair can consume it. */
export async function balanceRepairReady(scope:PulseScope,runId:string,models:readonly string[],intentKey:string) {
  const config=aiOverviewCollectorConfig()
  if (!config || !models.includes(AIO_MODEL)) return false
  const [row]=await db()`select exists(select 1 from pulse_run_items i join pulse_item_attempts a
    on a.item_id=i.id and a.account_id=i.account_id and a.client_id=i.client_id and a.attempt_number=i.attempt_count
    where i.account_id=${scope.accountId} and i.client_id=${scope.clientId}::uuid and i.run_id=${runId}::uuid and i.platform=${AIO_PLATFORM}
      and i.status='blocked' and i.attempt_count<3 and a.error_code='PROVIDER_BALANCE_LOW'
      and not exists(select 1 from pulse_user_intents u where u.account_id=i.account_id and u.client_id=i.client_id and u.intent_key=${intentKey})) as eligible`
  if (!row?.eligible) return false
  return (await remainingSearches(config) ?? 0) > 0
}

/**
 * Recheck classifier work is due only while its live flag is on, the exact
 * baseline platform/model pair is still in this run's allowed manifest, and
 * the frozen subject lineage is valid. Ineligible items are left untouched for
 * the read model to project; collection due-ness and ordinary runs are unchanged.
 */
async function hasDueRecheckItems(run:DueRun){
  if(!isFeatureEnabled('pulse_answer_recheck'))return false
  if(!(await hasReservedRecheckRun(run,run.id)))return false
  const canClassify=!!process.env.OPENROUTER_API_KEY&&run.allowedPlatforms.length>0
  const allowedPairs=canClassify?pulseManifestFor(run.allowedPlatforms):[]
  const [row]=await db()`select exists(
    select 1 from pulse_run_items i
      join pulse_runs r on r.id=i.run_id and r.account_id=i.account_id and r.client_id=i.client_id and r.purpose='recheck'
    where i.account_id=${run.accountId} and i.client_id=${run.clientId}::uuid and i.run_id=${run.id}::uuid
      and (
        (i.status='running' and i.lease_until<now())
        or (i.attempt_count<3 and i.status in ('queued','retry_wait') and i.next_attempt_at<=now())
        or (${canClassify}::boolean and i.status='succeeded' and i.classification_status<>'classified'
          and ((i.classification_attempt_count<3 and i.classification_next_at<=now()
              and i.classification_lease_until is null)
            or i.classification_lease_until<now())
          and exists(select 1 from jsonb_array_elements(${JSON.stringify(allowedPairs)}::jsonb) pair
            where pair->>'platform'=i.platform and pair->>'model'=i.model_id)
          and exists(select 1 from pulse_item_attempts a
            where a.id=i.accepted_attempt_id and a.item_id=i.id and a.account_id=i.account_id and a.client_id=i.client_id)
          and exists(select 1 from work_item_answer_recheck_subjects s
            join work_item_answer_rechecks h on h.id=s.recheck_id and h.run_id=s.run_id
              and h.client_id=s.client_id and h.account_id=s.account_id
            where s.run_item_id=i.id and s.run_id=i.run_id and s.client_id=i.client_id and s.account_id=i.account_id
              and s.scheduled=true
              and jsonb_typeof(s.baseline_identity)='object'
              and case when jsonb_typeof(s.baseline_identity->'name')='string' then btrim(s.baseline_identity->>'name')<>'' else false end
              and case when jsonb_typeof(s.baseline_identity->'aliases')='array' then not exists (
                select 1 from jsonb_array_elements(s.baseline_identity->'aliases') ident_alias
                where jsonb_typeof(ident_alias)<>'string' or btrim(ident_alias #>> '{}')=''
              ) else false end
              and case when jsonb_typeof(s.baseline_identity->'revision')='number' then
                (s.baseline_identity->>'revision')::numeric between 0 and 9007199254740991
                and (s.baseline_identity->>'revision')::numeric=trunc((s.baseline_identity->>'revision')::numeric)
              else false end
              and jsonb_typeof(s.baseline_brand)='object'
              and case when jsonb_typeof(s.baseline_brand->'name')='string' then btrim(s.baseline_brand->>'name')<>'' else false end
              and case when jsonb_typeof(s.baseline_brand->'competitors')='array' then not exists (
                select 1 from jsonb_array_elements(s.baseline_brand->'competitors') comp
                where jsonb_typeof(comp)<>'string' or btrim(comp #>> '{}')=''
              ) else false end
              and case when s.baseline_brand ? 'industry' then jsonb_typeof(s.baseline_brand->'industry') in ('null','string') else true end
              and case when not (s.baseline_brand ? 'competitorRefs') then true
                when jsonb_typeof(s.baseline_brand->'competitorRefs')='array' then not exists (
                  select 1 from jsonb_array_elements(s.baseline_brand->'competitorRefs') ref
                  where jsonb_typeof(ref)<>'object'
                    or case when jsonb_typeof(ref->'name')='string' then btrim(ref->>'name')='' else true end
                    or case when ref ? 'aliases' then
                      case when jsonb_typeof(ref->'aliases')='array' then exists (
                        select 1 from jsonb_array_elements(ref->'aliases') ref_alias where jsonb_typeof(ref_alias)<>'string'
                      ) else true end
                    else false end
                ) else false end
          )
        )
      )) as due`
  return row?.due===true
}

export async function hasDueItems(run:DueRun){
  const gate=pulseExecutionGate()
  if(gate.state==='blocked')return false
  if(gate.state==='pilot'){
    if(run.purpose!=='canonical'||!pilotAllowsClient(gate,run.clientId))return false
    let position
    try{position=await readPilotBudget(db(),gate)}catch{return false}
    const collection=position.collectionSlots>0,classification=position.classificationSlots>0
    if(!collection&&!classification)return false
    const ids=[...gate.clientIds].map(id=>id.toLowerCase())
    const [row]=await db()`select exists(
      select 1 from pulse_run_items i
      join pulse_runs r on r.id=i.run_id and r.account_id=i.account_id and r.client_id=i.client_id
      where i.account_id=${run.accountId} and i.client_id=${run.clientId}::uuid and i.run_id=${run.id}::uuid
        and r.purpose='canonical' and r.client_id=any(${ids}::uuid[])
        and i.platform=${PILOT_PLATFORM} and i.model_id=${PILOT_MODEL}
        and jsonb_typeof(r.manifest->'items')='array'
        and jsonb_array_length(r.manifest->'items') between 1 and ${PILOT_QUESTIONS_PER_BRAND}
        and not exists (select 1 from jsonb_array_elements(r.manifest->'items') m
          where m->>'platform' <> ${PILOT_PLATFORM} or m->>'model' <> ${PILOT_MODEL}
            or coalesce(char_length(btrim(m->>'question')),0)=0
            or char_length(m->>'question') > ${PILOT_QUESTION_MAX_CHARS})
        and (
          (${collection}::boolean and i.attempt_count<3 and (
            (i.status in ('queued','retry_wait') and i.next_attempt_at<=now())
            or (i.status='running' and i.lease_until<now())))
          or (${classification}::boolean and i.status='succeeded' and i.classification_status<>'classified'
            and ((i.classification_attempt_count<3 and i.classification_next_at<=now() and i.classification_lease_until is null)
              or i.classification_lease_until<now>()))
        )
    ) as due`
    return row?.due===true
  }
  if(run.purpose==='recheck')return hasDueRecheckItems(run)
  const canClassify=!!process.env.OPENROUTER_API_KEY&&run.allowedPlatforms.length>0
  const [row]=await db()`select exists(select 1 from pulse_run_items where account_id=${run.accountId} and client_id=${run.clientId}::uuid
    and run_id=${run.id}::uuid and ((attempt_count<3 and ((status in ('queued','retry_wait') and next_attempt_at<=now())
      or (status='running' and lease_until<now()))) or (${canClassify} and status='succeeded' and classification_status<>'classified'
        and ((classification_attempt_count<3 and classification_next_at<=now()
        and classification_lease_until is null) or classification_lease_until<now())))) as due`
  return row?.due===true
}
