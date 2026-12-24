import {
  LIFECYCLE_CADENCE,
  LIFECYCLE_TOUCHPOINTS,
  type LifecycleTouchpoint,
// @ts-expect-error -- plain-node consumers import this module directly
} from './contract.ts'
import {
  emptyLifecycleProofCounts,
  type LifecycleProofLoadedFacts,
// @ts-expect-error -- plain-node consumers import this module directly
} from './proof.ts'

export type LifecycleProofSql = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => Promise<Array<Record<string, unknown>>>

export type LifecycleProofLoadInput = {
  since: string
  until: string
  nowMs: number
  accountIds?: readonly string[] | null
}

function count(value: unknown, label: string): number {
  const parsed = typeof value === 'number' ? value : Number(String(value ?? 'NaN'))
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(`INVALID_LIFECYCLE_PROOF_ROW:${label}`)
  return parsed
}

function median(value: unknown, label: string): number | null {
  if (value === null || value === undefined) return null
  const parsed = typeof value === 'number' ? value : Number(String(value))
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`INVALID_LIFECYCLE_PROOF_ROW:${label}`)
  return parsed
}

function touchpoint(value: unknown): LifecycleTouchpoint {
  if (typeof value !== 'string' || !(LIFECYCLE_TOUCHPOINTS as readonly string[]).includes(value)) {
    throw new Error('INVALID_LIFECYCLE_PROOF_ROW:touchpoint')
  }
  return value as LifecycleTouchpoint
}

function emptyFacts(): LifecycleProofLoadedFacts {
  const facts = {} as LifecycleProofLoadedFacts
  for (const point of LIFECYCLE_TOUCHPOINTS) facts[point] = emptyLifecycleProofCounts()
  return facts
}

/**
 * Load per-touchpoint aggregates from the in-app reminder ledger.
 *
 * SELECT-only: three statements read `lifecycle_reminders`,
 * `lifecycle_preferences` and `profiles`. No row-level data, reminder text,
 * brand name, email or identity is returned — only aggregate counts and
 * medians scoped to the caller's UTC window (and optional account list).
 */
export async function loadLifecycleProofFacts(
  sql: LifecycleProofSql,
  input: LifecycleProofLoadInput,
): Promise<LifecycleProofLoadedFacts> {
  const sinceMs = Date.parse(input.since)
  const untilMs = Date.parse(input.until)
  if (!Number.isFinite(sinceMs) || !Number.isFinite(untilMs) || !Number.isFinite(input.nowMs)
    || sinceMs >= untilMs) {
    throw new Error('INVALID_LIFECYCLE_PROOF_WINDOW')
  }
  const since = new Date(sinceMs).toISOString()
  const until = new Date(untilMs).toISOString()
  const nowIso = new Date(input.nowMs).toISOString()
  const accountIds = [...new Set((input.accountIds ?? []).map(id => String(id).toLowerCase()))].sort()
  const facts = emptyFacts()
  const seen = new Set<LifecycleTouchpoint>()

  const countRows = await sql`
    with windowed as (
      select r.touchpoint, r.state, r.reserved_at, r.expires_at, r.delivered_at, r.settled_at
      from public.lifecycle_reminders r
      where r.channel = 'in_app'
        and r.reserved_at >= ${since}::timestamptz
        and r.reserved_at < ${until}::timestamptz
        and (cardinality(${accountIds}::uuid[]) = 0 or r.account_id = any(${accountIds}::uuid[]))
    )
    select
      touchpoint,
      count(*)::int as reserved,
      count(*) filter (where delivered_at is not null)::int as delivered,
      count(*) filter (where state = 'actioned')::int as actioned,
      count(*) filter (where state = 'dismissed')::int as dismissed,
      count(*) filter (where state = 'cancelled')::int as cancelled,
      count(*) filter (where state = 'expired')::int as expired,
      count(*) filter (where state in ('reserved', 'delivered'))::int as active,
      count(*) filter (where state = 'reserved' and expires_at <= ${nowIso}::timestamptz)::int as stale_reserved,
      (percentile_cont(0.5) within group (
        order by extract(epoch from (delivered_at - reserved_at))::double precision
      ) filter (where delivered_at is not null))::double precision as median_seconds_to_delivery,
      (percentile_cont(0.5) within group (
        order by extract(epoch from (settled_at - delivered_at))::double precision
      ) filter (
        where state in ('actioned', 'dismissed') and delivered_at is not null and settled_at is not null
      ))::double precision as median_seconds_to_settle
    from windowed
    group by touchpoint
  ` as Array<Record<string, unknown>>
  for (const row of countRows) {
    const point = touchpoint(row.touchpoint)
    if (seen.has(point)) throw new Error('INVALID_LIFECYCLE_PROOF_ROW:duplicate')
    seen.add(point)
    facts[point] = {
      ...facts[point],
      reserved: count(row.reserved, 'reserved'),
      delivered: count(row.delivered, 'delivered'),
      actioned: count(row.actioned, 'actioned'),
      dismissed: count(row.dismissed, 'dismissed'),
      cancelled: count(row.cancelled, 'cancelled'),
      expired: count(row.expired, 'expired'),
      active: count(row.active, 'active'),
      staleReserved: count(row.stale_reserved, 'stale_reserved'),
      medianSecondsToDelivery: median(row.median_seconds_to_delivery, 'median_seconds_to_delivery'),
      medianSecondsToSettle: median(row.median_seconds_to_settle, 'median_seconds_to_settle'),
    }
  }

  const reachedRows = await sql`
    with reached as (
      select distinct r.touchpoint, r.account_id, r.recipient_profile_id
      from public.lifecycle_reminders r
      where r.channel = 'in_app'
        and r.delivered_at is not null
        and r.reserved_at >= ${since}::timestamptz
        and r.reserved_at < ${until}::timestamptz
        and (cardinality(${accountIds}::uuid[]) = 0 or r.account_id = any(${accountIds}::uuid[]))
    )
    select
      reached.touchpoint,
      count(*)::int as reached_recipients,
      count(*) filter (
        where p.id is null
          or p.deactivated_at is not null
          or lp.profile_id is null
          or lp.in_app_enabled is not true
          or lp.suppressed is true
          or lp.locale is null
          or lp.locale not in ('en', 'zh-HK')
          or (case reached.touchpoint
                when 'weekly_next_move' then lp.weekly_next_move
                when 'monthly_close' then lp.monthly_close
                when 'approval_nudge' then lp.approval_nudge
                when 'delivery_nudge' then lp.delivery_nudge
                else false
              end) is not true
      )::int as currently_disabled_recipients
    from reached
    left join public.profiles p
      on p.id = reached.recipient_profile_id and p.account_id = reached.account_id
    left join public.lifecycle_preferences lp
      on lp.profile_id = reached.recipient_profile_id and lp.account_id = reached.account_id
    group by reached.touchpoint
  ` as Array<Record<string, unknown>>
  for (const row of reachedRows) {
    const point = touchpoint(row.touchpoint)
    facts[point] = {
      ...facts[point],
      reachedRecipients: count(row.reached_recipients, 'reached_recipients'),
      currentlyDisabledRecipients: count(row.currently_disabled_recipients, 'currently_disabled_recipients'),
    }
  }

  const cadenceRows = await sql`
    with limits(touchpoint, max_period) as (
      values
        ('weekly_next_move', ${LIFECYCLE_CADENCE.weekly_next_move.maxPerPeriod}::int),
        ('monthly_close', ${LIFECYCLE_CADENCE.monthly_close.maxPerPeriod}::int),
        ('approval_nudge', ${LIFECYCLE_CADENCE.approval_nudge.maxPerPeriod}::int),
        ('delivery_nudge', ${LIFECYCLE_CADENCE.delivery_nudge.maxPerPeriod}::int)
    ), window_scopes as (
      select distinct r.touchpoint, r.account_id, r.scope_key
      from public.lifecycle_reminders r
      where r.channel = 'in_app'
        and r.reserved_at >= ${since}::timestamptz
        and r.reserved_at < ${until}::timestamptz
        and (cardinality(${accountIds}::uuid[]) = 0 or r.account_id = any(${accountIds}::uuid[]))
    ), scope_counts as (
      select s.touchpoint, s.account_id, s.scope_key, count(*)::int as reservations
      from window_scopes s
      join public.lifecycle_reminders r
        on r.account_id = s.account_id
       and r.scope_key = s.scope_key
       and r.touchpoint = s.touchpoint
      where r.channel = 'in_app'
      group by s.touchpoint, s.account_id, s.scope_key
    )
    select sc.touchpoint,
      count(*) filter (where sc.reservations > l.max_period)::int as cadence_violations
    from scope_counts sc
    join limits l on l.touchpoint = sc.touchpoint
    group by sc.touchpoint
  ` as Array<Record<string, unknown>>
  for (const row of cadenceRows) {
    const point = touchpoint(row.touchpoint)
    facts[point] = {
      ...facts[point],
      cadenceViolations: count(row.cadence_violations, 'cadence_violations'),
    }
  }

  return facts
}
