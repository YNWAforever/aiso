import { afterAll, beforeAll, expect, it } from 'vitest'
import { call, otherBrand, path, report, route, seed, session, settings } from './fixture'
import { ids } from '../enterprise/fixture'
import type { Release } from '@/lib/integrations/weekly-review/types'

let release: Release
beforeAll(async () => {
  await seed()
  await call({ op: 'grant', revision: 0, settings: { ...settings, simulate: false } })
  release = await report()
  await call({ ...release, revision: 1, op: 'request' })
})
afterAll(async () => { await session.pg?.close() })

function read(extra: Record<string, string> = {}, brand = ids.client) {
  const params = new URLSearchParams({ ...release, revision: '1', group: 'absent', page: '0', ...extra })
  return route(new Request('http://localhost' + path + '?' + params), brand)
}

it('paginates only the original twelve absences, with unknowns kept separate', async () => {
  const first = await read()
  expect(first.headers.get('cache-control')).toBe('no-store')
  const body = await first.json()
  expect(body).toMatchObject({ page: 0, total: 12, group: 'absent' })
  expect(body.rows).toHaveLength(6)
  expect(body.rows[0].excerpt).toContain('lightweight')
  expect(new Set(body.rows.map((row: { question: string }) => row.question)).size).toBe(6)
  expect(JSON.stringify(body)).not.toMatch(/fingerprint|account_id|observation_id|raw_answer|Example Brand/)
  expect(await (await read({ page: '1' })).json()).toMatchObject({ page: 1, total: 12 })
  expect((await read({ page: '2' })).status).toBe(404)
  expect(await (await read({ group: 'unknown' })).json()).toMatchObject({ total: 2 })
  expect(await (await read({ group: 'mentioned' })).json()).toMatchObject({ total: 18 })
  expect(JSON.stringify(await (await call(undefined, release)).json())).not.toContain('lightweight')
})

it('rejects forged observation selectors, bad versions, disabled visibility and other tenants', async () => {
  expect((await read({ observationId: ids.request })).status).toBe(400)
  expect((await read({ group: 'all' })).status).toBe(400)
  expect((await read({ hash: 'b'.repeat(64) })).status).toBe(404)
  expect((await read({ revision: '2' })).status).toBe(404)
  expect((await read({}, otherBrand)).status).toBe(404)
  expect((await read({}, ids.otherClient)).status).toBe(404)
  process.env.FEATURE_CLOSED_LOOP_VISIBILITY = '0'
  expect((await read()).status).toBe(404)
  process.env.FEATURE_CLOSED_LOOP_VISIBILITY = '1'
})

it('does not substitute newer or modified rows, or expose a copy of the answers from the index', async () => {
  const pg = session.pg!
  const rows = (await pg.query('select * from weekly_review_samples')).rows
  expect(rows).toHaveLength(32)
  expect(JSON.stringify(rows)).not.toMatch(/lightweight|Example Brand/)
  await pg.exec(`reset role;
    update ai_observations set raw_answer='changed' where id in
      (select observation_id from weekly_review_samples where present=false order by ordinal limit 1);
    insert into ai_observations(id,account_id,client_id,finished_at,raw_answer,classification_status,classification,brand)
      select gen_random_uuid(),account_id,client_id,finished_at,'replacement','classified','{"brandMentioned":false}',brand
      from ai_observations limit 1;
    set role aeo_app`)
  const result = await (await read()).json()
  expect(result.total).toBe(12)
  expect(result.rows[0]).toBeNull()
  expect(JSON.stringify(result)).not.toMatch(/replacement|changed/)
  await expect(pg.exec('delete from weekly_review_samples')).rejects.toThrow(/permission denied/)
})

it('does not manufacture evidence for an older aggregate-only report', async () => {
  process.env.FEATURE_WEEKLY_REVIEW = '0'
  const old = await report()
  process.env.FEATURE_WEEKLY_REVIEW = '1'
  const response = await call({ ...old, op: 'request', revision: 1 })
  expect(await response.json()).toMatchObject({ status: 'draft', hasSample: false })
  expect((await read(old)).status).toBe(404)
})

it('denies subsequent pages after revocation', async () => {
  await call({ op: 'revoke', revision: 1 })
  expect((await read({ page: '1' })).status).toBe(404)
})
