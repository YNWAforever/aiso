import type { db } from '@/lib/db'
import { pulsePlatformsFor } from '@/lib/pulse/platforms'
import { resolveCommercialEntitlement, type CommercialAccount } from '@/lib/tier'
import { isFeatureEnabled } from '@/lib/flags'

type Sql = ReturnType<typeof db>

export type PendingClient = {
  readonly clientId: string
  readonly cursor: number
  /** Active monitor questions: the canonical run's size. Buying questions are never counted here. */
  readonly promptCount: number
  /** Ledger only: this week's canonical run is still to be created or finished. */
  readonly monitorPending?: boolean
  /** Ledger only: an entitled brand's outreach run is still to be created or finished. */
  readonly outreachPending?: boolean
}

/**
 * Rows the selection query returns: one candidate client plus the account
 * columns entitlement resolution needs.
 */
type CandidateRow = Record<string, unknown> & {
  client_id: string
  created_at: string | Date
  prompt_count: number | string
  scanned_prompts: number | string
  outreach_count?: number | string
  canonical_done?: boolean
  outreach_done?: boolean
}

/**
 * Clients whose weekly Pulse run has not finished, oldest brand first.
 *
 * With pulse_attempts enabled, completion is the immutable run manifest's
 * completed status. The item ledger handles continuation, so cursor is zero.
 * Flag-off compatibility retains the historical summary marker and derived
 * prompt count; those markers cannot prove complete question/model coverage.
 *
 * Entitlement is deliberately NOT expressed in SQL. Migration 026 has a SQL
 * translation of the plan rules, but it predates `override_plan` and so is blind
 * to comped accounts; copying it here would silently skip a paying customer.
 * The over-inclusive prefilter below can only admit clients TypeScript then
 * rejects, never exclude one it would have accepted.
 *
 * Questions are counted by purpose: `promptCount` and the canonical run are
 * monitor questions only. On the ledger path a brand with active buying
 * questions is also pending while its outreach run is neither completed nor
 * terminal (isOutreachRunTerminal in runs/worker.ts), but only
 * TypeScript decides it is entitled to one (flag + citation_outreach).
 */
export type CandidateCursor = { createdAt: string; clientId: string }
export type PendingClientPage = { items: PendingClient[]; nextCursor: CandidateCursor | null; exhausted: boolean; scanned: number }

export function currentScanWeek(now = new Date()): string {
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7)
  return monday.toISOString().slice(0, 10)
}

export async function selectPendingClientPage(sql: Sql, options: {
  limit: number; after?: CandidateCursor | null; scanWeek: string; deadlineMs: number
  /** Pilot cohort restriction: no other brand may be inventoried. */
  clientIds?: readonly string[]
  /** Pilot question ceiling: the exact eight-question budget at activation. */
  maxQuestions?: number
}): Promise<PendingClientPage> {
  if (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 1000
    || !/^\d{4}-\d{2}-\d{2}$/.test(options.scanWeek)) throw new TypeError('Invalid candidate page')
  const clientIds = options.clientIds ? [...options.clientIds].map(id => id.toLowerCase()) : null
  const maxQuestions = options.maxQuestions ?? null
  const pageSize = Math.max(100, options.limit)
  let cursor = options.after ?? null
  const items: PendingClient[] = []
  let scanned = 0
  const ledger = isFeatureEnabled('pulse_attempts'), outreachOn = ledger && isFeatureEnabled('citation_outreach')
  while (Date.now() < options.deadlineMs) {
    const rows = ledger ? await sql`
      select c.id as client_id,to_char(c.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at,0 as scanned_prompts,
        (select count(*) from prompt_bank pb where pb.client_id=c.id and pb.is_active and pb.purpose='monitor') as prompt_count,
        (select count(*) from prompt_bank pb where pb.client_id=c.id and pb.is_active and pb.purpose='outreach') as outreach_count,
        exists(select 1 from pulse_runs r where r.client_id=c.id and r.account_id=c.account_id
          and r.purpose='canonical' and r.scan_week=${options.scanWeek}::date and r.status='completed') as canonical_done,
        exists(select 1 from pulse_runs r where r.client_id=c.id and r.account_id=c.account_id
          and r.purpose='outreach' and r.scan_week=${options.scanWeek}::date and (r.status='completed' or (
            -- Terminal (isOutreachRunTerminal): nothing left to collect or classify (an exhausted
            -- classification is settled, ruling R4), one saved answer.
            not exists(select 1 from pulse_run_items i where i.run_id=r.id and i.account_id=r.account_id
              and (i.status in ('queued','running','retry_wait') or (i.status='succeeded' and i.classification_status<>'classified'
                and not (i.classification_status='failed' and i.classification_attempt_count>=3))))
            and exists(select 1 from pulse_run_items i where i.run_id=r.id and i.account_id=r.account_id and i.status='succeeded')))) as outreach_done,
        a.plan,a.status,a.stripe_subscription_id,a.trial_ends_at,a.override_plan,a.override_expires_at
      from clients c join accounts a on a.id=c.account_id
      where c.status='active' and (
        (exists(select 1 from prompt_bank pb where pb.client_id=c.id and pb.is_active and pb.purpose='monitor')
          and not exists(select 1 from pulse_runs r where r.client_id=c.id and r.account_id=c.account_id
            and r.purpose='canonical' and r.scan_week=${options.scanWeek}::date and r.status='completed'))
        or (${outreachOn} and exists(select 1 from prompt_bank pb where pb.client_id=c.id and pb.is_active and pb.purpose='outreach')
          and not exists(select 1 from pulse_runs r where r.client_id=c.id and r.account_id=c.account_id
            and r.purpose='outreach' and r.scan_week=${options.scanWeek}::date and (r.status='completed' or (
              not exists(select 1 from pulse_run_items i where i.run_id=r.id and i.account_id=r.account_id
                and (i.status in ('queued','running','retry_wait') or (i.status='succeeded' and i.classification_status<>'classified'
                and not (i.classification_status='failed' and i.classification_attempt_count>=3))))
              and exists(select 1 from pulse_run_items i where i.run_id=r.id and i.account_id=r.account_id and i.status='succeeded'))))))
        and (a.override_plan is not null or a.plan in ('basic','pro','enterprise'))
        and (a.override_plan is not null or a.status not in ('past_due','cancelled'))
        and (${clientIds}::uuid[] is null or c.id = any(${clientIds}::uuid[]))
        and (${maxQuestions}::int is null or (select count(*) from prompt_bank pb
          where pb.client_id=c.id and pb.is_active and pb.purpose='monitor') between 1 and ${maxQuestions}::int)
        and (${cursor?.createdAt??null}::timestamptz is null or (c.created_at,c.id)>(${cursor?.createdAt??null}::timestamptz,${cursor?.clientId??null}::uuid))
      order by c.created_at,c.id limit ${pageSize}
    ` : await sql`
    select c.id as client_id,to_char(c.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at,
           (select count(*) from prompt_bank pb
             where pb.client_id = c.id and pb.is_active and pb.purpose = 'monitor') as prompt_count,
           (select count(distinct m.prompt_id) from pulse_metrics m
             where m.client_id = c.id
               and m.scan_week = ${options.scanWeek}::date) as scanned_prompts,
           a.plan, a.status, a.stripe_subscription_id, a.trial_ends_at,
           a.override_plan, a.override_expires_at
    from clients c
    join accounts a on a.id = c.account_id
    where c.status = 'active' and exists (
            select 1 from prompt_bank pb
            where pb.client_id = c.id and pb.is_active and pb.purpose = 'monitor'
          )
      and not exists (
            select 1 from pulse_weekly_summary s
            where s.client_id = c.id
              and s.scan_week = ${options.scanWeek}::date
              and s.platform is null
          )
      -- Over-inclusive on purpose; the real decision is made below.
      and (a.override_plan is not null or a.plan in ('basic', 'pro', 'enterprise'))
      and (a.override_plan is not null or a.status not in ('past_due', 'cancelled'))
      and (${clientIds}::uuid[] is null or c.id = any(${clientIds}::uuid[]))
      and (${maxQuestions}::int is null or (select count(*) from prompt_bank pb
        where pb.client_id = c.id and pb.is_active and pb.purpose = 'monitor') between 1 and ${maxQuestions}::int)
      and (${cursor?.createdAt ?? null}::timestamptz is null
        or (c.created_at, c.id) > (${cursor?.createdAt ?? null}::timestamptz, ${cursor?.clientId ?? null}::uuid))
    order by c.created_at, c.id
    limit ${pageSize}
  `
    const candidates = rows as unknown as CandidateRow[]
    const pageStart = cursor
    for (const [index, row] of candidates.entries()) {
      if (Date.now() >= options.deadlineMs) return { items, nextCursor: cursor, exhausted: false, scanned }
      cursor = { createdAt: typeof row.created_at==='string'?row.created_at:row.created_at.toISOString(), clientId: row.client_id }
      scanned++
      const entitlement = resolveCommercialEntitlement(row as CommercialAccount)
      if (ledger) {
        const monitorPending = Number(row.prompt_count) > 0 && row.canonical_done !== true
        const outreachPending = outreachOn && entitlement.features.citation_outreach === true
          && Number(row.outreach_count) > 0 && row.outreach_done !== true
        if (pulsePlatformsFor(entitlement.features.platform_access).length && (monitorPending || outreachPending)) {
          items.push({ clientId: row.client_id, promptCount: Number(row.prompt_count), cursor: 0, monitorPending, outreachPending })
        }
      } else if (pulsePlatformsFor(entitlement.features.platform_access).length && Number(row.prompt_count) > 0) {
        items.push({ clientId: row.client_id, promptCount: Number(row.prompt_count), cursor: Number(row.scanned_prompts) })
      }
      if (items.length >= options.limit) return { items, nextCursor: cursor,
        exhausted: index === candidates.length - 1 && candidates.length < pageSize, scanned }
    }
    if (candidates.length < pageSize) return { items, nextCursor: cursor, exhausted: true, scanned }
    // A full page that did not move the keyset (as a NULL paging key once
    // did) would re-read the same rows until the deadline. Stop instead; the
    // next firing resumes from the derived cursor.
    if (pageStart && cursor && pageStart.createdAt === cursor.createdAt && pageStart.clientId === cursor.clientId)
      return { items, nextCursor: cursor, exhausted: false, scanned }
  }
  return { items, nextCursor: cursor, exhausted: false, scanned }
}

export async function selectPendingClients(sql: Sql, limit: number): Promise<PendingClient[]> {
  return (await selectPendingClientPage(sql, { limit, scanWeek: currentScanWeek(), deadlineMs: Date.now() + 40_000 })).items
}

/**
 * Clients with at least one active monitor question, regardless of whether this
 * week is already rolled up. Buying questions alone do not make a brand configured.
 *
 * selectPendingClients deliberately excludes clients already finished for the
 * week, so an empty pending list means either "everyone is done" or "nobody was
 * ever configured". Only this count separates them.
 */
export async function countConfiguredClients(sql: Sql): Promise<number> {
  const rows = await sql`
    select count(*)::int as n
    from clients c
    where exists (
      select 1 from prompt_bank pb
      where pb.client_id = c.id and pb.is_active and pb.purpose = 'monitor'
    )
  `
  return Number((rows as unknown as Array<{ n: number }>)[0]?.n ?? 0)
}
