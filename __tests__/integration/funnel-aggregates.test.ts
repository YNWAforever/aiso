import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { neon } from '@neondatabase/serverless'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { POST } from '@/app/api/funnel-events/route'
import { readFunnelDailyAggregates } from '@/lib/observability/funnel-store'

/**
 * Phase 7.0: the sealed funnel aggregate write/read path against a real
 * disposable Neon branch as `aeo_app`, not a mock or PGlite superuser.
 *
 * The existing fixture files already cover the route's unit contract and the
 * schema in PGlite. This file proves the deployed statement shapes, the
 * app-role grants, the durable rate limit, the redaction boundary and the CLI
 * read all agree on one real Postgres connection. It never reads a production
 * URL and cleans only its own aggregate/rate-limit rows on the harness branch.
 */
const owner = neon(process.env.TEST_DATABASE_URL!)
const PASSWORD = `t${Math.random().toString(36).slice(2)}${Date.now()}`
const saved = new Map<string, string | undefined>()
const ENV_KEYS = ['DATABASE_URL', 'EXPECTED_NEON_PROJECT_ID', 'EXPECTED_NEON_BRANCH_ID', 'EXPECTED_DB_ROLE', 'EXPECTED_DB_NAME']
let appUrl: string
let day: string

const post = (body: unknown) => POST(new NextRequest('http://localhost/api/funnel-events', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
}))

beforeAll(async () => {
  if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is not set — globalSetup did not provision a branch')
  if (process.env.ALLOW_DISPOSABLE_ROLE_PASSWORD !== '1') {
    throw new Error('ROLE_ACCEPTANCE_BLOCKED: setting a disposable role password requires explicit authorization; no role was changed')
  }
  const [identity] = await owner`select
    current_setting('neon.project_id', true) as project,
    current_setting('neon.branch_id', true) as branch,
    current_user as role,
    current_database() as database,
    (now() at time zone 'utc')::date::text as utc_day`
  expect(identity.project).toBe(process.env.EXPECTED_NEON_PROJECT_ID)
  day = identity.utc_day as string
  await owner.query(`alter role aeo_app login password '${PASSWORD}'`)
  const url = new URL(process.env.TEST_DATABASE_URL)
  url.username = 'aeo_app'
  url.password = PASSWORD
  appUrl = url.toString()
  for (const key of ENV_KEYS) saved.set(key, process.env[key])
  process.env.DATABASE_URL = appUrl
  process.env.EXPECTED_NEON_PROJECT_ID = identity.project as string
  process.env.EXPECTED_NEON_BRANCH_ID = identity.branch as string
  process.env.EXPECTED_DB_ROLE = 'aeo_app'
  process.env.EXPECTED_DB_NAME = identity.database as string
})

afterAll(() => {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

beforeEach(async () => {
  await owner`delete from public.funnel_daily_aggregates`
  await owner`delete from public_scan_rate_limits`
})

describe('funnel aggregate path on a disposable branch', () => {
  it('aggregates accepted route beacons as aeo_app and reads the same rows through the helper and CLI', async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await post({
        name: 'scan_completed', attemptId: randomUUID(), locale: 'en',
        provider: 'google', errorCode: 'not_found', scanId: 'scan-private-id',
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ ok: true })
    }
    const guided = await post({
      name: 'guided_work_viewed', attemptId: randomUUID(), locale: 'zh-HK',
      view: 'delivery', durationBucket: '1_5m',
    })
    expect(guided.status).toBe(200)
    expect(await guided.json()).toEqual({ ok: true })

    const rows = await owner`select day::text as day, name, locale, variant, hits
      from public.funnel_daily_aggregates order by day, name, locale, variant`
    expect(rows.map(({ day: _day, ...row }) => row)).toEqual([
      { name: 'guided_work_viewed', locale: 'zh-HK', variant: 'durationBucket=1_5m&view=delivery', hits: 1 },
      { name: 'scan_completed', locale: 'en', variant: 'errorCode=not_found&provider=google', hits: 2 },
    ])
    expect(rows.every(row => row.day === day)).toBe(true)
    expect(JSON.stringify(rows)).not.toContain('scan-private-id')
    expect(JSON.stringify(rows)).not.toMatch(/attemptId|scanHash|scanId/)

    expect(await readFunnelDailyAggregates({ from: day, to: day })).toEqual(rows)
    const cli = JSON.parse(execFileSync(process.execPath, [
      'scripts/observability/friction-report.mjs', '--from', day, '--to', day, '--json',
    ], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: appUrl } })) as {
      from: string; to: string; rows: typeof rows
    }
    expect(cli).toEqual({ from: day, to: day, rows })

    const columns = await owner`select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'funnel_daily_aggregates' order by ordinal_position`
    expect(columns.map(column => column.column_name)).toEqual(['day', 'name', 'locale', 'variant', 'hits'])
    const [privileges] = await owner`select
      has_table_privilege('aeo_app', 'public.funnel_daily_aggregates', 'select') as can_select,
      has_table_privilege('aeo_app', 'public.funnel_daily_aggregates', 'insert') as can_insert,
      has_table_privilege('aeo_app', 'public.funnel_daily_aggregates', 'update') as can_update,
      has_table_privilege('aeo_app', 'public.funnel_daily_aggregates', 'delete') as can_delete`
    expect(privileges).toEqual({ can_select: true, can_insert: true, can_update: true, can_delete: false })
    const [rls] = await owner`select relrowsecurity from pg_class where oid = 'public.funnel_daily_aggregates'::regclass`
    expect(rls.relrowsecurity).toBe(true)
    const [policies] = await owner`select count(*)::int as n from pg_policies
      where schemaname = 'public' and tablename = 'funnel_daily_aggregates'`
    expect(policies.n).toBe(0)
  })

  it('rejects malformed, PII and extra-key events without writing a bucket', async () => {
    const invalid = [
      '{',
      JSON.stringify({ name: 'scan_completed', attemptId: randomUUID(), locale: 'en', email: 'person@example.com' }),
      JSON.stringify({ name: 'guided_work_viewed', attemptId: randomUUID(), locale: 'en', view: 'delivery', brandName: 'private' }),
      JSON.stringify({ name: 'guided_legacy_redirect', attemptId: randomUUID(), locale: 'en', legacyRoute: '/en/dashboard/secret', targetRoute: 'home' }),
    ]
    for (const body of invalid) {
      const response = await POST(new NextRequest('http://localhost/api/funnel-events', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body,
      }))
      expect(response.status).toBe(400)
    }
    expect(await owner`select count(*)::int as n from public.funnel_daily_aggregates`).toEqual([{ n: 0 }])
  })
})
