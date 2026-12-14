import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const calls: string[] = []
const load = vi.hoisted(() => vi.fn())
vi.mock('@/lib/db', () => ({ db: () => (strings: TemplateStringsArray) => { calls.push(strings.join('?')); return Promise.resolve(owned.rows) } }))
vi.mock('@/lib/auth', () => ({ getProfile: vi.fn() }))
const store = vi.hoisted(() => ({ drafts: vi.fn(), used: vi.fn(), brief: vi.fn(), dismissed: vi.fn() }))
vi.mock('@/lib/outreach/pitch-store', () => ({ loadPitchDrafts: store.drafts, pitchDraftAttemptsUsed: store.used, loadDismissedUrls: store.dismissed }))
vi.mock('@/lib/outreach/pitch-brief', () => ({ loadPitchBrief: store.brief }))
vi.mock('@/lib/outreach/targets', async importOriginal => ({ ...(await importOriginal<typeof import('@/lib/outreach/targets')>()), loadOutreachTargets: load }))

import { GET } from '@/app/api/dashboard/clients/[clientId]/citations/outreach-targets/route'
import { getProfile } from '@/lib/auth'

const owned: { rows: unknown[]; fail: boolean } = { rows: [{ id: 'client-1' }], fail: false }
const profile = (plan: string) => ({ id: 'u1', account_id: 'acc-1', accounts: { plan, status: 'active', stripe_subscription_id: 'sub_1' } })
const CLIENT_ID = '20000000-0000-4000-8000-000000000001'
const get = (qs = '', clientId = CLIENT_ID) => GET(new Request('http://localhost/x' + qs), { params: Promise.resolve({ clientId }) })
const t = (n: number) => ({ url: `https://a.example/${n}`, group: 'gap' })

beforeEach(() => {
  calls.length = 0
  owned.rows = [{ id: 'client-1' }]
  vi.stubEnv('FEATURE_CITATION_OUTREACH', '1')
  vi.mocked(getProfile).mockResolvedValue(profile('pro') as never)
  load.mockReset()
  load.mockResolvedValue({ weeks: ['2026-12-14'], activeQuestions: 2, runsCompleted: 1, targets: [t(1), t(2), t(3)] })
  store.drafts.mockReset(); store.used.mockReset(); store.brief.mockReset(); store.dismissed.mockReset()
  store.dismissed.mockResolvedValue(new Set())
  store.drafts.mockResolvedValue(new Map())
  store.used.mockResolvedValue(0)
  store.brief.mockResolvedValue(null)
})
afterEach(() => vi.unstubAllEnvs())

describe('GET outreach-targets', () => {
  it('401s when signed out, before anything else', async () => {
    vi.mocked(getProfile).mockResolvedValue(null)
    expect((await get()).status).toBe(401)
    expect(calls).toEqual([])
  })

  it('403s a Basic plan without querying', async () => {
    vi.mocked(getProfile).mockResolvedValue(profile('basic') as never)
    const res = await get()
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('CITATION_OUTREACH_UNAVAILABLE')
    expect(calls).toEqual([])
    expect(load).not.toHaveBeenCalled()
  })

  it('403s when the flag is off', async () => {
    vi.stubEnv('FEATURE_CITATION_OUTREACH', '')
    const res = await get()
    expect(res.status).toBe(403)
    expect(calls).toEqual([])
  })

  it("404s another account's client", async () => {
    owned.rows = []
    expect((await get()).status).toBe(404)
    expect(load).not.toHaveBeenCalled()
  })

  it('404s a client id that is not a uuid, without querying (M6)', async () => {
    const res = await get('', 'not-a-uuid')
    expect(res.status).toBe(404)
    expect(calls).toEqual([])
    expect(load).not.toHaveBeenCalled()
  })

  it('503s when a lookup throws', async () => {
    load.mockRejectedValue(new Error('boom'))
    expect((await get()).status).toBe(503)
  })

  it('503s when the ownership lookup throws, never 404', async () => {
    owned.rows = new Proxy([], { get() { throw new Error('boom') } })
    expect((await get()).status).toBe(503)
  })

  it('reports no_questions, no_runs, nothing_cited and ready', async () => {
    load.mockResolvedValue({ weeks: [], activeQuestions: 0, runsCompleted: 0, targets: [] })
    expect((await (await get()).json()).state).toBe('no_questions')
    load.mockResolvedValue({ weeks: [], activeQuestions: 2, runsCompleted: 0, targets: [] })
    expect((await (await get()).json()).state).toBe('no_runs')
    load.mockResolvedValue({ weeks: ['2026-12-14'], activeQuestions: 2, runsCompleted: 1, targets: [] })
    expect((await (await get()).json()).state).toBe('nothing_cited')
    load.mockResolvedValue({ weeks: ['2026-12-14'], activeQuestions: 2, runsCompleted: 1, targets: [t(1)] })
    expect((await (await get()).json()).state).toBe('ready')
  })

  it('stays ready when all questions are paused but earned targets remain', async () => {
    load.mockResolvedValue({ weeks: ['2026-12-14'], activeQuestions: 0, runsCompleted: 1, targets: [t(1)] })
    expect((await (await get()).json()).state).toBe('ready')
  })

  it('pages the ranked targets', async () => {
    const body = await (await get('?page=2&pageSize=2')).json()
    expect(body.targets.map((x: { url: string }) => x.url)).toEqual(['https://a.example/3'])
    expect(body).toMatchObject({ total: 3, page: 2, pageSize: 2 })
    expect((await (await get('?pageSize=500')).json()).pageSize).toBe(100)
  })

  it("includes each target's draft", async () => {
    store.drafts.mockResolvedValue(new Map([['https://a.example/3', { url: 'https://a.example/3', subject: 's' }]]))
    const body = await (await get('?page=2&pageSize=2')).json()
    expect(body.targets[0].draft).toMatchObject({ subject: 's' })
    expect(store.drafts.mock.calls[0][2]).toEqual(['https://a.example/3'])
    const all = await (await get()).json()
    expect(all.targets[0].draft).toBeNull()
  })

  it('marks each target dismissed or not, reading only the page\'s urls', async () => {
    store.dismissed.mockResolvedValue(new Set(['https://a.example/3']))
    const body = await (await get('?page=2&pageSize=2')).json()
    expect(body.targets[0].dismissed).toBe(true)
    expect(store.dismissed.mock.calls[0][2]).toEqual(['https://a.example/3'])
    store.dismissed.mockResolvedValue(new Set())
    const all = await (await get()).json()
    expect(all.targets.every((t: { dismissed: boolean }) => t.dismissed === false)).toBe(true)
  })

  it('briefVersion null when no brief, version when present', async () => {
    expect((await (await get()).json()).pitch).toEqual({ briefVersion: null, attemptsLeft: 20, topN: 5 })
    store.brief.mockResolvedValue({ version: 3 })
    expect((await (await get()).json()).pitch.briefVersion).toBe(3)
  })

  it('attemptsLeft is 20 - used, floored at 0', async () => {
    store.used.mockResolvedValue(7)
    expect((await (await get()).json()).pitch.attemptsLeft).toBe(13)
    store.used.mockResolvedValue(25)
    expect((await (await get()).json()).pitch.attemptsLeft).toBe(0)
  })

  it('attemptsLeft null when the count read fails, while the targets still return 200', async () => {
    store.used.mockResolvedValue(null)
    let res = await get()
    expect(res.status).toBe(200)
    expect((await res.json()).pitch.attemptsLeft).toBeNull()
    store.used.mockRejectedValue(new Error('boom'))
    res = await get()
    expect(res.status).toBe(200)
    expect((await res.json()).pitch.attemptsLeft).toBeNull()
  })

  it('503s when the draft or brief load throws', async () => {
    store.drafts.mockRejectedValue(new Error('boom'))
    expect((await get()).status).toBe(503)
    store.drafts.mockResolvedValue(new Map())
    store.brief.mockRejectedValue(new Error('boom'))
    expect((await get()).status).toBe(503)
  })

  it('503s when the dismissal load throws (core data, like drafts)', async () => {
    store.dismissed.mockRejectedValue(new Error('boom'))
    expect((await get()).status).toBe(503)
  })
})
