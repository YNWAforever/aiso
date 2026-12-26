import { beforeEach, beforeAll, afterAll, expect, it } from 'vitest'
import { ids } from '../enterprise/fixture'
import { call, editor, otherBrand, path, report, resetActor, route, seed, seedEvidence, session, settings } from './fixture'
import { GET as portfolio } from '@/app/api/dashboard/weekly-reviews/route'
import type { Monitor } from '@/lib/integrations/weekly-review/types'

const read = async (): Promise<Monitor> => {
  const res = await route(new Request('http://localhost' + path + '?monitor=1'))
  expect(res.status).toBe(200)
  return res.json()
}
let revision = 0
beforeAll(async () => { await seed() })
afterAll(async () => { await session.pg?.close() })
beforeEach(async () => {
  resetActor()
  revision = (await (await call()).json()).revision
  revision = (await (await call({ op: 'grant', revision, settings: { ...settings, simulate: false } })).json()).revision
})

async function create(clientId = ids.client, grant = revision) {
  const release = { ...await report('approved', clientId), revision:grant }
  const post = (body: object) => call({ ...release, ...body }, undefined, clientId)
  await post({ op: 'request' })
  session.user = ids.admin
  await post({ op: 'decide', version: 1, decision: 'accept' })
  session.user = ids.manager
  return (await (await post({ op: 'createWork', version: 2 })).json()).workId as string
}

const nextDay = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0,10)
const book = (workId: string, expectedRevision = 1, start = nextDay(1) + 'T09:00Z') =>
  call({ op: 'scheduleWork', revision, version: 2, workId, expectedRevision, start })

it('reserves an owner’s time once across simultaneous requests', async () => {
  const a = await create(), b = await create()
  const results = await Promise.all([book(a), book(b)])
  expect(results.map(r => r.status).sort()).toEqual([200,409])
  const after = await read()
  expect(after.items.filter(row => row.scheduledAt)).toHaveLength(1)
})

it('allows a manager or the owner to move and release a slot while enforcing dates and revision', async () => {
  const id = await create()
  expect((await book(id,1,nextDay(1)+'T09:15Z')).status).toBe(400)
  expect((await book(id,1,nextDay(8)+'T09:00Z')).status).toBe(409)
  expect((await book(id,1,nextDay(-1)+'T09:00Z')).status).toBe(409)
  session.user = editor
  expect((await book(id)).status).toBe(409)
  session.user = ids.admin
  expect((await book(id)).status).toBe(403)
  resetActor()
  expect((await book(id)).status).toBe(200)
  expect((await book(id,1,nextDay(1)+'T09:30Z')).status).toBe(409)
  expect((await book(id,2,nextDay(1)+'T09:30Z')).status).toBe(200)
  expect((await read()).items[0].scheduledAt).toContain('09:30')
  expect((await call({ op:'unscheduleWork',workId:id,revision,version:2,expectedRevision:3 })).status).toBe(200)
  expect((await read()).schedule).toEqual([])
  expect((await book(id,4)).status).toBe(200)
  expect((await call({ op:'assignWork',workId:id,revision,version:2,expectedRevision:5,ownerId:editor,due:nextDay(4) })).status).toBe(200)
  expect((await read()).schedule).toEqual([])
  session.user = editor
  expect((await book(id,6)).status).toBe(200)
  expect((await call({ op:'startWork',workId:id,revision,version:2,expectedRevision:7 })).status).toBe(200)
  expect((await call({ op:'completeWork',workId:id,revision,version:2,expectedRevision:8 })).status).toBe(200)
  expect((await read()).schedule).toEqual([])
  expect((await book(id,9)).status).toBe(409)
  expect((await session.pg!.query('select * from enterprise_deliveries')).rows).toHaveLength(0)
})

it('retires a slot when a deadline moves earlier and enforces the full 30 minutes before grant expiry', async () => {
  const id = await create()
  expect((await book(id,1,nextDay(3)+'T09:30Z')).status).toBe(200)
  const plan = { op:'assignWork',workId:id,ownerId:ids.manager,revision,version:2 }
  expect((await call({ ...plan,due:nextDay(2),expectedRevision:2 })).status).toBe(200)
  expect((await call({ ...plan,due:nextDay(4),expectedRevision:3 })).status).toBe(200)
  expect((await read()).schedule).toEqual([])
  const expiry = nextDay(1)+'T09:30Z'
  const pg = session.pg!
  await pg.exec('reset role')
  await pg.query('update weekly_review_grants set expires_at=$1 where account_id=$2 and client_id=$3',
    [expiry,ids.account,ids.client])
  await pg.exec('set role aeo_app')
  expect((await read()).scheduleUntil).toBe(new Date(expiry).toISOString())
  expect((await book(id,4,expiry)).status).toBe(409)
  expect((await book(id,4)).status).toBe(200)
})

it('counts the latest feedback once per eligible member, blocks stale votes and never changes approval', async () => {
  const a = await create(), b = await create()
  const prior = (await read()).ranking
  const choice = prior[1]
  expect([a,b]).toContain(choice.id)
  const vote = { op:'rankFeedback',jobId:choice.jobId,version:choice.decisionVersion,revision,vote:'raise',voteVersion:0 }
  expect((await call({ ...vote, vote:'publish' })).status).toBe(400)
  expect((await call(vote, undefined, otherBrand)).status).toBe(409)
  session.user = ids.admin
  expect((await call(vote)).status).toBe(403)
  resetActor()
  const writes = await Promise.all([call(vote),call(vote)])
  expect(writes.map(r => r.status).sort()).toEqual([200,409])
  const selected = async () => (await read()).ranking.find(row => row.id === choice.id)!
  expect((await read()).ranking[0].id).toBe(choice.id)
  expect((await selected()).votes).toEqual({ votes:1, net:1, version:1, mine:'raise' })
  expect((await call({ ...vote, voteVersion:1, vote:'right' })).status).toBe(200)
  expect((await selected()).votes).toEqual({ votes:1, net:0, version:2, mine:'right' })
  session.user = editor
  expect((await call(vote)).status).toBe(200)
  expect((await selected()).votes).toMatchObject({ votes:2, net:1, version:1 })
  expect((await read()).items.every(row=>row.revision===1 && row.version===2)).toBe(true)
  resetActor()
  await call({ op:'revoke',revision })
  expect((await call(vote)).status).toBe(409)
})

it('resets draft feedback on approval and retains it across handoff at the same decision version', async () => {
  const release = { ...await report(), revision }
  await call({ ...release, op:'request' })
  const { jobId } = (await read()).ranking[0]
  const vote = { op:'rankFeedback', vote:'lower', jobId, revision, version:1, voteVersion:0 }
  expect((await call(vote)).status).toBe(200)
  session.user = ids.admin
  await call({ ...release, op:'decide', decision:'accept', version:1 })
  resetActor()
  expect((await read()).ranking[0].votes).toMatchObject({ votes:0, version:0 })
  expect((await call({ ...vote, voteVersion:1 })).status).toBe(409)
  expect((await call({ ...vote, version:2 })).status).toBe(200)
  await call({ ...release, op:'createWork', version:2 })
  expect((await read()).ranking[0]).toMatchObject({ stage:'todo', votes:{ mine:'lower', votes:1 } })
})

it('applies a changed first-response target prospectively and separates exception categories',async () => {
  const make = async (state:string) => {
    const release = await report()
    await call({ ...release,revision,op:'request' })
    await session.pg!.query('update weekly_reviews set state=$1,action=null,updated_at=clock_timestamp() where artifact_id=$2',
      [state,release.artifactId])
  }
  await make('reconcile')
  const target = { op:'setTarget',revision,targetVersion:0,hours:4 }
  session.user=editor
  expect((await call(target)).status).toBe(403)
  resetActor()
  expect((await call({ ...target,hours:5 })).status).toBe(400)
  expect((await call(target)).status).toBe(200)
  expect((await call({ ...target,hours:8 })).status).toBe(409)
  await make('failed')
  const data=await read()
  expect(data.attention.map(e=>e.hours)).toEqual([24,4])
  expect(data.exceptions?.breakdown.map(b=>b.category)).toEqual(['blocked','reconcile'])
  const first = data.attention[0]
  await call({ op:'takeException',revision,caseVersion:0,jobId:first.jobId,occurrence:first.occurrence })
  expect((await read()).exceptions).toMatchObject({open:2,claimed:1,timed:1,timely:1,target:4,minutes:0})
})

it('counts verified recovery episodes and filters the portfolio without admitting another account', async () => {
  const get = async (group:string) => {
    const response = await portfolio(new Request('http://localhost/customers?group='+group))
    expect(response.status).toBe(200)
    return response.json()
  }
  const id = await create()
  const base = { revision,workId:id,version:2 }
  await call({ ...base,op:'escalateWork',expectedRevision:1 })
  expect((await get('start')).summary).toMatchObject({all:2,start:1,episodes:0})
  await call({op:'startRecovery',revision,recoveryVersion:0})
  expect((await get('active')).rows).toHaveLength(1)
  expect((await get('start')).rows).toEqual([])
  await call({ ...base,op:'acknowledgeWork',expectedRevision:2 })
  await call({op:'checkRecovery',revision,recoveryVersion:1})
  expect((await get('recovered')).summary).toMatchObject({resolved:1,recovered:1,episodes:1})
  expect((await portfolio(new Request('http://localhost/customers?group=other'))).status).toBe(400)
  await call({op:'revoke',revision})
  expect((await get('all')).summary.episodes).toBe(0)
})

it('blocks an occupied time across brands, hides the other work and frees it on revocation', async () => {
  const pg = session.pg!
  await pg.exec('reset role')
  await seedEvidence(pg, otherBrand)
  await pg.exec('set role aeo_app')
  const post = (body: object) => call(body, undefined, otherBrand)
  const grant = await (await post({ op:'grant', revision:0, settings:{ ...settings, simulate:false } })).json()
  const id = await create(), otherId = await create(otherBrand, grant.revision)
  const start = nextDay(1) + 'T09:00Z'
  expect((await post({ op:'scheduleWork', revision:grant.revision, workId:otherId, version:2, expectedRevision:1, start })).status).toBe(200)
  expect((await read()).schedule).toEqual([{ ownerId:ids.manager, name:'Manager', workId:null, elapsed:false, start:new Date(start).toISOString() }])
  expect((await book(id)).status).toBe(409)
  session.user = editor
  expect((await read()).schedule).toEqual([])
  resetActor()
  await post({ op:'revoke', revision:grant.revision })
  expect((await book(id)).status).toBe(200)
})

it('counts the portfolio before paging and rejects repeated filters', async () => {
  const pg = session.pg!
  await pg.exec('reset role')
  await pg.query('insert into clients(id,account_id) select gen_random_uuid(),$1 from generate_series(1,50)', [ids.account])
  await pg.exec('set role aeo_app')
  const page = await (await portfolio(new Request('http://localhost/customers?group=all&page=1'))).json()
  expect(page.rows).toHaveLength(2)
  expect(page.summary.all).toBe(52)
  expect((await portfolio(new Request('http://localhost/customers?group=all&group=active'))).status).toBe(400)
})
