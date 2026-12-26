import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { call, otherBrand, period, report, resetActor, scope, seed, session, settings } from './fixture'
import { ids } from '../enterprise/fixture'
import { decideEnterpriseArtifact, publishEnterprisePortal, readEnterpriseArtifact, saveEnterpriseArtifact } from '@/lib/enterprise/store'
import { readPublicPortal } from '@/lib/enterprise/public-portal'
import type { Release } from '@/lib/integrations/weekly-review/types'

let release: Release
let revision = 0
beforeAll(async () => {
  await seed()
  release = await report()
  const granted = await call({ op: 'grant', revision, settings: { ...settings, simulate: false } })
  revision = (await granted.json()).revision
})
beforeEach(resetActor)
afterAll(async () => { await session.pg?.close() })

it('blocks disabled, unauthenticated, downgraded and deactivated users', async () => {
  process.env.FEATURE_WEEKLY_REVIEW = '0'
  expect((await call()).status).toBe(404)
  resetActor()
  session.user = null
  expect((await call()).status).toBe(401)
  resetActor()
  session.plan = 'free'
  expect((await call()).status).toBe(403)
  resetActor()
  await session.pg!.exec("reset role; update profiles set deactivated_at=now(); set role aeo_app")
  expect((await call()).status).toBe(403)
  await session.pg!.exec("reset role; update profiles set deactivated_at=null; set role aeo_app")
})

it('only managers can grant and revisions cannot be replayed or broadened', async () => {
  const change = { op: 'grant', revision, settings }
  expect((await call({ ...change, revision: 0 })).status).toBe(409)
  for (const input of [{ ...settings, pages: ['https://elsewhere.example/a'] }, { ...settings, fields: ['url'] },
    { ...settings, pages: [settings.pages[0], settings.pages[0]] }]) {
    expect((await call({ ...change, settings: input })).status).toBe(400)
  }
  for (const extra of [{ accountId: ids.foreign }, { target: 'untrusted' }, { tool: 'write' }]) {
    expect((await call({ ...release, op: 'request', revision, ...extra })).status).toBe(400)
  }
  session.user = ids.admin
  expect((await call(change)).status).toBe(403)
  expect((await call({ ...release, op: 'request', revision })).status).toBe(403)
})

it('binds to approved hash, kind, domain, period and freshness', async () => {
  const original = await readEnterpriseArtifact(scope, release.artifactId)
  for (const wrong of [await report(null), await report('rejected'), { ...release, hash: 'f'.repeat(64) }]) {
    expect(await (await call(undefined, wrong)).json()).toEqual({ hold: 'approval' })
  }
  for (const [kind, patch, hold] of [
    ['visibility_draft', {}, 'approval'], ['executive_report', { client: { domain: 'other.example' } }, 'approval'],
    ['executive_report', { window: { start: period.end, end: period.end } }, 'period'],
    ['executive_report', { generatedAt: '2020-01-01T00:00:00Z' }, 'stale'],
    ['executive_report', { version: 'future' }, 'approval'],
  ] as const) {
    const artifact = await saveEnterpriseArtifact(scope, ids.manager, kind, { ...original!.payload, ...patch })
    const info = { artifactId: String(artifact.id), hash: String(artifact.content_hash) }
    await decideEnterpriseArtifact(scope, ids.admin, { artifactId: info.artifactId, decision: 'approved', reason: 'Checked', requestId: randomUUID() })
    expect(await (await call(undefined, info)).json()).toEqual({ hold })
    expect((await call({ ...info, op: 'request', revision })).status).toEqual(409)
  }
})

it('keeps a local draft usable without an adapter, private across tenants, rollback and sharing', async () => {
  const original = await readEnterpriseArtifact(scope, release.artifactId)
  const key = { ...release, revision, op: 'request' }
  const result = await call(key, undefined, ids.client, null)
  expect(await result.json()).toMatchObject({ status: 'draft', simulate: false })
  expect(await (await call(undefined, release, otherBrand)).json()).toEqual({ hold: 'approval' })
  expect((await call(key, undefined, otherBrand)).status).toBe(409)
  expect((await call(undefined, release, ids.otherClient)).status).toBe(404)
  session.user = ids.outsider
  session.account = ids.foreign
  expect((await call(undefined, release)).status).toBe(404)
  expect(await (await call(undefined, release, ids.otherClient)).json()).toEqual({ hold: 'approval' })
  resetActor()
  process.env.FEATURE_WEEKLY_REVIEW = '0'
  expect((await call(undefined, release)).status).toBe(404)
  resetActor()
  expect(await readEnterpriseArtifact(scope, release.artifactId)).toEqual(original)
  process.env.REPORT_SHARE_SECRET = 's'.repeat(40)
  const portal = await publishEnterprisePortal(scope, ids.manager, release.artifactId)
  const url = new URL(portal.path, 'http://localhost')
  const shared = await readPublicPortal(url.pathname.split('/').at(-1)!, 'en', url.searchParams)
  expect(shared?.snapshot).toEqual(original!.payload)
  expect(JSON.stringify(shared)).not.toMatch(/weekly_review|search_editor|REVIEW_UNMENTIONED|disposition/)
})

it('fails closed on late corrections, missing quiet days, revoked ownership and expiration', async () => {
  const pg = session.pg!
  const fresh = await report()
  await call({ ...fresh, revision, op: 'request' })
  const read = async () => (await call(undefined, fresh)).json()
  await pg.exec('reset role; update outcome_events set conversions=4 where conversions=3; set role aeo_app')
  expect(await read()).toEqual({ hold: 'incomplete' })
  await pg.exec("reset role; update outcome_events set conversions=3 where conversions=4; update google_connections set status='revoked'; set role aeo_app")
  expect(await read()).toEqual({ hold: 'searchGap' })
  await pg.exec("reset role; update google_connections set status='active'; update profiles set deactivated_at=now() where display_name='Manager'; set role aeo_app")
  session.user = ids.admin
  expect(await read()).toEqual({ hold: 'changed' })
  await pg.exec('reset role; update profiles set deactivated_at=null; set role aeo_app')
  expect(await read()).toMatchObject({ status: 'draft' })
  await pg.exec('reset role; delete from outcome_events where sessions=0; set role aeo_app')
  expect(await read()).toEqual({ hold: 'incomplete' })
  await pg.exec('update weekly_review_grants set expires_at=now()')
  expect(await read()).toEqual({ hold: 'changed' })
})
