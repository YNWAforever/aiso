import { afterAll, beforeAll, expect, it } from 'vitest'
import { call, report, seed, session, settings } from './fixture'
import { ids } from '../enterprise/fixture'
import { loadSuggestionSources } from '@/lib/assets/suggestion-inputs'

beforeAll(async () => { await seed() })
afterAll(async () => { await session.pg?.close() })

it('converts a current accepted recommendation once, with an explicit editor action', async () => {
  const release = await report()
  await call({ op: 'grant', revision: 0, settings: { ...settings, simulate: false } })
  const key = { ...release, revision: 1 }
  await call({ ...key, op: 'request' })
  const handoff = { ...key, op: 'createWork', version: 2 }
  expect((await call(handoff)).status).toBe(409)
  session.user = ids.admin
  await call({ ...key, op: 'decide', version: 1, decision: 'accept' })
  expect((await session.pg!.query('select * from evidence_work_items')).rows).toHaveLength(0)
  expect((await call(handoff)).status).toBe(403)
  session.user = ids.manager
  expect((await call({ ...handoff, version: 1 })).status).toBe(409)
  expect((await call({ ...handoff, action: 'publish' })).status).toBe(400)
  const replies = await Promise.all([call(handoff), call(handoff)])
  expect(replies.every(response => response.ok)).toBe(true)
  const a = await replies[0].json(), b = await replies[1].json()
  expect(a.workId).toEqual(expect.any(String))
  expect(b.workId).toBe(a.workId)
  expect((await session.pg!.query('select * from evidence_work_items')).rows).toHaveLength(1)
  expect((await session.pg!.query('select * from work_item_sources')).rows).toHaveLength(1)
  expect((await session.pg!.query('select * from weekly_review_work_events')).rows).toHaveLength(1)
  // Brand Assets reads all live suggestion sources, including after a feature rollback.
  expect(await loadSuggestionSources(ids.account,ids.client)).toEqual([])
  const flag=process.env.FEATURE_WEEKLY_REVIEW
  try {
    process.env.FEATURE_WEEKLY_REVIEW='0'
    expect(await loadSuggestionSources(ids.account,ids.client)).toEqual([])
  } finally {process.env.FEATURE_WEEKLY_REVIEW=flag}
})
