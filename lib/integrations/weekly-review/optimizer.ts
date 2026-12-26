import type { Monitor, TrackedWork } from './types'

export type WorkingHours = { start: number; end: number; weekends: boolean }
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
      if (count >= least) continue
      const stop = Math.min(limit, d*day + hours.end*3600000)
      for (let time = d*day + hours.start*3600000; time + slot <= stop; time += slot) {
        if (time <= now || occupied.has(item.ownerId + '/' + time)) continue
        best = time
        least = count
        break
      }
      if (least === 0) break
    }
    if (!best) return { id:item.id, start:null, reason:'full' }
    reserve(item.ownerId,best)
    return { id:item.id, start:new Date(best).toISOString().slice(0,16)+'Z', reason:'proposed' }
  })
}
