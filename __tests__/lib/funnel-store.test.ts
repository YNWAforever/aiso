import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FUNNEL_EVENTS, FUNNEL_LOCALES } from '@/lib/funnel-schema'

/**
 * Phase 6.1: `lib/observability/funnel-store.ts` against real Postgres
 * (PGlite) with migration 127 applied and the Neon roles present.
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

import { readFunnelDailyAggregates, recordFunnelAggregate } from '@/lib/observability/funnel-store'

const MIGRATION = readFileSync('supabase/migrations/127_funnel_daily_aggregates.sql', 'utf8')
const q = async (text: string, values: unknown[] = []) => (await state.pg!.query<Record<string, unknown>>(text, values)).rows
const at = (iso: string) => new Date(iso)

beforeAll(async () => {
  state.pg = await PGlite.create()
  await state.pg.exec('create role anon; create role authenticated; create role service_role; create role aeo_app bypassrls;')
  await state.pg.exec(MIGRATION)
})
beforeEach(async () => { await state.pg!.exec('delete from public.funnel_daily_aggregates') })
afterAll(async () => { await state.pg?.close() })

describe('funnel daily aggregates store', () => {
  it('upserts hits per closed bucket and keeps variants apart', async () => {
    const now = at('2026-12-22T10:00:00.000Z')
    const event = { name: 'guided_work_viewed', attemptId: 'a', locale: 'en', view: 'delivery' }
    await recordFunnelAggregate(event, now)
    await recordFunnelAggregate({ ...event, attemptId: 'b' }, now)
    await recordFunnelAggregate({ ...event, view: 'review' }, now)
    expect(await readFunnelDailyAggregates({ from: '2026-12-22', to: '2026-12-22' })).toEqual([
      { day: '2026-12-22', name: 'guided_work_viewed', locale: 'en', variant: 'view=delivery', hits: 2 },
      { day: '2026-12-22', name: 'guided_work_viewed', locale: 'en', variant: 'view=review', hits: 1 },
    ])
  })

  it('reads only the inclusive UTC day range ordered by day, event, locale and variant', async () => {
    await recordFunnelAggregate({ name: 'scan_completed', locale: 'en' }, at('2026-12-23T00:00:00.000Z'))
    await recordFunnelAggregate({ name: 'scan_completed', locale: 'zh-HK' }, at('2026-12-22T12:00:00.000Z'))
    await recordFunnelAggregate({ name: 'scan_completed', locale: 'en' }, at('2026-12-22T08:00:00.000Z'))
    await recordFunnelAggregate({ name: 'fix_opened', locale: 'en' }, at('2026-12-22T08:00:00.000Z'))
    await recordFunnelAggregate({ name: 'scan_completed', locale: 'en' }, at('2026-12-21T23:59:59.000Z'))
    expect((await readFunnelDailyAggregates({ from: '2026-12-22', to: '2026-12-22' })).map(row =>
      `${row.day}|${row.name}|${row.locale}|${row.variant}|${row.hits}`)).toEqual([
      '2026-12-22|fix_opened|en||1',
      '2026-12-22|scan_completed|en||1',
      '2026-12-22|scan_completed|zh-HK||1',
    ])
    await expect(readFunnelDailyAggregates({ from: '2026-12-23', to: '2026-12-22' })).rejects.toThrow(TypeError)
    await expect(readFunnelDailyAggregates({ from: '22-12-2026', to: '2026-12-22' })).rejects.toThrow(TypeError)
    await expect(readFunnelDailyAggregates({ from: '2026-02-30', to: '2026-03-01' })).rejects.toThrow(TypeError)
  })

  it('stores no identifier column and grants only the app role with RLS enabled', async () => {
    const columns = await q(`select column_name, data_type from information_schema.columns
      where table_schema = 'public' and table_name = 'funnel_daily_aggregates' order by ordinal_position`)
    expect(columns.map(column => `${column.column_name}:${column.data_type}`)).toEqual([
      'day:date', 'name:text', 'locale:text', 'variant:text', 'hits:integer',
    ])
    const [privileges] = await q(`select
      has_table_privilege('aeo_app', 'public.funnel_daily_aggregates', 'select') as app_select,
      has_table_privilege('aeo_app', 'public.funnel_daily_aggregates', 'insert') as app_insert,
      has_table_privilege('aeo_app', 'public.funnel_daily_aggregates', 'update') as app_update,
      has_table_privilege('aeo_app', 'public.funnel_daily_aggregates', 'delete') as app_delete,
      has_table_privilege('anon', 'public.funnel_daily_aggregates', 'select') as anon_select,
      has_table_privilege('anon', 'public.funnel_daily_aggregates', 'insert') as anon_insert,
      has_table_privilege('authenticated', 'public.funnel_daily_aggregates', 'select') as authenticated_select,
      has_table_privilege('authenticated', 'public.funnel_daily_aggregates', 'insert') as authenticated_insert,
      has_table_privilege('service_role', 'public.funnel_daily_aggregates', 'select') as service_role_select,
      has_table_privilege('service_role', 'public.funnel_daily_aggregates', 'insert') as service_role_insert`)
    expect(privileges).toEqual({
      app_select: true, app_insert: true, app_update: true, app_delete: false,
      anon_select: false, anon_insert: false,
      authenticated_select: false, authenticated_insert: false,
      service_role_select: false, service_role_insert: false,
    })
    const [rls] = await q(`select relrowsecurity from pg_class where oid = 'public.funnel_daily_aggregates'::regclass`)
    expect(rls?.relrowsecurity).toBe(true)
    const [policies] = await q(`select count(*)::int as n from pg_policies where schemaname = 'public' and tablename = 'funnel_daily_aggregates'`)
    expect(policies?.n).toBe(0)
  })

  it('refuses rows outside the closed constraints', async () => {
    const invalid = [
      `insert into public.funnel_daily_aggregates (day, name, locale) values ('2026-12-22', 'Upper', 'en')`,
      `insert into public.funnel_daily_aggregates (day, name, locale) values ('2026-12-22', 'scan_completed', 'fr')`,
      `insert into public.funnel_daily_aggregates (day, name, locale, variant) values ('2026-12-22', 'scan_completed', 'en', 'view=a b')`,
      `insert into public.funnel_daily_aggregates (day, name, locale, variant) values ('2026-12-22', 'scan_completed', 'en', 'View=delivery')`,
      `insert into public.funnel_daily_aggregates (day, name, locale, variant) values ('2026-12-22', 'scan_completed', 'en', 'view=')`,
      `insert into public.funnel_daily_aggregates (day, name, locale, variant) values ('2026-12-22', 'scan_completed', 'en', 'view=a&&view=b')`,
      `insert into public.funnel_daily_aggregates (day, name, locale, variant) values ('2026-12-22', 'scan_completed', 'en', '${'v'.repeat(241)}')`,
      `insert into public.funnel_daily_aggregates (day, name, locale, hits) values ('2026-12-22', 'scan_completed', 'en', 0)`,
    ]
    for (const statement of invalid) await expect(q(statement), statement.slice(0, 90)).rejects.toThrow()
  })

  it('accepts every sealed event name and locale and every canonical variant shape', async () => {
    for (const name of FUNNEL_EVENTS) {
      for (const locale of FUNNEL_LOCALES) {
        await q(`insert into public.funnel_daily_aggregates (day, name, locale, variant) values ('2026-12-22', $1, $2, '')`, [name, locale])
      }
    }
    for (const variant of [
      'durationBucket=1_5m&view=delivery',
      'actionKind=work&evidenceState=not_measured',
      'legacyRoute=reports-this-month&targetRoute=reports-this-month',
      'errorCode=rate_limited&provider=magic_link',
    ]) {
      await q(`insert into public.funnel_daily_aggregates (day, name, locale, variant) values ('2026-12-22', 'scan_completed', 'en', $1)`, [variant])
    }
    const [count] = await q('select count(*)::int as n from public.funnel_daily_aggregates')
    expect(count?.n).toBe(FUNNEL_EVENTS.length * FUNNEL_LOCALES.length + 4)
  })

  it('ignores events outside the sealed vocabulary without writing', async () => {
    await recordFunnelAggregate({ name: 'not_an_event', locale: 'en' }, at('2026-12-22T10:00:00.000Z'))
    await recordFunnelAggregate({ name: 'scan_completed', locale: 'fr' }, at('2026-12-22T10:00:00.000Z'))
    expect(Number((await q('select count(*)::int as n from public.funnel_daily_aggregates'))[0]?.n)).toBe(0)
  })
})
