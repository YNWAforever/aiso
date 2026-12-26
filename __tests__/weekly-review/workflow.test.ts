import { beforeAll, afterAll, expect, it } from 'vitest'
import { call, report, seed, session, settings } from './fixture'
import { ids } from '../enterprise/fixture'

beforeAll(async () => { await seed() })
afterAll(async () => { await session.pg?.close() })

it('runs an approved snapshot through the actual route, simulation, versioned decision and reload', async () => {
  const release = await report()
  expect(await (await call()).json()).toMatchObject({ active: false, manager: true })
  expect(await (await call({ op: 'grant', revision: 0, settings })).json()).toMatchObject({ active: true, revision: 1 })
  const key = { ...release, revision: 1 }
  const first = await call({ ...key, op: 'request' })
  expect(await first.json()).toMatchObject({ status: 'waiting', facts: { clicks: 480, conversions: 36, sessions: 1200 } })
  expect(first.status).toBe(202)
  await session.pg!.exec("update weekly_reviews set next_read=now()")
  expect(await (await call({ ...key, op: 'advance' })).json()).toMatchObject({
    status: 'draft', proposal: { action: 'REVIEW_UNMENTIONED_ANSWERS' }, version: 1,
  })
  const decision = { ...key, op: 'decide', decision: 'accept', version: 1 }
  expect((await call(decision)).status).toBe(403)
  session.user = ids.admin
  expect((await call(decision)).status).toBe(200)
  expect((await call(decision)).status).toBe(409)
  const reloaded = await call(undefined, release)
  expect(reloaded.headers.get('cache-control')).toBe('no-store')
  expect(await reloaded.json()).toMatchObject({ version: 2, history: [{ decision: 'accept', reviewer: 'Reviewer' }] })
  const writes = await Promise.all(['dismiss', 'return'].map(choice =>
    call({ ...decision, version: 2, decision: choice })))
  expect(writes.map(res => res.status).sort()).toEqual([200, 409])
  const updated = await (await call(undefined, release)).json()
  expect(updated.version).toBe(3)
  expect(updated.history).toHaveLength(2)
  await session.pg!.exec('update account_approver_state set active=false')
  expect((await call({ ...decision, version: 3 })).status).toBe(403)
})
