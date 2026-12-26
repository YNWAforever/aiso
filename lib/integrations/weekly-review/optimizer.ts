import type { Monitor, TrackedWork } from './types'

export type WorkingHours = { start: number; end: number; weekends: boolean; compact?: boolean }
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
      if (least === (hours.compact ? -2 : 0)) break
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
