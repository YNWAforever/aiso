import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ pg: null as PGlite | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({
  db: () => async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.reduce((out, part, index) => out + (index ? `$${index}` : '') + part, '')
    return (await state.pg!.query(text, values)).rows
  },
}))
import { rollupRateBase, loadStudioWeeks } from '@/lib/conversation-studio/overview'

const accountA = '10000000-0000-4000-8000-000000000001'
const accountB = '10000000-0000-4000-8000-000000000002'
const brandA = '30000000-0000-4000-8000-000000000001'
const brandB = '30000000-0000-4000-8000-000000000002'

beforeAll(async () => {
  state.pg = await PGlite.create()
  // Minimal shape: only the columns the statement reads.
  await state.pg.exec(`
    create table clients(id uuid primary key, account_id uuid not null);
    create table pulse_weekly_summary(client_id uuid not null, scan_week date not null, platform text, total_queries int, brand_mentions int, sov_score numeric);
    create table pulse_runs(id uuid primary key, account_id uuid not null, client_id uuid not null, purpose text not null);
    create table pulse_run_items(id uuid primary key, run_id uuid not null, account_id uuid not null, client_id uuid not null);
    create table pulse_metrics(client_id uuid not null, scan_week date not null, platform text, raw_answer text, brand_mentioned boolean, classification_status text, run_item_id uuid);
  `)
  await state.pg.query('insert into clients values ($1,$2),($3,$4)', [brandA, accountA, brandB, accountB])
  const rows: [string, string, string | null, number, number, number | null][] = [
    [brandA, '2026-10-19', null, 40, 12, 30],
    [brandA, '2026-10-05', null, 12, 0, null],
    [brandA, '2026-10-26', null, 40, 15, 37.5],
    [brandA, '2026-10-26', 'chatgpt', 20, 9, 45],
    [brandA, '2026-10-12', null, 10, 11, 110], // mentions > answers: incoherent, dropped
    [brandB, '2026-10-26', null, 40, 40, 100],
  ]
  for (const row of rows) await state.pg.query('insert into pulse_weekly_summary values ($1,$2,$3,$4,$5,$6)', row)
  // Runs: one canonical and one non-canonical (e.g. a live/ad-hoc run) for brand A.
  await state.pg.query(`insert into pulse_runs values ('40000000-0000-4000-8000-000000000001',$1,$2,'canonical'),('40000000-0000-4000-8000-000000000002',$1,$2,'adhoc')`, [accountA, brandA])
  await state.pg.query(`insert into pulse_run_items values ('50000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',$1,$2),('50000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000002',$1,$2)`, [accountA, brandA])
  const canonical = '50000000-0000-4000-8000-000000000001', adhoc = '50000000-0000-4000-8000-000000000002'
  const metrics: [string, string, string | null, boolean | null, string | null, string | null][] = [
    // 2026-11-02: no rollup yet. 4 classified (1 mention), 1 collected but unclassified, 1 blank.
    [brandA, '2026-11-02', 'answer', true, 'classified', canonical],
    [brandA, '2026-11-02', 'answer', false, 'classified', canonical],
    [brandA, '2026-11-02', 'answer', false, 'classified', null],
    [brandA, '2026-11-02', 'answer', false, 'classified', canonical],
    [brandA, '2026-11-02', 'answer', null, 'pending', canonical],
    [brandA, '2026-11-02', '   ', null, 'pending', canonical],
    // Non-canonical answers never count.
    [brandA, '2026-11-02', 'answer', true, 'classified', adhoc],
    [brandA, '2026-11-09', 'answer', true, 'classified', adhoc],
    // A week that already has a rollup row is read from the rollup, never twice.
    [brandA, '2026-10-26', 'answer', true, 'classified', canonical],
    // Another account's brand.
    [brandB, '2026-11-02', 'answer', true, 'classified', null],
  ]
  for (const row of metrics) await state.pg.query('insert into pulse_metrics(client_id, scan_week, raw_answer, brand_mentioned, classification_status, run_item_id) values ($1,$2,$3,$4,$5,$6)', row)
})
afterAll(async () => { await state.pg?.close() })

it('reads only the owned brand’s all-platform rows, newest first, dropping incoherent rows', async () => {
  expect(await loadStudioWeeks(accountA, brandA)).toEqual({ status: 'ok', data: [
    { week: '2026-11-02', sovScore: 25, brandMentions: 1, totalQueries: 5, partial: true, classifiedQueries: 4 },
    { week: '2026-10-26', sovScore: 37.5, brandMentions: 15, totalQueries: 40 },
    { week: '2026-10-19', sovScore: 30, brandMentions: 12, totalQueries: 40 },
    { week: '2026-10-05', sovScore: null, brandMentions: 0, totalQueries: 12 },
  ] })
})

it('bounds the read by the selected date before applying the report horizon', async () => {
  expect(await loadStudioWeeks(accountA, brandA, '2026-10-05')).toEqual({ status: 'ok', data: [
    { week: '2026-10-05', sovScore: null, brandMentions: 0, totalQueries: 12 },
  ] })
})

it('returns nothing for a brand of another account, rather than its rows', async () => {
  expect(await loadStudioWeeks(accountA, brandB)).toEqual({ status: 'empty' })
})

it('adds a newer week that has canonical answers but no rollup yet, marked partial', async () => {
  // Matches the portfolio: mentions ÷ classified answers; recorded = collected answers.
  const weeks = await loadStudioWeeks(accountA, brandA)
  expect(weeks.status === 'ok' && weeks.data[0]).toEqual({ week: '2026-11-02', sovScore: 25, brandMentions: 1, totalQueries: 5, partial: true, classifiedQueries: 4 })
  // 2026-11-09 has only non-canonical answers, so it is not a week at all.
  expect(weeks.status === 'ok' && weeks.data.map(week => week.week)).not.toContain('2026-11-09')
})

it('labels only the newest unrolled week partial; an older one keeps its rate base but will not change', async () => {
  await state.pg!.query("insert into pulse_metrics(client_id, scan_week, raw_answer, brand_mentioned, classification_status, run_item_id) values ($1,'2026-09-28','answer',true,'classified',null), ($1,'2026-09-28','answer',null,'pending',null)", [brandA])
  const weeks = await loadStudioWeeks(accountA, brandA)
  const older = weeks.status === 'ok' ? weeks.data.find(week => week.week === '2026-09-28') : undefined
  expect(older).toEqual({ week: '2026-09-28', sovScore: 100, brandMentions: 1, totalQueries: 2, classifiedQueries: 1 })
  expect(weeks.status === 'ok' && weeks.data[0].partial).toBe(true)
})

describe('rollupRateBase', () => {
  it('recovers the classified count a finished week’s rate was computed over', () => {
    // Live AISO Dev Brand, week of 5 Oct 2026: 3 mentions, 40 recorded, stored rate 9.7%.
    expect(rollupRateBase(3, 40, 9.7)).toBe(31)
    expect(rollupRateBase(3, 40, 9.6774)).toBe(31)
  })

  it('adds nothing when the rate already equals mentions ÷ recorded answers, or nothing fits', () => {
    expect(rollupRateBase(15, 40, 37.5)).toBeNull()
    expect(rollupRateBase(1, 33, 3)).toBeNull()
    expect(rollupRateBase(0, 40, 0)).toBeNull()
    expect(rollupRateBase(3, 40, 2)).toBeNull() // would need more answers than were recorded
    expect(rollupRateBase(3, 40, 9.9)).toBeNull() // no whole count gives 9.9%
  })
})
