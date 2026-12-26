import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { ids } from '../enterprise/fixture'
import { call, path, report, resetActor, route, scope, seed, session, settings } from './fixture'
import { pastWork } from './past-work'
import { GET } from '@/app/api/cron/weekly-reviews/route'
import { GET as customers } from '@/app/api/dashboard/weekly-reviews/route'
import { POST as decide } from '@/app/api/clients/[clientId]/enterprise/[action]/route'
import type { Monitor } from '@/lib/integrations/weekly-review/types'
import { collectOutcomes } from '@/lib/integrations/weekly-review/automation'

vi.mock('@/lib/cron/recordRun', () => ({ startCronRun: async () => null, finishCronRun: async () => {} }))
let revision = 0, workId = ''
const policy = (enabled: boolean, version = 0, reminderDays = 2) => call({
  op: 'setPolicy', revision, policyVersion: version, autoMeasure: enabled, reminderDays,
})
const read = async (): Promise<Monitor> => (await route(new Request('http://localhost' + path + '?monitor=1'))).json()
const health = async () => {
  const result = await customers(new Request('http://localhost/api/dashboard/weekly-reviews'))
  expect(result.status).toBe(200)
  return (await result.json()).rows.find((row: { clientId: string }) => row.clientId === ids.client)
}
const sweep = () => GET(new Request('http://localhost/api/cron/weekly-reviews',
  { headers: { authorization: 'Bearer ' + process.env.CRON_SECRET } }))
beforeAll(async () => { await seed() })
afterAll(async () => { await session.pg?.close() })
beforeEach(async () => {
  resetActor()
  process.env.CRON_SECRET = randomUUID()
  process.env.WEEKLY_REVIEW_RECOVERY_ACCOUNTS = scope.accountId
  revision = (await (await call()).json()).revision
  revision = (await (await call({ op: 'grant', revision, settings: { ...settings, simulate: false } })).json()).revision
  workId = await pastWork(revision)
})

it('does not measure an unsigned or rejected report, or use a foreign approval wake-up', async () => {
  await policy(true)
  await report(null)
  await report('rejected')
  expect((await collectOutcomes({ accounts: [ids.account] })).recorded).toBe(0)
  const valid = await report()
  expect((await collectOutcomes({ accounts: [ids.account],
    approval: { clientId: ids.otherClient, artifactId: valid.artifactId } })).recorded).toBe(0)
  expect((await collectOutcomes({ accounts: [ids.account],
    approval: { clientId: ids.client, artifactId: ids.request } })).recorded).toBe(0)
  expect((await read()).items[0].measurements).toHaveLength(0)
})

it('requires manager opt-in, captures a later approved week without a session and skips replay', async () => {
  const release = await report()
  expect((await read()).policy.autoMeasure).toBe(false)
  await sweep()
  expect((await read()).items[0].measurements).toHaveLength(0)
  session.user = ids.admin
  expect((await policy(true)).status).toBe(403)
  resetActor()
  expect((await policy(true)).status).toBe(200)
  session.user = null
  const result = await sweep()
  expect(result.status).toBe(200)
  expect(await result.json()).toMatchObject({ outcomes: { recorded: 1 } })
  await sweep()
  resetActor()
  const item = (await read()).items[0]
  expect(item.id).toBe(workId)
  expect(item.measurements).toMatchObject([{ reportId: release.artifactId, automatic: true }])
})

it('captures approved executive reports after the response without requiring the recovery allowlist', async () => {
  delete process.env.WEEKLY_REVIEW_RECOVERY_ACCOUNTS
  expect((await policy(true)).status).toBe(200)
  const release = await report(null)
  session.user = ids.admin
  const request = new Request('http://localhost/decision', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ artifactId: release.artifactId, decision: 'approved', reason: 'Reviewed', requestId: randomUUID() }) })
  const response = await decide(request, { params: Promise.resolve({ clientId: ids.client, action: 'decision' }) })
  expect(response.status).toBe(200)
  expect(session.tasks).toHaveLength(1)
  expect((await read()).items[0].measurements).toHaveLength(0)
  await session.tasks.shift()!()
  expect((await read()).items[0]).toMatchObject({ measured: expect.any(String), nextReportId: release.artifactId })
})

it('protects the opt-in revision, grant, feature and account boundaries', async () => {
  await report()
  expect((await policy(true, 0, 22)).status).toBe(400)
  const changes = await Promise.all([policy(true),policy(true)])
  expect(changes.map(r => r.status).sort()).toEqual([200,409])
  expect((await collectOutcomes({ accounts: [ids.foreign] })).recorded).toBe(0)
  expect((await collectOutcomes({ accounts: [ids.account] }, 0)).recorded).toBe(0)
  process.env.FEATURE_WEEKLY_REVIEW = '0'
  expect((await collectOutcomes({ accounts: [ids.account] })).recorded).toBe(0)
  resetActor()
  await policy(false, 1)
  await sweep()
  expect((await read()).items[0].measurements).toHaveLength(0)
  await policy(true, 2)
  await call({ op: 'grant', revision, settings: { ...settings, simulate: false } })
  expect((await read()).policy).toEqual({ version: 0, autoMeasure: false, reminderDays: 2 })
  expect((await collectOutcomes({ accounts: [ids.account] })).recorded).toBe(0)
})

it('does not collect after the enabling manager is suspended', async () => {
  await policy(true)
  await report()
  const pg = session.pg!
  await pg.exec('reset role')
  await pg.query('update profiles set deactivated_at=now() where id=$1', [ids.manager])
  await pg.exec('set role aeo_app')
  try {
    expect((await collectOutcomes({ accounts: [ids.account] })).recorded).toBe(0)
  } finally {
    await pg.exec('reset role; update profiles set deactivated_at=null; set role aeo_app')
  }
  expect((await read()).items[0].measurements).toHaveLength(0)
})

it('races manual measurement against two workers without duplicate events or disclosures', async () => {
  await report()
  await policy(true)
  const manual = call({ op: 'measureWork', revision, workId, expectedRevision: 3, version: 2 })
  const results = await Promise.all([manual, sweep(), sweep()])
  expect(results.slice(1).every(response => response.status === 200)).toBe(true)
  expect((await read()).items[0].measurements).toHaveLength(1)
  expect((await session.pg!.query('select * from enterprise_deliveries')).rows).toHaveLength(0)
  expect(await results[1].text()).not.toMatch(/account|client|reference|conversions|reportId/)
})

it('holds inconsistent totals, backs off and recovers only inside the release window', async () => {
  const pg = session.pg!
  await report()
  await policy(true)
  expect(await health()).toMatchObject({ health: 'watch', unmeasured: 1 })
  await pg.exec('reset role; update outcome_events set conversions=conversions+1; set role aeo_app')
  expect(await (await sweep()).json()).toMatchObject({ outcomes: { held: 1 } })
  expect(await health()).toMatchObject({ health: 'attention', blocked: 1 })
  const first = (await read()).attention.find(job => job.state === 'measurement')!
  expect(first.hours).toBe(24)
  await pg.exec('update weekly_review_outcome_holds set retry_at=now()')
  expect(await (await sweep()).json()).toMatchObject({ outcomes: { held: 1 } })
  const repeated = await read()
  expect(repeated.attention.find(job => job.state === 'measurement')?.updated).toBe(first.updated)
  expect(repeated.exceptions?.breakdown).toContainEqual(expect.objectContaining({ category:'measurement', open:1 }))
  await pg.exec('reset role; update outcome_events set conversions=conversions-1; set role aeo_app')
  await sweep()
  expect((await read()).items[0].measurements).toHaveLength(0)
  await pg.exec('update weekly_review_outcome_holds set retry_at=now()')
  await sweep()
  expect((await read()).items[0].measurements).toHaveLength(1)
  expect(await health()).toMatchObject({ health: 'clear', blocked: 0, unmeasured: 0 })
})
