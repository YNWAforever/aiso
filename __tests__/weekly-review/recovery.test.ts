import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { call, report, resetActor, scope, seed, session, settings } from './fixture'
import { ids } from '../enterprise/fixture'
import { processJob } from '@/lib/integrations/weekly-review/worker'
import { simulation } from '@/lib/integrations/weekly-review/adapter'
import { recoverDue } from '@/lib/integrations/weekly-review/background'
import { GET } from '@/app/api/cron/weekly-reviews/route'
import type { Release } from '@/lib/integrations/weekly-review/types'

vi.mock('@/lib/cron/recordRun', () => ({ startCronRun: async () => null, finishCronRun: async () => {} }))
let release: Release
let revision = 0
beforeAll(async () => { await seed() })
beforeEach(async () => {
  resetActor()
  const grant = await call({ op: 'grant', revision, settings })
  revision = (await grant.json()).revision
  release = await report()
  await call({ ...release, op: 'request', revision })
})
afterAll(async () => { await session.pg?.close() })

const key = () => ({ ...scope, ...release, actor: ids.manager, revision, domain: 'example.com' })
const status = async () => (await call(undefined, release)).json()
const check = (polls: number) => call({ ...release, revision, op: 'check', polls })

it('recovers a lost callback through the isolated authenticated sweep with no browser session', async () => {
  process.env.CRON_SECRET = 'offline-test-authorization'
  const invoke = (authorization: string, suffix = '') => GET(new Request('http://localhost/api/cron/weekly-reviews' + suffix,
    { headers: { authorization: 'Bearer ' + authorization } }))
  session.user = null
  process.env.WEEKLY_REVIEW_RECOVERY_ACCOUNTS = ids.foreign
  expect((await invoke('wrong')).status).toBe(401)
  expect((await invoke(process.env.CRON_SECRET, '?account=foreign')).status).toBe(400)
  expect(await (await invoke(process.env.CRON_SECRET)).json()).toEqual({ examined: 0, failed: 0, deferred: 0 })
  process.env.WEEKLY_REVIEW_RECOVERY_ACCOUNTS = ids.account
  expect(await (await invoke(process.env.CRON_SECRET)).json()).toEqual({ examined: 1, failed: 0, deferred: 0 })
  resetActor()
  expect(await status()).toMatchObject({ status: 'draft', polls: 1 })
})

it('honours deadline, rollback and removal of the original editor before dispatch', async () => {
  const submit = vi.fn(simulation.submit)
  const adapter = { ...simulation, submit }
  expect(await recoverDue([ids.account], adapter, 0)).toMatchObject({ deferred: 1 })
  process.env.FEATURE_WEEKLY_REVIEW = '0'
  await recoverDue([ids.account], adapter)
  resetActor()
  await session.pg!.exec("reset role; update profiles set deactivated_at=now() where display_name='Manager'; set role aeo_app")
  await recoverDue([ids.account], adapter)
  expect(submit).not.toHaveBeenCalled()
  await session.pg!.exec("reset role; update profiles set deactivated_at=null; set role aeo_app")
})

it('only a manager can reconcile the original reference, once, with concurrent checks fenced', async () => {
  const submit = vi.spyOn(simulation, 'submit')
  await processJob(key(), simulation)
  await session.pg!.exec('update weekly_reviews set next_read=now()')
  await processJob(key(), { ...simulation, read: async reference => ({ reference, status: 'unrecognized' }) })
  const view = await status()
  expect(view).toMatchObject({ status: 'reconcile', recovery: 'check', polls: 1 })
  expect(view).not.toHaveProperty('reference')
  expect((await check(0)).status).toBe(409)
  expect((await call({ ...release, revision, op: 'check', polls: 1, reference: 'forged' })).status).toBe(400)
  session.user = ids.admin
  expect((await check(1)).status).toBe(403)
  session.user = ids.manager
  const read = vi.spyOn(simulation, 'read')
  const replies = await Promise.all([check(1), check(1)])
  expect(replies.map(response => response.status).sort()).toEqual([200,409])
  expect(read).toHaveBeenCalledOnce()
  expect(submit).toHaveBeenCalledOnce()
  expect(await status()).toMatchObject({ status: 'draft', polls: 2, proposal: { action: 'REVIEW_UNMENTIONED_ANSWERS' } })
  vi.restoreAllMocks()
})

it('never resubmits an unknown receipt and allows a manager to close it with an audit record', async () => {
  await processJob(key(), { ...simulation, submit: async () => null })
  expect(await status()).toMatchObject({ status: 'reconcile', recovery: 'close', polls: 0 })
  expect((await check(0)).status).toBe(409)
  const close = { ...release, revision, op: 'close', polls: 0 }
  expect((await call(close)).status).toBe(200)
  expect((await call(close)).status).toBe(409)
  expect(await status()).toMatchObject({ status: 'held', proposal: null })
  expect((await session.pg!.query("select actor_id from weekly_review_events where reason='close'")).rows)
    .toEqual([{ actor_id: ids.manager }])
})

it('holds a queued release when business controls change before dispatch', async () => {
  const submit = vi.fn(simulation.submit)
  const pg = session.pg!
  await pg.exec('reset role; update outcome_events set sessions=sessions+1; set role aeo_app')
  await recoverDue([ids.account], { ...simulation, submit })
  await pg.exec('reset role; update outcome_events set sessions=sessions-1; set role aeo_app')
  expect(submit).not.toHaveBeenCalled()
  expect(await status()).toMatchObject({ status: 'held', proposal: null })
})

it('counts manual checks against the same six-read budget and never starts automatic polling again', async () => {
  await processJob(key(), simulation)
  await session.pg!.exec('update weekly_reviews set next_read=now()')
  const read = vi.fn(async (reference: string) => ({ reference, status: 'unknown' }))
  const port = { ...simulation, read, submit: vi.fn(simulation.submit) }
  await processJob(key(), port)
  for (let polls = 1; polls < 6; polls++) {
    await processJob(key(), { ...port, read: async reference => {
      await read(reference)
      return { reference, status: 'running' }
    } }, polls)
    expect((await status()).status).toBe('reconcile')
  }
  expect((await check(6)).status).toBe(409)
  expect(await status()).toMatchObject({ status: 'reconcile', recovery: 'close', polls: 6 })
  expect(read).toHaveBeenCalledTimes(6)
  expect(port.submit).not.toHaveBeenCalled()
})
