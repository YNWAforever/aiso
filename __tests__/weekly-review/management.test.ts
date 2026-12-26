import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { ids } from '../enterprise/fixture'
import { call, editor, otherBrand, path, report, resetActor, route, seed, session, settings } from './fixture'
import { GET, POST } from '@/app/api/dashboard/weekly-reviews/route'
import { pastWork } from './past-work'
import { suggestOwner } from '@/lib/integrations/weekly-review/balance'
import { randomUUID } from 'node:crypto'
import type { Monitor } from '@/lib/integrations/weekly-review/types'

let revision = 0
const read = async (): Promise<Monitor> => (await route(new Request('http://localhost' + path + '?monitor=1'))).json()
const capacity = (limit: number | null, capacityVersion = 0, memberId: string = editor) => call({
  op: 'setCapacity', revision, memberId, limit, capacityVersion,
})
beforeAll(async () => { await seed() })
afterAll(async () => { await session.pg?.close() })
beforeEach(async () => {
  resetActor()
  revision = (await (await call()).json()).revision
  revision = (await (await call({ op: 'grant', revision, settings: { ...settings, simulate: false } })).json()).revision
  for (const person of (await read()).assignees) {
    if (person.limit !== null) await capacity(null, person.capacityVersion, person.id)
  }
})

async function create() {
  const release = { ...await report(), revision }
  await call({ ...release, op: 'request' })
  session.user = ids.admin
  await call({ ...release, op: 'decide', version: 1, decision: 'accept' })
  session.user = ids.manager
  return (await (await call({ ...release, op: 'createWork', version: 2 })).json()).workId
}

it('enforces the final open slot atomically across competing transfers', async () => {
  const first = await create(), second = await create()
  const version = (await read()).assignees.find(p => p.id === editor)!.capacityVersion
  expect((await capacity(1,version)).status).toBe(200)
  const { today } = await read()
  const replies = await Promise.all([first,second].map(workId => call({ op: 'assignWork', revision,
    workId, expectedRevision: 1, version: 2, ownerId: editor, due: today })))
  expect(replies.map(r => r.status).sort()).toEqual([200,409])
  expect((await read()).assignees.find(p => p.id === editor)).toMatchObject({ open: 1, limit: 1, capacityVersion: version+1 })
})

it('pauses new work without breaking existing items, date changes or duplicate replay', async () => {
  const release = { ...await report(), revision }
  await call({ ...release, op: 'request' })
  session.user = ids.admin
  await call({ ...release, op: 'decide', version: 1, decision: 'accept' })
  resetActor()
  const handoff = { ...release, op: 'createWork', version: 2 }
  const workId = (await (await call(handoff)).json()).workId
  const before = await read()
  const version = before.assignees.find(p => p.id === ids.manager)!.capacityVersion
  expect((await capacity(0, version, ids.manager)).status).toBe(200)
  expect((await capacity(2, version, ids.manager)).status).toBe(409)
  expect((await (await call(handoff)).json()).workId).toBe(workId)
  expect((await call({ op: 'assignWork', revision, version: 2, workId, expectedRevision: 1, ownerId: ids.manager, due: before.today })).status).toBe(200)
  expect(await create()).toBeUndefined()
  expect((await read()).items).toHaveLength(1)
  expect((await capacity(null, version+1, ids.manager)).status).toBe(200)
  expect(await create()).toBeTruthy()
})

it('rejects invalid limits and foreign or ineligible members and excludes paused people from suggestions', async () => {
  for (const limit of [-1, 2.4, 10001]) expect((await capacity(limit)).status).toBe(400)
  expect((await capacity(1,0,ids.outsider)).status).toBe(409)
  expect((await capacity(1,0,ids.admin)).status).toBe(409)
  const current = (await read()).assignees.find(p => p.id === editor)!
  expect((await capacity(0,current.capacityVersion)).status).toBe(200)
  await create()
  await create()
  expect(suggestOwner((await read()).assignees,ids.manager)).toBeNull()
  session.user = editor
  expect((await capacity(1)).status).toBe(403)
  expect((await read()).assignees).toEqual([])
})

const customers = async () => (await (await GET(new Request('http://localhost/customers'))).json()).rows
const capture = (body: object = { op: 'captureHealth' }) => POST(new Request('http://localhost/customers',
  { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }))

it('freezes only one snapshot per UTC week and grant and hides the old trend after revocation', async () => {
  await create()
  const pg = session.pg!
  const outcomes = await Promise.all([capture(),capture()])
  const counts = await Promise.all(outcomes.map(async res => (await res.json()).captured))
  expect(counts.sort()).toEqual([0,1])
  await pg.query(`insert into weekly_review_health_history(account_id,client_id,grant_revision,week_start,
      health,open_count,overdue,escalations,exceptions,unmeasured,blocked,actor_id,automatic)
    values ($1,$2,$3,date_trunc('week',now() at time zone 'UTC')::date-7,'attention',2,2,1,0,0,0,$4,true)`,
    [ids.account, ids.client, revision, ids.manager])
  const active = (await customers()).find((row: {clientId:string}) => row.clientId === ids.client)
  expect(active.direction).toBe('improving')
  expect(active.history).toHaveLength(1)
  expect(active.history[0]).toMatchObject({ health: 'attention', overdue: 2 })
  expect((await capture({ op: 'captureHealth', accountId: ids.foreign })).status).toBe(400)
  session.user = editor
  expect((await capture()).status).toBe(403)
  resetActor()
  await call({op:'revoke', revision})
  expect((await customers()).find((row: {clientId:string}) => row.clientId === ids.client).history).toEqual([])
  expect((await (await capture()).json()).captured).toBe(0)
})

it('restricts exception ownership to live occurrences and only the current manager can release', async () => {
  const release = await report()
  await call({ ...release, revision, op:'request' })
  const pg = session.pg!
  await pg.query("update weekly_reviews set state='reconcile',action=null where artifact_id=$1", [release.artifactId])
  const entry = (await read()).attention[0]
  const command = { op:'takeException', revision, jobId: entry.jobId, occurrence:entry.occurrence, caseVersion:0 }
  expect((await call(command,undefined,otherBrand)).status).toBe(409)
  expect((await call({ ...command, occurrence: 'stale' })).status).toBe(409)
  session.user = editor
  expect((await call(command)).status).toBe(403)
  resetActor()
  const claims = await Promise.all([call(command),call(command)])
  expect(claims.map(res => res.status).sort()).toEqual([200,409])
  expect((await read()).attention[0]).toMatchObject({ owner:'Manager', mine:true, caseVersion:1 })
  await pg.query("select enterprise_set_role($1,$2,$3,'manager',1,$4,'Another manager')",
    [ids.account,ids.manager,editor,randomUUID()])
  session.user = editor
  expect((await call({...command, op:'releaseException',caseVersion:1})).status).toBe(409)
  session.user = ids.manager
  expect((await call({...command, op:'releaseException',caseVersion:1})).status).toBe(200)
  expect((await read()).attention[0].owner).toBeNull()
  await pg.query("update weekly_reviews set state='failed',updated_at=clock_timestamp() where artifact_id=$1",[release.artifactId])
  expect((await call({...command,caseVersion:2})).status).toBe(409)
  expect((await read()).attention[0]).toMatchObject({owner:null,caseVersion:0})
  await pg.query("select enterprise_set_role($1,$2,$3,'editor',2,$4,'Return to editor')",
    [ids.account,ids.manager,editor,randomUUID()])
})

it('counts the latest result once per completed item, separately from pending items',async () => {
  await pastWork(revision,true)
  await pastWork(revision)
  const result = await read()
  expect(result.effectiveness).toEqual([{ action:'REVIEW_UNMENTIONED_ANSWERS', completed:2,
    pending:1, lower:1, higher:0, unchanged:0, insufficient:0 }])
})
