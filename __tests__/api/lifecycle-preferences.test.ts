import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const h = vi.hoisted(() => ({
  getProfile: vi.fn(),
  loadPreferences: vi.fn(),
  updatePreferences: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ getProfile: h.getProfile }))
vi.mock('@/lib/lifecycle/habit-service', () => ({
  loadOwnLifecyclePreferences: h.loadPreferences,
  updateOwnLifecyclePreferences: h.updatePreferences,
}))

import { GET, PUT } from '@/app/api/account/lifecycle-preferences/route'

const profile = { id: 'profile-1', account_id: 'account-1' }
const defaults = {
  inAppEnabled: false,
  weeklyNextMove: false,
  monthlyClose: false,
  approvalNudge: false,
  deliveryNudge: false,
  locale: null,
  suppressed: false,
  revision: 0,
  updatedAt: null,
}
const enabled = {
  ...defaults,
  inAppEnabled: true,
  weeklyNextMove: true,
  locale: 'en',
  revision: 1,
  updatedAt: '2026-12-23T09:00:00.000Z',
}

function request(body: unknown, method = 'PUT'): Request {
  return new Request('https://app.example/api/account/lifecycle-preferences', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('FEATURE_LIFECYCLE_INAPP', '1')
  h.getProfile.mockResolvedValue(profile)
  h.loadPreferences.mockResolvedValue(defaults)
  h.updatePreferences.mockResolvedValue(enabled)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('Account lifecycle preference API', () => {
  it('is a no-store 404 while the master flag is off', async () => {
    vi.stubEnv('FEATURE_LIFECYCLE_INAPP', '0')
    for (const response of [await GET(), await PUT(request({ weeklyNextMove: true, locale: 'en' }))]) {
      expect(response.status).toBe(404)
      expect(response.headers.get('cache-control')).toBe('no-store')
    }
    expect(h.getProfile).not.toHaveBeenCalled()
    expect(h.loadPreferences).not.toHaveBeenCalled()
    expect(h.updatePreferences).not.toHaveBeenCalled()
  })

  it('requires authentication when enabled', async () => {
    h.getProfile.mockResolvedValue(null)
    expect((await GET()).status).toBe(401)
    expect((await PUT(request({ weeklyNextMove: true, locale: 'en' }))).status).toBe(401)
    expect(h.loadPreferences).not.toHaveBeenCalled()
    expect(h.updatePreferences).not.toHaveBeenCalled()
  })

  it('returns 503 for authentication lookup failures without leaking details', async () => {
    h.getProfile.mockRejectedValue(new Error('sensitive auth store detail'))
    const response = await GET()
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'LIFECYCLE_UNAVAILABLE' })
  })

  it('returns explicit defaults/preferences for the authenticated profile only', async () => {
    const response = await GET()
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({ preferences: defaults })
    expect(h.loadPreferences).toHaveBeenCalledWith(profile)
  })

  it.each([
    ['not JSON', 'not-json'],
    ['array', []],
    ['missing locale', { weeklyNextMove: true }],
    ['extra account field', { weeklyNextMove: true, locale: 'en', accountId: 'attacker' }],
    ['string boolean', { weeklyNextMove: 'true', locale: 'en' }],
    ['unsupported locale', { weeklyNextMove: true, locale: 'fr' }],
  ])('rejects malformed update: %s', async (_label, body) => {
    const response = body === 'not-json'
      ? await PUT(new Request('https://app.example/api/account/lifecycle-preferences', { method: 'PUT', body: 'not-json' }))
      : await PUT(request(body))
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'INVALID_LIFECYCLE_PREFERENCE' })
    expect(h.updatePreferences).not.toHaveBeenCalled()
  })

  it('saves the exact weekly preference and returns the stored view', async () => {
    const response = await PUT(request({ weeklyNextMove: true, locale: 'en' }))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({ preferences: enabled })
    expect(h.updatePreferences).toHaveBeenCalledWith(profile, { weeklyNextMove: true, locale: 'en' })
  })

  it('maps store failures to a neutral 503 and profile absence to 404', async () => {
    h.loadPreferences.mockRejectedValue(new Error('postgresql://user:secret@host/db'))
    const unavailable = await GET()
    expect(unavailable.status).toBe(503)
    expect(await unavailable.json()).toEqual({ error: 'LIFECYCLE_UNAVAILABLE' })

    h.updatePreferences.mockRejectedValue(new Error('LIFECYCLE_PROFILE_NOT_FOUND'))
    const missing = await PUT(request({ weeklyNextMove: true, locale: 'en' }))
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ error: 'NOT_FOUND' })
  })
})
