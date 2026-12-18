import 'server-only'
import { db } from '@/lib/db'
import {
  decodeActivationCohorts,
  type ActivationCohort,
} from '@/lib/admin/activation-cohorts-model'
import { currentScanWeek } from '@/lib/pulse/schedule'

const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i

function shiftUtcDays(isoDate: string, days: number): Date {
  const date = new Date(`${isoDate}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return null }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function asJsonArray(value: unknown): unknown[] | null {
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return null }
  }
  return Array.isArray(value) ? value : null
}

function asCount(value: unknown): number | null {
  const count = typeof value === 'bigint' ? Number(value)
    : typeof value === 'string' || typeof value === 'number' ? Number(value)
    : Number.NaN
  return Number.isSafeInteger(count) && count >= 0 ? count : null
}

function asFlag(value: unknown): boolean {
  return value === true || value === 't' || value === 'true'
}

function asMedian(value: unknown): number | null {
  if (value == null) return null
  const hours = typeof value === 'bigint' ? Number(value)
    : typeof value === 'string' || typeof value === 'number' ? Number(value)
    : Number.NaN
  if (!Number.isFinite(hours)) return null
  const rounded = Math.round(hours * 10) / 10
  if (rounded >= 168) return 167.9
  if (rounded < 0) return 0
  return rounded
}

function failRead(): never {
  throw new Error('DIRECTORY_UNAVAILABLE')
}

function projectRow(value: unknown): ActivationCohort | null {
  const row = asRecord(value)
  if (!row || typeof row.week !== 'string') return null
  const brands = asCount(row.brands)
  const usefulWithin7d = asCount(row.usefulWithin7d)
  const noStart = asCount(row.noStart)
  const matureRuns = asCount(row.matureRuns)
  const maturingRuns = asCount(row.maturingRuns)
  const completed = asCount(row.completed)
  const allAbsent = asCount(row.allAbsent)
  const pending = asCount(row.pending)
  const partial = asCount(row.partial)
  const failed = asCount(row.failed)
  const blocked = asCount(row.blocked)
  const unknown = asCount(row.unknown)
  if (
    brands === null || usefulWithin7d === null || noStart === null
    || matureRuns === null || maturingRuns === null || completed === null
    || allAbsent === null || pending === null || partial === null
    || failed === null || blocked === null || unknown === null
  ) return null
  return {
    week: row.week,
    brands,
    usefulWithin7d,
    medianHours: asMedian(row.medianHours),
    noStart,
    matureRuns,
    maturingRuns,
    completed,
    allAbsent,
    pending,
    partial,
    failed,
    blocked,
    unknown,
  }
}

export async function readActivationCohorts(
  accountId: string,
  observedAt: Date,
): Promise<ActivationCohort[] | null> {
  if (!UUID.test(accountId) || !(observedAt instanceof Date) || !Number.isFinite(observedAt.getTime())) {
    throw new TypeError('Invalid activation cohort read')
  }
  const id = accountId.toLowerCase()
  const currentWeek = currentScanWeek(observedAt)
  const rangeStart = shiftUtcDays(currentWeek, -63).toISOString()
  const rangeEnd = shiftUtcDays(currentWeek, -7).toISOString()
  const observed = observedAt.toISOString()
  const sql = db()
  const rows = await sql`
    with params as (
      select
        ${id}::uuid as account_id,
        ${rangeStart}::timestamptz as range_start,
        ${rangeEnd}::timestamptz as range_end,
        ${observed}::timestamptz as observed_at
    ),
    account as (
      select a.id from accounts a join params p on a.id = p.account_id
    ),
    eligible as (
      select
        c.id, c.account_id, c.created_at,
        date_trunc('week', c.created_at at time zone 'UTC')::date as week
      from clients c
      join account a on a.id = c.account_id
      cross join params p
      where c.created_at >= p.range_start
        and c.created_at < p.range_end
    ),
    first_useful as (
      select e.id as client_id, min(u.recorded_at) as first_useful_at
      from eligible e
      cross join params p
      join pulse_usable_answers u
        on u.account_id = e.account_id and u.client_id = e.id
       and u.recorded_at >= e.created_at
       and u.recorded_at < e.created_at + interval '168 hours'
       and u.recorded_at <= p.observed_at
      group by e.id
    ),
    canonical_runs as (
      select
        r.id, r.client_id, r.account_id, r.created_at,
        case when jsonb_typeof(r.manifest->'items') = 'array'
          then jsonb_array_length(r.manifest->'items') end as manifest_expected,
        case when jsonb_typeof(r.manifest->'items') = 'array'
          then jsonb_array_length(r.manifest->'items') = 0
          else false end as empty_valid
      from pulse_runs r
      join eligible e on e.id = r.client_id and e.account_id = r.account_id
      cross join params p
      where r.purpose = 'canonical'
        and r.created_at <= p.observed_at
    ),
    candidates as (
      select distinct on (client_id)
        id, client_id, account_id, created_at, manifest_expected
      from canonical_runs
      where not empty_valid
      order by client_id, created_at, id
    ),
    item_coverage as (
      select
        r.id as run_id,
        count(i.id)::int as expected,
        count(i.id) filter (where i.status = 'succeeded')::int as succeeded,
        count(i.id) filter (where i.status = 'absent')::int as absent,
        count(i.id) filter (where i.status = 'failed')::int as failed,
        count(i.id) filter (where i.status in ('queued','running','retry_wait'))::int as pending,
        count(i.id) filter (where i.status = 'blocked')::int as blocked,
        count(i.id) filter (where i.status = 'succeeded' and i.classification_status = 'classified')::int as classified,
        count(i.id) filter (
          where i.status = 'succeeded' and i.classification_status = 'classified'
            and a.classification->>'brandMentioned' = 'true'
        )::int as mentioned,
        count(i.id) filter (where i.status = 'succeeded' and i.accepted_attempt_id is null)::int as missing_accepted
      from candidates r
      left join pulse_run_items i
        on i.run_id = r.id and i.account_id = r.account_id and i.client_id = r.client_id
      left join pulse_item_attempts a
        on a.item_id = i.id and a.account_id = r.account_id and a.client_id = r.client_id
        and a.attempt_number = i.attempt_count
      group by r.id
    ),
    brand_facts as (
      select
        week, useful, useful_hours, outcome,
        outcome = 'completed' and succeeded = 0 and absent > 0 as all_absent
      from (
        select
          e.week,
          case when fu.first_useful_at is not null then 1 else 0 end as useful,
          case when fu.first_useful_at is not null
            then extract(epoch from (fu.first_useful_at - e.created_at)) / 3600.0 end as useful_hours,
          coalesce(ic.succeeded, 0) as succeeded,
          coalesce(ic.absent, 0) as absent,
          case
            when cand.id is null then 'no_start'
            when cand.created_at > p.observed_at - interval '168 hours' then 'maturing'
            when cand.manifest_expected is null or cand.manifest_expected <= 0 then 'unknown'
            when ic.expected is distinct from cand.manifest_expected then 'unknown'
            when ic.missing_accepted > 0 then 'unknown'
            when ic.expected <> ic.succeeded + ic.failed + ic.pending + ic.blocked + ic.absent then 'unknown'
            when ic.classified > ic.succeeded or ic.mentioned > ic.classified then 'unknown'
            when ic.expected > 0 and ic.succeeded + ic.absent = ic.expected
              and ic.classified = ic.succeeded then 'completed'
            when ic.expected > 0 and ic.blocked = ic.expected then 'blocked'
            when ic.expected > 0 and ic.failed = ic.expected then 'failed'
            when ic.succeeded > 0 or ic.failed > 0 or ic.blocked > 0 or ic.absent > 0 then 'partial'
            when ic.pending > 0 then 'pending'
            else 'unknown'
          end as outcome
        from eligible e
        cross join params p
        left join first_useful fu on fu.client_id = e.id
        left join candidates cand on cand.client_id = e.id
        left join item_coverage ic on ic.run_id = cand.id
      ) scored
    )
    select
      exists(select 1 from account) as account_exists,
      coalesce((
        select jsonb_agg(row_obj order by week desc)
        from (
          select
            week,
            jsonb_build_object(
              'week', to_char(week, 'YYYY-MM-DD'),
              'brands', count(*)::int,
              'usefulWithin7d', count(*) filter (where useful = 1)::int,
              'medianHours', case
                when count(*) filter (where useful = 1) = 0 then null
                else least(
                  167.9::numeric,
                  greatest(
                    0::numeric,
                    round((
                      percentile_cont(0.5) within group (order by useful_hours)
                        filter (where useful = 1)
                    )::numeric, 1)
                  )
                )
              end,
              'noStart', count(*) filter (where outcome = 'no_start')::int,
              'matureRuns', count(*) filter (
                where outcome in ('completed','pending','partial','failed','blocked','unknown')
              )::int,
              'maturingRuns', count(*) filter (where outcome = 'maturing')::int,
              'completed', count(*) filter (where outcome = 'completed')::int,
              'allAbsent', count(*) filter (where all_absent)::int,
              'pending', count(*) filter (where outcome = 'pending')::int,
              'partial', count(*) filter (where outcome = 'partial')::int,
              'failed', count(*) filter (where outcome = 'failed')::int,
              'blocked', count(*) filter (where outcome = 'blocked')::int,
              'unknown', count(*) filter (where outcome = 'unknown')::int
            ) as row_obj
          from brand_facts
          group by week
        ) weeks
      ), '[]'::jsonb) as rows
  `
  const row = rows[0] as Record<string, unknown> | undefined
  if (!row || !asFlag(row.account_exists)) return null
  const payload = asJsonArray(row.rows)
  if (!payload) failRead()
  const mapped = payload.map(projectRow)
  if (mapped.some(entry => entry === null)) failRead()
  const decoded = decodeActivationCohorts({
    view: 'activation-cohorts',
    observedAt: observed,
    rows: mapped as ActivationCohort[],
  })
  return decoded?.rows ?? failRead()
}
