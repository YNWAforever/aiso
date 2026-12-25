import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { saveGeneratedFixPack } from '@/lib/billing/usage'

const pg = new PGlite()
type Statement = { text: string; params: unknown[] }
vi.mock('@/lib/db', () => ({ db: () => Object.assign(
  (parts: TemplateStringsArray, ...params: unknown[]): Statement => ({
    text: parts.reduce((sql, part, i) => sql + (i ? `$${i}` : '') + part, ''), params,
  }), {
    transaction: (statements: Statement[]) => pg.transaction(async tx => {
      const results = []
      for (const { text, params } of statements) results.push((await tx.query(text, params)).rows)
      return results
    }),
  },
) }))
vi.mock('@/lib/stripe', () => ({ stripe: {}, fixPackMeterConfig: () => ({}) }))

beforeAll(async () => {
  await pg.exec(`create table accounts(id text primary key, status text, stripe_subscription_id text);
    create table account_billing(account_id text, mode text, stripe_subscription_id text);
    create table scans(id text primary key, account_id text, client_id text);
    create table fix_packs(id uuid primary key default gen_random_uuid(), scan_id text, llms_txt text, robots_patch text, faq_schema text, created_at timestamptz);
    create table fix_billing_events(id uuid primary key default gen_random_uuid(), account_id text, client_id text, fix_pack_id uuid unique references fix_packs, stripe_meter_event_identifier text);
    insert into accounts values ('a','active','sub'); insert into account_billing values ('a','metered','sub');`)
})
afterAll(() => pg.close())
const save = (scan: string, content: string) => saveGeneratedFixPack(scan, 'a', { llms_txt: content, robots_patch: 'review', faq_schema: '{}' })

it('meters a concurrent identical generation once and meters a subsequent content change', async () => {
  await pg.exec("insert into scans values ('s','a','brand')")
  const results = await Promise.all([save('s','A'), save('s','A')])
  expect(results.filter(Boolean)).toHaveLength(1)
  expect(await save('s','B')).toBeTruthy()
  expect(await save('s','A')).toBeTruthy()
  const rows = await pg.query(`select e.stripe_meter_event_identifier = 'fixbilling:' || p.id as matched from fix_packs p
    left join fix_billing_events e on e.fix_pack_id=p.id where p.scan_id='s'`)
  expect(rows.rows).toEqual(Array(3).fill({ matched: true }))
})

it('rolls the pack back on a ledger failure and recovers exactly once', async () => {
  await pg.exec("insert into scans values ('retry','a','blocked'); alter table fix_billing_events add check(client_id <> 'blocked')")
  await expect(save('retry','draft')).rejects.toThrow()
  expect((await pg.query("select 1 from fix_packs where scan_id='retry'")).rows).toEqual([])
  await pg.exec("update scans set client_id='brand' where id='retry'")
  expect(await save('retry','draft')).toBeTruthy()
  expect(await save('retry','draft')).toBeNull()
})

it('excludes cancelled, included, public and mismatched subscriptions and resumes on a replacement', async () => {
  await pg.exec("insert into scans values ('lifecycle','a','brand'),('public',null,null); update accounts set status='cancelled'")
  expect(await save('lifecycle','cancelled')).toBeNull()
  await pg.exec("update accounts set status='active', stripe_subscription_id='replacement'")
  expect(await save('lifecycle','old control')).toBeNull()
  await pg.exec("update account_billing set stripe_subscription_id='replacement', mode='included'")
  expect(await save('lifecycle','included')).toBeNull()
  await pg.exec("update account_billing set mode='metered'")
  expect(await save('lifecycle','included')).toBeNull()
  expect(await save('lifecycle','new')).toBeTruthy()
  expect(await save('public','draft')).toBeNull()
})
