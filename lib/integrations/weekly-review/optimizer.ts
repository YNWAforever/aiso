import type { Monitor, TrackedWork } from './types'

export type WorkingHours = { start: number; end: number; weekends: boolean; compact?: boolean; earliest?:boolean }
export const bookingLimit = 10
type Task = Pick<TrackedWork,'ownerId'|'id'|'stage'|'scheduledAt'|'attention'|'mine'|'due'>
type Input = Pick<Monitor,'manager'|'canManage'|'scheduleUntil'|'asOf'> & {
  items: Task[]; schedule: Pick<Monitor['schedule'][number],'ownerId'|'start'>[]
  ranking: { id: string }[]
}
export type Suggestion = { id: string; start: string | null; reason: 'unavailable' | 'deadline' | 'full' | 'proposed' }
const slot = 30 * 60000
const day = 86400000

/** A preview only. Earliest deadlines reserve capacity first. Spread work across the owner's least booked days. */
export function planSlots(input: Input, hours: WorkingHours): Suggestion[] {
  if (!input.canManage || !input.scheduleUntil || !Number.isInteger(hours.start) || !Number.isInteger(hours.end)
    || hours.start < 0 || hours.start >= hours.end || hours.end > 24) return []
  const now = Date.parse(input.asOf), expiry = Date.parse(input.scheduleUntil)
  if (!Number.isFinite(now) || !Number.isFinite(expiry) || expiry <= now) return []
  const occupied = new Set<string>()
  const load = new Map<string,number>()
  function reserve(owner: string, ms: number) {
    const key = owner + '/' + Math.floor(ms/day)
    occupied.add(owner + '/' + ms)
    load.set(key,(load.get(key) ?? 0)+1)
  }
  for (const entry of input.schedule) reserve(entry.ownerId,Date.parse(entry.start))
  const ranks = new Map(input.ranking.map((row,i) => [row.id,i]))
  const work = input.items.filter(item => item.stage !== 'done' && (input.manager || item.mine)
    && (!item.scheduledAt || Date.parse(item.scheduledAt) + slot <= now))
    .sort((a,b) => a.due.localeCompare(b.due) || (ranks.get(a.id) ?? Infinity) - (ranks.get(b.id) ?? Infinity)
      || a.id.localeCompare(b.id))
  return work.map(item => {
    if (item.attention === 'unavailable') return { id:item.id, start:null, reason:'unavailable' }
    const limit = Math.min(expiry, Date.parse(item.due + 'T00:00:00Z') + day)
    if (now + slot > limit) return { id:item.id, start:null, reason:'deadline' }
    let best = 0, least = Infinity
    for (let d = Math.floor(now/day); d*day < limit; d++) {
      const weekday = new Date(d*day).getUTCDay()
      if (!hours.weekends && (weekday === 0 || weekday === 6)) continue
      const count = load.get(item.ownerId + '/' + d) ?? 0
      if (!hours.compact && count >= least) continue
      const stop = Math.min(limit, d*day + hours.end*3600000)
      for (let time = d*day + hours.start*3600000; time + slot <= stop; time += slot) {
        if (time <= now || occupied.has(item.ownerId + '/' + time)) continue
        if (hours.compact) {
          // Filling a gap joins two blocks. Extending a block comes before opening a new one.
          const neighbour = (at: number) => Math.floor(at/day) === d && occupied.has(item.ownerId + '/' + at)
          const adjacency = Number(neighbour(time-slot)) + Number(neighbour(time+slot))
          const cost = adjacency ? -adjacency : count ? 0 : 1
          if (cost < least) { best = time; least = cost }
        } else {
          best = time
          least = count
          break
        }
      }
      if ((hours.earliest && best) || least === (hours.compact ? -2 : 0)) break
    }
    if (!best) return { id:item.id, start:null, reason:'full' }
    reserve(item.ownerId,best)
    return { id:item.id, start:new Date(best).toISOString().slice(0,16)+'Z', reason:'proposed' }
  })
}

/** A booking preview is scoped to the displayed queue. No server identifiers are inferred from labels. */
export function previewBookings(data: Monitor, hours: WorkingHours) {
  const suggestions = planSlots(data,hours)
  const tasks = new Map(data.items.map(item => [item.id,item]))
  const owners = new Set<string>()
  const slots = suggestions.flatMap(({id,start}) => {
    const item = tasks.get(id)
    if (!item || !start) return []
    owners.add(item.ownerId + '/' + start)
    return [{ workId:id, version:item.version, expectedRevision:item.revision, start }]
  })
  let blocks = 0
  for (const slot of slots) {
    const previous = new Date(Date.parse(slot.start)-1800000).toISOString().slice(0,16)+'Z'
    if (previous.slice(0,10) !== slot.start.slice(0,10) ||
      !owners.has(tasks.get(slot.workId)!.ownerId + '/' + previous)) blocks++
  }
  return { suggestions, slots, blocks }
}
export type Booking = ReturnType<typeof previewBookings>['slots'][number]

/** Compare the same visible work, leaving owners and confirmed reservations intact. */
export function compareSchedules(data:Monitor,hours:WorkingHours) {
  const deadlines=new Map(data.items.map(item=>[item.id,Date.parse(item.due+'T00:00:00Z')+day]))
  const expiry=Date.parse(data.scheduleUntil ?? '')
  return (['spread','compact','earliest'] as const).map(strategy=>{
    const plan=previewBookings(data,{...hours,compact:strategy==='compact',earliest:strategy==='earliest'})
    const buffers=plan.slots.map(s=>Math.floor((Math.min(expiry,deadlines.get(s.workId)!)-Date.parse(s.start)-slot)/60000))
    return {strategy,placed:buffers.length,blocks:plan.blocks,tight:buffers.filter(n=>n<60).length,
      minimum:buffers.length ? Math.min(...buffers) : null}
  }).sort((a,b)=>b.placed-a.placed || a.tight-b.tight || (b.minimum ?? 0)-(a.minimum ?? 0) || a.blocks-b.blocks)
}

export type Transfer = Booking & {
  previousOwner:string; ownerId:string; due:string; sourceOpen:number|null; targetOpen:number
  sourceVersion:number|null; targetVersion:number; reason:'unavailable'|'capacity'|'window'|'balance'
}
export const transferLimit = 5

/** Prefer unplaceable work, then deadline and priority. A recipient cannot also donate in this plan. */
export function proposeAllocation(data:Monitor,hours:WorkingHours,preview=previewBookings(data,hours),limit=transferLimit,
  mode:'group'|'alternatives'='group') {
  const choices:Transfer[]=[]
  if (!data.manager || !data.active || !data.canManage) return choices
  const members=new Map(data.assignees.map(member=>[member.id,member]))
  const tasks=new Map(data.items.map(item=>[item.id,item]))
  const change=new Map<string,number>()
  const delta=(id:string)=>change.get(id) ?? 0
  const schedule=[...data.schedule,...preview.slots.map(s=>({ ownerId:tasks.get(s.workId)!.ownerId,start:s.start }))]
  // Address items with no feasible slot first, retaining the planner's deadline order within each group.
  const ordered=[...preview.suggestions].sort((a,b)=>Number(!!a.start)-Number(!!b.start))
  for (const row of ordered) {
    const item=tasks.get(row.id)!
    if (item.stage!=='todo' || item.overdue || row.reason==='deadline' || delta(item.ownerId)>0) continue
    const source=members.get(item.ownerId)
    const load=(source?.open ?? 0)+delta(item.ownerId)
    const blocked=!source || row.reason==='unavailable'
    const over=source && source.limit!==null && load>source.limit
    const destinations=data.assignees.filter(m=>m.id!==item.ownerId && delta(m.id)>=0 &&
      (m.limit===null || m.open+delta(m.id)<m.limit))
      .sort((a,b)=>(a.open+delta(a.id))-(b.open+delta(b.id)) || a.overdue-b.overdue ||
        a.dueSoon-b.dueSoon || a.id.localeCompare(b.id))
    const feasible:Transfer[]=[]
    for (const target of destinations) {
      if (!blocked && !over && row.start && load-target.open-delta(target.id)<2) break
      const [proposal]=planSlots({...data,schedule,items:[{...item,ownerId:target.id,attention:null}]},hours)
      if (!proposal?.start) continue
      feasible.push({ workId:item.id, version:item.version,expectedRevision:item.revision, due:item.due,
        previousOwner:item.ownerId,ownerId:target.id,start:proposal.start,
        sourceOpen:source?.open ?? null,sourceVersion:source?.capacityVersion ?? null,
        targetOpen:target.open,targetVersion:target.capacityVersion,
        reason:blocked?'unavailable':over?'capacity':!row.start?'window':'balance' })
      if (!hours.earliest && (mode==='group' || feasible.length>=limit)) break
    }
    if (!feasible.length) continue
    // Stable ties retain load, overdue work and capacity ordering.
    if (hours.earliest) feasible.sort((a,b)=>a.start.localeCompare(b.start))
    if (mode==='alternatives') return feasible.slice(0,limit)
    const best=feasible[0]
    choices.push(best)
    schedule.push({ownerId:best.ownerId,start:best.start})
    change.set(item.ownerId,delta(item.ownerId)-1)
    change.set(best.ownerId,delta(best.ownerId)+1)
    if (choices.length>=limit) break
  }
  return choices
}
export function proposeTransfer(data:Monitor,hours:WorkingHours,preview=previewBookings(data,hours)) {
  return proposeAllocation(data,hours,preview,1)[0] ?? null
}

/** Compare feasible destinations for the same first review. Never reserve the alternatives together. */
export function transferOptions(data:Monitor,hours:WorkingHours,preview=previewBookings(data,hours)) {
  return proposeAllocation(data,hours,preview,3,'alternatives')
}

export function transferAdvice(data:Monitor,choice:Transfer) {
  const target=data.assignees.find(m=>m.id===choice.ownerId)
  const results=data.allocationResults?.owners.find(owner=>owner.id===choice.ownerId)
  const end=Math.min(Date.parse(choice.due+'T00:00:00Z')+day,Date.parse(data.scheduleUntil!))
  const spareMinutes=Math.max(0,Math.floor((end-Date.parse(choice.start)-slot)/60000))
  const remaining=target?.limit==null ? null : Math.max(0,target.limit-choice.targetOpen-1)
  const completed=results ? results.onTime+results.late : 0
  const warning=spareMinutes<60 ? 'deadline' : remaining===0 ? 'full' :
    target?.overdue ? 'overdue' : 'available'
  return {spareMinutes,remaining,completed,onTime:results?.onTime ?? 0,warning}
}

/** Compare complete transfer plans. A track record only breaks a tie on current feasibility and time pressure. */
export function adviseTransfers(data:Monitor,hours:WorkingHours) {
  if (!data.manager || !data.active || !data.canManage) return null
  const current=hours.earliest?'earliest':hours.compact?'compact':'spread'
  const plans=(['spread','compact','earliest'] as const).map(strategy=>{
    const moves=proposeAllocation(data,{...hours,compact:strategy==='compact',earliest:strategy==='earliest'})
    const past=data.allocationResults?.strategies.find(r=>r.strategy===strategy)
    const resolved=past ? past.onTime+past.late+past.overdue+past.reassigned : 0
    const buffers=moves.map(m=>transferAdvice(data,m).spareMinutes)
    return {strategy,total:moves.length,urgent:moves.filter(m=>m.reason!=='balance').length,
      tight:buffers.filter(n=>n<60).length,minimum:buffers.length?Math.min(...buffers):0,
      onTime:past?.onTime ?? 0,resolved}
  }).filter(p=>p.total>0)
  if (!plans.length) return null
  const compare=(a:typeof plans[number],b:typeof a)=>b.urgent-a.urgent || b.total-a.total || a.tight-b.tight || b.minimum-a.minimum
  plans.sort(compare)
  const tied=plans.filter(p=>compare(plans[0],p)===0)
  const history=tied.length>1 && tied.every(p=>p.resolved>=5)
  tied.sort((a,b)=>(history?b.onTime/b.resolved-a.onTime/a.resolved:0) ||
    Number(b.strategy===current)-Number(a.strategy===current))
  const best=tied[0]
  const basis=tied.length===1?'capacity':history && best.onTime/best.resolved>tied[1].onTime/tied[1].resolved?'history':'even'
  return {best,basis,plans}
}
