import 'server-only'
import { db } from '@/lib/db'
import { isFeatureEnabled } from '@/lib/flags'
import { PAGE_SIZE, type DirectoryQuery } from '@/lib/admin/directory-schema'
import {
  decodeActivationPage,
  projectActivationRow,
  type ActivationIdentity,
  type ActivationPage,
} from '@/lib/admin/activation-health-model'
import { MAX_PROMPTS } from '@/lib/pulse/limits'
import { pulseManifestFor } from '@/lib/pulse/manifest'
import { pulsePlatformsFor } from '@/lib/pulse/platforms'
import type { AnswerEvidence, AnswerRef } from '@/lib/pulse/answer-evidence'
import { derivePulseAvailability } from '@/lib/pulse/runs/availability'
import { monitoringSetupFromRows } from '@/lib/pulse/runs/monitoring-guidance-read'
import { coverageFromCounts } from '@/lib/pulse/runs/schema'
import { userPulseBudget } from '@/lib/pulse/runs/user-dispatch'
import { currentScanWeek } from '@/lib/pulse/schedule'
import { resolveCommercialEntitlement, type CommercialAccount } from '@/lib/tier'
import type { MonitoringFacts, MonitoringRun } from '@/lib/view-models/monitoring-guidance'

const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return null }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function asArray(value: unknown): unknown[] {
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return [] }
  }
  return Array.isArray(value) ? value : []
}

function asJsonArray(value: unknown): unknown[] | null {
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return null }
  }
  return Array.isArray(value) ? value : null
}

function asCount(value: unknown): number | null {
  const count = typeof value === 'bigint' ? Number(value) : typeof value === 'string' || typeof value === 'number' ? Number(value) : Number.NaN
  return Number.isSafeInteger(count) && count >= 0 ? count : null
}

function asFlag(value: unknown): boolean {
  return value === true || value === 't' || value === 'true'
}

function asRef(value: unknown): AnswerRef | null | undefined {
  if (value == null) return null
  const row = asRecord(value)
  if (!row) return undefined
  if (typeof row.observationId !== 'string' || row.observationId.length === 0) return undefined
  if (typeof row.week !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.week)) return undefined
  if (row.runId !== null && typeof row.runId !== 'string') return undefined
  if (typeof row.recordedAt !== 'string') return undefined
  return { observationId: row.observationId, week: row.week, runId: row.runId as string | null, recordedAt: row.recordedAt }
}

function failPage(): never {
  throw new Error('DIRECTORY_UNAVAILABLE')
}

function failBudget(): never {
  throw new Error('PULSE_BUDGET_UNAVAILABLE')
}

export async function readActivationHealth(
  query: DirectoryQuery & { accountId: string },
  now: Date,
): Promise<ActivationPage | null> {
  const accountId = query.accountId.toLowerCase()
  if (
    query.view !== 'activation'
    || !UUID.test(accountId)
    || typeof query.q !== 'string'
    || query.q.length > 120
    || !Number.isSafeInteger(query.page)
    || query.page < 1
    || query.page > 9999
  ) throw new Error('Invalid directory query')

  const week = currentScanWeek(now)
  const term = '%' + query.q.replace(/[\\%_]/g, '\\$&') + '%'
  const offset = (query.page - 1) * PAGE_SIZE
  const keyLimit = PAGE_SIZE + 1
  const promptCap = MAX_PROMPTS + 1
  const sql = db()
  const rows = await sql`
    with account as (
      select a.id, a.plan, a.status, a.stripe_subscription_id, a.trial_ends_at, a.override_plan, a.override_expires_at
      from accounts a
      where a.id = ${accountId}::uuid
    ),
    page_keys as (
      select c.id, c.account_id, c.brand_name, c.created_at
      from clients c
      join account a on a.id = c.account_id
      where c.status = 'active' and c.brand_name ilike ${term}
      order by c.created_at desc, c.id desc
      limit ${keyLimit} offset ${offset}
    ),
    visible as materialized (
      select * from page_keys
      order by created_at desc, id desc
      limit ${PAGE_SIZE}
    ),
    prompt_rows as (
      select c.id as client_id, p.id as prompt_id, p.language, p.market,
        row_number() over (partition by c.id order by p.id) as rn
      from visible v
      join clients c on c.id = v.id and c.account_id = v.account_id
      join prompt_bank p on p.client_id = c.id and p.is_active and p.purpose = 'monitor'
    ),
    prompt_counts as (
      select v.id as client_id, count(p.id)::int as active_count
      from visible v
      join clients c on c.id = v.id and c.account_id = v.account_id
      left join prompt_bank p on p.client_id = c.id and p.is_active and p.purpose = 'monitor'
      group by v.id
    ),
    prompt_meta as (
      select client_id,
        jsonb_agg(jsonb_build_object('id', prompt_id, 'language', language, 'market', market) order by prompt_id)
          filter (where rn <= ${promptCap}) as prompts
      from prompt_rows
      group by client_id
    ),
    canonical_runs as (
      select distinct on (r.client_id)
        r.id, r.client_id, r.account_id,
        case when jsonb_typeof(r.manifest->'items') = 'array'
          then jsonb_array_length(r.manifest->'items') end as manifest_expected
      from pulse_runs r
      join visible v on v.id = r.client_id and v.account_id = r.account_id
      where r.account_id = ${accountId}::uuid
        and r.purpose = 'canonical'
        and r.scan_week = ${week}::date
      order by r.client_id, r.created_at desc, r.id desc
    ),
    item_coverage as (
      select
        r.id as run_id,
        count(i.id)::int as expected,
        count(i.id) filter (where i.status = 'running')::int as running,
        count(i.id) filter (where i.status = 'succeeded')::int as succeeded,
        count(i.id) filter (where i.status = 'absent')::int as absent,
        count(i.id) filter (where i.status = 'failed')::int as failed,
        count(i.id) filter (where i.status in ('queued','running','retry_wait'))::int as pending,
        count(i.id) filter (where i.status = 'blocked')::int as blocked,
        count(i.id) filter (where i.status = 'succeeded' and i.classification_status = 'classified')::int as classified,
        count(i.id) filter (
          where i.status = 'succeeded' and i.classification_status = 'classified'
            and a.classification->>'brandMentioned' = 'true'
        )::int as mentioned
      from canonical_runs r
      left join pulse_run_items i
        on i.run_id = r.id and i.account_id = r.account_id and i.client_id = r.client_id
      left join pulse_item_attempts a
        on a.item_id = i.id and a.account_id = r.account_id and a.client_id = r.client_id
        and a.attempt_number = i.attempt_count
      group by r.id
    ),
    legacy as (
      select
        v.id as client_id,
        exists (
          select 1 from pulse_metrics m
          join clients c on c.id = m.client_id
          where c.id = v.id and c.account_id = v.account_id
            and m.run_item_id is null
            and m.scan_week = ${week}::date
            and (m.raw_answer ~ '[^[:space:]]' or m.collection_outcome = 'declined')
        ) as present,
        exists (
          select 1 from pulse_legacy_aio_dispatch d
          where d.account_id = v.account_id and d.client_id = v.id
            and d.scan_week = ${week}::date
        ) as dispatched
      from visible v
    ),
    allowance as (
      select
        coalesce((
          select sum(z.reserved_units)
          from pulse_run_reservations z
          join pulse_runs zr on zr.id = z.run_id and zr.account_id = z.account_id and zr.client_id = z.client_id
          where z.account_id = ${accountId}::uuid
            and z.scan_week = ${week}::date
            and zr.purpose in ('canonical', 'retest')
        ), 0)::bigint as reserved_units,
        coalesce((
          select sum(jsonb_array_length(r.manifest->'items'))
          from pulse_runs r
          where r.account_id = ${accountId}::uuid
            and r.scan_week = ${week}::date
            and r.purpose in ('canonical', 'retest')
            and not exists (
              select 1 from pulse_run_reservations z
              where z.run_id = r.id and z.account_id = r.account_id
            )
            and jsonb_typeof(r.manifest->'items') = 'array'
        ), 0)::bigint as unreserved_units,
        coalesce((
          select count(*)::int
          from pulse_runs r
          where r.account_id = ${accountId}::uuid
            and r.scan_week = ${week}::date
            and r.purpose in ('canonical', 'retest')
            and not exists (
              select 1 from pulse_run_reservations z
              where z.run_id = r.id and z.account_id = r.account_id
            )
            and jsonb_typeof(r.manifest->'items') is distinct from 'array'
        ), 0) as unreserved_invalid
    )
    select
      exists(select 1 from account) as account_exists,
      (select jsonb_build_object(
        'plan', plan,
        'status', status,
        'stripe_subscription_id', stripe_subscription_id,
        'trial_ends_at', case when trial_ends_at is null then null
          else to_char(trial_ends_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
        'override_plan', override_plan,
        'override_expires_at', case when override_expires_at is null then null
          else to_char(override_expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end
      ) from account) as account,
      (select reserved_units from allowance) as reserved_units,
      (select unreserved_units from allowance) as unreserved_units,
      (select unreserved_invalid from allowance) as unreserved_invalid,
      (select count(*)::int from page_keys) as key_count,
      coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', v.id::text,
            'account_id', v.account_id::text,
            'brand', v.brand_name,
            'active_count', coalesce(pc.active_count, 0),
            'prompts', coalesce(pm.prompts, '[]'::jsonb),
            'prompt_status', op.prompt_status,
            'run_id', cr.id::text,
            'manifest_expected', cr.manifest_expected,
            'item_expected', ic.expected,
            'running', ic.running,
            'succeeded', ic.succeeded,
            'absent', ic.absent,
            'failed', ic.failed,
            'pending', ic.pending,
            'blocked', ic.blocked,
            'classified', ic.classified,
            'mentioned', ic.mentioned,
            'first', ev.first,
            'latest', ev.latest,
            'current', ev.current,
            'legacy_present', coalesce(lg.present, false),
            'legacy_dispatched', coalesce(lg.dispatched, false)
          )
          order by v.created_at desc, v.id desc
        )
        from visible v
        left join prompt_counts pc on pc.client_id = v.id
        left join prompt_meta pm on pm.client_id = v.id
        left join onboarding_progress op on op.client_id = v.id and op.account_id = v.account_id
        left join canonical_runs cr on cr.client_id = v.id
        left join item_coverage ic on ic.run_id = cr.id
        cross join lateral (
          select
            (select jsonb_build_object(
              'observationId', u.observation_id::text,
              'week', to_char(u.scan_week, 'YYYY-MM-DD'),
              'runId', u.run_id::text,
              'recordedAt', to_char(u.recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
            ) from pulse_usable_answers u
              where u.account_id = v.account_id and u.client_id = v.id
              order by u.recorded_at asc, u.observation_id asc
              limit 1 offset 0) as first,
            (select jsonb_build_object(
              'observationId', u.observation_id::text,
              'week', to_char(u.scan_week, 'YYYY-MM-DD'),
              'runId', u.run_id::text,
              'recordedAt', to_char(u.recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
            ) from pulse_usable_answers u
              where u.account_id = v.account_id and u.client_id = v.id
              order by u.recorded_at desc nulls last, u.observation_id desc
              limit 1 offset 0) as latest,
            (select jsonb_build_object(
              'observationId', u.observation_id::text,
              'week', to_char(u.scan_week, 'YYYY-MM-DD'),
              'runId', u.run_id::text,
              'recordedAt', to_char(u.recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
            ) from pulse_usable_answers u
              where u.account_id = v.account_id and u.client_id = v.id
                and u.scan_week = ${week}::date
                and (
                  (cr.id is not null and u.run_id = cr.id)
                  or (cr.id is null and u.run_id is null)
                )
              order by u.recorded_at desc nulls last, u.observation_id desc
              limit 1 offset 0) as current
        ) ev
        left join legacy lg on lg.client_id = v.id
      ), '[]'::jsonb) as brands
  `
  const row = rows[0] as Record<string, unknown> | undefined
  if (!row || !asFlag(row.account_exists)) return null
  const account = asRecord(row.account)
  if (!account) failPage()
  const unreservedInvalid = asCount(row.unreserved_invalid)
  const reservedUnits = asCount(row.reserved_units)
  const unreservedUnits = asCount(row.unreserved_units)
  if (unreservedInvalid === null || unreservedInvalid > 0 || reservedUnits === null || unreservedUnits === null) failBudget()
  const reserved = reservedUnits + unreservedUnits
  if (!Number.isSafeInteger(reserved)) failBudget()
  const keyCount = asCount(row.key_count)
  if (keyCount === null) failPage()
  const entitlement = resolveCommercialEntitlement(account as CommercialAccount, now)
  const variants = pulseManifestFor(pulsePlatformsFor(entitlement.features.platform_access))
  const cap = userPulseBudget(entitlement.features.max_brands, variants.length)
  const remaining = Math.max(0, cap - reserved)
  const enabled = isFeatureEnabled('pulse_attempts')
  const canEditPrompts = entitlement.features.edit_prompts === true
  const brands = asJsonArray(row.brands)
  if (!brands) failPage()
  const projected = brands.map(entry => projectBrand(
    entry, accountId, week, remaining, variants.length, enabled, canEditPrompts,
  ))
  const page = { view: 'activation' as const, page: query.page, hasMore: keyCount > PAGE_SIZE, rows: projected }
  return decodeActivationPage(page, accountId, query.page) ?? failPage()
}

function projectBrand(
  entry: unknown,
  accountId: string,
  week: string,
  remaining: number,
  variantCount: number,
  enabled: boolean,
  canEditPrompts: boolean,
) {
  const brand = asRecord(entry) ?? failPage()
  const id = typeof brand.id === 'string' ? brand.id : ''
  const owner = typeof brand.account_id === 'string' ? brand.account_id : ''
  const name = typeof brand.brand === 'string' ? brand.brand : null
  if (!UUID.test(id) || owner.toLowerCase() !== accountId || name === null) failPage()
  const identity: ActivationIdentity = { id, account_id: owner, brand: name, week }
  const activeCount = asCount(brand.active_count)
  const first = asRef(brand.first)
  const latest = asRef(brand.latest)
  const current = asRef(brand.current)
  if (activeCount === null || first === undefined || latest === undefined || current === undefined) {
    return projectActivationRow(identity, null, null)
  }
  const promptRows = asArray(brand.prompts).map(row => asRecord(row) ?? {})
  if (promptRows.length) promptRows[0] = { ...promptRows[0], prompt_status: brand.prompt_status }
  else promptRows.push({ prompt_status: brand.prompt_status })
  const { setup } = monitoringSetupFromRows(promptRows, canEditPrompts)
  setup.active = activeCount
  if (activeCount > MAX_PROMPTS) setup.contextConfirmed = false
  const fetchedPrompts = Math.min(activeCount, MAX_PROMPTS + 1)
  const runId = typeof brand.run_id === 'string' && brand.run_id.length > 0 ? brand.run_id : null
  let currentCanonicalId: string | null = null
  let run: MonitoringRun | null = null
  let manifestLength: number | null = null
  if (runId) {
    const expected = asCount(brand.manifest_expected)
    const itemExpected = asCount(brand.item_expected)
    const succeeded = asCount(brand.succeeded)
    const failed = asCount(brand.failed)
    const pending = asCount(brand.pending)
    const blocked = asCount(brand.blocked)
    const absent = asCount(brand.absent)
    const classified = asCount(brand.classified)
    const mentioned = asCount(brand.mentioned)
    const running = asCount(brand.running)
    if (
      expected === null || itemExpected === null || expected !== itemExpected
      || succeeded === null || failed === null || pending === null || blocked === null
      || absent === null || classified === null || mentioned === null || running === null
    ) return projectActivationRow(identity, null, null)
    try {
      const coverage = coverageFromCounts({
        expected, succeeded, failed, pending, blocked, absent, classified, mentioned,
      })
      if (coverage.status === 'queued' && running > 0) coverage.status = 'running'
      run = { id: runId, week, purpose: 'canonical', coverage }
      currentCanonicalId = runId
      manifestLength = expected
    } catch {
      return projectActivationRow(identity, null, null)
    }
  }
  const evidence: AnswerEvidence = { first, latest, current }
  const availability = derivePulseAvailability({
    enabled,
    variants: variantCount,
    prompts: fetchedPrompts,
    contextConfirmed: setup.contextConfirmed,
    remaining,
    expected: fetchedPrompts * variantCount,
    currentCanonicalId,
    legacyCurrentWeek: asFlag(brand.legacy_present),
    legacyDispatchPending: !currentCanonicalId && !asFlag(brand.legacy_present) && asFlag(brand.legacy_dispatched),
  })
  const facts: MonitoringFacts = {
    week, setup, availability, currentCanonicalId, run, evidence,
  }
  return projectActivationRow(identity, facts, manifestLength)
}
