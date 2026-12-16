import { projectObservedSummary, type PulseDisplayState, type PulseCoverageView } from '@/lib/pulse/observed-summary'
import type { PulseCompetitorComparison } from '@/lib/pulse/competitor-evidence'
import { aioCutoverWeek } from '@/lib/pulse/cutover'
import { alertVerdict, type AlertWeek, type AlertVerdict } from '@/lib/pulse/weekly-visibility'
import { isoDate } from '@/lib/iso-date'
import type { OwnedPulse } from '@/lib/workspace/load-owned-pulse'
import type { ClientOverview } from '@/lib/types'
export type {PulseDisplayState,PulseCoverageView} from '@/lib/pulse/observed-summary'
export type PulsePoint={week:string;sov:number|null;state?:PulseDisplayState;collected?:number;classified?:number;/** Questions the platform answered with nothing. */declined?:number;cohort?:string;/** The week the platform set changed: not comparable to the week before. */cutover?:boolean}
export type CanonicalCoverage = { id: string; week: string; succeeded: number; classified: number; pending: number; failed: number; blocked: number }
export type PulseView={
 client:OwnedPulse['client']
 observations:{state:PulseDisplayState|'ready';coverage?:PulseCoverageView|null;canonical?:CanonicalCoverage;latestKpi:ClientOverview['pulseKpi'];latestWeek:string|null;/** Week the platform set changed, when there is one. */cutoverWeek?:string|null;series:{platform:string|null;points:PulsePoint[]}[]}
 missed:{state:'ready'|'empty'|'error';data:OwnedPulse['missed']['data']}
 prompts:{state:'ready'|'empty'|'error';data:OwnedPulse['prompts']['data']}
 /** Monitor's extra panels; absent when the loader was not asked for them. */
 competitors?:{state:'ready'|'error';data:PulseCompetitorComparison}
 alerts?:{state:'ready'|'error';data:NonNullable<OwnedPulse['alerts']>['data']}
 weekly?:{latest:AlertWeek|null;previous:AlertWeek|null;verdict:AlertVerdict;cutoverWeek:string|null}
}
export function buildPulseView(owned:OwnedPulse):PulseView{
 const rows=owned.observations.data.map((row):Record<string,unknown>&{scan_week:string}=>({...row,scan_week:isoDate(row.scan_week as string|Date|null,'')})).filter(row=>/^\d{4}-\d{2}-\d{2}$/.test(row.scan_week)&&Number.isFinite(Date.parse(row.scan_week)))
 const dates=[...new Set(rows.map(row=>row.scan_week))].sort();const latest=dates.at(-1)??null
 const weeks=new Set(dates)
 // Include absent weekly observations explicitly; cap the displayed window to forty weeks.
 if(latest){const end=Date.parse(latest);const start=Math.max(Date.parse(dates[0]),end-39*7*86400000);for(let day=end;day>=start;day-=7*86400000)weeks.add(new Date(day).toISOString().slice(0,10));for(const week of weeks)if(Date.parse(week)<start)weeks.delete(week)}
 const ordered=[...weeks].sort().slice(-40)
 const platforms:(string|null)[]=[null,...new Set(rows.map(row=>row.platform).filter((p):p is string=>typeof p==='string'))]
 const cutoverWeek=aioCutoverWeek(rows)
 const series=platforms.map(platform=>({platform,points:ordered.map(week=>{const row=rows.find(row=>row.scan_week===week&&row.platform===platform);const projection=row?projectObservedSummary([{...row,platform:null}]):null;return{week,sov:projection?.kpi?.sovScore??null,state:projection?.state,...(typeof row?.manifest_signature === 'string' && !row.mixed_legacy ? {cohort:row.manifest_signature} : {}),...(cutoverWeek && week===cutoverWeek ? {cutover:true} : {}),...(projection?.coverage ? {collected:projection.coverage.collected,classified:projection.coverage.classified,declined:projection.coverage.declined} : {})}})}))
 const projection=projectObservedSummary(rows);const state=owned.observations.status==='error'?'error':projection.state??'empty'
 const latestRow = rows.find(row => row.scan_week === latest && row.platform === null)
 const canonical = latestRow && typeof latestRow.run_id === 'string' && latest ? {
  id: latestRow.run_id, week: latest, succeeded: Number(latestRow.succeeded_items), classified: Number(latestRow.classified_items),
  pending: Number(latestRow.pending_items), failed: Number(latestRow.failed_items), blocked: Number(latestRow.blocked_items),
 } : undefined
 const [latestEvidence = null, previous = null] = owned.weekly?.data ?? []
 const weeklyCutover = latestEvidence?.aioFirstWeek ?? previous?.aioFirstWeek ?? null
 // A failed read must not be rendered as "no record": the panel would tell an owner
 // nothing exists when the evidence could not be read at all.
 const weekly = owned.weekly?.status === 'ok' && {
  latest: latestEvidence, previous, cutoverWeek: weeklyCutover,
  verdict: alertVerdict({latest: latestEvidence, previous, cutoverWeek: weeklyCutover}),
 }
 return{client:owned.client,...(weekly ? {weekly} : {}),observations:{state,coverage:state==='error'?null:projection.coverage,latestKpi:state==='error'?null:projection.kpi,latestWeek:latest,...(cutoverWeek?{cutoverWeek}:{}),...(canonical && state !== 'error' ? {canonical} : {}),series:state==='error'?[]:series},
 missed:{state:owned.missed.status==='error'?'error':owned.missed.data.length?'ready':'empty',data:owned.missed.data.map(row=>({platform:row.platform,question:row.question,...(row.prompt_id ? {prompt_id:row.prompt_id} : {}),competitors_mentioned:Array.isArray(row.competitors_mentioned)?row.competitors_mentioned:[],scan_week:isoDate(row.scan_week,'')}))},
 ...(owned.competitors?{competitors:{state:owned.competitors.status==='error'?'error' as const:'ready' as const,data:owned.competitors.data}}:{}),
 ...(owned.alerts?{alerts:{state:owned.alerts.status==='error'?'error' as const:'ready' as const,data:owned.alerts.data}}:{}),
 prompts:{state:owned.prompts.status==='error'?'error':owned.prompts.data.length?'ready':'empty',data:owned.prompts.data.map(row=>({id:row.id,question:row.question,category:row.category,language:row.language,is_active:row.is_active}))}}
}
