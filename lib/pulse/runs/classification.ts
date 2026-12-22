import 'server-only'
import {randomUUID} from 'node:crypto'
import {db} from '@/lib/db'
import {isFeatureEnabled} from '@/lib/flags'
import {analyseAnswer,type AnswerAnalysisV2} from '@/lib/pulse/analysis'
import {ANALYSIS_VERSION,naiveAnalysis} from '@/lib/pulse/analysis-fallback'
import {pulseManifestFor} from '@/lib/pulse/manifest'
import {
  PILOT_CLASSIFICATION_CEILING_MICROS,
  PILOT_COLLECTION_CEILING_MICROS,
  PILOT_MODEL,
  PILOT_PLATFORM,
  PILOT_QUESTION_MAX_CHARS,
  PILOT_QUESTIONS_PER_BRAND,
  PILOT_TOTAL_BUDGET_MICROS,
} from '@/lib/pulse/pilot/contract'
import {pilotAllowsClient,pulseExecutionGate,type PulsePilotGate} from '@/lib/pulse/pilot/gate'
import {mergeCompetitorRefs,type CompetitorRef} from '@/lib/competitors/schema'
import {readPulseTarget} from './queue'
import type {ModelVariant,PulseScope} from './schema'

export type ClassificationLease=PulseScope & {id:string;runId:string;attemptId:string;token:string;fence:number;
  classificationAttemptId:string;answer:string;brandName:string;brandAliases:string[];identityRevision?:number;competitors:CompetitorRef[]}
type FrozenBrand={name:string;competitors:string[];industry?:string|null;competitorRefs?:{name:string;aliases?:string[]}[]}
type ClaimRow={id:string;accepted_attempt_id:string;classification_fence:number|string;classification_attempt_id:string;
  raw_answer:string;brand_name?:string|null;brand_aliases?:unknown;identity_revision?:number|string|null;
  brand?:unknown;item_platform?:string|null;item_model?:string|null}
type ClaimedClassificationLease=ClassificationLease & {platform:string;model:string}
function validFrozenBrand(value:unknown):value is FrozenBrand{
  if(!value||typeof value!=='object'||Array.isArray(value))return false
  const brand=value as Record<string,unknown>
  if(typeof brand.name!=='string'||!brand.name.trim()
    ||!Array.isArray(brand.competitors)||!brand.competitors.every(name=>typeof name==='string'&&name.trim()))return false
  if(brand.industry!==undefined&&!(brand.industry===null||typeof brand.industry==='string'))return false
  if(brand.competitorRefs!==undefined){
    if(!Array.isArray(brand.competitorRefs))return false
    for(const ref of brand.competitorRefs){
      if(!ref||typeof ref!=='object'||Array.isArray(ref))return false
      const entry=ref as Record<string,unknown>
      if(typeof entry.name!=='string'||!entry.name.trim())return false
      if(entry.aliases!==undefined&&(!Array.isArray(entry.aliases)||!entry.aliases.every(alias=>typeof alias==='string')))return false
    }
  }
  return true
}
async function recheckAllowedPairs(scope:PulseScope):Promise<ModelVariant[]>{
  const target=await readPulseTarget(scope.clientId)
  if(!target||target.accountId!==scope.accountId||target.clientId!==scope.clientId)return []
  return pulseManifestFor(target.allowedPlatforms)
}
function pairKey(platform:string,model:string){return JSON.stringify([platform,model])}

/**
 * Composes trusted static SQL fragments and bound parameters into a
 * TemplateStringsArray so one CTE body can serve both ordinary and recheck
 * leases without interpolating caller values as SQL.
 */
class SqlTemplateBuilder{
  private readonly segments:string[]=['']
  private readonly params:unknown[]=[]
  sql(fragment:string){this.segments[this.segments.length-1]+=fragment;return this}
  param(value:unknown){this.params.push(value);this.segments.push('');return this}
  build():{strings:TemplateStringsArray;values:unknown[]}{
    const strings=this.segments.slice() as unknown as TemplateStringsArray
    Object.defineProperty(strings,'raw',{value:this.segments.slice()})
    return {strings,values:this.params.slice()}
  }
}

function buildLockQuery(input:{runId:string;accountId:string;clientId:string;blockRecheck:boolean}){
  const q=new SqlTemplateBuilder()
  q.sql(`select id from pulse_runs where id=`).param(input.runId).sql(`::uuid and account_id=`).param(input.accountId)
    .sql(` and client_id=`).param(input.clientId).sql(`::uuid `)
  if(input.blockRecheck)q.sql(`and purpose<>'recheck' `)
  q.sql(`for no key update`)
  return q.build()
}

function buildClaimQuery(input:{
  runId:string;accountId:string;clientId:string;token:string;leaseUntil:string;
  recheck:boolean;allowedPairs:readonly ModelVariant[]
}){
  const {runId,accountId,clientId,token,leaseUntil,recheck,allowedPairs}=input
  const q=new SqlTemplateBuilder()
  q.sql(`with `)
  if(recheck){
    q.sql(`recheck_lineage as (
      select s.run_item_id,s.baseline_identity,s.baseline_brand
      from work_item_answer_recheck_subjects s
      join work_item_answer_rechecks h on h.id=s.recheck_id and h.run_id=s.run_id and h.client_id=s.client_id and h.account_id=s.account_id
      join pulse_run_reservations z on z.run_id=h.run_id and z.account_id=h.account_id and z.client_id=h.client_id
        and z.scan_week=h.scan_week and z.reserved_units=h.reserved_units
      join pulse_runs r on r.id=s.run_id and r.client_id=s.client_id and r.account_id=s.account_id
      join pulse_run_items i on i.id=s.run_item_id and i.run_id=s.run_id and i.client_id=s.client_id and i.account_id=s.account_id
      where s.run_id=`).param(runId).sql(`::uuid and s.account_id=`).param(accountId).sql(` and s.client_id=`).param(clientId).sql(`::uuid
        and r.purpose='recheck' and s.scheduled=true and h.scan_week=r.scan_week
        and h.reserved_units>0 and z.reserved_units>0
        and case when jsonb_typeof(r.manifest->'items')='array' then jsonb_array_length(r.manifest->'items')<=h.reserved_units else false end
        and (select count(*) from pulse_run_items ci where ci.run_id=r.id and ci.account_id=r.account_id and ci.client_id=r.client_id)
          between 1 and h.reserved_units
        and jsonb_typeof(s.baseline_identity)='object'
        and case when jsonb_typeof(s.baseline_identity->'name')='string' then btrim(s.baseline_identity->>'name')<>'' else false end
        and case when jsonb_typeof(s.baseline_identity->'aliases')='array' then not exists (
          select 1 from jsonb_array_elements(s.baseline_identity->'aliases') a
          where jsonb_typeof(a)<>'string' or btrim(a #>> '{}')=''
        ) else false end
        and case when jsonb_typeof(s.baseline_identity->'revision')='number' then
          (s.baseline_identity->>'revision')::numeric between 0 and 9007199254740991
          and (s.baseline_identity->>'revision')::numeric=trunc((s.baseline_identity->>'revision')::numeric)
        else false end
        and jsonb_typeof(s.baseline_brand)='object'
        and case when jsonb_typeof(s.baseline_brand->'name')='string' then btrim(s.baseline_brand->>'name')<>'' else false end
        and case when jsonb_typeof(s.baseline_brand->'competitors')='array' then not exists (
          select 1 from jsonb_array_elements(s.baseline_brand->'competitors') c
          where jsonb_typeof(c)<>'string' or btrim(c #>> '{}')=''
        ) else false end
        and case when s.baseline_brand ? 'industry' then jsonb_typeof(s.baseline_brand->'industry') in ('null','string') else true end
        and case when not (s.baseline_brand ? 'competitorRefs') then true
          when jsonb_typeof(s.baseline_brand->'competitorRefs')='array' then not exists (
            select 1 from jsonb_array_elements(s.baseline_brand->'competitorRefs') ref
            where jsonb_typeof(ref)<>'object'
              or case when jsonb_typeof(ref->'name')='string' then btrim(ref->>'name')='' else true end
              or case when ref ? 'aliases' then
                case when jsonb_typeof(ref->'aliases')='array' then exists (
                  select 1 from jsonb_array_elements(ref->'aliases') a where jsonb_typeof(a)<>'string'
                ) else true end
              else false end
          ) else false end
    ), `)
  }
  q.sql(`eligible_items as (
    select i.id from pulse_run_items i join pulse_runs r on r.id=i.run_id and r.account_id=i.account_id and r.client_id=i.client_id
    where i.run_id=`).param(runId).sql(`::uuid and i.account_id=`).param(accountId).sql(` and i.client_id=`).param(clientId).sql(`::uuid `)
  if(recheck){
    q.sql(`and exists(select 1 from recheck_lineage l where l.run_item_id=i.id)
      and exists(
        select 1 from jsonb_array_elements(`).param(JSON.stringify(allowedPairs)).sql(`::jsonb) pair
        where pair->>'platform'=i.platform and pair->>'model'=i.model_id
      ) `)
  }else{
    q.sql(`and r.purpose<>'recheck' `)
  }
  q.sql(`), expired as (
    update pulse_classification_attempts a set status='interrupted',finished_at=now()
    from pulse_run_items i where i.run_id=`).param(runId).sql(`::uuid and i.account_id=`).param(accountId).sql(` and i.client_id=`).param(clientId).sql(`::uuid
      and i.id in(select id from eligible_items)
      and a.item_id=i.id and a.status='started' and i.classification_lease_until<now() returning a.id
  ), terminal as (
    update pulse_run_items set classification_status='failed',classification_lease_token=null,classification_lease_until=null,updated_at=now()
    where run_id=`).param(runId).sql(`::uuid and account_id=`).param(accountId).sql(` and client_id=`).param(clientId).sql(`::uuid
      and id in(select id from eligible_items)
      and classification_attempt_count>=3 and classification_lease_until<now() returning id
  ), candidates as (
    select i.id from pulse_run_items i where i.run_id=`).param(runId).sql(`::uuid and i.account_id=`).param(accountId).sql(` and i.client_id=`).param(clientId).sql(`::uuid
      and i.id in(select id from eligible_items)
      and i.status='succeeded' and i.classification_status<>'classified' and i.classification_attempt_count<3
      and i.classification_next_at<=now() and (i.classification_lease_until is null or i.classification_lease_until<now())
    order by i.id limit 5 for update skip locked
  ), leased as (
    update pulse_run_items i set classification_attempt_count=classification_attempt_count+1,classification_fence=classification_fence+1,
      classification_lease_token=`).param(token).sql(`::uuid,classification_lease_until=`).param(leaseUntil).sql(`::timestamptz,updated_at=now()
    where i.id in(select id from candidates) returning i.*
  ), started as (
    insert into pulse_classification_attempts(item_id,provider_attempt_id,account_id,client_id,attempt_number,lease_token,fence)
    select id,accepted_attempt_id,account_id,client_id,classification_attempt_count,classification_lease_token,classification_fence from leased
    returning id,item_id
  ) select i.id,i.accepted_attempt_id,i.classification_fence,s.id as classification_attempt_id,a.raw_answer,
    i.platform as item_platform,i.model_id as item_model, `)
  if(recheck){
    q.sql(`l.baseline_identity->>'name' as brand_name,
      l.baseline_identity->'aliases' as brand_aliases,
      l.baseline_identity->>'revision' as identity_revision,
      l.baseline_brand as brand
    from leased i join started s on s.item_id=i.id
    join pulse_item_attempts a on a.id=i.accepted_attempt_id join pulse_runs r on r.id=i.run_id
    left join recheck_lineage l on l.run_item_id=i.id`)
  }else{
    q.sql(`coalesce(e.display_name,r.manifest->'brand'->>'name') as brand_name,
      coalesce(e.aliases,'[]'::jsonb) as brand_aliases,coalesce(e.revision,0) as identity_revision,
      r.manifest->'brand' as brand
    from leased i join started s on s.item_id=i.id
    join pulse_item_attempts a on a.id=i.accepted_attempt_id join pulse_runs r on r.id=i.run_id
    left join client_entities e on e.account_id=i.account_id and e.client_id=i.client_id`)
  }
  return q.build()
}

async function releaseClassificationLeases(items:readonly ClaimedClassificationLease[]){
  if(!items.length)return
  const sql=db()
  for(const item of items){
    await sql`with released as (
      update pulse_run_items set classification_lease_token=null,classification_lease_until=null,updated_at=now()
      where id=${item.id}::uuid and account_id=${item.accountId} and client_id=${item.clientId}::uuid
        and status='succeeded' and classification_status<>'classified'
        and classification_lease_token=${item.token}::uuid and classification_fence=${item.fence} returning id
    ), interrupted as (
      update pulse_classification_attempts set status='interrupted',finished_at=now()
      where id=${item.classificationAttemptId}::uuid and item_id in(select id from released)
        and account_id=${item.accountId} and client_id=${item.clientId}::uuid and status='started' returning id
    ) select id from released`
  }
}

/**
 * Pilot classification claims reserve the $0.05 call ceiling before any
 * classifier dispatch. The advisory lock serializes this admission with the
 * collection claim path, so both brands and both call kinds share one $25
 * committed total. Only canonical Gemini items of the exact cohort are
 * eligible; a non-compliant historical run is left untouched.
 */
async function claimPilotClassificationRows(
  sql:ReturnType<typeof db>,scope:PulseScope,runId:string,leaseUntil:string,token:string,gate:PulsePilotGate,
):Promise<ClaimRow[]>{
  if(!pilotAllowsClient(gate,scope.clientId))return []
  const [run]=await sql`select purpose from pulse_runs where id=${runId}::uuid and account_id=${scope.accountId} and client_id=${scope.clientId}::uuid`
  if(!run||run.purpose!=='canonical')return []
  const ids=gate.clientIds.map(id=>id.toLowerCase())
  const [, , rows]=await sql.transaction([
    sql`select pg_advisory_xact_lock(hashtext('aiso:pulse-pilot-budget'))`,
    sql`select id from pulse_runs where id=${runId}::uuid and account_id=${scope.accountId}
      and client_id=${scope.clientId}::uuid and purpose='canonical' for no key update`,
    sql`with budget as (
        select greatest(0, floor((
          ${PILOT_TOTAL_BUDGET_MICROS}::numeric - (
            coalesce((select sum(case when a.cost_usd is not null and a.cost_usd > 0
                then ceil(a.cost_usd * 1000000)::bigint else ${PILOT_COLLECTION_CEILING_MICROS}::bigint end)
              from pulse_item_attempts a
              where a.client_id = any(${ids}::uuid[]) and a.started_at >= ${gate.startAt}::timestamptz
                and a.account_id = (select c.account_id from clients c where c.id = a.client_id)), 0)
            + coalesce((select sum(case
                when jsonb_typeof(ca.usage->'costUsd') = 'number'
                  then case when (ca.usage->>'costUsd')::numeric > 0
                    then ceil((ca.usage->>'costUsd')::numeric * 1000000)::bigint
                    else ${PILOT_CLASSIFICATION_CEILING_MICROS}::bigint end
                else ${PILOT_CLASSIFICATION_CEILING_MICROS}::bigint end)
              from pulse_classification_attempts ca
              where ca.client_id = any(${ids}::uuid[]) and ca.started_at >= ${gate.startAt}::timestamptz
                and ca.account_id = (select c.account_id from clients c where c.id = ca.client_id)), 0)
          )
        ) / ${PILOT_CLASSIFICATION_CEILING_MICROS}::numeric)::bigint) as slots
      ), eligible_items as (
        select i.id from pulse_run_items i
        join pulse_runs r on r.id=i.run_id and r.account_id=i.account_id and r.client_id=i.client_id
        where i.run_id=${runId}::uuid and i.account_id=${scope.accountId} and i.client_id=${scope.clientId}::uuid
          and r.purpose='canonical' and r.client_id=any(${ids}::uuid[])
          and i.platform=${PILOT_PLATFORM} and i.model_id=${PILOT_MODEL}
          and jsonb_typeof(r.manifest->'items')='array'
          and jsonb_array_length(r.manifest->'items') between 1 and ${PILOT_QUESTIONS_PER_BRAND}
          and not exists (
            select 1 from jsonb_array_elements(r.manifest->'items') m
            where m->>'platform' <> ${PILOT_PLATFORM} or m->>'model' <> ${PILOT_MODEL}
              or coalesce(char_length(btrim(m->>'question')),0)=0
              or char_length(m->>'question') > ${PILOT_QUESTION_MAX_CHARS}
          )
      ), expired as (
        update pulse_classification_attempts a set status='interrupted',finished_at=now()
        from pulse_run_items i where i.run_id=${runId}::uuid and i.account_id=${scope.accountId} and i.client_id=${scope.clientId}::uuid
          and i.id in(select id from eligible_items)
          and a.item_id=i.id and a.status='started' and i.classification_lease_until<now() returning a.id
      ), terminal as (
        update pulse_run_items set classification_status='failed',classification_lease_token=null,classification_lease_until=null,updated_at=now()
        where run_id=${runId}::uuid and account_id=${scope.accountId} and client_id=${scope.clientId}::uuid
          and id in(select id from eligible_items)
          and classification_attempt_count>=3 and classification_lease_until<now() returning id
      ), candidates as (
        select i.id from pulse_run_items i where i.run_id=${runId}::uuid and i.account_id=${scope.accountId} and i.client_id=${scope.clientId}::uuid
          and i.id in(select id from eligible_items)
          and i.status='succeeded' and i.classification_status<>'classified' and i.classification_attempt_count<3
          and i.classification_next_at<=now() and (i.classification_lease_until is null or i.classification_lease_until<now())
          and (select slots from budget) > 0
        order by i.id limit least(5, (select slots from budget)::int) for update skip locked
      ), leased as (
        update pulse_run_items i set classification_attempt_count=classification_attempt_count+1,classification_fence=classification_fence+1,
          classification_lease_token=${token}::uuid,classification_lease_until=${leaseUntil}::timestamptz,updated_at=now()
        where i.id in(select id from candidates) returning i.*
      ), started as (
        insert into pulse_classification_attempts(item_id,provider_attempt_id,account_id,client_id,attempt_number,lease_token,fence)
        select id,accepted_attempt_id,account_id,client_id,classification_attempt_count,classification_lease_token,classification_fence from leased
        returning id,item_id
      ) select i.id,i.accepted_attempt_id,i.classification_fence,s.id as classification_attempt_id,a.raw_answer,
        i.platform as item_platform,i.model_id as item_model,
        coalesce(e.display_name,r.manifest->'brand'->>'name') as brand_name,
        coalesce(e.aliases,'[]'::jsonb) as brand_aliases,coalesce(e.revision,0) as identity_revision,
        r.manifest->'brand' as brand
      from leased i join started s on s.item_id=i.id
      join pulse_item_attempts a on a.id=i.accepted_attempt_id join pulse_runs r on r.id=i.run_id
      left join client_entities e on e.account_id=i.account_id and e.client_id=i.client_id`,
  ])
  return (rows??[]) as ClaimRow[]
}

async function claimClassificationRows(scope:PulseScope,runId:string,deadlineAt:number,recheckEnabled:boolean):Promise<{items:ClaimedClassificationLease[];recheck:boolean}>{
  if(!Number.isFinite(deadlineAt)||deadlineAt<=Date.now()||deadlineAt>Date.now()+120_000)throw new Error('Invalid classification deadline')
  const gate=pulseExecutionGate()
  if(gate.state==='blocked')return {items:[],recheck:false}
  const sql=db(),token=randomUUID(),leaseUntil=new Date(deadlineAt).toISOString()
  const claimRows=async(recheckMode:boolean,allowedPairs:readonly ModelVariant[]=[]):Promise<ClaimRow[]>=>{
    const lock=buildLockQuery({runId,accountId:scope.accountId,clientId:scope.clientId,blockRecheck:!recheckMode})
    const claim=buildClaimQuery({
      runId,accountId:scope.accountId,clientId:scope.clientId,token,leaseUntil,recheck:recheckMode,allowedPairs,
    })
    const [,rows]=await sql.transaction([
      sql(lock.strings,...lock.values),
      sql(claim.strings,...claim.values),
    ])
    return (rows??[]) as ClaimRow[]
  }
  let rows:ClaimRow[]
  let recheck=false
  if(gate.state==='pilot'){
    rows=await claimPilotClassificationRows(sql,scope,runId,leaseUntil,token,gate)
  }else if(!recheckEnabled){
    rows=await claimRows(false)
  }else{
    const [run]=await sql`select purpose from pulse_runs where id=${runId}::uuid and account_id=${scope.accountId} and client_id=${scope.clientId}::uuid`
    if(!run)return {items:[],recheck:false}
    if(run.purpose!=='recheck'){
      rows=await claimRows(false)
    }else{
      const allowedPairs=await recheckAllowedPairs(scope)
      if(!allowedPairs.length)return {items:[],recheck:true}
      rows=await claimRows(true,allowedPairs)
      recheck=true
    }
  }
  const items:ClaimedClassificationLease[]=rows.map(row=>{
    const brandAliases=Array.isArray(row.brand_aliases)?row.brand_aliases.filter((alias):alias is string=>typeof alias==='string'):[]
    const base={...scope,id:String(row.id),runId,attemptId:String(row.accepted_attempt_id),token,
      fence:Number(row.classification_fence),classificationAttemptId:String(row.classification_attempt_id),
      answer:String(row.raw_answer),platform:String(row.item_platform??''),model:String(row.item_model??'')}
    if(recheck){
      const brand=row.brand
      const brandName=typeof row.brand_name==='string'&&row.brand_name.trim()?row.brand_name:''
      const identityRevision=Number(row.identity_revision??0)
      if(!validFrozenBrand(brand)||!brandName
        ||!Array.isArray(row.brand_aliases)||!row.brand_aliases.every(alias=>typeof alias==='string'&&alias.trim())
        ||!Number.isSafeInteger(identityRevision)||identityRevision<0)throw new Error('Invalid recheck classification identity')
      return {...base,brandName,brandAliases,identityRevision,
        competitors:mergeCompetitorRefs(brand.competitors, brand.competitorRefs??[])}
    }
    const manifestBrand=row.brand as {name?:unknown;competitors?:unknown[];competitorRefs?:unknown}
    const brandName=typeof row.brand_name==='string'&&row.brand_name.trim()?row.brand_name:String(manifestBrand.name??'')
    return {...base,brandName,identityRevision:Number(row.identity_revision ?? 0),brandAliases,
      // Manifests written before 061 carry only plain names; refs add the aliases.
      competitors:mergeCompetitorRefs(manifestBrand.competitors,
        (manifestBrand.competitorRefs as {name?:unknown;aliases?:unknown}[]|undefined)??[])}
  })
  return {items,recheck}
}
export async function claimClassifications(scope:PulseScope,runId:string,deadlineAt:number):Promise<ClassificationLease[]>{
  return (await claimClassificationRows(scope,runId,deadlineAt,isFeatureEnabled('pulse_answer_recheck'))).items
}
export async function commitClassification(item:ClassificationLease,result:AnswerAnalysisV2):Promise<boolean>{
  const sql=db(),serialized=JSON.stringify({...result,identity:{name:item.brandName,aliases:item.brandAliases,revision:item.identityRevision ?? 0}})
  const [,rows]=await sql.transaction([
    sql`select id from pulse_run_items where id=${item.id}::uuid and account_id=${item.accountId} and client_id=${item.clientId}::uuid for update`,
    sql`with accepted as (
      update pulse_run_items set classification_status=${result.classificationStatus},classification_lease_token=null,classification_lease_until=null,
        classification_next_at=now()+case classification_attempt_count when 1 then interval '60 seconds' when 2 then interval '300 seconds' else interval '1800 seconds' end,updated_at=now()
      where id=${item.id}::uuid and account_id=${item.accountId} and client_id=${item.clientId}::uuid and status='succeeded'
        and accepted_attempt_id=${item.attemptId}::uuid and classification_status<>'classified'
        and classification_lease_token=${item.token}::uuid and classification_fence=${item.fence} and classification_lease_until>now() returning id
    ), history as (
      update pulse_classification_attempts set status=${result.classificationStatus},analysis=${serialized}::jsonb,usage=${result.providerUsage?JSON.stringify(result.providerUsage):null}::jsonb,finished_at=now()
      where id=${item.classificationAttemptId}::uuid and item_id in(select id from accepted)
        and account_id=${item.accountId} and client_id=${item.clientId}::uuid and status='started' returning id
    ), observation as (
      update pulse_item_attempts set classification=${serialized}::jsonb,classifier_method=${result.method},classifier_version=${result.version}
      where id=${item.attemptId}::uuid and item_id in(select id from accepted) and account_id=${item.accountId} and client_id=${item.clientId}::uuid returning id
    ), projection as (
      update pulse_metrics set classification_status=${result.classificationStatus},classifier_method=${result.method},classifier_version=${result.version},
        matched_text=${JSON.stringify(result.matchedText)}::jsonb,brand_mentioned=${result.brandMentioned},sentiment=${result.sentiment},
        mention_position=${result.mentionPosition},competitors_mentioned=${result.competitorsMentioned}::text[]
      where run_item_id in(select id from accepted) and client_id=${item.clientId}::uuid returning id
    ) select id from accepted`,
  ])
  return rows.length===1
}

export async function classifySavedAnswers(scope:PulseScope,runId:string,deadlineAt:number,classifier:typeof analyseAnswer=analyseAnswer){
  const gate=pulseExecutionGate()
  if(gate.state==='blocked'||gate.state==='pilot'&&!gate.clientIds.includes(scope.clientId.toLowerCase()))return 0
  const hasProviderKey=!!process.env.OPENROUTER_API_KEY||gate.state==='pilot'
  if(Date.now()+16_000>=deadlineAt||(!hasProviderKey&&classifier===analyseAnswer))return 0
  const {items,recheck}=await claimClassificationRows(scope,runId,deadlineAt,isFeatureEnabled('pulse_answer_recheck'))
  if(recheck&&!isFeatureEnabled('pulse_answer_recheck')){await releaseClassificationLeases(items);return 0}
  let classifiable:ClaimedClassificationLease[]=items
  if(recheck&&items.length){
    const allowed=new Set((await recheckAllowedPairs(scope)).map(pair=>pairKey(pair.platform,pair.model)))
    const eligible:ClaimedClassificationLease[]=[]
    const ineligible:ClaimedClassificationLease[]=[]
    for(const item of items){
      if(item.platform&&item.model&&allowed.has(pairKey(item.platform,item.model)))eligible.push(item)
      else ineligible.push(item)
    }
    if(ineligible.length)await releaseClassificationLeases(ineligible)
    classifiable=eligible
  }
  if(recheck&&!isFeatureEnabled('pulse_answer_recheck')){await releaseClassificationLeases(classifiable);return 0}
  const results=await Promise.allSettled(classifiable.map(async item=>{
    let result:AnswerAnalysisV2
    let timer:ReturnType<typeof setTimeout>|undefined
    try{
      result=await Promise.race([classifier({answer:item.answer,brandName:item.brandName,brandAliases:item.brandAliases,competitors:item.competitors}),
        new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('Classifier deadline')),Math.min(15_000,Math.max(1,deadlineAt-Date.now()-2_000)))})])
    }catch{result={...naiveAnalysis(item.answer,item.brandName,item.competitors,item.brandAliases),classificationStatus:'failed',method:'classifier-exception',version:ANALYSIS_VERSION}}
    finally{clearTimeout(timer)}
    return commitClassification(item,result)
  }))
  return results.filter(r=>r.status==='fulfilled'&&r.value).length
}
