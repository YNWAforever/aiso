import type { CustomerRow, HealthPoint } from './types'

const signals = ['blocked','exceptions','escalations','overdue','unmeasured','awaiting','dueSoon'] as const
type Signal = typeof signals[number]
export type Step = Signal | 'checkpoint' | 'access' | 'recheck' | 'evidence' | 'owner'
type Advice = {
  step:Step; priority:number; count:number|null; recurring:number; observations:number
  lastCheck:number|null; returned:boolean
}

function evidence(signal:Signal,history:HealthPoint[]) {
  if (signal==='awaiting' || signal==='dueSoon') return {recurring:0,observations:0}
  const recent=history.slice(-4).filter(point=>point.health!=='quiet')
  return {recurring:recent.filter(point=>point[signal]>0).length,observations:recent.length}
}

/** One next action per visible customer. Counts, scope and checkpoint status come from the manager-only read. */
export function recommendRecovery(row:CustomerRow):Advice|null {
  if (!row.revision || (row.state!=='active' && row.state!=='expiring')) return null
  const returned=row.watch==='returned'
  const step=(name:Step,priority:number):Advice=>({
    step:name,priority,count:null,recurring:0,observations:0,lastCheck:null,returned,
  })
  const risks=signals.flatMap((signal,index)=>{
    if (!row[signal]) return []
    const counts=evidence(signal,row.history)
    const priority=index<4 ? 0 : 2
    return [{...step(signal,priority),...counts,count:row[signal],
      lastCheck:row.recovery?.signals[signal][1] ?? null}]
  }).sort((a,b)=>a.priority-b.priority || b.recurring-a.recurring)
  if (risks[0]?.priority===0) return risks[0]
  if (row.watch==='due') return step('checkpoint',1)
  if (row.watch==='expiry' || row.state==='expiring') return step('access',1)
  if (risks.length) return risks[0]
  if (row.recovery && row.recovery.state!=='recovered' && row.health==='clear') return step('recheck',1)
  if (row.watch==='quiet' || row.watch==='gap' || row.watch==='setback' ||
    (row.health==='quiet' && row.recovery)) return step('evidence',2)
  if (row.followup && !row.followup.owner && row.durability.some(p=>p.state==='pending')) return step('owner',3)
  return null
}

export function prioritiseRecovery(rows:CustomerRow[]) {
  return rows.flatMap(row=>{
    const advice=recommendRecovery(row)
    return advice ? [{row,advice}] : []
  }).sort((a,b)=>a.advice.priority-b.advice.priority ||
    Number(b.advice.returned)-Number(a.advice.returned) ||
    b.advice.recurring-a.advice.recurring || a.row.clientId.localeCompare(b.row.clientId))
}
