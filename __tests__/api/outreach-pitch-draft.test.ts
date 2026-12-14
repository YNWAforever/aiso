import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const calls: string[] = []
const owned: { rows: unknown[] } = { rows: [{ id: 'client-1' }] }
const svc = vi.hoisted(() => ({ draft: vi.fn(), update: vi.fn(), dismiss: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({ db: () => (strings: TemplateStringsArray) => { calls.push(strings.join('?')); return Promise.resolve(owned.rows) } }))
vi.mock('@/lib/auth', () => ({ getProfile: vi.fn() }))
vi.mock('@/lib/outreach/pitch-draft', () => ({ draftPitch: svc.draft, setPitchTargetDismissed: svc.dismiss, PITCH_DRAFT_BUDGET_MS: 45_000 }))
vi.mock('@/lib/outreach/pitch-store', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/outreach/pitch-store')>()), updatePitchDraft: svc.update,
}))

import { PATCH, POST } from '@/app/api/dashboard/clients/[clientId]/citations/outreach-targets/draft/route'
import { getProfile } from '@/lib/auth'
import { PitchDraftEditError } from '@/lib/outreach/pitch-store'

const profile = (plan: string) => ({ id: 'u1', account_id: 'acc-1', accounts: { plan, status: 'active', stripe_subscription_id: 'sub_1' } })
const CLIENT_ID = '20000000-0000-4000-8000-000000000001'
const URL_A = 'https://blog.example.com/best-tools'
const ctx = (clientId = CLIENT_ID) => ({ params: Promise.resolve({ clientId }) })
const req = (method: string, b: unknown) => new Request('http://localhost/x', { method, body: typeof b === 'string' ? b : JSON.stringify(b) })
const post = (b: unknown, clientId = CLIENT_ID) => POST(req('POST', b), ctx(clientId))
const patch = (b: unknown, clientId = CLIENT_ID) => PATCH(req('PATCH', b), ctx(clientId))
const DRAFT = { url: URL_A, subject: 'Hi', body: 'Body' }

beforeEach(() => {
  calls.length = 0
  owned.rows = [{ id: 'client-1' }]
  vi.stubEnv('FEATURE_CITATION_OUTREACH', '1')
  vi.mocked(getProfile).mockResolvedValue(profile('pro') as never)
  svc.draft.mockReset().mockResolvedValue({ ok: true, draft: DRAFT, attemptsLeft: 19 })
  svc.update.mockReset().mockResolvedValue(DRAFT)
  svc.dismiss.mockReset().mockImplementation(async (_scope: unknown, url: string, dismissed: boolean) => ({ ok: true, url, dismissed }))
})
afterEach(() => vi.unstubAllEnvs())

describe('draft route gate', () => {
  it('401 without a session', async () => {
    vi.mocked(getProfile).mockResolvedValue(null)
    expect((await post({ url: URL_A })).status).toBe(401)
    expect((await patch({ url: URL_A, action: 'pitch' })).status).toBe(401)
    expect(calls).toEqual([])
    expect(svc.draft).not.toHaveBeenCalled()
  })
  it('403 for a Basic plan', async () => {
    vi.mocked(getProfile).mockResolvedValue(profile('basic') as never)
    const res = await post({ url: URL_A })
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('CITATION_OUTREACH_UNAVAILABLE')
    expect((await patch({ url: URL_A, action: 'pitch' })).status).toBe(403)
    expect(calls).toEqual([])
  })
  it('403 when the flag is off', async () => {
    vi.stubEnv('FEATURE_CITATION_OUTREACH', '')
    expect((await post({ url: URL_A })).status).toBe(403)
    expect((await patch({ url: URL_A, action: 'pitch' })).status).toBe(403)
  })
  it('404 for a malformed clientId', async () => {
    expect((await post({ url: URL_A }, 'nope')).status).toBe(404)
    expect((await patch({ url: URL_A, action: 'pitch' }, 'nope')).status).toBe(404)
    expect(calls).toEqual([])
  })
  it("404 for another account's brand", async () => {
    owned.rows = []
    expect((await post({ url: URL_A })).status).toBe(404)
    expect((await patch({ url: URL_A, action: 'pitch' })).status).toBe(404)
    expect(svc.draft).not.toHaveBeenCalled()
    expect(svc.update).not.toHaveBeenCalled()
  })
  it('503 when the ownership lookup throws', async () => {
    owned.rows = new Proxy([], { get() { throw new Error('boom') } })
    expect((await post({ url: URL_A })).status).toBe(503)
  })
})

describe('POST draft', () => {
  it('200 with the draft and attempts left', async () => {
    const res = await post({ url: URL_A })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ draft: DRAFT, attemptsLeft: 19 })
    expect(svc.draft).toHaveBeenCalledWith({ accountId: 'acc-1', clientId: CLIENT_ID, actorId: 'u1' }, URL_A,
      expect.objectContaining({ deadlineAt: expect.any(Number) }))
  })
  it('404 NOT_A_TARGET', async () => {
    svc.draft.mockResolvedValue({ ok: false, error: 'NOT_A_TARGET' })
    const res = await post({ url: URL_A })
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('NOT_A_TARGET')
  })
  it('passes an empty url when the body is unparseable (the service answers NOT_A_TARGET)', async () => {
    svc.draft.mockResolvedValue({ ok: false, error: 'NOT_A_TARGET' })
    expect((await post('{nope')).status).toBe(404)
    expect(svc.draft.mock.calls[0][1]).toBe('')
  })
  it('409 PITCH_BRIEF_REQUIRED', async () => {
    svc.draft.mockResolvedValue({ ok: false, error: 'PITCH_BRIEF_REQUIRED' })
    expect((await post({ url: URL_A })).status).toBe(409)
  })
  it('429 DRAFT_LIMIT_REACHED with resetsAt', async () => {
    svc.draft.mockResolvedValue({ ok: false, error: 'DRAFT_LIMIT_REACHED', resetsAt: '2026-12-21T00:00:00.000Z' })
    const res = await post({ url: URL_A })
    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({ error: 'DRAFT_LIMIT_REACHED', resetsAt: '2026-12-21T00:00:00.000Z' })
  })
  it('502 DRAFT_FAILED', async () => {
    svc.draft.mockResolvedValue({ ok: false, error: 'DRAFT_FAILED' })
    expect((await post({ url: URL_A })).status).toBe(502)
  })
  it('503 when the service throws (a database failure)', async () => {
    svc.draft.mockRejectedValue(new Error('db down'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await post({ url: URL_A })).status).toBe(503)
    err.mockRestore()
  })
})

describe('PATCH draft', () => {
  it('200 for an action, with the normalised url', async () => {
    const res = await patch({ url: 'https://www.blog.example.com/best-tools/', action: 'pitch' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ draft: DRAFT })
    expect(svc.update).toHaveBeenCalledWith(expect.anything(), { accountId: 'acc-1', clientId: CLIENT_ID }, 'u1', URL_A, { action: 'pitch' })
  })
  it('accepts unpitch', async () => {
    expect((await patch({ url: URL_A, action: 'unpitch' })).status).toBe(200)
  })
  it.each([['dismiss', true], ['restore', false]] as const)('%s goes to the target, not the draft, and answers { url, dismissed }', async (action, dismissed) => {
    const res = await patch({ url: 'https://www.blog.example.com/best-tools/', action })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ url: URL_A, dismissed })
    expect(svc.dismiss).toHaveBeenCalledWith({ accountId: 'acc-1', clientId: CLIENT_ID, actorId: 'u1' }, URL_A, dismissed, expect.objectContaining({ sql: expect.anything() }))
    expect(svc.update).not.toHaveBeenCalled()
  })
  it('404 NOT_A_TARGET when dismissing a url that is not a current target', async () => {
    svc.dismiss.mockResolvedValue({ ok: false, error: 'NOT_A_TARGET' })
    const res = await patch({ url: URL_A, action: 'dismiss' })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'NOT_A_TARGET' })
  })
  it('503 when the dismissal write throws', async () => {
    svc.dismiss.mockRejectedValue(new Error('db down'))
    expect((await patch({ url: URL_A, action: 'restore' })).status).toBe(503)
  })
  it("never dismisses another account's brand", async () => {
    owned.rows = []
    expect((await patch({ url: URL_A, action: 'dismiss' })).status).toBe(404)
    expect(svc.dismiss).not.toHaveBeenCalled()
  })
  it('200 for a text edit, passing only the fields given', async () => {
    expect((await patch({ url: URL_A, subject: 'New', contactEmail: null, extra: 1 })).status).toBe(200)
    expect(svc.update.mock.calls[0][4]).toEqual({ subject: 'New', contactEmail: null })
  })
  it("400 field 'action' for an unknown action", async () => {
    const res = await patch({ url: URL_A, action: 'delete' })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'INVALID_DRAFT_EDIT', field: 'action' })
    expect(svc.update).not.toHaveBeenCalled()
  })
  it("400 field 'url' for a missing or invalid url", async () => {
    const res = await patch({ url: 'ftp://x', action: 'pitch' })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'INVALID_DRAFT_EDIT', field: 'url' })
    expect((await patch('{nope')).status).toBe(400)
  })
  it('400 when an edit names no field', async () => {
    expect((await patch({ url: URL_A })).status).toBe(400)
    expect(svc.update).not.toHaveBeenCalled()
  })
  it('maps PitchDraftEditError to 400 with its field', async () => {
    svc.update.mockRejectedValue(new PitchDraftEditError('body'))
    const res = await patch({ url: URL_A, body: '' })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'INVALID_DRAFT_EDIT', field: 'body' })
  })
  it('404 when no draft row matches', async () => {
    svc.update.mockResolvedValue(null)
    expect((await patch({ url: URL_A, action: 'pitch' })).status).toBe(404)
  })
  it('503 when the update throws', async () => {
    svc.update.mockRejectedValue(new Error('db down'))
    expect((await patch({ url: URL_A, action: 'pitch' })).status).toBe(503)
  })
})
