import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { call, otherBrand, path, report, resetActor, route, scope, seed, session, settings } from './fixture'
import { pastWork } from './past-work'
import { ids } from '../enterprise/fixture'
import { readWorkOperations, updateWorkOperations } from '@/lib/work-items/operations'
import type { Monitor, Release } from '@/lib/integrations/weekly-review/types'
import { compareWeeks } from '@/lib/integrations/weekly-review/outcomes'

let revision = 0
let release: Release
beforeAll(async () => { await seed() })
beforeEach(async () => {
  resetActor()
  revision = (await (await call()).json()).revision
  revision = (await (await call({ op: 'grant', revision, settings: { ...settings, simulate: false } })).json()).revision
  release = await report()
  await call({ ...release, revision, op: 'request' })
})
afterAll(async () => { await session.pg?.close() })

const dashboard = async (brand = ids.client): Promise<Monitor> => {
  const res = await route(new Request('http://localhost' + path + '?monitor=1'), brand)
  expect(res.status).toBe(200)
  expect(res.headers.get('cache-control')).toBe('no-store')
  return res.json()
}
async function decide(decision: string, version: number) {
  session.user = ids.admin
  const response = await call({ ...release, revision, op: 'decide', decision, version })
  session.user = ids.manager
  return response
}
async function create() {
  await decide('accept', 1)
  const handoff = await call({ ...release, revision, op: 'createWork', version: 2 })
  return (await handoff.json()).workId as string
}
const command = (workId: string, op: string, expectedRevision: number) => ({ workId, op, expectedRevision, revision, version: 2 })

it('limits creation to a current acceptance and keeps private details out of general work APIs', async () => {
  await decide('return', 1)
  expect((await call({ ...release, revision, op: 'createWork', version: 2 })).status).toBe(409)
  await decide('dismiss', 2)
  expect((await call({ ...release, revision, op: 'createWork', version: 3 })).status).toBe(409)
  expect((await dashboard()).items).toEqual([])
})

it('tracks progress with race protection and no deployment, recheck or delivery side effects', async () => {
  const id = await create()
  expect((await dashboard()).items).toMatchObject([{ id, stage: 'todo', owner: 'Manager', baseline: { conversions: 36 } }])
  expect((await dashboard(otherBrand)).items).toEqual([])
  const start = command(id, 'startWork', 1)
  expect((await call(start, undefined, otherBrand)).status).toBe(409)
  expect((await call({ ...start, revision: revision - 1 })).status).toBe(409)
  expect((await call(command(id, 'completeWork', 1))).status).toBe(409)
  const replies = await Promise.all([call(start), call(start)])
  expect(replies.map(r => r.status).sort()).toEqual([200, 409])
  expect((await dashboard()).items[0]).toMatchObject({ stage: 'in_progress', revision: 2 })
  expect((await call(command(id, 'completeWork', 2))).status).toBe(200)
  expect((await dashboard()).items[0]).toMatchObject({ stage: 'done', revision: 3, completed: expect.any(String) })
  expect((await call(command(id, 'measureWork', 3))).status).toBe(409)
  expect((await session.pg!.query('select * from visibility_completion_events')).rows).toHaveLength(0)
  expect((await session.pg!.query('select * from enterprise_deliveries')).rows).toHaveLength(0)
  expect((await session.pg!.query('select * from work_item_versions')).rows).toHaveLength(0)
  const native = { ...scope, itemId: id }
  await expect(readWorkOperations(native)).rejects.toThrow('WORK_ITEM_NOT_FOUND')
  await expect(updateWorkOperations(native, { targetUrl: null, ownerId: null, dueAt: null, operationStatus: 'todo',
    acceptanceCriteria: '', expectedRevision: 3 })).rejects.toThrow('WORK_ITEM_NOT_FOUND')
})

it('withdraws access on a changed decision, including re-acceptance, without duplicating work', async () => {
  const id = await create()
  await decide('dismiss', 2)
  expect((await dashboard()).items).toEqual([])
  expect((await call(command(id, 'startWork', 1))).status).toBe(409)
  await decide('accept', 3)
  expect((await call({ ...release, revision, op: 'createWork', version: 4 })).status).toBe(409)
  expect((await dashboard()).items).toEqual([])
})

it('drops access for suspended roles, revocation, plan loss and rollback', async () => {
  const id = await create()
  session.user = ids.admin
  expect((await call(command(id, 'startWork', 1))).status).toBe(403)
  session.user = ids.manager
  session.plan = 'free'
  expect((await call(command(id, 'startWork', 1))).status).toBe(403)
  resetActor()
  process.env.FEATURE_WEEKLY_REVIEW = '0'
  expect((await call(command(id, 'startWork', 1))).status).toBe(404)
  resetActor()
  await session.pg!.exec('update account_approver_state set active=false')
  expect((await dashboard()).items).toEqual([])
  await session.pg!.exec('update account_approver_state set active=true')
  await call({ op: 'revoke', revision })
  expect((await dashboard()).items).toEqual([])
  expect((await call(command(id, 'startWork', 1))).status).toBe(409)
})

it('measures an approved later week once, keeping exact before and after totals', async () => {
  const workId = await pastWork(revision)
  const measure = command(workId, 'measureWork', 3)
  expect((await call({ ...measure, reportId: release.artifactId })).status).toBe(400)
  const response = await call(measure)
  expect(response.status).toBe(200)
  const monitor = await dashboard()
  const { baseline, followup } = monitor.items[0]
  expect(compareWeeks(baseline, followup!)).toEqual({
    percentagePoints: 10, clicks: 60, impressions: 1300, sessions: 100, conversions: 4, unknowns: 0,
  })
  expect(compareWeeks(baseline, { ...followup!, visibility: { ...followup!.visibility, available: 80 } }).percentagePoints).toBeNull()
  expect(compareWeeks(baseline, { ...followup!, visibility: { ...followup!.visibility, present: null, classified: 0, unknown: 32 } }).percentagePoints).toBeNull()
  expect(monitor.items[0]).toMatchObject({ id: workId, baseline: { conversions: 32 }, followup: { conversions: 36 },
    nextReportId: release.artifactId, revision: 4 })
  expect((await call({ ...measure, expectedRevision: 4 })).status).toBe(409)
  expect(JSON.stringify(monitor)).not.toMatch(/reference|raw_answer|content_hash|lightweight|page_url|prompt/)
  await expect(session.pg!.query("update weekly_review_work_events set kind='measured'")).rejects.toThrow(/permission denied/)
})

it('summarizes delayed jobs and reconciliation without returning request bodies or receipts', async () => {
  expect((await dashboard()).counts.drafts).toBe(1)
  await decide('dismiss', 1)
  expect((await dashboard()).counts.drafts).toBe(0)
  const grant = await call({ op: 'grant', revision, settings })
  revision = (await grant.json()).revision
  const fresh = await report()
  await call({ ...fresh, revision, op: 'request' })
  await session.pg!.query("update weekly_reviews set updated_at=now()-interval '3 minutes' where artifact_id=$1", [fresh.artifactId])
  const delayed = await dashboard()
  expect(delayed.counts).toMatchObject({ pending: 1, stuck: 1 })
  expect(delayed.attention).toMatchObject([{ state: 'queued', artifactId: fresh.artifactId }])
  await session.pg!.query("update weekly_reviews set state='reconcile', reference='private-ref' where artifact_id=$1", [fresh.artifactId])
  const review = await dashboard()
  expect(review.counts).toMatchObject({ reconcile: 1, pending: 0, stuck: 0 })
  expect(JSON.stringify(review)).not.toContain('private-ref')
})

it('retains normal visibility completion events for unrelated work', async () => {
  const pg = session.pg!
  await pg.query(`insert into evidence_work_items(account_id,client_id,opportunity_key,source_kind,source_id,rule_version,
    evidence_fingerprint,evidence_snapshot,title,action,locale) values($1,$2,'other','pulse-metric',$3,
    'pulse-brand-absent.v1',$4,'{}','Other','Inspect','en')`, [ids.account, ids.client, ids.prompt, 'a'.repeat(64)])
  await pg.exec("update evidence_work_items set operation_status='done' where opportunity_key='other'")
  expect((await pg.query('select * from visibility_completion_events')).rows).toHaveLength(1)
})
