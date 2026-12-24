import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const calls = vi.hoisted(() => ({
  getProfile: vi.fn(), visit: vi.fn(), settle: vi.fn(), history: vi.fn(),
}))
vi.mock('@/lib/auth', () => ({ getProfile: calls.getProfile }))
vi.mock('@/lib/lifecycle/nudge-service', () => ({
  visitInAppNudge: calls.visit, settleInAppNudge: calls.settle, readInAppReminderHistory: calls.history,
}))

import { GET, POST, PUT } from '@/app/api/account/nudges/route'

const profile = { id: '20000000-0000-4000-8000-000000000001', account_id: '10000000-0000-4000-8000-000000000001' }
const clientId = '30000000-0000-4000-8000-000000000001'
const workId = '40000000-0000-4000-8000-000000000001'
const id = '50000000-0000-4000-8000-000000000001'
const monthlyVisit = { intent: 'visit', touchpoint: 'monthly_close', clientId, locale: 'en' }
const approvalVisit = { intent: 'visit', touchpoint: 'approval_nudge', clientId, workId, locale: 'zh-HK' }
const settle = { intent: 'open', id, locale: 'en' }

function request(body: unknown, method = 'POST', origin = 'https://app.example') {
  return new Request('https://app.example/api/account/nudges', {
    method, body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', origin },
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('FEATURE_LIFECYCLE_INAPP', '1')
  calls.getProfile.mockResolvedValue(profile)
  calls.visit.mockResolvedValue(null)
  calls.history.mockResolvedValue([])
  calls.settle.mockResolvedValue({ status: 'ok', href: null })
})
afterEach(() => vi.unstubAllEnvs())

describe('in-app nudge route', () => {
  it('returns no-store 404 for every method before auth while the master gate is off', async () => {
    vi.stubEnv('FEATURE_LIFECYCLE_INAPP', 'true')
    for (const response of [
      await GET(), await POST(request(monthlyVisit)), await PUT(request(settle, 'PUT')),
    ]) {
      expect(response.status).toBe(404)
      expect(response.headers.get('cache-control')).toContain('no-store')
    }
    expect(calls.getProfile).not.toHaveBeenCalled()
    expect(calls.visit).not.toHaveBeenCalled()
  })

  it('requires an authenticated profile and keeps auth/service errors generic', async () => {
    calls.getProfile.mockResolvedValue(null)
    for (const response of [
      await GET(), await POST(request(monthlyVisit)), await PUT(request(settle, 'PUT')),
    ]) expect(response.status).toBe(401)
    calls.getProfile.mockRejectedValueOnce(new Error('db secret')).mockRejectedValueOnce(new Error('db secret'))
    const unavailable = await GET()
    expect(unavailable.status).toBe(503)
    expect(await unavailable.text()).not.toContain('secret')
    calls.visit.mockRejectedValue(new Error('provider details'))
    const visitFailure = await POST(request(monthlyVisit))
    expect(visitFailure.status).toBe(503)
    expect(await visitFailure.text()).not.toContain('provider')
    expect(calls.visit).not.toHaveBeenCalled()
  })

  it('rejects unknown, cross-origin, oversized and mismatched visit bodies before service calls', async () => {
    const invalid = [
      { ...monthlyVisit, extra: true },
      { ...monthlyVisit, workId },
      { ...approvalVisit, workId: undefined },
      { ...approvalVisit, workId: 'bad' },
      { ...approvalVisit, touchpoint: 'weekly_next_move' },
      { ...monthlyVisit, intent: 'open' },
      { ...monthlyVisit, locale: 'fr' },
      { ...monthlyVisit, intent: 'visit', clientId: 'not-a-uuid' },
      { ...settle, intent: 'delivered' },
      { ...settle, id: 'bad' },
      { ...settle, extra: true },
      null, [], 'text',
    ]
    for (const body of invalid) {
      expect((await POST(request(body))).status, JSON.stringify(body)).toBe(400)
      expect((await PUT(request(body, 'PUT'))).status, JSON.stringify(body)).toBe(400)
    }
    expect((await POST(request(monthlyVisit, 'POST', 'https://elsewhere.test'))).status).toBe(403)
    expect((await POST(new Request('https://app.example/api/account/nudges', {
      method: 'POST', body: JSON.stringify(monthlyVisit), headers: { 'Content-Type': 'text/plain' },
    }))).status).toBe(400)
    const large = await POST(request({ ...monthlyVisit, pad: 'x'.repeat(1100) }))
    expect([400, 413]).toContain(large.status)
    expect(calls.visit).not.toHaveBeenCalled()
    expect(calls.settle).not.toHaveBeenCalled()
  })

  it('passes exact visit and settlement requests through with session-only scope', async () => {
    const nudge = { id, touchpoint: 'monthly_close' }
    calls.visit.mockResolvedValueOnce(nudge)
    expect(await (await POST(request(monthlyVisit))).json()).toEqual({ nudge })
    expect(calls.visit).toHaveBeenLastCalledWith(profile, { touchpoint: 'monthly_close', clientId, locale: 'en' })
    expect(calls.visit).toHaveBeenCalledTimes(1)
    await POST(request(approvalVisit))
    expect(calls.visit).toHaveBeenLastCalledWith(profile, {
      touchpoint: 'approval_nudge', clientId, workId, locale: 'zh-HK',
    })
    calls.settle.mockResolvedValueOnce({ status: 'ok', href: '/en/dashboard/example' })
    expect(await (await PUT(request(settle, 'PUT'))).json()).toEqual({ href: '/en/dashboard/example' })
    expect(calls.settle).toHaveBeenLastCalledWith(profile, settle)
  })

  it('maps settlement outcomes and history without leaking internals', async () => {
    calls.history.mockResolvedValueOnce([{ id, touchpoint: 'monthly_close' }])
    expect(await (await GET()).json()).toEqual({ history: [{ id, touchpoint: 'monthly_close' }] })
    for (const [status, code] of [['not_found', 404], ['stale', 409]] as const) {
      calls.settle.mockResolvedValueOnce({ status })
      expect((await PUT(request(settle, 'PUT'))).status).toBe(code)
    }
    calls.settle.mockResolvedValueOnce({ status: 'ok', href: null })
    expect(await (await PUT(request({ ...settle, intent: 'dismiss' }, 'PUT'))).json()).toEqual({ href: null })
  })
})
