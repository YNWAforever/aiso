import 'server-only'
import { db } from '@/lib/db'
import type { PulseScope } from '@/lib/pulse/runs/schema'

export type AnswerRef = {
  observationId: string
  week: string
  runId: string | null
  recordedAt: string
}

export type AnswerEvidence = {
  first: AnswerRef | null
  latest: AnswerRef | null
  current: AnswerRef | null
}

function parseRef(value: unknown): AnswerRef | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid answer reference')
  const row = value as Record<string, unknown>
  if (
    typeof row.observationId !== 'string'
    || typeof row.week !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.week)
    || (row.runId !== null && typeof row.runId !== 'string')
    || typeof row.recordedAt !== 'string' || !Number.isFinite(Date.parse(row.recordedAt))
  ) throw new Error('Invalid answer reference')
  return {
    observationId: row.observationId,
    week: row.week,
    runId: row.runId as string | null,
    recordedAt: row.recordedAt,
  }
}

/** Null means the brand is absent/foreign; an empty object means no usable answer. */
export async function readAnswerEvidence(scope: PulseScope, week: string): Promise<AnswerEvidence | null> {
  const sql = db()
  const rows = await sql`
    with owned as (
      select id from clients
      where id = ${scope.clientId} and account_id = ${scope.accountId}
    ), current_run as (
      select r.id from pulse_runs r join owned c on c.id = r.client_id
      where r.account_id = ${scope.accountId} and r.purpose = 'canonical'
        and r.scan_week = ${week}::date
      order by r.created_at desc, r.id desc limit 1
    ), scoped as (
      select u.observation_id, u.run_id, u.scan_week, u.recorded_at
      from pulse_usable_answers u join owned c on c.id = u.client_id
      where u.account_id = ${scope.accountId} and u.client_id = ${scope.clientId}
    )
    select
      exists(select 1 from owned) as owned,
      (select to_jsonb(ref) from (
        select observation_id as "observationId", to_char(scan_week, 'YYYY-MM-DD') as "week",
          run_id as "runId", to_char(recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "recordedAt"
        from scoped order by recorded_at asc, observation_id asc limit 1
      ) ref) as first,
      (select to_jsonb(ref) from (
        select observation_id as "observationId", to_char(scan_week, 'YYYY-MM-DD') as "week",
          run_id as "runId", to_char(recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "recordedAt"
        from scoped order by recorded_at desc nulls last, observation_id desc limit 1
      ) ref) as latest,
      (select to_jsonb(ref) from (
        select observation_id as "observationId", to_char(scan_week, 'YYYY-MM-DD') as "week",
          run_id as "runId", to_char(recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "recordedAt"
        from scoped
        where scan_week = ${week}::date
          and (
            ((select id from current_run) is not null and run_id = (select id from current_run))
            or ((select id from current_run) is null and run_id is null)
          )
        order by recorded_at desc nulls last, observation_id desc limit 1
      ) ref) as current
  `
  const row = rows[0] as { owned?: unknown; first?: unknown; latest?: unknown; current?: unknown } | undefined
  if (!row || row.owned !== true) return null
  return { first: parseRef(row.first), latest: parseRef(row.latest), current: parseRef(row.current) }
}
