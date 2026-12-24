import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const calls = vi.hoisted(() => ({
  getProfile: vi.fn(), visitWeeklyFocus: vi.fn(), readWeeklyHistory: vi.fn(), settleWeeklyFocus: vi.fn(),
}))
vi.mock('@/lib/auth', () => calls)
vi.mock('@/lib/lifecycle/weekly-focus-service', () => calls)

import { GET, POST, PUT } from '@/app/api/account/weekly-focus/route'

const profile = { id: 'member', account_id: 'account' }
const id = 'eeeeeeee-1234-4000-8000-000000000000'
const visit = { locale: 'zh-HK', intent: 'visit' }
const open = { id, locale: 'en', intent: 'open' }

function request(body: unknown, method = 'POST', origin = 'https://app.example') {
  return new Request('https://app.example/api/account/weekly-focus', {
    method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', origin },
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('FEATURE_LIFECYCLE_INAPP', '1')
  calls.getProfile.mockResolvedValue(profile)
})
afterEach(() => vi.unstubAllEnvs())

describe('weekly focus route', () => {
  it('disables every method before authentication and returns no-store errors', async () => {
    vi.stubEnv('FEATURE_LIFECYCLE_INAPP', 'true')
    for (const response of [await GET(), await POST(request(visit)), await PUT(request(open, 'PUT'))]) {
      expect(response.status).toBe(404)
      expect(response.headers.get('cache-control')).toContain('no-store')
    }
    expect(calls.getProfile).not.toHaveBeenCalled()
  })

  it('never proceeds on an anonymous or failed authentication read', async () => {
    calls.getProfile.mockResolvedValue(null)
    for (const response of [await GET(), await POST(request(visit)), await PUT(request(open, 'PUT'))]) {
      expect(response.status).toBe(401)
    }
    calls.getProfile.mockRejectedValue(new Error('private auth details'))
    expect((await GET()).status).toBe(503)
    expect(calls.readWeeklyHistory).not.toHaveBeenCalled()
  })

  it('rejects untrusted, cross-origin and oversized input', async () => {
    for (const body of [{ ...visit, profileId: id }, { ...visit, brandId: id }, { ...visit, href: '/' }, open, {}, null]) {
      expect((await POST(request(body))).status).toBe(400)
    }
    for (const body of [{ ...open, id: 'bad' }, { ...open, accountId: id }, { ...open, intent: 'delivered' }, visit]) {
      expect((await PUT(request(body, 'PUT'))).status).toBe(400)
    }
    expect((await POST(request(visit, 'POST', 'https://elsewhere.example'))).status).toBe(403)
    expect((await POST(request('x'.repeat(1024)))).status).toBe(413)
    expect(calls.visitWeeklyFocus).not.toHaveBeenCalled()
    expect(calls.settleWeeklyFocus).not.toHaveBeenCalled()
  })

  it('derives both scope keys from the session and separates visits, history and opens', async () => {
    calls.visitWeeklyFocus.mockResolvedValue(null)
    calls.readWeeklyHistory.mockResolvedValue([])
    calls.settleWeeklyFocus.mockResolvedValue({ status: 'ok', href: null })
    expect(await (await GET()).json()).toEqual({ history: [] })
    expect(calls.readWeeklyHistory).toHaveBeenCalledWith(profile)
    expect(calls.visitWeeklyFocus).not.toHaveBeenCalled()
    expect(await (await POST(request(visit))).json()).toEqual({ focus: null })
    expect(calls.visitWeeklyFocus).toHaveBeenCalledWith(profile, 'zh-HK')
    const dismiss = { ...open, intent: 'dismiss' }
    expect(await (await PUT(request(dismiss, 'PUT'))).json()).toEqual({ href: null })
    expect(calls.settleWeeklyFocus).toHaveBeenCalledWith(profile, dismiss)
  })

  it('returns no stale URL or raw failures', async () => {
    for (const [status, code] of [['not_found', 404], ['stale', 409]] as const) {
      calls.settleWeeklyFocus.mockResolvedValue({ status })
      expect((await PUT(request(open, 'PUT'))).status).toBe(code)
    }
    calls.visitWeeklyFocus.mockRejectedValue(new Error('sensitive details'))
    const response = await POST(request(visit))
    expect(response.status).toBe(503)
    expect(await response.text()).not.toContain('sensitive')
  })
})
