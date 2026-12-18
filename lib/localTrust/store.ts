import { db } from '@/lib/db'
import type {
  AgentCompetitor,
  Client,
  LocalTrustAction,
  LocalTrustActionStatus,
  LocalTrustProfile,
  LocalTrustSnapshot,
  PulseMetric,
  PulseWeeklySummary,
  Scan,
} from '@/lib/types'
import type { RoiScenario } from './roi'
import { calculateLocalTrust, latestAggregateSov, localTrustRoiScenario, resolveSnapshotMonth } from './scoring'
import type { LocalTrustBaseline, LocalTrustSnapshotDraft } from './types'

// Neon throws on a failed query where supabase-js resolved { data, error } —
// every query in this module runs through here so a thrown query becomes a
// plain Error the caller can catch, instead of an empty/`null` result that
// would be indistinguishable from "no row".
async function runQuery<T>(query: () => Promise<T>): Promise<T> {
  try {
    return await query()
  } catch (err) {
    throw err instanceof Error ? err : new Error(String(err))
  }
}

// The Neon driver parses `date` and `timestamptz` into Date objects, but the
// scorer keys months off string prefixes: a Date fell through to its '1970-01'
// fallback, so every snapshot was filed — and upserted — under 1970-01-01, and
// a second Pulse week crashed the sort on `.localeCompare`. pg-types builds a
// `date` at local midnight, so read it back with local getters; a timestamptz
// is an instant and stays an ISO string.
function dateColumn(value: unknown): string {
  if (!(value instanceof Date)) return value as string
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`
}
function timestampColumn(value: unknown): string {
  return value instanceof Date ? value.toISOString() : value as string
}

export async function verifyClientOwnership(clientId: string, accountId: string): Promise<Client | null> {
  const sql = db()
  const rows = await runQuery(() => sql`
    select * from clients
    where id = ${clientId} and account_id = ${accountId}
    limit 1
  `)
  return (rows[0] ?? null) as Client | null
}

export async function getLocalTrustProfile(clientId: string, accountId: string): Promise<LocalTrustProfile | null> {
  const sql = db()
  const rows = await runQuery(() => sql`
    select * from local_trust_profiles
    where client_id = ${clientId} and account_id = ${accountId}
    limit 1
  `)
  return (rows[0] ?? null) as LocalTrustProfile | null
}

export async function upsertLocalTrustProfile(input: {
  clientId: string
  accountId: string
  primaryServices: string[]
  serviceArea: string | null
  averageLeadValue: number | null
  closeRate: number | null
  competitors: string[]
}): Promise<LocalTrustProfile> {
  const sql = db()
  // client_id is unique on this table, and local_trust_profiles carries a
  // composite FK (client_id, account_id) -> clients(id, account_id) — an
  // accountId that does not actually own clientId fails the insert/update at
  // the database level, so this can't be used to take over another
  // account's profile even without an extra WHERE on the conflict path.
  const rows = await runQuery(() => sql`
    insert into local_trust_profiles (
      client_id, account_id, primary_services, service_area,
      average_lead_value, close_rate, competitors, updated_at
    ) values (
      ${input.clientId}, ${input.accountId}, ${input.primaryServices}, ${input.serviceArea},
      ${input.averageLeadValue}, ${input.closeRate}, ${input.competitors}, now()
    )
    on conflict (client_id) do update set
      account_id         = excluded.account_id,
      primary_services    = excluded.primary_services,
      service_area        = excluded.service_area,
      average_lead_value  = excluded.average_lead_value,
      close_rate           = excluded.close_rate,
      competitors          = excluded.competitors,
      updated_at           = excluded.updated_at
    returning *
  `)
  const row = rows[0]
  if (!row) throw new Error('local_trust_profiles upsert returned no row')
  return row as LocalTrustProfile
}

// NOTE on scoping: this function's exported signature (clientId + actionId,
// no accountId) predates this migration and callers depend on it — the sole
// caller today is the fenced PATCH route in
// app/api/dashboard/clients/[clientId]/local-trust/actions/[actionId]/route.ts,
// which returns 503 before ever reaching this code. local_trust_actions also
// carries no account_id column of its own (only client_id + snapshot_id), so
// there is no account_id value available here to filter on even if the
// signature were changed. Tenant safety for this table is therefore enforced
// one layer up: local_trust_actions(snapshot_id, client_id) FKs to
// local_trust_snapshots(id, client_id), and every snapshot is written by
// getOrCreateLocalTrustSnapshot below with an account-verified accountId. If
// this route is ever unfenced, add an accountId parameter here and join
// through local_trust_snapshots to check it before restoring live traffic.
export async function updateLocalTrustActionStatus(input: {
  clientId: string
  actionId: string
  status: LocalTrustActionStatus
}): Promise<LocalTrustAction | null> {
  const sql = db()
  const rows = await runQuery(() => sql`
    update local_trust_actions
    set status = ${input.status}, updated_at = now()
    where id = ${input.actionId} and client_id = ${input.clientId}
    returning *
  `)
  return (rows[0] ?? null) as LocalTrustAction | null
}

/**
 * The most recent snapshot filed before `beforeMonth`, or null when there is none.
 *
 * This is the baseline the enquiry-value scenario is measured against. Before it
 * existed, `estimateRoi` fell back to `score - 5` and every client's figure was
 * identical regardless of score; the point of reading a real row is that a client
 * whose score did not move now gets no figure, which is the correct answer.
 *
 * `local_trust_score` is `numeric` and lib/db.ts installs no type parser, so the
 * driver hands it back as a **string**. Uncoerced it would reach the estimator as
 * `'70.00'` and `score - '70.00'` would still produce a number by coercion — the
 * failure would be silent and only visible in `assumptions.previousScore`, which
 * the panel prints. Hence Number() plus a finite check rather than a cast.
 *
 * Scoped by both `client_id` and `account_id`: there is no database-level tenancy
 * backstop (migration 036 disabled RLS), so every query filters explicitly.
 */
export async function getPreviousLocalTrustBaseline(input: {
  clientId: string
  accountId: string
  beforeMonth: string
}): Promise<LocalTrustBaseline | null> {
  const sql = db()
  const rows = await runQuery(() => sql`
    select local_trust_score, to_char(snapshot_month, 'YYYY-MM-DD') as snapshot_month
    from local_trust_snapshots
    where client_id = ${input.clientId}
      and account_id = ${input.accountId}
      and snapshot_month < ${input.beforeMonth}::date
    order by local_trust_snapshots.snapshot_month desc
    limit 1
  `)

  const row = rows[0] as { local_trust_score: unknown; snapshot_month: unknown } | undefined
  if (!row) return null

  const score = Number(row.local_trust_score)
  if (!Number.isFinite(score)) return null

  // Formatted by Postgres, not here. The driver returns a `date` as a Date at
  // LOCAL midnight, so `.toISOString()` moved it back a day east of UTC —
  // 2026-08-01 read as 2026-07-31 in Hong Kong, and that is the month the
  // scenario told the owner it was comparing against. A string carries no
  // timezone. Proven on real Postgres in feature-store-tenancy.test.ts.
  const month = String(row.snapshot_month)

  return { score, month }
}

async function readLegacyTopCompetitorMentions(
  sql: ReturnType<typeof db>,
  input: { accountId: string; clientId: string; scanWeek: string },
): Promise<number | null> {
  const rows = await runQuery(() => sql`
    with generation as (
      select s.created_at as at
      from pulse_weekly_summary s
      join clients owner on owner.id = s.client_id and owner.account_id = ${input.accountId}
      where s.client_id = ${input.clientId}
        and s.scan_week = ${input.scanWeek}::date
        and s.platform is null
      order by s.created_at desc
      limit 1
    ),
    source as (
      select case
        when to_jsonb(m)->>'classification_status' = 'classified' then m.competitors_mentioned
        else '{}'::text[]
      end as competitors_mentioned
      from pulse_metrics m
      join clients c
        on c.id = m.client_id
       and c.account_id = ${input.accountId}
      left join generation g on true
      where m.client_id = ${input.clientId}
        and m.scan_week = ${input.scanWeek}::date
        and m.collection_outcome = 'answered'
        and (g.at is null or m.created_at <= g.at)
        and (m.run_item_id is null or exists (
          select 1
          from pulse_run_items scope_item
          join pulse_runs scope_run
            on scope_run.id = scope_item.run_id
           and scope_run.account_id = scope_item.account_id
           and scope_run.client_id = scope_item.client_id
          where scope_item.id = m.run_item_id
            and scope_item.client_id = m.client_id
            and scope_item.account_id = c.account_id
            and scope_run.purpose = 'canonical'
        ))
    ),
    counts as (
      select spelling.name, count(*)::int as mentions
      from source s
      cross join lateral unnest(coalesce(s.competitors_mentioned, '{}'::text[])) spelling(name)
      where spelling.name is not null and spelling.name <> ''
      group by spelling.name
    )
    select case
      when not exists (select 1 from source) then null
      else coalesce((select max(mentions) from counts), 0)
    end as maximum
  `)
  const row = rows[0] as { maximum?: unknown } | undefined
  if (!row || row.maximum === null || row.maximum === undefined) return null
  const maximum = Number(row.maximum)
  if (!Number.isFinite(maximum)) throw new Error('Invalid legacy competitor pressure maximum')
  return maximum
}

export async function getOrCreateLocalTrustSnapshot(input: {
  client: Client
  accountId: string
  latestScan: Scan | null
  profile: LocalTrustProfile | null
  pulseSummary: PulseWeeklySummary[]
  missed: PulseMetric[]
  competitors: AgentCompetitor[]
}): Promise<{
  snapshot: LocalTrustSnapshot
  actions: LocalTrustAction[]
  draft: LocalTrustSnapshotDraft
  roi: RoiScenario
}> {
  const sql = db()
  input = {
    ...input,
    latestScan: input.latestScan && { ...input.latestScan, created_at: timestampColumn(input.latestScan.created_at) },
    pulseSummary: input.pulseSummary.map(row => ({ ...row, scan_week: dateColumn(row.scan_week) })),
  }

  // The month has to be resolved before the score can be computed, because this
  // month's enquiry-value scenario is measured against the previous month's row.
  // Both this lookup and the draft take the month from resolveSnapshotMonth, so
  // the row read here is the one immediately before the row about to be written.
  const snapshotMonth = resolveSnapshotMonth({ scan: input.latestScan, pulseSummary: input.pulseSummary })
  const previous = await getPreviousLocalTrustBaseline({
    clientId: input.client.id,
    accountId: input.accountId,
    beforeMonth: snapshotMonth,
  })
  const latestSov = latestAggregateSov(input)
  const legacyTopCompetitorMentions = latestSov
    ? await readLegacyTopCompetitorMentions(sql, {
        accountId: input.accountId,
        clientId: input.client.id,
        scanWeek: latestSov.scan_week,
      })
    : null

  const scoringInput = {
    accountId: input.accountId,
    client: input.client,
    profile: input.profile,
    scan: input.latestScan,
    pulseSummary: input.pulseSummary,
    missed: input.missed,
    competitors: input.competitors,
    ...(legacyTopCompetitorMentions !== null ? { legacyTopCompetitorMentions } : {}),
    previous,
  }
  const draft = calculateLocalTrust(scoringInput)
  const roi = localTrustRoiScenario(scoringInput, draft)

  const accountId = draft.account_id || input.accountId

  // Same tenant backstop as upsertLocalTrustProfile: local_trust_snapshots
  // carries the composite FK (client_id, account_id) -> clients(id, account_id).
  const snapshotRows = await runQuery(() => sql`
    insert into local_trust_snapshots (
      client_id, account_id, snapshot_month, local_trust_score,
      bucket_scores, trust_gaps, roi_estimate, source_scan_id, source_pulse_week
    ) values (
      ${input.client.id}, ${accountId}, ${draft.snapshot_month}, ${draft.local_trust_score},
      ${JSON.stringify(draft.bucket_scores)}::jsonb, ${JSON.stringify(draft.trust_gaps)}::jsonb,
      ${draft.roi_estimate ? JSON.stringify(draft.roi_estimate) : null}::jsonb,
      ${draft.source_scan_id}, ${draft.source_pulse_week}
    )
    on conflict (client_id, snapshot_month) do update set
      account_id        = excluded.account_id,
      local_trust_score  = excluded.local_trust_score,
      bucket_scores       = excluded.bucket_scores,
      trust_gaps           = excluded.trust_gaps,
      roi_estimate         = excluded.roi_estimate,
      source_scan_id       = excluded.source_scan_id,
      source_pulse_week    = excluded.source_pulse_week
    returning *
  `)

  const savedSnapshot = snapshotRows[0] as LocalTrustSnapshot | undefined
  if (!savedSnapshot) throw new Error('local_trust_snapshots upsert returned no row')

  const actionRows = draft.trust_gaps.map(gap => ({
    client_id: input.client.id,
    snapshot_id: savedSnapshot.id,
    stable_key: gap.stableKey,
    title: gap.title,
    bucket: gap.bucket,
    impact: gap.impact,
    effort: gap.effort,
    status: 'open' as LocalTrustActionStatus,
  }))

  if (actionRows.length > 0) {
    // do nothing on conflict — an action that already exists keeps its
    // status (open/planned/done/skipped); the metadata refresh below still
    // updates its title/bucket/impact/effort.
    await runQuery(() => Promise.all(actionRows.map(row => sql`
      insert into local_trust_actions (
        client_id, snapshot_id, stable_key, title, bucket, impact, effort, status
      ) values (
        ${row.client_id}, ${row.snapshot_id}, ${row.stable_key}, ${row.title},
        ${row.bucket}, ${row.impact}, ${row.effort}, ${row.status}
      )
      on conflict (snapshot_id, stable_key) do nothing
    `)))
  }

  await runQuery(() => Promise.all(draft.trust_gaps.map(gap => sql`
    update local_trust_actions
    set title = ${gap.title}, bucket = ${gap.bucket}, impact = ${gap.impact},
        effort = ${gap.effort}, updated_at = now()
    where snapshot_id = ${savedSnapshot.id} and stable_key = ${gap.stableKey}
  `)))

  const actionsRows = await runQuery(() => sql`
    select * from local_trust_actions
    where snapshot_id = ${savedSnapshot.id}
    order by created_at
  `)

  const metadataByStableKey = new Map(draft.trust_gaps.map(gap => [gap.stableKey, {
    title: gap.title,
    bucket: gap.bucket,
    impact: gap.impact,
    effort: gap.effort,
  }]))
  const currentStableKeys = new Set(metadataByStableKey.keys())
  const currentActions = (actionsRows as unknown as LocalTrustAction[])
    .filter(action => currentStableKeys.has(action.stable_key))
    .map(action => ({ ...action, ...metadataByStableKey.get(action.stable_key) }))

  return {
    snapshot: savedSnapshot,
    actions: currentActions,
    draft,
    roi,
  }
}
