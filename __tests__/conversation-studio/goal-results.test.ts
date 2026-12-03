import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { loadPageResults, resultWindows, reviewPageResults } from '@/lib/conversation-studio/page-results'
import { readImprovement, recordSectionCheck } from '@/lib/conversation-studio/page-improvements'

const state = vi.hoisted(() => ({ pg: null as PGlite | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({
  db:
    () =>
    async (parts: TemplateStringsArray, ...values: unknown[]) => {
      const query = parts.reduce((text, part, index) => text + (index ? `$${index}` : '') + part, '')
      return (await state.pg!.query(query, values)).rows
    },
}))
const scope = { accountId: randomUUID(), clientId: randomUUID() }
const foreign = { accountId: randomUUID(), clientId: randomUUID() }
const target = 'https://example.com/buy',
  other = 'https://example.com/other'
const anchor = new Date('2026-02-15T23:45:00Z')
const access = { search: false, analytics: true }

beforeAll(async () => {
  const pg = (state.pg = await PGlite.create())
  // Window edges must stay at midnight UTC even with a different database session timezone.
  await pg.exec(`set time zone 'Asia/Hong_Kong'; create role aeo_app bypassrls;
    create table clients (id uuid, account_id uuid, unique(id,account_id));
    create table outcome_events (account_id uuid,client_id uuid,kind text,occurred_at timestamptz,page_url text,sessions int,conversions int);`)
  for (const name of [
    '115_studio_page_improvements',
    '116_studio_buyer_sections',
    '117_studio_offer_reviews',
    '118_studio_goal_results',
  ]) {
    await pg.exec(readFileSync(`supabase/migrations/${name}.sql`, 'utf8'))
  }
  for (const { accountId, clientId } of [scope, foreign])
    await pg.query('insert into clients values($1,$2)', [clientId, accountId])
})
afterAll(async () => {
  await state.pg?.close()
})
beforeEach(async () => {
  await state.pg!.exec('truncate table studio_page_improvements cascade; truncate table outcome_events')
})
async function improvement(verified: Date | null = anchor, url = target, owner = scope) {
  const id = randomUUID()
  await state.pg!.query(
    `insert into studio_page_improvements (id,account_id,client_id,goal,question,inspection,draft_section,approved_section,approved_text,selection,approved_at,approved_by,first_verified_at)
    values($1,$2,$3,'orders','How can I order?',$4,$5,$5,'Order online',0,'2025-07-01',$6,$7)`,
    [
      id,
      owner.accountId,
      owner.clientId,
      JSON.stringify({ target: url, source: other, section: { passages: ['Order online'] } }),
      JSON.stringify({ answer: 'Order online', linkLabel: 'Order now' }),
      randomUUID(),
      verified,
    ],
  )
  return (await readImprovement(owner, id))!
}
async function coverage() {
  await state.pg!.query(
    `insert into outcome_events(account_id,client_id,kind,occurred_at,page_url,sessions,conversions,goal_conversions)
    select $1,$2,'analytics',('2026-02-15 21:00Z'::timestamptz+n*interval '1 day'),$3,15,4,
    jsonb_build_object('orders',case when n<0 then 0 else 2 end,'trials',1) from generate_series(-14,14) n where n<>0`,
    [scope.accountId, scope.clientId, target],
  )
}

it('compares complete selected-goal counts, including zero, and excludes other pages, tenants and the verification day', async () => {
  const item = await improvement()
  await coverage()
  for (const [owner, url, day] of [
    [foreign, target, -2],
    [scope, other, 2],
    [scope, target, 0],
  ] as const) {
    await state.pg!.query(
      `insert into outcome_events values($1,$2,'analytics',$3::timestamptz+$4::int*interval '1 day',$5,100,100,'{"orders":100}')`,
      [owner.accountId, owner.clientId, anchor, day, url],
    )
  }
  const result = await loadPageResults(scope, item, access)
  expect(result).toMatchObject({ change: 28, eligibleOn: '2026-03-02', overlap: false, drift: false })
  expect(result.periods.map((p) => p.analytics)).toEqual([
    { sessions: 210, conversions: 56, days: 14, goal_days: 14, goal_count: 0 },
    { sessions: 210, conversions: 56, days: 14, goal_days: 14, goal_count: 28 },
  ])
  const trials = await loadPageResults(scope, { ...item, goal: 'trials' }, access)
  expect(trials.change).toBe(0)
  expect((await loadPageResults(scope, { ...item, goal: 'enquiries' }, access)).change).toBeNull()
  expect(
    (await loadPageResults(scope, item, { search: false, analytics: false })).periods[0].analytics,
  ).toBeUndefined()
})

it('excludes an entire goal-day when one aggregate omits the goal and leaves legacy totals available', async () => {
  const item = await improvement()
  await coverage()
  await state.pg!.query(
    `insert into outcome_events values ($1,$2,'analytics','2026-02-13T01:00Z',$3,8,7,null)`,
    [scope.accountId, scope.clientId, target],
  )
  await state.pg!.query(
    `insert into outcome_events values ($1,$2,'analytics','2026-02-16T01:00Z',$3,1,1,'{"orders":1}')`,
    [scope.accountId, scope.clientId, target],
  )
  const report = await loadPageResults(scope, item, access)
  expect(report.change).toBeNull()
  expect(report.periods[0].analytics).toMatchObject({
    days: 14,
    goal_days: 13,
    conversions: 63,
    sessions: 218,
  })
  expect(report.periods[1].analytics).toMatchObject({ days: 14, goal_days: 14, goal_count: 29 })
  await state.pg!.exec(`update outcome_events set goal_conversions='{"orders":3}' where occurred_at='2026-02-13T21:00Z'`)
  expect((await loadPageResults(scope, item, access)).periods[0].analytics).toMatchObject({ goal_days: 13, goal_count: 3 })
  await state.pg!.exec('update outcome_events set goal_conversions=null')
  expect((await loadPageResults(scope, item, access)).periods[0].analytics).toMatchObject({
    goal_days: 0,
    goal_count: null,
    conversions: 63,
  })
})

it('reports known changes only on the same page and within the comparison dates', async () => {
  const item = await improvement()
  await improvement(new Date('2026-02-16'), other)
  await improvement(new Date('2026-02-16'), target, foreign)
  await improvement(new Date('2026-03-02'), target)
  await state.pg!.query(`insert into studio_offer_drift_days values ($1,$2,$3,'2026-01-31')`, [
    item.id,
    scope.clientId,
    scope.accountId,
  ])
  expect(await loadPageResults(scope, item, access)).toMatchObject({ overlap: false, drift: false })
  await improvement(new Date('2026-02-01'), target)
  await state.pg!.query(`insert into studio_offer_drift_days values ($1,$2,$3,'2026-03-01')`, [
    item.id,
    scope.clientId,
    scope.accountId,
  ])
  expect(await loadPageResults(scope, item, access)).toMatchObject({ overlap: true, drift: true })
})

it('keeps the date of an observed offer change after a later current check', async () => {
  const item = await improvement(new Date())
  await recordSectionCheck(scope, item, 'found', { state: 'changed', passages: ['New terms'] })
  const checked = (await readImprovement(scope, item.id))!
  await recordSectionCheck(scope, checked, 'found', { state: 'current' })
  expect((await loadPageResults(scope, item, access)).drift).toBe(true)
})

it('reviews a mature result once, denies early, stale, unverified and foreign requests', async () => {
  expect(resultWindows(anchor, new Date('2026-03-01T23:59:59Z'))[1].elapsed).toBe(false)
  expect(resultWindows(anchor, new Date('2026-03-02T00:00:00Z'))[1].elapsed).toBe(true)
  const item = await improvement(),
    fresh = await improvement(new Date()),
    unverified = await improvement(null)
  for (const candidate of [fresh, unverified])
    await expect(reviewPageResults(scope, candidate.id, candidate.revision)).rejects.toThrow('CONFLICT')
  await expect(reviewPageResults(foreign, item.id, item.revision)).rejects.toThrow('CONFLICT')
  await expect(reviewPageResults(scope, item.id, item.revision + 1)).rejects.toThrow('CONFLICT')
  await Promise.all([
    reviewPageResults(scope, item.id, item.revision),
    reviewPageResults(scope, item.id, item.revision),
  ])
  const reviewed = (await readImprovement(scope, item.id))!
  expect(reviewed.results_reviewed_at).toBeInstanceOf(Date)
  expect(reviewed.revision).toBe(item.revision + 1)
  await reviewPageResults(scope, item.id, item.revision)
  expect((await readImprovement(scope, item.id))?.results_reviewed_at).toEqual(reviewed.results_reviewed_at)
})
