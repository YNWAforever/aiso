import 'server-only'
import {randomUUID} from 'node:crypto'
import {db} from '@/lib/db'
import {isFeatureEnabled} from '@/lib/flags'
import {analyseAnswer,type AnswerAnalysisV2} from '@/lib/pulse/analysis'
import {ANALYSIS_VERSION,naiveAnalysis} from '@/lib/pulse/analysis-fallback'
import {pulseManifestFor} from '@/lib/pulse/manifest'
import {mergeCompetitorRefs,type CompetitorRef} from '@/lib/competitors/schema'
import {readPulseTarget} from './queue'
import type {ModelVariant,PulseScope} from './schema'

export type ClassificationLease=PulseScope & {id:string;runId:string;attemptId:string;token:string;fence:number;
  classificationAttemptId:string;answer:string;brandName:string;brandAliases:string[];identityRevision?:number;competitors:CompetitorRef[]}
type FrozenBrand={name:string;competitors:string[];industry:string|null;competitorRefs?:{name:string;aliases?:string[]}[]}
type ClaimRow={id:string;accepted_attempt_id:string;classification_fence:number|string;classification_attempt_id:string;
  raw_answer:string;brand_name?:string|null;brand_aliases?:unknown;identity_revision?:number|string|null;
  brand?:unknown;run_purpose?:string|null}
function validFrozenBrand(value:unknown):value is FrozenBrand{
  if(!value||typeof value!=='object'||Array.isArray(value))return false
  const brand=value as Record<string,unknown>
  if(typeof brand.name!=='string'||!brand.name.trim()
    ||!Array.isArray(brand.competitors)||!brand.competitors.every(name=>typeof name==='string'&&name.trim())
    ||!Object.hasOwn(brand,'industry')||(brand.industry!==null&&typeof brand.industry!=='string'))return false
  if(Object.hasOwn(brand,'competitorRefs')){
    if(!Array.isArray(brand.competitorRefs))return false
    for(const ref of brand.competitorRefs){
      if(!ref||typeof ref!=='object'||Array.isArray(ref))return false
      const entry=ref as Record<string,unknown>
      if(typeof entry.name!=='string'||!entry.name.trim())return false
      if(Object.hasOwn(entry,'aliases')&&(!Array.isArray(entry.aliases)||!entry.aliases.every(alias=>typeof alias==='string')))return false
    }
  }
  return true
}
async function recheckAllowedPairs(scope:PulseScope):Promise<ModelVariant[]>{
  const target=await readPulseTarget(scope.clientId)
  if(!target||target.accountId!==scope.accountId||target.clientId!==scope.clientId)return []
  return pulseManifestFor(target.allowedPlatforms)
}
async function claimClassificationRows(scope:PulseScope,runId:string,deadlineAt:number,recheckEnabled:boolean):Promise<{items:ClassificationLease[];recheck:boolean}>{
  if(!Number.isFinite(deadlineAt)||deadlineAt<=Date.now()||deadlineAt>Date.now()+120_000)throw new Error('Invalid classification deadline')
  const sql=db(),token=randomUUID(),leaseUntil=new Date(deadlineAt).toISOString()
  const claimNonRecheck=async()=>{
    const [,rows]=await sql.transaction([
      sql`select id from pulse_runs where id=${runId}::uuid and account_id=${scope.accountId} and client_id=${scope.clientId}::uuid
        and purpose<>'recheck' for no key update`,
      sql`with eligible_items as (
        select i.id from pulse_run_items i join pulse_runs r on r.id=i.run_id and r.account_id=i.account_id and r.client_id=i.client_id
        where i.run_id=${runId}::uuid and i.account_id=${scope.accountId} and i.client_id=${scope.clientId}::uuid and r.purpose<>'recheck'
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
        order by i.id limit 5 for update skip locked
      ), leased as (
        update pulse_run_items i set classification_attempt_count=classification_attempt_count+1,classification_fence=classification_fence+1,
          classification_lease_token=${token}::uuid,classification_lease_until=${leaseUntil}::timestamptz,updated_at=now()
        where i.id in(select id from candidates) returning i.*
      ), started as (
        insert into pulse_classification_attempts(item_id,provider_attempt_id,account_id,client_id,attempt_number,lease_token,fence)
        select id,accepted_attempt_id,account_id,client_id,classification_attempt_count,classification_lease_token,classification_fence from leased
        returning id,item_id
      ) select i.id,i.accepted_attempt_id,i.classification_fence,s.id as classification_attempt_id,a.raw_answer,
        coalesce(e.display_name,r.manifest->'brand'->>'name') as brand_name,
        coalesce(e.aliases,'[]'::jsonb) as brand_aliases,coalesce(e.revision,0) as identity_revision,
        r.manifest->'brand' as brand,r.purpose as run_purpose from leased i join started s on s.item_id=i.id
        join pulse_item_attempts a on a.id=i.accepted_attempt_id join pulse_runs r on r.id=i.run_id
        left join client_entities e on e.account_id=i.account_id and e.client_id=i.client_id`,
    ])
    return (rows??[]) as ClaimRow[]
  }
  let rows:ClaimRow[]
  if(!recheckEnabled){
    rows=await claimNonRecheck()
  }else{
    const [run]=await sql`select purpose from pulse_runs where id=${runId}::uuid and account_id=${scope.accountId} and client_id=${scope.clientId}::uuid`
    if(!run)return {items:[],recheck:false}
    if(run.purpose!=='recheck'){
      rows=await claimNonRecheck()
    }else{
      const allowedPairs=await recheckAllowedPairs(scope)
      if(!allowedPairs.length)return {items:[],recheck:true}
      const [,claimed]=await sql.transaction([
        sql`select id from pulse_runs where id=${runId}::uuid and account_id=${scope.accountId} and client_id=${scope.clientId}::uuid for no key update`,
        sql`with recheck_lineage as (
          select s.run_item_id,s.baseline_identity,s.baseline_brand
          from work_item_answer_recheck_subjects s
          join work_item_answer_rechecks h on h.id=s.recheck_id and h.run_id=s.run_id and h.client_id=s.client_id and h.account_id=s.account_id
          join pulse_runs r on r.id=s.run_id and r.client_id=s.client_id and r.account_id=s.account_id
          join pulse_run_items i on i.id=s.run_item_id and i.run_id=s.run_id and i.client_id=s.client_id and i.account_id=s.account_id
          where s.run_id=${runId}::uuid and s.account_id=${scope.accountId} and s.client_id=${scope.clientId}::uuid
            and r.purpose='recheck' and s.scheduled=true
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
            and s.baseline_brand ? 'industry'
            and jsonb_typeof(s.baseline_brand->'industry') in ('null','string')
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
        ), eligible_items as (
          select i.id from pulse_run_items i join pulse_runs r on r.id=i.run_id and r.account_id=i.account_id and r.client_id=i.client_id
          where i.run_id=${runId}::uuid and i.account_id=${scope.accountId} and i.client_id=${scope.clientId}::uuid
            and (r.purpose<>'recheck' or (
              exists(select 1 from recheck_lineage l where l.run_item_id=i.id)
              and exists(
                select 1 from jsonb_array_elements(${JSON.stringify(allowedPairs)}::jsonb) pair
                where pair->>'platform'=i.platform and pair->>'model'=i.model_id
              )
            ))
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
          order by i.id limit 5 for update skip locked
        ), leased as (
          update pulse_run_items i set classification_attempt_count=classification_attempt_count+1,classification_fence=classification_fence+1,
            classification_lease_token=${token}::uuid,classification_lease_until=${leaseUntil}::timestamptz,updated_at=now()
          where i.id in(select id from candidates) returning i.*
        ), started as (
          insert into pulse_classification_attempts(item_id,provider_attempt_id,account_id,client_id,attempt_number,lease_token,fence)
          select id,accepted_attempt_id,account_id,client_id,classification_attempt_count,classification_lease_token,classification_fence from leased
          returning id,item_id
        ) select i.id,i.accepted_attempt_id,i.classification_fence,s.id as classification_attempt_id,a.raw_answer,
          case when r.purpose='recheck' then l.baseline_identity->>'name' else coalesce(e.display_name,r.manifest->'brand'->>'name') end as brand_name,
          case when r.purpose='recheck' then l.baseline_identity->'aliases' else coalesce(e.aliases,'[]'::jsonb) end as brand_aliases,
          case when r.purpose='recheck' then l.baseline_identity->>'revision' else coalesce(e.revision,0)::text end as identity_revision,
          case when r.purpose='recheck' then l.baseline_brand else r.manifest->'brand' end as brand,
          r.purpose as run_purpose from leased i join started s on s.item_id=i.id
          join pulse_item_attempts a on a.id=i.accepted_attempt_id join pulse_runs r on r.id=i.run_id
          left join recheck_lineage l on r.purpose='recheck' and l.run_item_id=i.id
          left join client_entities e on r.purpose<>'recheck' and e.account_id=i.account_id and e.client_id=i.client_id`,
      ])
      rows=(claimed??[]) as ClaimRow[]
    }
  }
  const items=rows.map(row=>{
    const brandAliases=Array.isArray(row.brand_aliases)?row.brand_aliases.filter((alias):alias is string=>typeof alias==='string'):[]
    const base={...scope,id:String(row.id),runId,attemptId:String(row.accepted_attempt_id),token,
      fence:Number(row.classification_fence),classificationAttemptId:String(row.classification_attempt_id),
      answer:String(row.raw_answer)}
    if(row.run_purpose==='recheck'){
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
  return {items,recheck:rows.some(row=>row.run_purpose==='recheck')}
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
  if(Date.now()+16_000>=deadlineAt||(!process.env.OPENROUTER_API_KEY&&classifier===analyseAnswer))return 0
  const {items,recheck}=await claimClassificationRows(scope,runId,deadlineAt,isFeatureEnabled('pulse_answer_recheck'))
  if(recheck&&!isFeatureEnabled('pulse_answer_recheck'))return 0
  const results=await Promise.allSettled(items.map(async item=>{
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
