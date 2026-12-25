import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  provider: vi.fn(),
  commit: vi.fn(async () => 'committed'),
  claim: vi.fn(),
  create: vi.fn(),
  coverage: vi.fn(),
  target: vi.fn(),
  classify: vi.fn(async () => 0),
  db: null as unknown,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({ db: () => mocks.db }))
vi.mock('@/lib/openrouter', () => ({
  callOpenRouterWithEvidence: mocks.provider,
  modelVariantsFor: (platforms: string[]) => platforms.map(platform => ({ platform, model: `fixture/${platform}` })),
}))
vi.mock('@/lib/pulse/runs/store', () => ({
  claimDueItems: mocks.claim,
  commitAttempt: mocks.commit,
  createOrResumeRun: mocks.create,
  readRunCoverage: mocks.coverage,
}))
vi.mock('@/lib/pulse/runs/classification', () => ({ classifySavedAnswers: mocks.classify }))
vi.mock('@/lib/pulse/runs/queue', () => ({ readPulseTarget: mocks.target }))
vi.mock('@/lib/pulse/summary', () => ({ computeWeeklySummary: async () => null }))
vi.mock('@/lib/prompts/context', () => ({
  isPromptLanguage: () => true,
  isPromptMarket: () => true,
  promptCollectionMessages: () => [],
}))

import { reserveWebSearches, webSearchAllowance } from '@/lib/pulse/grounding'
import { processLeasedItem, runPulseChunk } from '@/lib/pulse/runs/service'
import type { LeasedItem } from '@/lib/pulse/runs/schema'

const account = '10000000-0000-4000-8000-000000000001'
const otherAccount = '10000000-0000-4000-8000-000000000002'
const brand = '20000000-0000-4000-8000-000000000001'
const week = '2026-12-21'
let pg: PGlite

function makeSql() {
  const tag = (parts: TemplateStringsArray, ...values: unknown[]) => {
    const text = parts.reduce((sql, part, index) => sql + (index ? `$${index}` : '') + part, '')
    const run = async () => (await pg.query(text, values)).rows
    return {
      text,
      values,
      then: (resolve: (rows: unknown[]) => unknown, reject: (error: unknown) => unknown) => run().then(resolve, reject),
      catch: (reject: (error: unknown) => unknown) => run().catch(reject),
      finally: (callback: () => void) => run().finally(callback),
    }
  }
  tag.transaction = async (statements: Array<{ text: string; values: unknown[] }>) =>
    pg.transaction(async tx => {
      const results = []
      for (const statement of statements) {
        results.push((await tx.query(statement.text, statement.values)).rows)
      }
      return results
    })
  return tag
}

beforeAll(async () => {
  pg = await PGlite.create()
  await pg.exec(`
    create table accounts(id uuid primary key);
    create table clients(id uuid primary key, account_id uuid not null);
    create table pulse_runs(id uuid primary key, account_id uuid, scan_week date, purpose text not null default 'canonical');
    create table pulse_run_items(id uuid primary key, account_id uuid, run_id uuid);
    create table pulse_item_attempts(id uuid primary key, item_id uuid, account_id uuid, grounding text);
    create table pulse_metrics(id uuid primary key default gen_random_uuid(), client_id uuid, scan_week date, grounding text, run_item_id uuid);
  `)
  await pg.query('insert into accounts values($1),($2)', [account, otherAccount])
  await pg.query('insert into clients values($1,$2)', [brand, account])
  await pg.exec(readFileSync('supabase/migrations/132_grounded_search_reservations.sql', 'utf8'))
  mocks.db = makeSql()
})

beforeEach(async () => {
  vi.stubEnv('FEATURE_PULSE_GROUNDING', '1')
  vi.stubEnv('PULSE_GROUNDED_ANSWERS_PER_WEEK', '2')
  vi.stubEnv('OPENROUTER_API_KEY', 'fixture-key')
  await pg.exec('delete from grounded_search_reservations; delete from pulse_metrics; delete from pulse_item_attempts; delete from pulse_run_items; delete from pulse_runs;')
  mocks.provider.mockReset().mockImplementation(async (options: { webSearch?: boolean }) => ({
    answer: 'Fixture answer', actualModel: 'fixture/model', requestId: null, promptTokens: null, completionTokens: null,
    costUsd: null, httpStatus: 200, grounding: options.webSearch ? 'web' : 'none',
  }))
  mocks.commit.mockReset().mockResolvedValue('committed')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

afterAll(async () => {
  await pg.close()
})

describe('durable grounded-search reservations', () => {
  it('reserves a full request atomically and makes the allowance fail closed once full', async () => {
    const reserved = await reserveWebSearches(mocks.db as never, { accountId: account, scanWeek: week, count: 2, source: 'studio' })
    expect(reserved.allowed).toBe(true)
    expect(reserved.reservationIds).toHaveLength(2)
    expect((await reserveWebSearches(mocks.db as never, { accountId: account, scanWeek: week, count: 1, source: 'studio' })).allowed).toBe(false)
    await expect(webSearchAllowance(mocks.db as never, account, week)).resolves.toEqual({ allowed: false, used: 2, cap: 2 })

    await expect(reserveWebSearches(mocks.db as never, { accountId: account, scanWeek: week, count: 3, source: 'studio' })).resolves.toEqual({ allowed: false, reservationIds: [] })
    const rows = await pg.query('select count(*)::int as n from grounded_search_reservations')
    expect((rows.rows[0] as { n: number } | undefined)?.n).toBe(2)
  })

  it('counts recorded attempts, legacy metrics, and reservations together per account and week', async () => {
    const run = randomUUID(), item = randomUUID(), attempt = randomUUID()
    await pg.query('insert into pulse_metrics(client_id,scan_week,grounding,run_item_id) values($1,$2,$3,null)', [brand, week, 'web'])
    await pg.query('insert into pulse_runs values($1,$2,$3)', [run, account, week])
    await pg.query('insert into pulse_run_items values($1,$2,$3)', [item, account, run])
    await pg.query('insert into pulse_item_attempts values($1,$2,$3,$4)', [attempt, item, account, 'web'])

    await expect(webSearchAllowance(mocks.db as never, account, week)).resolves.toEqual({ allowed: false, used: 2, cap: 2 })
    expect((await reserveWebSearches(mocks.db as never, { accountId: account, scanWeek: week, count: 1, source: 'studio' })).allowed).toBe(false)
    expect((await reserveWebSearches(mocks.db as never, { accountId: otherAccount, scanWeek: week, count: 1, source: 'studio' })).allowed).toBe(true)
    expect((await reserveWebSearches(mocks.db as never, { accountId: account, scanWeek: '2026-12-28', count: 1, source: 'studio' })).allowed).toBe(true)
    await expect(webSearchAllowance(mocks.db as never, account, week)).resolves.toEqual({ allowed: false, used: 2, cap: 2 })
    await expect(webSearchAllowance(mocks.db as never, account, '2026-12-28')).resolves.toEqual({ allowed: true, used: 1, cap: 2 })
  })

  it('keeps Pulse reservation identity, and Studio reservations survive separate module loads', async () => {
    const attempt = randomUUID()
    const pulse = await reserveWebSearches(mocks.db as never, {
      accountId: account, scanWeek: week, count: 1, source: 'pulse', reservationId: attempt,
    })
    expect(pulse).toEqual({ allowed: true, reservationIds: [attempt] })
    const stored = await pg.query('select id::text, source from grounded_search_reservations where id=$1', [attempt])
    expect(stored.rows).toEqual([{ id: attempt, source: 'pulse' }])

    vi.stubEnv('PULSE_GROUNDED_ANSWERS_PER_WEEK', '1')
    await pg.exec('delete from grounded_search_reservations')
    vi.resetModules()
    const first = await import('@/lib/pulse/grounding')
    await expect(first.reserveWebSearches(mocks.db as never, { accountId: otherAccount, scanWeek: week, count: 1, source: 'studio' })).resolves.toMatchObject({ allowed: true })
    vi.resetModules()
    const second = await import('@/lib/pulse/grounding')
    await expect(second.reserveWebSearches(mocks.db as never, { accountId: otherAccount, scanWeek: week, count: 1, source: 'studio' })).resolves.toMatchObject({ allowed: false })
  })
})

function leased(index: number): LeasedItem {
  return {
    accountId: account, clientId: brand, id: `item-${index}`, runId: 'run-1', scanWeek: week,
    token: `token-${index}`, fence: 1, attempt: 1, attemptId: randomUUID(),
    platform: 'gemini-flash', model: 'fixture/gemini-flash', runPurpose: 'canonical',
    snapshot: { question: 'Question?', language: 'en', market: 'HK', category: null, contextVersion: '2026-10-03.v1' },
    brand: { name: 'Brand', competitors: [], industry: null },
  }
}

describe('Pulse search allocation', () => {
  it('honors the grounding allowance when the scheduled worker uses the default collector', async () => {
    vi.stubEnv('PULSE_GROUNDED_ANSWERS_PER_WEEK', '1')
    await expect(processLeasedItem(leased(1), Date.now() + 45_000)).resolves.toBe('committed')
    await expect(processLeasedItem(leased(2), Date.now() + 45_000)).resolves.toBe('committed')

    expect(mocks.provider.mock.calls.map(([options]) => options.webSearch)).toEqual([true, false])
  })

  it('does not let a parallel chunk overshoot the weekly search cap', async () => {
    vi.stubEnv('PULSE_GROUNDED_ANSWERS_PER_WEEK', '1')
    const items = [leased(1), leased(2), leased(3)]
    mocks.target.mockResolvedValue({ accountId: account, clientId: brand, allowedPlatforms: ['gemini-flash'] })
    mocks.create.mockResolvedValue({ id: 'run-1', scanWeek: week, purpose: 'canonical' })
    mocks.claim.mockResolvedValue(items)
    mocks.coverage.mockResolvedValue({ status: 'partial', pending: 0, succeeded: 3, classified: 3 })

    await runPulseChunk({ accountId: account, clientId: brand }, {
      scanWeek: week, platforms: ['gemini-flash'], limit: 5, deadlineAt: Date.now() + 45_000,
    })

    expect(mocks.provider.mock.calls.map(([options]) => options.webSearch)).toEqual([true, false, false])
  })
})
