import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it } from 'vitest'
import {
  PILOT_MODEL,
  PILOT_PLATFORM,
} from '@/lib/pulse/pilot/contract'
import { loadPhase9Facts, type Phase9Sql } from '@/lib/operator/phase9-db'

const ACCOUNT = '10000000-0000-4000-8000-000000000091'
const OTHER_ACCOUNT = '10000000-0000-4000-8000-000000000092'
const BRAND_A = '20000000-0000-4000-8000-000000000091'
const BRAND_B = '20000000-0000-4000-8000-000000000092'
const OUTSIDER = '20000000-0000-4000-8000-000000000093'
const START = '2026-12-07T00:00:00Z'
const START_MS = Date.parse(START)
const END_MS = START_MS + 28 * 24 * 60 * 60 * 1000
const WINDOW = {
  clientIds: [BRAND_A, BRAND_B] as const,
  startAt: new Date(START_MS).toISOString(),
  startMs: START_MS,
  endMs: END_MS,
}
const DDL = `
  create table clients(id uuid primary key, account_id uuid not null);
  create table pulse_runs(
    id uuid primary key default gen_random_uuid(), account_id uuid not null, client_id uuid not null,
    scan_week date not null, purpose text not null default 'canonical', status text not null default 'queued',
    manifest jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
  );
  create table pulse_run_items(
    id uuid primary key default gen_random_uuid(), run_id uuid not null, account_id uuid not null,
    client_id uuid not null, platform text not null, model_id text not null
  );
  create table pulse_item_attempts(
    id uuid primary key default gen_random_uuid(), item_id uuid not null, account_id uuid not null,
    client_id uuid not null, started_at timestamptz not null default now(), cost_usd numeric
  );
  create table pulse_classification_attempts(
    id uuid primary key default gen_random_uuid(), item_id uuid not null, account_id uuid not null,
    client_id uuid not null, started_at timestamptz not null default now(), usage jsonb
  );
  create table pulse_weekly_summary(
    id uuid primary key default gen_random_uuid(), client_id uuid not null, scan_week date not null, platform text
  );
  create table funnel_daily_aggregates(
    day date not null, name text not null, locale text not null, variant text not null default '',
    hits integer not null default 1
  );
`

const validManifest = {
  items: Array.from({ length: 8 }, (_, index) => ({
    promptId: randomUUID(), question: `Question ${index}`, platform: PILOT_PLATFORM, model: PILOT_MODEL,
  })),
}

async function withDb<T>(run: (pg: PGlite, sql: Phase9Sql, queries: string[]) => Promise<T>): Promise<T> {
  const pg = await PGlite.create()
  await pg.exec(DDL)
  const queries: string[] = []
  const sql: Phase9Sql = (strings, ...values) => {
    const text = strings.reduce((result, part, index) => result + (index ? `$${index}` : '') + part, '')
    queries.push(text)
    return pg.query<Record<string, unknown>>(text, values).then(result => result.rows)
  }
  try { return await run(pg, sql, queries) } finally { await pg.close() }
}

const insert = (pg: PGlite, text: string, values: unknown[] = []) => pg.query(text, values).then(result => result.rows)

async function seedClients(pg: PGlite) {
  await insert(pg, `insert into clients(id,account_id) values($1,$2),($3,$2),($4,$5)`, [BRAND_A, ACCOUNT, BRAND_B, OUTSIDER, OTHER_ACCOUNT])
}

async function addRun(
  pg: PGlite,
  input: { clientId: string; accountId?: string; scanWeek: string; purpose?: string; status?: string; createdAt: string; manifest?: unknown; id?: string },
) {
  const id = input.id ?? randomUUID()
  await insert(pg, `insert into pulse_runs(id,account_id,client_id,scan_week,purpose,status,manifest,created_at)
    values($1,$2,$3,$4::date,$5,$6,$7::jsonb,$8::timestamptz)`, [
    id, input.accountId ?? ACCOUNT, input.clientId, input.scanWeek, input.purpose ?? 'canonical', input.status ?? 'completed',
    JSON.stringify(input.manifest ?? validManifest), input.createdAt,
  ])
  return id
}

async function addItem(pg: PGlite, input: { runId: string; clientId: string; platform?: string; model?: string; accountId?: string }) {
  const id = randomUUID()
  await insert(pg, `insert into pulse_run_items(id,run_id,account_id,client_id,platform,model_id)
    values($1,$2,$3,$4,$5,$6)`, [
    id, input.runId, input.accountId ?? ACCOUNT, input.clientId, input.platform ?? PILOT_PLATFORM, input.model ?? PILOT_MODEL,
  ])
  return id
}

async function addAttempt(pg: PGlite, input: {
  itemId: string; clientId: string; startedAt: string; costUsd?: number | null; accountId?: string
}) {
  await insert(pg, `insert into pulse_item_attempts(item_id,account_id,client_id,started_at,cost_usd)
    values($1,$2,$3,$4::timestamptz,$5)`, [
    input.itemId, input.accountId ?? ACCOUNT, input.clientId, input.startedAt, input.costUsd ?? null,
  ])
}

async function addClassification(pg: PGlite, input: {
  itemId: string; clientId: string; startedAt: string; usage?: unknown; accountId?: string
}) {
  await insert(pg, `insert into pulse_classification_attempts(item_id,account_id,client_id,started_at,usage)
    values($1,$2,$3,$4::timestamptz,$5::jsonb)`, [
    input.itemId, input.accountId ?? ACCOUNT, input.clientId, input.startedAt,
    input.usage === undefined ? null : JSON.stringify(input.usage),
  ])
}

describe('Phase 9 read-only fact loader', () => {
  it('loads per-brand runs, summarized runs, attempt cost/ceiling totals and friction hits with SELECT-only SQL', async () => {
    await withDb(async (pg, sql, queries) => {
      await seedClients(pg)
      for (const clientId of [BRAND_A, BRAND_B]) {
        for (const [index, scanWeek] of ['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28'].entries()) {
          const createdAt = `2026-12-${String(10 + index * 7).padStart(2, '0')}T10:00:00Z`
          const runId = await addRun(pg, { clientId, scanWeek, createdAt })
          await insert(pg, `insert into pulse_weekly_summary(client_id,scan_week,platform) values($1,$2::date,null)`, [clientId, scanWeek])
          const itemId = await addItem(pg, { runId, clientId })
          if (clientId === BRAND_A && index === 0) {
            await addAttempt(pg, { itemId, clientId, startedAt: createdAt, costUsd: 0.1 })
            await addAttempt(pg, { itemId, clientId, startedAt: createdAt, costUsd: null })
            await addAttempt(pg, { itemId, clientId, startedAt: createdAt, costUsd: 0 })
            await addClassification(pg, { itemId, clientId, startedAt: createdAt, usage: { costUsd: 0.02 } })
            await addClassification(pg, { itemId, clientId, startedAt: createdAt, usage: null })
            await addClassification(pg, { itemId, clientId, startedAt: createdAt, usage: { costUsd: 0 } })
          }
        }
      }
      // Outside-window run and summary must not count; a non-null summary does not summarize.
      const oldRun = await addRun(pg, { clientId: BRAND_A, scanWeek: '2026-11-30', createdAt: '2026-11-30T10:00:00Z' })
      await insert(pg, `insert into pulse_weekly_summary(client_id,scan_week,platform) values($1,'2026-11-30',null)`, [BRAND_A])
      await addItem(pg, { runId: oldRun, clientId: BRAND_A })
      await insert(pg, `insert into pulse_weekly_summary(client_id,scan_week,platform) values($1,'2026-12-14','gemini-flash')`, [BRAND_B])

      await insert(pg, `insert into funnel_daily_aggregates(day,name,locale,variant,hits)
        values('2026-12-07','scan_started','en','',3),('2026-12-27','scan_completed','zh-HK','',4),
          ('2026-12-28','scan_completed','en','',1),('2026-12-06','scan_started','en','',50),('2027-01-04','scan_completed','en','',70)`)

      const loaded = await loadPhase9Facts(sql, WINDOW)
      expect(loaded.facts).toEqual({
        collectionAttempts: 3,
        classificationAttempts: 3,
        collectionKnownMicros: 100_000,
        collectionHeldMicros: 600_000,
        classificationKnownMicros: 20_000,
        classificationHeldMicros: 100_000,
        brands: [
          { completedCanonicalRuns: 4, summarizedCanonicalRuns: 4 },
          { completedCanonicalRuns: 4, summarizedCanonicalRuns: 4 },
        ],
        nonCohortAttempts: 0,
        nonCanonicalAttempts: 0,
        nonGeminiAttempts: 0,
        postWindowAttempts: 0,
        nonCanonicalRuns: 0,
        manifestViolations: 0,
      })
      expect(loaded.friction).toEqual({ available: true, totalHits: 8, rows: 3, unavailableReason: null })
      expect(queries.length).toBeGreaterThan(0)
      for (const query of queries) {
        expect(query.trim()).toMatch(/^(select|with)\b/i)
        expect(query).not.toMatch(/\b(insert|update|delete|drop|alter|truncate|grant|revoke)\b/i)
      }
    })
  })

  it('counts every guard family across both attempt tables and run creation', async () => {
    await withDb(async (pg, sql) => {
      await seedClients(pg)
      const start = '2026-12-10T10:00:00Z'
      const grace = new Date(END_MS + 60_000).toISOString()
      const canonicalA = await addRun(pg, { clientId: BRAND_A, scanWeek: '2026-12-07', createdAt: start })
      const canonicalB = await addRun(pg, { clientId: BRAND_B, scanWeek: '2026-12-07', createdAt: start })
      const retest = await addRun(pg, { clientId: BRAND_A, scanWeek: '2026-12-14', purpose: 'retest', createdAt: start })
      const outreach = await addRun(pg, { clientId: BRAND_B, scanWeek: '2026-12-14', purpose: 'outreach', createdAt: start })
      const invalidManifest = await addRun(pg, {
        clientId: BRAND_A, scanWeek: '2026-12-21', createdAt: start,
        manifest: { items: [{ promptId: randomUUID(), question: 'Q', platform: 'gpt-4o', model: 'openai/gpt-4o' }] },
      })

      const itemA = await addItem(pg, { runId: canonicalA, clientId: BRAND_A })
      const itemB = await addItem(pg, { runId: canonicalB, clientId: BRAND_B })
      const outsiderItem = await addItem(pg, { runId: canonicalA, clientId: OUTSIDER, accountId: OTHER_ACCOUNT })
      const retestItem = await addItem(pg, { runId: retest, clientId: BRAND_A })
      const outreachItem = await addItem(pg, { runId: outreach, clientId: BRAND_B })
      const wrongModel = await addItem(pg, { runId: canonicalA, clientId: BRAND_A, platform: 'gpt-4o', model: 'openai/gpt-4o' })
      const invalidItem = await addItem(pg, { runId: invalidManifest, clientId: BRAND_A, platform: 'gpt-4o', model: 'openai/gpt-4o' })

      // Non-cohort attempt (both kinds).
      await addAttempt(pg, { itemId: outsiderItem, clientId: OUTSIDER, accountId: OTHER_ACCOUNT, startedAt: start })
      await addClassification(pg, { itemId: outsiderItem, clientId: OUTSIDER, accountId: OTHER_ACCOUNT, startedAt: start })
      // Non-canonical run attempts.
      await addAttempt(pg, { itemId: retestItem, clientId: BRAND_A, startedAt: start })
      await addClassification(pg, { itemId: outreachItem, clientId: BRAND_B, startedAt: start })
      // Non-Gemini/model attempts.
      await addAttempt(pg, { itemId: wrongModel, clientId: BRAND_A, startedAt: start })
      await addAttempt(pg, { itemId: invalidItem, clientId: BRAND_A, startedAt: start })
      await addClassification(pg, { itemId: wrongModel, clientId: BRAND_A, startedAt: start })
      // Post-window grace attempts.
      await addAttempt(pg, { itemId: itemA, clientId: BRAND_A, startedAt: grace })
      await addClassification(pg, { itemId: itemB, clientId: BRAND_B, startedAt: grace })
      // Valid in-window canonical attempt that should not be flagged.
      await addAttempt(pg, { itemId: itemA, clientId: BRAND_A, startedAt: start })
      await addClassification(pg, { itemId: itemB, clientId: BRAND_B, startedAt: start })
      // Two non-canonical runs: retest + outreach.
      expect([retest, outreach]).toHaveLength(2)

      const { facts: loaded } = await loadPhase9Facts(sql, WINDOW)
      expect(loaded).toMatchObject({
        nonCohortAttempts: 2,
        nonCanonicalAttempts: 2,
        nonGeminiAttempts: 3,
        postWindowAttempts: 2,
        nonCanonicalRuns: 2,
        manifestViolations: 1,
      })
      expect(loaded.collectionAttempts).toBe(4)
      expect(loaded.classificationAttempts).toBe(3)
    })
  })

  it('keeps pilot facts available when the friction aggregate query fails', async () => {
    await withDb(async (pg, sql) => {
      await seedClients(pg)
      await pg.exec('drop table funnel_daily_aggregates')
      const loaded = await loadPhase9Facts(sql, WINDOW)
      expect(loaded.facts.brands).toHaveLength(2)
      expect(loaded.friction).toEqual({ available: false, totalHits: null, rows: null, unavailableReason: 'query_failed' })
    })
  })
})
