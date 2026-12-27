import {parseStrictJson} from '@/lib/security/strict-json'
import {matches,record} from '@/lib/integrations/weekly-review/contract'
import {exact,locales,stamp,type Inspections,type reviewSummary} from './records'
import {sourceBuild,scenarios,type Locale} from './scenarios'

export const planLimit=16*1024
export const owners=['unassigned','qa','engineering','product','operations','language'] as const
export type Assignment={language:Locale;id:string;owner:typeof owners[number];due:string;openedAt:string}
type Reason='failed'|'blocked'|'regression'|'new'|'recheck'
export type Task=Assignment & {reason:Reason}
type Summary=ReturnType<typeof reviewSummary>
const header={format:'weekly-uat-followup.v1',build:sourceBuild,mode:'offline',pilot:'hold',
  humanSignoff:'pending',jointDecision:'pending',liveApproval:false,providersEnabled:false} as const

export function targetStatus(due:string,now:number){
  const today=new Date(now).toISOString().slice(0,10)
  return !due?'missing':due<today?'overdue':due===today?'today':'upcoming'
}

// Only role and scheduling data may cross sessions. Recompute findings from original exports.
export function followUps(current:Inspections,summary:Summary,assignments:Assignment[]):Task[]{
  if(summary.next==='collect'||summary.next==='compare') return []
  const tasks:Task[]=[]
  for(const language of locales){
    const inspection=current[language]
    if(inspection?.status!=='valid') return []
    const delta=summary.retests[language]
    const prior=delta?.status==='compared'?delta:null
    for(const {id} of scenarios){
      const {state,updated}=inspection.observations[id]
      const assignment=assignments.find(row=>row.language===language && row.id===id)
      const failed=state==='fail'||state==='blocked'
      const resolved=state==='pass' && prior?.passed.includes(id) && assignment && updated>assignment.openedAt
      if(!failed && !prior?.unconfirmed.includes(id) && (!assignment||resolved)) continue
      const reason=!failed?'recheck':prior?.regressed.includes(id)?'regression':prior?.newIssues.includes(id)?'new':
        state==='blocked'?'blocked':'failed'
      tasks.push({language,id,reason,owner:assignment?.owner??'unassigned',due:assignment?.due??'',
        openedAt:assignment?.openedAt??''})
    }
  }
  return tasks
}

// Start follow-up on the first edit or download. Rendering or re-exporting must not restart it.
export function buildPlan(rows:Task[],now=Date.now()){
  const preparedAt=new Date(now).toISOString()
  const items:Assignment[]=rows.map(({language,id,owner,due,openedAt})=>({language,id,owner,due,openedAt:openedAt||preparedAt}))
  return {...header,preparedAt,items}
}

export function parsePlan(text:string|null,now:number):ReturnType<typeof buildPlan>|null{
  if(!text || new TextEncoder().encode(text).length>planLimit) return null
  try{
    const data=parseStrictJson(text)
    if(!record(data)) return null
    const {items,preparedAt,...meta}=data
    if(!matches(header,meta) || typeof preparedAt!=='string' || !stamp(preparedAt) || Date.parse(preparedAt)>now ||
      !Array.isArray(items) || !items.length || items.length>locales.length*scenarios.length) return null
    const seen=new Set<string>()
    for(const row of items){
      if(!exact(row,['language','id','owner','due','openedAt']) || !locales.includes(row.language) ||
        !scenarios.some(s=>s.id===row.id) || !owners.includes(row.owner) ||
        !stamp(row.openedAt) || row.openedAt>preparedAt || typeof row.due!=='string' ||
        (row.due!=='' && (!/^\d{4}-\d\d-\d\d$/.test(row.due) || !stamp(row.due+'T00:00:00.000Z')))) return null
      const key=row.language+row.id
      if(seen.has(key)) return null
      seen.add(key)
    }
    return {...header,preparedAt,items}
  }catch{return null}
}

export async function readPlan(file:File){
  if(file.size>planLimit) return null
  try{return parsePlan(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer()),Date.now())}
  catch{return null}
}
