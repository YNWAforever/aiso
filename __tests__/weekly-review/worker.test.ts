import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { call, report, resetActor, seed, session, settings } from './fixture'
import { ids } from '../enterprise/fixture'
import { simulation, type ReviewAdapter } from '@/lib/integrations/weekly-review/adapter'
import { processJob } from '@/lib/integrations/weekly-review/worker'
import type { Release } from '@/lib/integrations/weekly-review/types'

let release: Release
let revision = 0
beforeAll(async () => { await seed() })
beforeEach(async () => {
  resetActor()
  revision = (await (await call()).json()).revision
  revision = (await (await call({ op: 'grant', revision, settings })).json()).revision
  release = await report()
})
afterAll(async () => { await session.pg?.close() })

async function execute(adapter: ReviewAdapter, op = 'request') {
  const response = await call({ op, ...release, revision }, undefined, ids.client, adapter)
  if (response.ok) await processJob({
    ...release, revision, actor: ids.manager, accountId: ids.account, clientId: ids.client, domain: 'example.com',
  }, adapter)
  return response
}
async function due() {
  await session.pg!.query('update weekly_reviews set next_read=now() where artifact_id=$1', [release.artifactId])
}
async function status() { return (await call(undefined, release)).json() }

it('claims once across concurrent requests and status readers and sends only five counts', async () => {
  const submit = vi.fn(simulation.submit), read = vi.fn(simulation.read)
  const adapter = { ...simulation, submit, read }
  const requests = await Promise.all([execute(adapter), execute(adapter), execute(adapter)])
  expect(requests.every(r => r.ok)).toBe(true)
  expect(submit.mock.calls).toEqual([[{ present: 18, classified: 30, unknown: 2, included: 32, available: 32 }]])
  expect(await status()).toMatchObject({ status: 'waiting', proposal: null })
  await due()
  await Promise.all([execute(adapter, 'advance'), execute(adapter, 'advance')])
  expect(read).toHaveBeenCalledOnce()
  expect(await status()).toMatchObject({ status: 'draft', polls: 1 })
  const rows = await session.pg!.query('select * from weekly_reviews where artifact_id=$1', [release.artifactId])
  expect(rows.rows).toHaveLength(1)
  const audit = await session.pg!.query('select * from weekly_review_events')
  expect(JSON.stringify(audit.rows)).not.toMatch(/example.com|present|HKD|sessions|reference|content_hash|pages/)
  expect((await session.pg!.query('select * from enterprise_deliveries')).rows).toHaveLength(0)
  await expect(session.pg!.query('update weekly_review_events set reason=$1', ['other'])).rejects.toThrow(/permission denied/)
})

it.each([null, { status: 'accepted', reference: ' ' }, { status: 'accepted', reference: 'x', extra: true }, 'throw'])(
  'never resubmits after an ambiguous receipt %j', async raw => {
    const submit = vi.fn(async () => {
      if (raw === 'throw') throw Error('private detail')
      return raw
    })
    const adapter = { ...simulation, submit }
    for (const op of ['request', 'request', 'advance']) await execute(adapter, op)
    expect(submit).toHaveBeenCalledOnce()
    expect(await status()).toMatchObject({ status: 'reconcile', proposal: null })
  })

it('limits polling to six reads of the original receipt', async () => {
  const read = vi.fn(async (reference: string) => ({ reference, status: 'running' }))
  const adapter = { ...simulation, read }
  await execute(adapter)
  for (let i = 0; i < 7; i++) {
    await due()
    await execute(adapter, 'advance')
  }
  expect(read).toHaveBeenCalledTimes(6)
  expect(new Set(read.mock.calls.flat())).toHaveLength(1)
  expect(await status()).toMatchObject({ status: 'reconcile', polls: 6 })
})

it.each([
  [{ status: 'done', result: { action: 'CHECK_SAMPLE', evidence: ['visibility'], owner: 'search_editor' } }, 'held'],
  [{ status: 'done', result: { action: 'REVIEW_UNMENTIONED_ANSWERS', evidence: ['visibility'], owner: 'search_editor', url: 'secret' } }, 'held'],
  [{ status: 'done', reference: 'foreign' }, 'held'], [{ status: 'unknown' }, 'reconcile'],
  [{ status: 'failed', detail: 'secret' }, 'failed'], [{ status: 'account-paused' }, 'budget'],
] as const)('rejects an unsupported result %j', async (payload, expected) => {
  const adapter = { ...simulation, read: async (reference: string) => ({ reference, ...payload }) }
  await execute(adapter)
  await due()
  await execute(adapter, 'advance')
  const view = await status()
  expect(view).toMatchObject({ status: expected, proposal: null, history: [] })
  expect(JSON.stringify(view)).not.toMatch(/secret|foreign|reference/)
})

it('prevents a replacement grant from inheriting pending or completed work', async () => {
  await execute(simulation)
  expect((await call({ op: 'revoke', revision })).status).toBe(200)
  expect((await session.pg!.query('select state,lease_token from weekly_reviews where artifact_id=$1',
    [release.artifactId])).rows).toEqual([{ state: 'held', lease_token: null }])
  expect((await call({ op: 'grant', revision: ++revision, settings })).status).toBe(200)
  revision++
  expect(await status()).toEqual({ hold: 'changed' })
  const adapter = { ...simulation, submit: vi.fn(simulation.submit), read: vi.fn(simulation.read) }
  expect((await execute(adapter, 'advance')).status).toBe(409)
  expect((await execute(adapter)).status).toBe(409)
  expect(adapter.submit).not.toHaveBeenCalled()
  expect(adapter.read).not.toHaveBeenCalled()
})

it('blocks a late result when an owner revokes mid-read', async () => {
  await execute(simulation)
  await due()
  const response = await execute({ ...simulation, async read(reference) {
    await call({ op: 'revoke', revision })
    return simulation.read(reference)
  } }, 'advance')
  expect(response.status).toBe(202)
  expect(await status()).toEqual({ hold: 'changed' })
})

it('holds a crashed submit and never reclaims the dispatch', async () => {
  const adapter = { ...simulation, submit: vi.fn(async () => {
    await session.pg!.query("update weekly_reviews set lease_until=now() where artifact_id=$1", [release.artifactId])
    return { status: 'accepted', reference: 'late' }
  }) }
  await execute(adapter)
  await execute(adapter, 'advance')
  await execute(adapter)
  expect(adapter.submit).toHaveBeenCalledOnce()
  expect(await status()).toMatchObject({ status: 'reconcile', proposal: null })
})

it.each([{ units: 1 }, { remaining: 0 }, { fields: ['url'] }, { capability: 'publish' }])(
  'blocks unapproved capability, field schema or spend %j', async override => {
    const adapter = { ...simulation, ...override, submit: vi.fn(simulation.submit) }
    await execute(adapter)
    expect(adapter.submit).not.toHaveBeenCalled()
    expect((await status()).proposal).toBeNull()
  })
