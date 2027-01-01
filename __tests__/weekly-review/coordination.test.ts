import { beforeAll, afterAll, beforeEach, expect, it } from 'vitest'
import { ids } from '../enterprise/fixture'
import { call, editor, otherBrand, path, report, resetActor, route, seed, session, settings } from './fixture'
import { pastWork } from './past-work'
import { GET } from '@/app/api/dashboard/weekly-reviews/route'
import type { Monitor } from '@/lib/integrations/weekly-review/types'
import { suggestOwner } from '@/lib/integrations/weekly-review/balance'

let revision = 0, workId = ''
const read = async (): Promise<Monitor> => (await route(new Request('http://localhost' + path + '?monitor=1'))).json()
const send = (op: string, expectedRevision: number, input = {}) =>
  call({ op, workId, revision, expectedRevision, version: 2, ...input })
beforeAll(async () => { await seed() })
afterAll(async () => { await session.pg?.close() })
beforeEach(async () => {
  resetActor()
  revision = (await (await call()).json()).revision
  revision = (await (await call({ op: 'grant', revision, settings: { ...settings, simulate: false } })).json()).revision
  const release = { ...await report(), revision }
  await call({ ...release, op: 'request' })
  session.user = ids.admin
  await call({ ...release, op: 'decide', decision: 'accept', version: 1 })
  session.user = ids.manager
  workId = (await (await call({ ...release, op: 'createWork', version: 2 })).json()).workId
})

it('lets a manager revise an open deadline once with a durable audit entry', async () => {
  const before = await read()
  expect(before.manager).toBe(true)
  const plan = { ownerId: ids.manager, due: before.today }
  const results = await Promise.all([send('assignWork', 1, plan), send('assignWork', 1, plan)])
  expect(results.map(res => res.status).sort()).toEqual([200,409])
  const after = (await read()).items[0]
  expect(after).toMatchObject({ due: before.today, revision: 2, overdue: false })
  expect(after.changes).toHaveLength(1)
})

const customers = (query = '') => GET(new Request('http://localhost/api/dashboard/weekly-reviews' + query))

it('reopens unresolved alerts only after the configured interval, without sending messages', async () => {
  expect((await call({ op: 'setPolicy', revision, policyVersion: 0, autoMeasure: false, reminderDays: 3 })).status).toBe(200)
  await send('escalateWork', 1)
  await send('acknowledgeWork', 2)
  const pg = session.pg!
  async function age(days: number) {
    await pg.exec('reset role')
    await pg.query("update weekly_review_work_events set recorded_at=now()-$1::int*interval '1 day' where kind='acknowledged' and work_item_id=$2", [days, workId])
    await pg.exec('set role aeo_app')
  }
  await age(2)
  expect((await read()).items[0].attention).toBe('acknowledged')
  await age(4)
  expect((await read()).items[0]).toMatchObject({ attention: 'requested', reopened: true })
  expect((await send('acknowledgeWork', 3)).status).toBe(200)
  expect((await read()).items[0].attention).toBe('acknowledged')
  expect((await pg.query('select * from enterprise_deliveries')).rows).toHaveLength(0)
})

it('suggests a transfer only when it reduces the workload gap and leaves the choice to a manager', async () => {
  const initial = await read()
  expect(suggestOwner(initial.assignees, ids.manager)).toBeNull()
  const release = { ...await report(), revision }
  await call({ ...release, op: 'request' })
  session.user = ids.admin
  await call({ ...release, op: 'decide', decision: 'accept', version: 1 })
  session.user = ids.manager
  await call({ ...release, op: 'createWork', version: 2 })
  const team = (await read()).assignees
  const suggestion = suggestOwner(team, ids.manager)
  expect(suggestion).toMatchObject({ id: editor, open: 0 })
  expect(suggestOwner(team.map(p => ({ ...p, overdue: 1 })), ids.manager)).toBeNull()
  expect((await read()).items.every(item => item.ownerId === ids.manager)).toBe(true)
  await send('assignWork', 1, { ownerId: suggestion!.id, due: initial.today })
  const after = await read()
  expect(after.assignees.map(p => p.open)).toEqual([1,1])
  expect(after.assignees.find(p => p.id === editor)?.dueSoon).toBe(1)
  expect(suggestOwner(after.assignees, ids.manager)).toBeNull()
})

it('requires fresh gated evidence for an isolated two-job rehearsal and accepts no external settings',async()=>{
  const run={op:'rehearseSandbox',revision}
  const pg=session.pg!
  const before=await pg.query('select id from weekly_reviews order by id')
  expect((await (await call(run)).json()).sandbox).toBeUndefined()
  expect((await call({...run,endpoint:'remote'})).status).toBe(400)
  session.user=editor
  expect((await call(run)).status).toBe(403)
  resetActor()
  await call({op:'diagnose'})
  const report=(await (await call(run)).json()).sandbox
  expect(report).toMatchObject({passed:true,liveVerified:false,liveRelease:'blocked',vendorConnected:false,
    submissions:2,reads:4,negotiations:6,externalSpend:0})
  expect(Object.values(report.checks)).toEqual(Array(8).fill(true))
  const diagnostic=(await (await call()).json()).diagnostic
  expect(diagnostic.runs).toMatchObject([{version:1,passed:true,submissions:2,reads:4,negotiations:6}])
  expect((await call(run)).status).toBe(409)
  const repeat={...run,runVersion:1,diagnosticAt:diagnostic.checkedAt}
  const writes=await Promise.all([call(repeat),call(repeat)])
  expect(writes.map(r=>r.status).sort()).toEqual([200,409])
  expect((await (await call()).json()).diagnostic.runs).toHaveLength(2)
  await expect(pg.exec('delete from weekly_review_sandbox_runs')).rejects.toThrow(/permission denied/)
  await call({op:'diagnose'})
  expect((await (await call()).json()).diagnostic.runs).toEqual([])
  expect((await call(repeat)).status).toBe(409)
  expect(JSON.stringify(report)).not.toMatch(/clientId|accountId|actor|receipt|reference|domain|prompt|tool|http/i)
  expect((await pg.query('select id from weekly_reviews order by id')).rows).toEqual(before.rows)
  await call({op:'revoke',revision})
  expect((await call(run)).status).toBe(409)
})

it('records a human sandbox decision once for the exact latest pair of runs and never promotes a provider',async()=>{
  const pg=session.pg!
  const run={op:'rehearseSandbox',revision}
  await call({op:'diagnose'})
  const first=(await (await call(run)).json()).diagnostic
  const decide={op:'decideSandbox',revision,runVersion:1,reviewVersion:0,diagnosticAt:first.checkedAt,decision:'accept'}
  const prepare={op:'prepareOnboarding',revision,runVersion:2,reviewVersion:2,diagnosticAt:first.checkedAt}
  expect((await call(prepare)).status).toBe(409)
  expect((await call({...prepare,endpoint:'unapproved'})).status).toBe(400)
  expect((await call(decide)).status).toBe(409)
  expect((await call({...decide,decision:'release'})).status).toBe(400)
  expect((await call({...decide,endpoint:'remote'})).status).toBe(400)
  const returned=await (await call({...decide,decision:'return'})).json()
  expect(returned.diagnostic.decisions[0]).toMatchObject({version:1,decision:'return',runVersion:1})
  await call({...run,runVersion:1,diagnosticAt:first.checkedAt})
  const accept={...decide,runVersion:2,reviewVersion:1}
  session.user=editor
  expect((await call(accept)).status).toBe(403)
  expect((await (await call()).json()).diagnostic).toBeUndefined()
  resetActor()
  expect((await call(accept,undefined,otherBrand)).status).toBe(409)
  expect((await call({...accept,runVersion:1})).status).toBe(409)
  const result=await Promise.all([call(accept),call(accept)])
  expect(result.map(row=>row.status).sort()).toEqual([200,409])
  const saved=await result.find(row=>row.ok)!.json()
  const binding=await (await call(prepare)).json()
  expect(binding).toEqual({packet:expect.any(String),acceptedAt:expect.any(String),validUntil:expect.any(String),
    reviewVersion:2,runVersion:2})
  expect(await (await call(prepare)).json()).toEqual(binding)
  expect((await call(prepare,undefined,otherBrand)).status).toBe(409)
  session.user=editor
  expect((await call(prepare)).status).toBe(403)
  resetActor()
  expect(saved.releaseReview).toMatchObject({liveRelease:'blocked',liveVerified:false,externalSpend:0})
  expect(saved.diagnostic.decisions).toMatchObject([{version:2,runVersion:2,decision:'accept',eligible:true},{decision:'return'}])
  expect((await call({...accept,reviewVersion:2})).status).toBe(409)
  expect((await (await call()).json()).diagnostic.decisions).toEqual(saved.diagnostic.decisions)
  await expect(pg.exec('delete from weekly_review_sandbox_decisions')).rejects.toThrow(/permission denied/)
  const validation={...prepare,op:'validateSandbox',validationVersion:0}
  const compatibility={...validation,op:'prepareCompatibility',validationVersion:1}
  const pilot={...compatibility,op:'preparePilot'}
  expect((await call(pilot)).status).toBe(409)
  expect((await call(compatibility)).status).toBe(409)
  expect((await call({...validation,passed:true})).status).toBe(400)
  expect((await call({...validation,settings:{endpoint:'remote'}})).status).toBe(400)
  expect((await call({...validation,reviewVersion:1})).status).toBe(409)
  expect((await call(validation,undefined,otherBrand)).status).toBe(409)
  session.user=editor
  expect((await call(validation)).status).toBe(403)
  resetActor()
  const checks=await Promise.all([call(validation),call(validation)])
  expect(checks.map(r=>r.status).sort()).toEqual([200,409])
  const proof=await checks.find(r=>r.ok)!.json()
  expect(proof.validUntil).toBe(binding.validUntil)
  expect(proof.validations).toMatchObject([{version:1,passed:true,checks:{canonical:true,expiry:true,
    allowance:true,receipt:true,catalogue:true,binding:true,recovery:true,isolation:true}}])
  expect(JSON.stringify(proof)).not.toContain(binding.packet)
  expect((await (await call()).json()).diagnostic.validations).toEqual(proof.validations)
  expect(await (await call(compatibility)).json()).toEqual({...binding,validationVersion:1})
  const seen=async()=> (await pg.query(`select
    (select count(*) from weekly_reviews where account_id=$1 and client_id=$2) as jobs,
    (select count(*) from weekly_review_events where account_id=$1 and client_id=$2) as events,
    (select count(*) from weekly_review_sandbox_validations where account_id=$1 and client_id=$2) as validations`,
    [ids.account,ids.client])).rows
  const before=await seen()
  const context=await (await call(pilot)).json()
  expect(context).toMatchObject({binding:{...binding,validationVersion:1},activity:{pending:0,blocked:0,reconcile:0,drafts:0},
    humanSignoff:'pending',liveRelease:'blocked',vendorConnected:false,externalSpend:0})
  expect(JSON.stringify(context)).not.toMatch(/example\.com|clientId|accountId|actorId|requested_by|workId|https?:/i)
  expect((await call({...pilot,choice:{tools:[]}})).status).toBe(400)
  expect((await call({...pilot,humanSignoff:'accepted'})).status).toBe(400)
  expect((await call({...pilot,diagnosticAt:'2000-01-01T00:00:00Z'})).status).toBe(409)
  expect((await call(pilot,undefined,otherBrand)).status).toBe(409)
  expect((await call(pilot,undefined,ids.client,null)).status).toBe(409)
  expect(await seen()).toEqual(before)
  const next=await report()
  expect((await call({op:'request',revision,...next})).ok).toBe(true)
  expect((await (await call(pilot)).json()).activity.drafts).toBe(1)
  expect((await call({...compatibility,settings:{}})).status).toBe(400)
  session.user=editor
  expect((await call(compatibility)).status).toBe(403)
  expect((await call(pilot)).status).toBe(403)
  resetActor()
  expect((await call({...validation,validationVersion:1})).status).toBe(200)
  expect((await call(pilot)).status).toBe(409)
  expect((await call(compatibility)).status).toBe(409)
  await expect(pg.exec('delete from weekly_review_sandbox_validations')).rejects.toThrow(/permission denied/)
  await call({...run,runVersion:2,diagnosticAt:first.checkedAt})
  expect((await call({...validation,validationVersion:2})).status).toBe(409)
  expect((await call({...pilot,validationVersion:2})).status).toBe(409)
  expect((await (await call()).json()).diagnostic.validations).toEqual([])
  expect((await call(prepare)).status).toBe(409)
  expect((await call({...accept,reviewVersion:2,decision:'return'})).status).toBe(409)
  await call({op:'diagnose'})
  expect((await (await call()).json()).diagnostic.decisions).toEqual([])
  expect((await call(accept)).status).toBe(409)
})

it('denies a fresh pilot export after revocation or flag rollback without changing earlier evidence',async()=>{
  await call({op:'diagnose'})
  const first=await (await call({op:'rehearseSandbox',revision})).json()
  const diagnosticAt=first.diagnostic.checkedAt
  await call({op:'rehearseSandbox',revision,diagnosticAt,runVersion:1})
  const base={revision,diagnosticAt,runVersion:2}
  await call({...base,op:'decideSandbox',reviewVersion:0,decision:'accept'})
  await call({...base,op:'validateSandbox',reviewVersion:1,validationVersion:0})
  const input={...base,op:'preparePilot',reviewVersion:1,validationVersion:1}
  expect((await call(input)).status).toBe(200)
  process.env.FEATURE_WEEKLY_REVIEW='0'
  expect((await call(input)).status).toBe(404)
  resetActor()
  expect((await call(input)).status).toBe(200)
  await call({op:'revoke',revision})
  expect((await call(input)).status).toBe(409)
  expect((await session.pg!.query(`select version from weekly_review_sandbox_validations
    where account_id=$1 and client_id=$2 and grant_revision=$3`,[ids.account,ids.client,revision])).rows).toHaveLength(1)
})

it('invalidates acceptance on a failed recheck, stale diagnostic or loss of permission',async()=>{
  const pg=session.pg!
  await call({op:'diagnose'})
  const first=(await (await call({op:'rehearseSandbox',revision})).json()).diagnostic
  const diagnosticAt=first.checkedAt
  await call({op:'rehearseSandbox',revision,diagnosticAt,runVersion:1})
  const decision={op:'decideSandbox',revision,runVersion:2,diagnosticAt,reviewVersion:0,decision:'accept'}
  await pg.exec('reset role')
  await pg.query('update weekly_review_sandbox_runs set passed=false where account_id=$1 and client_id=$2 and grant_revision=$3 and version=1',
    [ids.account,ids.client,revision])
  await pg.exec('set role aeo_app')
  expect((await call(decision)).status).toBe(409)
  expect((await call({...decision,decision:'return'})).status).toBe(200)
  await pg.exec("reset role; update weekly_review_diagnostics set checked_at=now()-interval '25 hours'; set role aeo_app")
  expect((await (await call()).json()).diagnostic.decisions[0].eligible).toBe(false)
  expect((await call({...decision,reviewVersion:1})).status).toBe(409)
  await call({op:'revoke',revision})
  expect((await call(decision)).status).toBe(409)
})

it('reviews the latest local evidence and never authorizes live release',async()=>{
  const review={op:'reviewRelease',revision}
  const assess=async()=> (await (await call(review)).json()).releaseReview
  expect((await call({...review,live:true})).status).toBe(400)
  expect((await call({...review,revision:revision-1})).status).toBe(409)
  expect(await assess()).toMatchObject({offlinePassed:false,liveRelease:'blocked',checks:{diagnostic:false}})
  await call({op:'diagnose'})
  const passed=await assess()
  expect(passed).toMatchObject({offlinePassed:true,liveRelease:'blocked',liveVerified:false,externalSpend:0})
  expect(JSON.stringify(passed)).not.toMatch(/clientId|accountId|actor|receipt|reference|prompt|domain|hash/)
  await session.pg!.exec("reset role; update weekly_review_diagnostics set checked_at=now()-interval '25 hours'; set role aeo_app")
  expect(await assess()).toMatchObject({offlinePassed:false,checks:{recent:false},validUntil:null})
  session.user=editor
  expect((await call(review)).status).toBe(403)
  resetActor()
  await call({op:'revoke',revision})
  expect((await call(review)).status).toBe(409)
})

it('allows only managers to run fixed diagnostic cases without creating any review jobs', async () => {
  const pg = session.pg!
  const before = await pg.query('select id from weekly_reviews order by id')
  expect((await call({ op: 'diagnose', workId })).status).toBe(400)
  expect((await (await call({ op: 'diagnose' })).json()).diagnostic).toMatchObject({ passed: 4, status: 'ready' })
  const saved = (await (await call()).json()).diagnostic
  expect(saved).toMatchObject({ guards: 3, recoveryPassed:8, recoveryTotal:8, matches:true, checkedAt:expect.any(String) })
  await pg.exec("reset role; update weekly_review_diagnostics set contract_version='older'; set role aeo_app")
  expect((await (await call()).json()).diagnostic.matches).toBe(false)
  await expect(pg.exec('delete from weekly_review_diagnostics')).rejects.toThrow(/permission denied/)
  expect(JSON.stringify(saved)).not.toMatch(/prompt|reference|hash|artifactId|accountId|ownerId/)
  expect((await pg.query('select id from weekly_reviews order by id')).rows).toEqual(before.rows)
  session.user = editor
  expect((await (await call()).json()).diagnostic).toBeUndefined()
  expect((await call({ op: 'diagnose' })).status).toBe(403)
  session.user = ids.manager
  await call({ op: 'grant', revision, settings })
  expect((await (await call()).json()).diagnostic).toBeUndefined()
})

it('rejects arbitrary, inactive, viewer and foreign owners and invalid dates', async () => {
  const { assignees, today } = await read()
  expect(assignees.map(p => p.id).sort()).toEqual([editor,ids.manager].sort())
  for (const ownerId of [ids.admin,ids.outsider,ids.request]) {
    expect((await send('assignWork', 1, { ownerId, due: today })).status).toBe(409)
  }
  for (const due of ['2026-02-30','January','2026-12-01T00:00:00Z']) {
    expect((await send('assignWork', 1, { ownerId: editor, due })).status).toBe(400)
  }
  for (const due of ['2000-01-01','2099-01-01']) {
    expect((await send('assignWork', 1, { ownerId: editor, due })).status).toBe(409)
  }
  await session.pg!.query('reset role')
  await session.pg!.query('update profiles set deactivated_at=now() where id=$1', [editor])
  await session.pg!.exec('set role aeo_app')
  expect((await send('assignWork', 1, { ownerId: editor, due: today })).status).toBe(409)
  await session.pg!.exec("reset role; update profiles set deactivated_at=null; set role aeo_app")
})

it('requires an assigned editor or manager to advance, and a manager to acknowledge', async () => {
  const { today } = await read()
  session.user = editor
  expect((await read()).assignees).toEqual([])
  expect((await send('startWork', 1)).status).toBe(409)
  expect((await send('assignWork', 1, { ownerId: editor, due: today })).status).toBe(403)
  session.user = ids.manager
  expect((await send('assignWork', 1, { ownerId: editor, due: today })).status).toBe(200)
  session.user = editor
  expect((await send('startWork', 2)).status).toBe(200)
  expect((await send('escalateWork', 3)).status).toBe(200)
  expect((await send('escalateWork', 4)).status).toBe(409)
  expect((await send('acknowledgeWork', 4)).status).toBe(403)
  session.user = ids.manager
  expect((await read()).items[0]).toMatchObject({ owner: 'Alex Chan', attention: 'requested' })
  const page = await (await customers()).json()
  expect(page.rows[0]).toMatchObject({ clientId: ids.client, open: 1, escalations: 1 })
  expect((await send('acknowledgeWork', 4)).status).toBe(200)
  expect((await send('acknowledgeWork', 5)).status).toBe(409)
  const ack = (await read()).items[0]
  expect(ack.attention).toBe('acknowledged')
  expect(ack.changes.map(c => c.kind)).toEqual(['acknowledged','escalated','assigned'])
  expect((await send('completeWork', 5)).status).toBe(200)
  expect((await send('assignWork', 6, { ownerId: ids.manager, due: today })).status).toBe(409)
  expect((await read()).items[0].attention).toBeNull()
  expect((await session.pg!.query('select * from enterprise_deliveries')).rows).toHaveLength(0)
})

it('derives overdue escalation without a sender, then reopens it for a disabled owner', async () => {
  const pg = session.pg!
  const { today } = await read()
  await send('assignWork', 1, { ownerId: editor, due: today })
  await pg.query('update evidence_work_items set due_at=current_date-1 where id=$1', [workId])
  expect((await read()).items[0]).toMatchObject({ overdue: true, attention: 'overdue' })
  expect((await send('acknowledgeWork', 2)).status).toBe(200)
  expect((await read()).items[0].attention).toBe('acknowledged')
  await pg.exec('reset role')
  await pg.query('update profiles set deactivated_at=now() where id=$1', [editor])
  await pg.exec('set role aeo_app')
  expect((await read()).items[0].attention).toBe('unavailable')
  expect((await send('assignWork', 3, { ownerId: ids.manager, due: today })).status).toBe(200)
  expect((await read()).items[0].attention).toBeNull()
  await pg.exec('reset role; update profiles set deactivated_at=null; set role aeo_app')
})

it('scopes the customer dashboard to active owned brands and never exposes job payloads', async () => {
  const response = await customers()
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  const page = await response.json()
  expect(page.rows.map((row: { clientId: string }) => row.clientId).sort()).toEqual([ids.client,otherBrand].sort())
  expect(JSON.stringify(page)).not.toMatch(/actor|artifact|accountId|lightweight|grant_revision|ownerId|hash|reference|Alex Chan/)
  expect((await customers('?accountId=other')).status).toBe(400)
  expect((await customers('?page=0&page=1')).status).toBe(400)
  await call({ op: 'revoke', revision })
  const hidden = (await (await customers()).json()).rows.find((row: { clientId: string }) => row.clientId === ids.client)
  expect(hidden).toMatchObject({ state: 'inactive', open: 0, escalations: 0 })
  expect((await send('escalateWork', 1)).status).toBe(409)
  session.user = ids.admin
  expect((await customers()).status).toBe(403)
  session.user = null
  expect((await customers()).status).toBe(401)
  resetActor()
  process.env.FEATURE_WEEKLY_REVIEW = '0'
  expect((await customers()).status).toBe(404)
})

it('appends one later week to two existing outcomes, retaining gaps and rejecting duplicates', async () => {
  workId = await pastWork(revision, true)
  const get = async () => (await read()).items.find(row => row.id === workId)!
  const old = (await get()).measurements
  expect(old).toHaveLength(2)
  const updates = await Promise.all([send('measureWork', 3), send('measureWork', 3)])
  expect(updates.map(res => res.status).sort()).toEqual([200,409])
  const measured = await get()
  expect(measured.measurements.slice(0,2)).toEqual(old)
  expect(measured.measurements.map(m => m.facts.conversions)).toEqual([34,31,36])
  expect((await send('measureWork', 4)).status).toBe(409)
  expect((await get()).measurements).toHaveLength(3)
})

it('marks expiring grants and hides all work when access expires', async () => {
  const pg = session.pg!
  await pg.exec("update weekly_review_grants set expires_at=now()+interval '3 days'")
  const get = async () => (await (await customers()).json()).rows.find((row: { clientId: string }) => row.clientId === ids.client)
  expect(await get()).toMatchObject({ state: 'expiring', open: 1 })
  await pg.exec('update weekly_review_grants set expires_at=now()')
  expect(await get()).toMatchObject({ state: 'expired', open: 0, escalations: 0, measured: 0 })
  expect((await read()).items).toHaveLength(0)
})
