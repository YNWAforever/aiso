import 'server-only'
import { db } from '@/lib/db'
import { isFeatureEnabled } from '@/lib/flags'
import { buildCompetitorComparison, readCompetitorEvidence, type PulseCompetitorComparison } from '@/lib/pulse/competitor-evidence'
import { MAX_PROMPTS } from '@/lib/pulse/limits'
import { readOwnedWeeklyEvidence } from '@/lib/pulse/evidence-store'
import type { AlertWeek } from '@/lib/pulse/weekly-visibility'
import { attachManifestCoverage } from '@/lib/pulse/runs/read-coverage'
import type { ClientOverview, PromptBankItem } from '@/lib/types'
export type PulseRead<T> = {status:'ok'|'error';data:T}
type MissedObservation = ClientOverview['missedOpportunities'][number] & { prompt_id?: string | null }
export type OwnedPulse = {
 client:{id:string;brand_name:string}
 /** The names Pulse matches: the identity display name and its configured aliases. */
 brandIdentity?:{name:string;aliases:string[]}
 observations:PulseRead<Record<string,unknown>[]>
 missed:PulseRead<MissedObservation[]>
 prompts:PulseRead<Pick<PromptBankItem,'id'|'question'|'category'|'language'|'is_active'>[]>
 /** Brand (name null) and each competitor: mentions in classified answers over the last four weeks with any. */
 competitors?:PulseRead<PulseCompetitorComparison>
 /** Whether alerts are switched on, and when the last one was raised. */
 alerts?:PulseRead<{enabled:boolean;lastAt:string|null;enabledSov:boolean;sovThreshold:number;enabledWow:boolean;wowThreshold:number}>
 weekly?:PulseRead<AlertWeek[]>
}
async function read<T>(name:string,work:()=>Promise<T>,empty:T):Promise<PulseRead<T>>{try{return{status:'ok',data:await work()}}catch{console.error(`[pulse-view] ${name} read failed`);return{status:'error',data:empty}}}
export async function loadOwnedPulse({clientId,profile,withSignals=false}:{clientId:string;profile:{account_id:string};/** Monitor's competitor and alert panels. */withSignals?:boolean}):Promise<OwnedPulse|null>{
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clientId))return null
 const sql=db();const accountId=profile.account_id
 const clients=await sql`select c.id,c.brand_name,
   coalesce((select e.display_name from client_entities e where e.client_id=c.id and e.account_id=c.account_id),c.brand_name) as identity_name,
   coalesce((select e.aliases from client_entities e where e.client_id=c.id and e.account_id=c.account_id),'[]'::jsonb) as identity_aliases
  from clients c where c.id = ${clientId} and c.account_id = ${accountId} limit 1`
 if(!clients[0])return null
 const identity=clients[0] as {id:string;brand_name:string;identity_name?:unknown;identity_aliases?:unknown}
 const brandIdentity={name:typeof identity.identity_name==='string'&&identity.identity_name.trim()?identity.identity_name:identity.brand_name,
   aliases:Array.isArray(identity.identity_aliases)?identity.identity_aliases.filter((alias):alias is string=>typeof alias==='string'):[]}
 const [observations,missed,prompts]=await Promise.all([
  read('observations',async()=>attachManifestCoverage(sql,accountId,[clientId],await sql`
   with recent_weeks as (
    select s.scan_week from pulse_weekly_summary s join clients c on c.id=s.client_id where c.id=${clientId} and c.account_id=${accountId}
    union select m.scan_week from pulse_metrics m join clients c on c.id=m.client_id and (m.run_item_id is null or exists(select 1 from pulse_run_items scope_item join pulse_runs scope_run on scope_run.id=scope_item.run_id and scope_run.account_id=scope_item.account_id and scope_run.client_id=scope_item.client_id where scope_item.id=m.run_item_id and scope_item.client_id=m.client_id and scope_run.purpose='canonical')) where c.id=${clientId} and c.account_id=${accountId}
    order by scan_week desc limit 40
   ), keys as (
    select scan_week,null::text as platform from recent_weeks
    union select s.scan_week,s.platform from pulse_weekly_summary s join clients c on c.id=s.client_id join recent_weeks w on w.scan_week=s.scan_week where c.id=${clientId} and c.account_id=${accountId}
    union select m.scan_week,m.platform from pulse_metrics m join clients c on c.id=m.client_id and (m.run_item_id is null or exists(select 1 from pulse_run_items scope_item join pulse_runs scope_run on scope_run.id=scope_item.run_id and scope_run.account_id=scope_item.account_id and scope_run.client_id=scope_item.client_id where scope_item.id=m.run_item_id and scope_item.client_id=m.client_id and scope_run.purpose='canonical')) join recent_weeks w on w.scan_week=m.scan_week where c.id=${clientId} and c.account_id=${accountId}
   ), observations as (
    select m.scan_week,m.platform,count(*)::int as observed_queries,
     count(*) filter(where m.raw_answer ~ '[^[:space:]]')::int as collected_queries,
     -- 111: questions the platform answered with nothing. Observed, but not answers.
     count(*) filter(where m.collection_outcome = 'declined')::int as declined_queries,
     count(*) filter(where to_jsonb(m)->>'classification_status'='classified' and m.brand_mentioned=true and m.raw_answer ~ '[^[:space:]]')::int as observed_brand_mentions,
     count(*) filter(where to_jsonb(m)->>'classification_status'='classified' and m.brand_mentioned is not null and m.raw_answer ~ '[^[:space:]]')::int as successful_queries,
     count(distinct m.platform) filter(where to_jsonb(m)->>'classification_status'='classified' and m.brand_mentioned is not null and m.raw_answer ~ '[^[:space:]]')::int as successful_platform_count
    from pulse_metrics m join clients c on c.id=m.client_id and (m.run_item_id is null or exists(select 1 from pulse_run_items scope_item join pulse_runs scope_run on scope_run.id=scope_item.run_id and scope_run.account_id=scope_item.account_id and scope_run.client_id=scope_item.client_id where scope_item.id=m.run_item_id and scope_item.client_id=m.client_id and scope_run.purpose='canonical')) join recent_weeks w on w.scan_week=m.scan_week
    where c.id=${clientId} and c.account_id=${accountId}
    group by grouping sets ((m.scan_week,m.platform),(m.scan_week))
   )
   select s.*,k.scan_week,k.platform,o.observed_queries,o.collected_queries,o.declined_queries,o.observed_brand_mentions,o.successful_queries,o.successful_platform_count
   from keys k left join pulse_weekly_summary s on s.scan_week=k.scan_week and s.platform is not distinct from k.platform and s.client_id=${clientId}
    and exists(select 1 from clients c where c.id=s.client_id and c.account_id=${accountId})
   left join observations o on o.scan_week=k.scan_week and o.platform is not distinct from k.platform order by k.scan_week,k.platform nulls first
  `),[]),
  read('missed',async()=>await sql`
   select m.platform,m.question,m.prompt_id,m.competitors_mentioned,m.scan_week from pulse_metrics m join clients c on c.id=m.client_id and (m.run_item_id is null or exists(select 1 from pulse_run_items scope_item join pulse_runs scope_run on scope_run.id=scope_item.run_id and scope_run.account_id=scope_item.account_id and scope_run.client_id=scope_item.client_id where scope_item.id=m.run_item_id and scope_item.client_id=m.client_id and scope_run.purpose='canonical'))
   where c.id=${clientId} and c.account_id=${accountId} and m.brand_mentioned=false and m.raw_answer ~ '[^[:space:]]'
     and to_jsonb(m)->>'classification_status'='classified'
     and not exists (select 1 from pulse_mention_conflicts conflict where conflict.id=m.id and conflict.client_id=c.id and conflict.account_id=c.account_id and conflict.matched_name is not null)
   order by m.scan_week desc,m.id desc limit 50
  ` as MissedObservation[],[]),
  read('prompts',async()=>await sql`
   select p.id,p.question,p.category,p.language,p.is_active from prompt_bank p join clients c on c.id=p.client_id
   where c.id=${clientId} and c.account_id=${accountId} and p.purpose='monitor' order by p.id limit ${MAX_PROMPTS}
  ` as OwnedPulse['prompts']['data'],[]),
 ])
 const [competitors, alerts, weekly] = !withSignals ? [] : await Promise.all([
  read<PulseCompetitorComparison>('competitors', async () => {
   if (isFeatureEnabled('pulse_competitor_trust')) {
    const evidence = await readCompetitorEvidence(sql, { accountId, clientId }, 4)
    if (!evidence) throw new Error('Pulse competitor evidence brand unavailable')
    return buildCompetitorComparison(evidence)
   }
   const rows = (await sql`
   with recent as (
    select distinct m.scan_week from pulse_metrics m join clients c on c.id=m.client_id and (m.run_item_id is null or exists(select 1 from pulse_run_items scope_item join pulse_runs scope_run on scope_run.id=scope_item.run_id and scope_run.account_id=scope_item.account_id and scope_run.client_id=scope_item.client_id where scope_item.id=m.run_item_id and scope_item.client_id=m.client_id and scope_run.purpose='canonical'))
    where c.id=${clientId} and c.account_id=${accountId} and m.classification_status='classified'
       and m.raw_answer ~ '[^[:space:]]' and m.brand_mentioned is not null order by m.scan_week desc limit 4
   ), answers as (
    select m.brand_mentioned,m.competitors_mentioned from pulse_metrics m join clients c on c.id=m.client_id and (m.run_item_id is null or exists(select 1 from pulse_run_items scope_item join pulse_runs scope_run on scope_run.id=scope_item.run_id and scope_run.account_id=scope_item.account_id and scope_run.client_id=scope_item.client_id where scope_item.id=m.run_item_id and scope_item.client_id=m.client_id and scope_run.purpose='canonical'))
    join recent r on r.scan_week=m.scan_week
    where c.id=${clientId} and c.account_id=${accountId} and to_jsonb(m)->>'classification_status'='classified'
      and m.raw_answer ~ '[^[:space:]]' and m.brand_mentioned is not null
   ), total as (select count(*)::int as n from answers)
   select null::text as name,count(*) filter(where a.brand_mentioned)::int as mentions,(select n from total) as answers from answers a
   union all
   select min(x.label) as name,count(*)::int as mentions,(select n from total) as answers
    from answers a cross join lateral (
      select lower(trim(normalize(name, NFKC))) as competitor_key, min(trim(name)) as label
      from unnest(a.competitors_mentioned) names(name)
      where trim(normalize(name, NFKC)) <> ''
      group by lower(trim(normalize(name, NFKC)))
    ) x
   group by x.competitor_key
   `).map(row => {
    const name = typeof row.name === 'string' ? row.name : null
    return {
     key: name === null ? null : `competitor:${name}`, name,
     kind: name === null ? 'brand' as const : 'competitor' as const,
     mentions: Number(row.mentions), answers: Number(row.answers),
    }
   })
   return { rows, weeks: [], ambiguous: false }
  }, { rows: [], weeks: [], ambiguous: false }),
  read('alerts',async()=>{
   const [config]=await sql`select ac.enabled_sov, ac.sov_threshold, ac.enabled_wow, ac.wow_threshold from alert_configs ac join clients c on c.id=ac.client_id where c.id=${clientId} and c.account_id=${accountId} limit 1`
   const [last]=await sql`select created_at from notifications where account_id=${accountId} and client_id=${clientId} order by created_at desc limit 1`
   const at=last?.created_at
   const enabledSov = config?.enabled_sov === true
   const enabledWow = config?.enabled_wow === true
   return {
    enabled: enabledSov || enabledWow, lastAt: at instanceof Date ? at.toISOString() : typeof at === 'string' ? at : null,
    enabledSov, sovThreshold: Number(config?.sov_threshold ?? 50), enabledWow, wowThreshold: Number(config?.wow_threshold ?? 10),
   }
  },{enabled:false,lastAt:null,enabledSov:false,sovThreshold:50,enabledWow:false,wowThreshold:10}),
  read('weekly', () => readOwnedWeeklyEvidence(sql, accountId, clientId), []),
 ])
 return{client:{id:clients[0].id as string,brand_name:clients[0].brand_name as string},brandIdentity,observations,missed,prompts,competitors,alerts,weekly}
}
