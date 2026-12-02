import { db } from '@/lib/db'

export const AUTHENTICATED_BASIC_SCAN_LIMIT = 3

export type AuthenticatedScanQuotaDecision = {
  allowed: boolean
  remaining: number
  resetAt: number
}

export type DurableAuthenticatedScanCounter = (
  accountId: string,
  limit: number,
) => Promise<AuthenticatedScanQuotaDecision>

const consumeFromNeon: DurableAuthenticatedScanCounter = async (accountId, limit) => {
  const rows = await db()`
    with current_month as (
      select date_trunc('month', now() at time zone 'UTC')::date as month_start
    ), cleanup as (
      delete from authenticated_scan_monthly_usage
      where month_start < date_trunc('month', now() at time zone 'UTC')::date - interval '14 months'
    ), consumed as (
      insert into authenticated_scan_monthly_usage (account_id, month_start, request_count)
      select ${accountId}::uuid, month_start, 1 from current_month
      on conflict (account_id, month_start)
      do update set request_count = authenticated_scan_monthly_usage.request_count + 1
      where authenticated_scan_monthly_usage.request_count < ${limit}
      returning request_count
    )
    select consumed.request_count is not null as allowed,
      coalesce(${limit} - consumed.request_count, 0)::int as remaining,
      extract(epoch from ((month_start + interval '1 month')::timestamp at time zone 'UTC'))::bigint as reset_at
    from current_month left join consumed on true
  `
  const row = rows[0] as {
    allowed: boolean
    remaining: number
    reset_at: number | string
  } | undefined
  if (!row) throw new Error('Authenticated scan quota returned no result')
  return {
    allowed: row.allowed,
    remaining: Number(row.remaining),
    resetAt: Number(row.reset_at),
  }
}

export function consumeAuthenticatedScanQuota(
  accountId: string,
  consume: DurableAuthenticatedScanCounter = consumeFromNeon,
) {
  return consume(accountId, AUTHENTICATED_BASIC_SCAN_LIMIT)
}

/** Refund the original UTC billing month. The schema represents zero usage with no row. */
export async function releaseAuthenticatedScanQuota(accountId: string, resetAt: number): Promise<number> {
  const limit = AUTHENTICATED_BASIC_SCAN_LIMIT
  const [row] = await db()`
    with charged as (
      select account_id, month_start, request_count from authenticated_scan_monthly_usage
      where account_id = ${accountId}::uuid
        and month_start = ((to_timestamp(${resetAt}) at time zone 'UTC') - interval '1 month')::date
      for update
    ), emptied as (
      delete from authenticated_scan_monthly_usage u using charged c
      where (u.account_id, u.month_start) = (c.account_id, c.month_start) and c.request_count = 1
    ), reduced as (
      update authenticated_scan_monthly_usage u
      set request_count = least(c.request_count, ${limit}) - 1
      from charged c
      where (u.account_id, u.month_start) = (c.account_id, c.month_start) and c.request_count > 1
      returning u.request_count
    )
    select ${limit}::int - coalesce((select request_count from reduced), 0) as remaining
  `
  return Number(row.remaining)
}

export function authenticatedScanQuotaHeaders(
  decision: AuthenticatedScanQuotaDecision,
  nowSeconds = Math.floor(Date.now() / 1000),
) {
  const resetDelay = Math.max(0, decision.resetAt - nowSeconds)
  const headers = new Headers({
    'RateLimit-Limit': String(AUTHENTICATED_BASIC_SCAN_LIMIT),
    'RateLimit-Remaining': String(decision.remaining),
    'RateLimit-Reset': String(resetDelay),
  })
  if (!decision.allowed) headers.set('Retry-After', String(Math.max(1, resetDelay)))
  return headers
}

/**
 * How many of this month's metered scans are left, without spending one. For
 * display only: consumeAuthenticatedScanQuota stays the gate. A row that does
 * not exist yet means none were used.
 */
export async function readAuthenticatedScanQuota(accountId: string): Promise<{ limit: number; remaining: number }> {
  const rows = await db()`
    select request_count from authenticated_scan_monthly_usage
    where account_id = ${accountId}::uuid
      and month_start = date_trunc('month', now() at time zone 'UTC')::date
  `
  const used = Number(rows[0]?.request_count ?? 0)
  if (!Number.isFinite(used)) throw new Error('Invalid scan usage')
  return { limit: AUTHENTICATED_BASIC_SCAN_LIMIT, remaining: Math.max(0, AUTHENTICATED_BASIC_SCAN_LIMIT - used) }
}
