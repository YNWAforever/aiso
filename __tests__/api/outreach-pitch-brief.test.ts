import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const calls: string[] = []
const owned: { rows: unknown[] } = { rows: [{ id: 'client-1' }] }
const store = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn() }))
vi.mock('@/lib/db', () => ({ db: () => (strings: TemplateStringsArray) => { calls.push(strings.join('?')); return Promise.resolve(owned.rows) } }))
vi.mock('@/lib/auth', () => ({ getProfile: vi.fn() }))
vi.mock('@/lib/outreach/pitch-brief', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/outreach/pitch-brief')>()), loadPitchBrief: store.load, savePitchBrief: store.save,
}))

import { GET, PUT } from '@/app/api/dashboard/clients/[clientId]/citations/outreach-targets/pitch-brief/route'
import { getProfile } from '@/lib/auth'

const profile = (plan: string) => ({ id: 'u1', account_id: 'acc-1', accounts: { plan, status: 'active', stripe_subscription_id: 'sub_1' } })
const CLIENT_ID = '20000000-0000-4000-8000-000000000001'
const ctx = (clientId = CLIENT_ID) => ({ params: Promise.resolve({ clientId }) })
const body = { offer: 'Offer', points: ['One'], signerName: 'Ann', signerRole: 'Editor', link: null }
const put = (b: unknown, clientId = CLIENT_ID) => PUT(new Request('http://localhost/x', { method: 'PUT', body: typeof b === 'string' ? b : JSON.stringify(b) }), ctx(clientId))
const get = (clientId = CLIENT_ID) => GET(new Request('http://localhost/x'), ctx(clientId))

let version = 0
let current: unknown = null
beforeEach(() => {
  calls.length = 0
  owned.rows = [{ id: 'client-1' }]
  version = 0; current = null
  vi.stubEnv('FEATURE_CITATION_OUTREACH', '1')
  vi.mocked(getProfile).mockResolvedValue(profile('pro') as never)
  store.load.mockReset().mockImplementation(async () => current)
  store.save.mockReset().mockImplementation(async (_s, _scope, _actor, brief) => {
    version++
    current = { ...brief, version, updatedAt: '2026-12-14T00:00:00.000Z' }
    return current
  })
})
afterEach(() => vi.unstubAllEnvs())

describe('pitch-brief route', () => {
  it('401 without a session', async () => {
    vi.mocked(getProfile).mockResolvedValue(null)
    expect((await get()).status).toBe(401)
    expect((await put(body)).status).toBe(401)
    expect(calls).toEqual([])
  })
  it('403 for a Basic plan', async () => {
    vi.mocked(getProfile).mockResolvedValue(profile('basic') as never)
    const res = await put(body)
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('CITATION_OUTREACH_UNAVAILABLE')
    expect(calls).toEqual([])
  })
  it('403 when the flag is off', async () => {
    vi.stubEnv('FEATURE_CITATION_OUTREACH', '')
    expect((await get()).status).toBe(403)
  })
  it('404 for a malformed clientId', async () => {
    expect((await get('nope')).status).toBe(404)
    expect(calls).toEqual([])
  })
  it("404 for another account's brand", async () => {
    owned.rows = []
    expect((await get()).status).toBe(404)
    expect((await put(body)).status).toBe(404)
    expect(store.save).not.toHaveBeenCalled()
  })
  it("503 when the ownership lookup throws", async () => {
    owned.rows = new Proxy([], { get() { throw new Error('boom') } })
    expect((await get()).status).toBe(503)
  })
  it("400 INVALID_BRIEF with field 'points'", async () => {
    const res = await put({ ...body, points: ['a', 'b', 'c', 'd'] })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'INVALID_BRIEF', field: 'points' })
    expect(store.save).not.toHaveBeenCalled()
  })
  it('400 for an unparseable body', async () => {
    const res = await put('{nope')
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'INVALID_BRIEF', field: 'offer' })
  })
  it('GET is null before a save; PUT then GET returns version 2 after a second save', async () => {
    expect(await (await get()).json()).toEqual({ brief: null })
    expect((await put(body)).status).toBe(200)
    const res = await put({ ...body, offer: 'Second' })
    expect((await res.json()).brief.version).toBe(2)
    expect((await (await get()).json()).brief).toMatchObject({ version: 2, offer: 'Second' })
    expect(store.save.mock.calls[0][2]).toBe('u1')
    expect(store.save.mock.calls[0][1]).toEqual({ accountId: 'acc-1', clientId: CLIENT_ID })
  })
  it('503 when the save throws', async () => {
    store.save.mockRejectedValue(new Error('down'))
    expect((await put(body)).status).toBe(503)
  })
})
