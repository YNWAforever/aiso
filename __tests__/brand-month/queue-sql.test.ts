import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Retainer OS Slice B: lib/brand-month/queue.ts on real Postgres (PGlite), with
 * migration 097 and minimal shapes of the source tables. Dates are in 2025 so
 * 097's `as_of <= taken_at` CHECK holds against the real clock.
 */

const state = vi.hoisted(() => ({ pg: null as PGlite | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', async () => {
  const { neon, SqlTemplate } = await import('@neondatabase/serverless')
  const neonTag = neon('postgresql://unused@localhost/unused')
  const parameterize = (statement: ReturnType<typeof neonTag>) => {
    const data = statement.queryData
    return data instanceof SqlTemplate ? data.toParameterizedQuery() : data
  }
  const tag = (parts: TemplateStringsArray, ...values: unknown[]) => {
    const statement = neonTag(parts, ...values)
    statement.then = (resolve, reject) => {
      const { query, params } = parameterize(statement)
      return state.pg!.query<Record<string, unknown>>(query, params).then(result => result.rows).then(resolve, reject)
    }
    return statement
  }
  return { db: () => tag }
})

import { loadDueMonthBrands, readMonthQueue } from '@/lib/brand-month/queue'

const account = '10000000-0000-4000-8000-000000000001'
const other = '10000000-0000-4000-8000-000000000002'
const bakery = '30000000-0000-4000-8000-000000000001'
const cafe = '30000000-0000-4000-8000-000000000002'
const foreign = '30000000-0000-4000-8000-000000000003'
const item = '40000000-0000-4000-8000-000000000001'
const v1 = '50000000-0000-4000-8000-000000000001', v2 = '50000000-0000-4000-8000-000000000002'
const job = '60000000-0000-4000-8000-000000000001'
const checkId = '70000000-0000-4000-8000-000000000001'
const laterCheckId = '70000000-0000-4000-8000-000000000002'
const foreignCheckId = '70000000-0000-4000-8000-000000000003'
const wrongScopeCheckId = '70000000-0000-4000-8000-000000000004'
const jobCheckId = '70000000-0000-4000-8000-000000000005'
const hash = 'a'.repeat(64)
const NOW = new Date('2025-11-06T04:00:00Z')
const q = async (text: string, values: unknown[] = []) => (await state.pg!.query(text, values)).rows as Record<string, unknown>[]
const row = async (clientId: string, now = NOW) => (await readMonthQueue(account, now)).find(r => r.clientId === clientId)!

const legacySchema = `
  create table accounts(id uuid primary key, plan text, status text, stripe_subscription_id text, trial_ends_at timestamptz,
    override_plan text, override_expires_at timestamptz);
  create table clients(id uuid primary key, account_id uuid not null references accounts(id), brand_name text, domain text, unique (id, account_id));
  create table work_item_versions(id uuid primary key, account_id uuid, client_id uuid, work_item_id uuid, version_number int, content_hash text);
  create table work_item_decisions(id uuid primary key default gen_random_uuid(), account_id uuid, client_id uuid, version_id uuid, content_hash text, decision text);
  create table site_edit_jobs(id uuid primary key, account_id uuid, client_id uuid);
  create table site_edit_job_events(job_id uuid, account_id uuid, seq int, kind text, created_at timestamptz);
  create table site_edit_receipts(job_id uuid, account_id uuid, status text);
  create table work_item_delivery_events(id uuid primary key default gen_random_uuid(), account_id uuid, kind text, site_edit_job_id uuid, target_attestation_id uuid);
  create table prompt_bank(id uuid primary key default gen_random_uuid(), client_id uuid, is_active boolean, purpose text not null default 'monitor');
  create table pulse_weekly_summary(client_id uuid, scan_week date, platform text);
  create table search_console_bindings(account_id uuid, client_id uuid, bound_at timestamptz);
  create table search_console_daily(account_id uuid, client_id uuid, synced_at timestamptz);
  create table client_reports(id uuid primary key default gen_random_uuid(), account_id uuid, client_id uuid, kind text not null default 'scan',
    report_month date, status text not null default 'draft', latest_version_id uuid, published_version_id uuid);
  create table client_report_versions(id uuid primary key default gen_random_uuid(), report_id uuid, account_id uuid, client_id uuid, version_number int);
  create table client_report_reviews(id uuid primary key default gen_random_uuid(), account_id uuid, client_id uuid, report_id uuid, version_id uuid,
    decision text, decided_at timestamptz default now(), unique (report_id, version_id));
`
const optInSchema = `
  alter table site_edit_jobs add column work_item_id uuid, add column version_id uuid, add column content_hash text;
  alter table work_item_delivery_events add column client_id uuid, add column work_item_id uuid, add column version_id uuid,
    add column content_hash text, add column provenance text, add column site_edit_live_check_id uuid;
  create table site_edit_live_checks(id uuid primary key default gen_random_uuid(), job_id uuid, account_id uuid, client_id uuid,
    work_item_id uuid, version_id uuid, content_hash text, outcome text);
`

async function seedQueueAccounts() {
  await q(`insert into accounts values ($1, 'pro', 'active', 'sub_1', null, null, null), ($2, 'free', 'active', null, null, null, null)`, [account, other])
  await q(`insert into clients values ($1, $2, 'Bakery', 'bakery.hk'), ($3, $2, 'Cafe', 'cafe.hk'), ($4, $5, 'Foreign', 'f.hk')`, [bakery, account, cafe, foreign, other])
}

beforeAll(async () => {
  state.pg = await PGlite.create()
  // Neon's session timezone is UTC. PGlite otherwise inherits the host's, so a
  // date-only literal inserted into timestamptz (`'2025-11-05'`) would mean
  // local midnight and this suite would fail on any host east or west of UTC.
  await state.pg.exec("set time zone 'UTC'")
  await state.pg.exec(legacySchema)
  await state.pg.exec(optInSchema)
  await state.pg.exec(readFileSync('supabase/migrations/097_brand_month_snapshots.sql', 'utf8'))
  await seedQueueAccounts()
})

beforeEach(async () => {
  await state.pg!.exec(`delete from work_item_versions; delete from work_item_decisions; delete from site_edit_jobs; delete from site_edit_job_events;
    delete from site_edit_receipts; delete from site_edit_live_checks; delete from work_item_delivery_events; delete from prompt_bank; delete from pulse_weekly_summary;
    delete from search_console_bindings; delete from search_console_daily; delete from brand_month_snapshots;
    delete from client_report_reviews; delete from client_report_versions; delete from client_reports`)
})
afterEach(() => { vi.unstubAllEnvs() })
afterAll(async () => { await state.pg?.close() })

describe('readMonthQueue', () => {
  it('lists only this account\'s brands, in name order', async () => {
    expect((await readMonthQueue(account, NOW)).map(r => r.brandName)).toEqual(['Bakery', 'Cafe'])
  })

  it('reads the pre-125 minimal fixture with the flag off and no live-check relation or columns', async () => {
    const current = state.pg
    const legacy = await PGlite.create()
    state.pg = legacy
    try {
      await legacy.exec("set time zone 'UTC'")
      await legacy.exec(legacySchema)
      await legacy.exec(readFileSync('supabase/migrations/097_brand_month_snapshots.sql', 'utf8'))
      await seedQueueAccounts()
      await q('insert into site_edit_jobs (id, account_id, client_id) values ($1, $2, $3)', [job, account, bakery])
      await q(`insert into site_edit_job_events values ($1, $2, 1, 'claim', '2025-11-03'), ($1, $2, 2, 'sent', '2025-11-03')`, [job, account])
      vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', undefined)
      expect((await row(bakery)).editsUnverified).toBe(1)
      const [verified] = await q(`insert into work_item_delivery_events (account_id, kind, site_edit_job_id)
        values ($1, 'attest', $2) returning id`, [account, job])
      expect((await row(bakery)).editsUnverified).toBe(0)
      await q(`insert into work_item_delivery_events (account_id, kind, target_attestation_id)
        values ($1, 'withdraw', $2)`, [account, verified.id])
      expect((await row(bakery)).editsUnverified).toBe(1)
    } finally {
      state.pg = current
      await legacy.close()
    }
  })

  it('counts an approval as waiting only on a work item\'s latest version', async () => {
    await q(`insert into work_item_versions values ($1, $2, $3, $4, 1, 'h1'), ($5, $2, $3, $4, 2, 'h2')`, [v1, account, bakery, item, v2])
    await q(`insert into work_item_decisions (account_id, client_id, version_id, content_hash, decision) values ($1, $2, $3, 'h1', 'approved')`, [account, bakery, v1])
    expect((await row(bakery)).approvalsWaiting).toBe(1)
    await q(`insert into work_item_decisions (account_id, client_id, version_id, content_hash, decision) values ($1, $2, $3, 'h2', 'changes_requested')`, [account, bakery, v2])
    expect((await row(bakery)).approvalsWaiting).toBe(0)
  })

  it('keeps a sent edit unverified until a standing verified attestation, and drops a refused one', async () => {
    await q('insert into site_edit_jobs (id, account_id, client_id) values ($1, $2, $3)', [job, account, bakery])
    await q(`insert into site_edit_job_events values ($1, $2, 1, 'claim', '2025-11-03'), ($1, $2, 2, 'sent', '2025-11-03')`, [job, account])
    expect((await row(bakery)).editsUnverified).toBe(1)
    const [att] = await q(`insert into work_item_delivery_events (account_id, kind, site_edit_job_id) values ($1, 'attest', $2) returning id`, [account, job])
    expect((await row(bakery)).editsUnverified).toBe(0)
    await q(`insert into work_item_delivery_events (account_id, kind, target_attestation_id) values ($1, 'withdraw', $2)`, [account, att.id])
    expect((await row(bakery)).editsUnverified).toBe(1)
    await q(`insert into site_edit_receipts values ($1, $2, 'rejected')`, [job, account])
    expect((await row(bakery)).editsUnverified).toBe(0)
  })

  it('honours a standing same-identity direct check link only when enabled and reopens after withdrawal', async () => {
    await q(`insert into site_edit_jobs (id, account_id, client_id, work_item_id, version_id, content_hash)
      values ($1, $2, $3, $4, $5, $6)`, [job, account, bakery, item, v1, hash])
    await q(`insert into site_edit_job_events values ($1, $2, 1, 'claim', '2025-11-03'), ($1, $2, 2, 'sent', '2025-11-03')`, [job, account])
    await q(`insert into site_edit_live_checks
      (id, job_id, account_id, client_id, work_item_id, version_id, content_hash, outcome)
      values ($1, null, $2, $3, $4, $5, $6, 'found')`, [checkId, account, bakery, item, v1, hash])
    const [verified] = await q(`insert into work_item_delivery_events
      (account_id, client_id, work_item_id, version_id, content_hash, kind, provenance, site_edit_live_check_id)
      values ($1, $2, $3, $4, $5, 'attest', 'verified_live', $6) returning id`, [account, bakery, item, v1, hash, checkId])

    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', undefined)
    expect((await row(bakery)).editsUnverified).toBe(1)
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '0')
    expect((await row(bakery)).editsUnverified).toBe(1)
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')
    expect((await row(bakery)).editsUnverified).toBe(0)

    await q(`insert into site_edit_live_checks
      (id, job_id, account_id, client_id, work_item_id, version_id, content_hash, outcome)
      values ($1, null, $2, $3, $4, $5, $6, 'missing')`, [laterCheckId, account, bakery, item, v1, hash])
    expect((await row(bakery)).editsUnverified).toBe(0)

    await q(`insert into work_item_delivery_events
      (account_id, client_id, work_item_id, version_id, content_hash, kind, provenance, target_attestation_id)
      values ($1, $2, $3, $4, $5, 'withdraw', 'self_reported', $6)`, [account, bakery, item, v1, hash, verified.id])
    expect((await row(bakery)).editsUnverified).toBe(1)
  })

  it('never counts a foreign, mismatched, non-direct or manual link as direct verification', async () => {
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')
    await q(`insert into site_edit_jobs (id, account_id, client_id, work_item_id, version_id, content_hash)
      values ($1, $2, $3, $4, $5, $6)`, [job, account, bakery, item, v1, hash])
    await q(`insert into site_edit_job_events values ($1, $2, 1, 'claim', '2025-11-03'), ($1, $2, 2, 'sent', '2025-11-03')`, [job, account])

    await q(`insert into work_item_delivery_events
      (account_id, client_id, work_item_id, version_id, content_hash, kind, provenance)
      values ($1, $2, $3, $4, $5, 'attest', 'self_reported')`, [account, bakery, item, v1, hash])
    expect((await row(bakery)).editsUnverified).toBe(1)

    await q(`insert into site_edit_live_checks
      (id, job_id, account_id, client_id, work_item_id, version_id, content_hash, outcome)
      values ($1, null, $2, $3, $4, $5, $6, 'found')`, [checkId, account, bakery, item, v1, hash])
    await q(`insert into work_item_delivery_events
      (account_id, client_id, work_item_id, version_id, content_hash, kind, provenance, site_edit_live_check_id)
      values ($1, $2, $3, $4, $5, 'attest', 'verified_live', $6)`, [account, cafe, item, v1, hash, checkId])
    expect((await row(bakery)).editsUnverified).toBe(1)

    await q(`insert into site_edit_live_checks
      (id, job_id, account_id, client_id, work_item_id, version_id, content_hash, outcome)
      values ($1, null, $2, $3, $4, $5, $6, 'found')`, [foreignCheckId, other, foreign, item, v2, hash])
    await q(`insert into work_item_delivery_events
      (account_id, client_id, work_item_id, version_id, content_hash, kind, provenance, site_edit_live_check_id)
      values ($1, $2, $3, $4, $5, 'attest', 'verified_live', $6)`, [other, foreign, item, v2, hash, foreignCheckId])
    expect((await row(bakery)).editsUnverified).toBe(1)

    await q(`insert into site_edit_live_checks
      (id, job_id, account_id, client_id, work_item_id, version_id, content_hash, outcome)
      values ($1, null, $2, $3, $4, $5, $6, 'found')`, [wrongScopeCheckId, other, foreign, item, v2, hash])
    await q(`insert into work_item_delivery_events
      (account_id, client_id, work_item_id, version_id, content_hash, kind, provenance, site_edit_live_check_id)
      values ($1, $2, $3, $4, $5, 'attest', 'verified_live', $6)`, [account, bakery, item, v1, hash, wrongScopeCheckId])
    expect((await row(bakery)).editsUnverified).toBe(1)

    await q(`insert into site_edit_live_checks
      (id, job_id, account_id, client_id, work_item_id, version_id, content_hash, outcome)
      values ($1, $2, $3, $4, $5, $6, $7, 'found')`, [jobCheckId, job, account, bakery, item, v1, hash])
    await q(`insert into work_item_delivery_events
      (account_id, client_id, work_item_id, version_id, content_hash, kind, provenance, site_edit_live_check_id)
      values ($1, $2, $3, $4, $5, 'attest', 'verified_live', $6)`, [account, bakery, item, v1, hash, jobCheckId])
    expect((await row(bakery)).editsUnverified).toBe(1)
  })

  it('counts sends with the cap\'s own rule, this Hong Kong month only', async () => {
    for (let i = 0; i < 8; i++) {
      const id = `60000000-0000-4000-8000-00000000010${i}`
      await q('insert into site_edit_jobs (id, account_id, client_id) values ($1, $2, $3)', [id, account, bakery])
      await q(`insert into site_edit_job_events values ($1, $2, 1, 'claim', '2025-11-02'), ($1, $2, 2, $3, '2025-11-02')`, [id, account, i < 7 ? 'sent' : 'failed'])
    }
    await q('insert into site_edit_jobs (id, account_id, client_id) values ($1, $2, $3)', [job, account, bakery])
    await q(`insert into site_edit_job_events values ($1, $2, 1, 'claim', '2025-10-31T15:00:00Z')`, [job, account])
    expect(await row(bakery)).toMatchObject({ monthSends: 7, nearCap: false })
    await q(`insert into site_edit_job_events values ($1, $2, 2, 'claim', '2025-11-04')`, [job, account])
    expect(await row(bakery)).toMatchObject({ monthSends: 8, nearCap: true })
  })

  it('does not count a buying question as an active monitored question', async () => {
    await q("insert into prompt_bank (client_id, is_active, purpose) values ($1, true, 'outreach')", [bakery])
    expect(await row(bakery)).toMatchObject({ activeQuestions: 0, pulseOverdue: false })
  })

  it('calls Pulse overdue only for a brand that has active questions', async () => {
    expect(await row(bakery)).toMatchObject({ activeQuestions: 0, pulseOverdue: false, lastPulseWeek: null })
    await q('insert into prompt_bank (client_id, is_active) values ($1, true)', [bakery])
    expect((await row(bakery)).pulseOverdue).toBe(true)
    await q(`insert into pulse_weekly_summary values ($1, '2025-10-20', 'gpt-4o')`, [bakery])
    expect(await row(bakery)).toMatchObject({ pulseOverdue: true, lastPulseWeek: '2025-10-20' })
    await q(`insert into pulse_weekly_summary values ($1, '2025-10-27', 'gpt-4o'), ($1, '2025-11-03', null)`, [bakery])
    expect(await row(bakery)).toMatchObject({ pulseOverdue: false, lastPulseWeek: '2025-10-27' })
  })

  it('reads Search Console as not connected, stale or fresh under the current binding', async () => {
    expect((await row(bakery)).searchConsole).toBe('not_connected')
    await q(`insert into search_console_bindings values ($1, $2, '2025-10-01')`, [account, bakery])
    await q(`insert into search_console_daily values ($1, $2, '2025-09-30')`, [account, bakery])
    expect(await row(bakery)).toMatchObject({ searchConsole: 'stale', lastSync: null })
    await q(`insert into search_console_daily values ($1, $2, '2025-11-01')`, [account, bakery])
    expect((await row(bakery)).searchConsole).toBe('stale')
    await q(`insert into search_console_daily values ($1, $2, '2025-11-05')`, [account, bakery])
    expect(await row(bakery)).toMatchObject({ searchConsole: 'ok', lastSync: '2025-11-05T00:00:00.000Z' })
  })

  it('flags a missing opening, and last month\'s closing only once it is due', async () => {
    expect((await row(bakery)).snapshotsPending).toBe(true)
    await q(`insert into brand_month_snapshots (account_id, client_id, month, kind, as_of, figures) values ($1, $2, '2025-11-01', 'opening', '2025-10-31T16:00:00Z', '{}')`, [account, bakery])
    expect((await row(bakery, new Date('2025-11-03T00:00:00Z'))).snapshotsPending).toBe(false)
    expect((await row(bakery)).snapshotsPending).toBe(true)
    await q(`insert into brand_month_snapshots (account_id, client_id, month, kind, as_of, figures) values ($1, $2, '2025-10-01', 'closing', '2025-10-31T16:00:00Z', '{}')`, [account, bakery])
    expect((await row(bakery)).snapshotsPending).toBe(false)
  })
})

describe('monthly close', () => {
  const reportId = '80000000-0000-4000-8000-000000000001'
  const rv1 = '81000000-0000-4000-8000-000000000001', rv2 = '81000000-0000-4000-8000-000000000002'
  const seedReport = async ({ clientId = bakery, status = 'draft', latest = rv1, published = null as string | null, month = '2025-11-01' } = {}) => {
    await q(`insert into client_reports (id, account_id, client_id, kind, report_month, status, latest_version_id, published_version_id)
      values ($1, $2, $3, 'monthly', $4::date, $5, $6, $7)`, [reportId, account, clientId, month, status, latest, published])
    await q(`insert into client_report_versions (id, report_id, account_id, client_id, version_number)
      values ($1, $3, $4, $5, 1), ($2, $3, $4, $5, 2)`, [rv1, rv2, reportId, account, clientId])
  }
  const decide = async (versionId: string, decision: 'approved' | 'changes_requested') => {
    await q(`insert into client_report_reviews (account_id, client_id, report_id, version_id, decision) values ($1, $2, $3, $4, $5)`,
      [account, bakery, reportId, versionId, decision])
  }

  it('reports not_started for the current Hong Kong month when no report exists', async () => {
    expect(await row(bakery)).toMatchObject({ reportMonth: '2025-11', monthlyClose: 'not_started' })
  })

  it('reads a draft and then changes requested on the latest version', async () => {
    await seedReport()
    expect((await row(bakery)).monthlyClose).toBe('draft')
    await decide(rv1, 'changes_requested')
    expect((await row(bakery)).monthlyClose).toBe('changes_requested')
  })

  it('reads approved only from a decision on the latest version', async () => {
    await seedReport()
    await decide(rv1, 'approved')
    expect((await row(bakery)).monthlyClose).toBe('approved')
  })

  it('keeps an older approval off a newer version and shows that version awaiting review', async () => {
    await seedReport({ status: 'published', latest: rv2, published: rv1 })
    await decide(rv1, 'approved')
    expect((await row(bakery)).monthlyClose).toBe('awaiting_review')
  })

  it('reads a newer draft after publishing as draft when no review happened on it', async () => {
    await seedReport({ status: 'published', latest: rv2, published: rv1 })
    expect((await row(bakery)).monthlyClose).toBe('draft')
  })

  it('reads published only when the shared version is the latest version', async () => {
    await seedReport({ status: 'published', latest: rv1, published: rv1 })
    expect((await row(bakery)).monthlyClose).toBe('published')
    await decide(rv1, 'approved')
    expect((await row(bakery)).monthlyClose).toBe('published')
  })

  it('reads revoked when sharing was stopped', async () => {
    await seedReport({ status: 'revoked', latest: rv1, published: rv1 })
    expect((await row(bakery)).monthlyClose).toBe('revoked')
  })

  it('ignores a report from another month and keeps the brand scope', async () => {
    await seedReport({ month: '2025-10-01' })
    expect((await row(bakery)).monthlyClose).toBe('not_started')
    await q(`update client_reports set report_month = '2025-11-01' where id = $1`, [reportId])
    expect((await row(bakery)).monthlyClose).toBe('draft')
    expect((await row(cafe)).monthlyClose).toBe('not_started')
  })

  it('does not let another account\'s report reach this account\'s rows', async () => {
    await q(`insert into client_reports (id, account_id, client_id, kind, report_month, status, latest_version_id, published_version_id)
      values ($1, $2, $3, 'monthly', '2025-11-01', 'draft', $4, null)`, [reportId, other, foreign, rv1])
    await q(`insert into client_report_versions (id, report_id, account_id, client_id, version_number) values ($1, $2, $3, $4, 1)`,
      [rv1, reportId, other, foreign])
    await q(`insert into client_report_reviews (account_id, client_id, report_id, version_id, decision) values ($1, $2, $3, $4, 'approved')`,
      [other, foreign, reportId, rv1])
    expect((await readMonthQueue(account, NOW)).map(r => [r.brandName, r.monthlyClose])).toEqual([['Bakery', 'not_started'], ['Cafe', 'not_started']])
  })
})

describe('loadDueMonthBrands', () => {
  it('selects brands of every account missing a due snapshot, with the account fields entitlement needs', async () => {
    const due = await loadDueMonthBrands(NOW, 10)
    expect(due.map(d => d.clientId).sort()).toEqual([bakery, cafe, foreign].sort())
    expect(due.find(d => d.clientId === foreign)!.account).toMatchObject({ plan: 'free', status: 'active' })
    for (const [month, kind, asOf] of [['2025-11-01', 'opening', '2025-10-31T16:00:00Z'], ['2025-10-01', 'closing', '2025-10-31T16:00:00Z']]) {
      await q(`insert into brand_month_snapshots (account_id, client_id, month, kind, as_of, figures) values ($1, $2, $3, $4, $5, '{}')`, [account, bakery, month, kind, asOf])
    }
    expect((await loadDueMonthBrands(NOW, 10)).map(d => d.clientId)).not.toContain(bakery)
    expect(await loadDueMonthBrands(NOW, 1)).toHaveLength(1)
    // Keyset paging: everything after the cursor, never the cursor itself.
    expect((await loadDueMonthBrands(NOW, 10, cafe)).map(d => d.clientId)).toEqual([foreign])
    expect(await loadDueMonthBrands(NOW, 10, foreign)).toEqual([])
  })
})
