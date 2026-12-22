import 'server-only'
import { db } from '@/lib/db'
import { funnelAggregateBucket } from './funnel-aggregate'

export type FunnelAggregateRow = { day: string; name: string; locale: string; variant: string; hits: number }

/**
 * Increments one closed-vocabulary daily bucket. Callers treat this as
 * best-effort telemetry: a failure must never fail a beacon request.
 */
export async function recordFunnelAggregate(redacted: Record<string, string>, now: Date = new Date()): Promise<void> {
  const bucket = funnelAggregateBucket(redacted, now)
  if (!bucket) return
  await db()`
    insert into public.funnel_daily_aggregates (day, name, locale, variant, hits)
    values (${bucket.day}::date, ${bucket.name}, ${bucket.locale}, ${bucket.variant}, 1)
    on conflict (day, name, locale, variant)
    do update set hits = funnel_daily_aggregates.hits + 1`
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

function isUtcDay(value: string): boolean {
  if (!DAY.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** Reads the aggregate rows for an inclusive UTC-day range, newest keys last. */
export async function readFunnelDailyAggregates(input: { from: string; to: string }): Promise<FunnelAggregateRow[]> {
  if (!isUtcDay(input.from) || !isUtcDay(input.to) || input.from > input.to) throw new TypeError('Invalid funnel aggregate range')
  const rows = await db()`
    select day::text as day, name, locale, variant, hits
    from public.funnel_daily_aggregates
    where day >= ${input.from}::date and day <= ${input.to}::date
    order by day, name, locale, variant`
  return rows.map(row => ({
    day: String(row.day), name: String(row.name), locale: String(row.locale),
    variant: String(row.variant), hits: Number(row.hits),
  }))
}
