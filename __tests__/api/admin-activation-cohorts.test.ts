import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { profile, sql, readActivationCohorts } = vi.hoisted(() => ({
  profile: vi.fn(),
  sql: vi.fn(),
  readActivationCohorts: vi.fn(),
}))
vi.mock('@/lib/auth', () => ({ getProfile: profile }))
vi.mock('@/lib/db', () => ({ db: () => sql }))
vi.mock('@/lib/telemetry/activation-cohorts', () => ({ readActivationCohorts }))

const account = '11111111-1111-4111-8111-111111111111'
const uppercase = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA'
const validRow = {
  week: '2026-11-30',
  brands: 4,
  usefulWithin7d: 2,
  medianHours: 2,
  noStart: 1,
  matureRuns: 2,
  maturingRuns: 1,
  completed: 1,
  allAbsent: 1,
  pending: 0,
  partial: 1,
  failed: 0,
  blocked: 0,
  unknown: 0,
}

async function get(query = '') {
  const { GET } = await import('@/app/api/admin/activation-cohorts/route')
  return GET(new NextRequest('http://localhost/api/admin/activation-cohorts' + query))
}

function enableCohorts() {
  vi.stubEnv('FEATURE_ADMIN_ACTIVATION_HEALTH', '1')
  vi.stubEnv('FEATURE_ADMIN_ACTIVATION_COHORTS', '1')
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  profile.mockResolvedValue({ id: 'admin', account_id: account, is_admin: true })
  sql.mockResolvedValue([])
  readActivationCohorts.mockResolvedValue([])
})
afterEach(() => vi.unstubAllEnvs())

describe('activation cohort endpoint', () => {
  it('authorizes each cohort request before reading', async () => {
    const scoped = `?accountId=${account}`
    const statuses: number[] = []
    const record = async (query: string) => {
      const response = await get(query)
      statuses.push(response.status)
      expect(response.headers.get('cache-control')).toBe('no-store')
      return response
    }

    profile.mockResolvedValue(null)
    await record(scoped)
    expect(sql).not.toHaveBeenCalled()
    expect(readActivationCohorts).not.toHaveBeenCalled()

    profile.mockResolvedValue({ id: 'member', account_id: account, is_admin: false })
    await record(scoped)
    expect(sql).not.toHaveBeenCalled()
    expect(readActivationCohorts).not.toHaveBeenCalled()

    profile.mockRejectedValue(new Error('session store down'))
    await record(scoped)
    expect(sql).not.toHaveBeenCalled()
    expect(readActivationCohorts).not.toHaveBeenCalled()

    profile.mockResolvedValue({ id: 'admin', account_id: account, is_admin: true })
    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_HEALTH', '1')
    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_COHORTS', '0')
    await record(scoped)
    expect(sql).not.toHaveBeenCalled()
    expect(readActivationCohorts).not.toHaveBeenCalled()

    enableCohorts()
    await record('?accountId=bad')
    expect(sql).not.toHaveBeenCalled()
    expect(readActivationCohorts).not.toHaveBeenCalled()

    readActivationCohorts.mockResolvedValueOnce(null)
    await record(scoped)
    expect(sql).not.toHaveBeenCalled()

    readActivationCohorts.mockRejectedValueOnce(new Error('PULSE_BUDGET_UNAVAILABLE'))
    await record(scoped)

    await record(scoped)
    expect(statuses).toEqual([401, 403, 503, 404, 400, 404, 503, 200])

    readActivationCohorts.mockClear()
    sql.mockClear()
    const duplicate = await get(`?accountId=${account}&accountId=${account}`)
    expect(duplicate.status).toBe(400)
    expect(duplicate.headers.get('cache-control')).toBe('no-store')
    expect(await duplicate.json()).toEqual({ error: 'INVALID_DIRECTORY_QUERY' })
    expect(sql).not.toHaveBeenCalled()
    expect(readActivationCohorts).not.toHaveBeenCalled()

    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_HEALTH', '0')
    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_COHORTS', '1')
    const dependent = await get(scoped)
    expect(dependent.status).toBe(404)
    expect(dependent.headers.get('cache-control')).toBe('no-store')
    expect(await dependent.json()).toEqual({ error: 'NOT_FOUND' })
    expect(sql).not.toHaveBeenCalled()
    expect(readActivationCohorts).not.toHaveBeenCalled()

    enableCohorts()
    const missing = await get('')
    expect(missing.status).toBe(400)
    expect(await missing.json()).toEqual({ error: 'INVALID_DIRECTORY_QUERY' })
    expect(readActivationCohorts).not.toHaveBeenCalled()
    expect(sql).not.toHaveBeenCalled()

    const route = await import('@/app/api/admin/activation-cohorts/route')
    expect(route.dynamic).toBe('force-dynamic')
    expect(Object.keys(route)).not.toContain('POST')
  })

  it('returns one scoped response with metadata-only logs', async () => {
    enableCohorts()
    const search = 'Harbor %Brand_search'
    const brand = 'Harbor Yacht'
    const contact = 'owner@harbor.test'
    const billing = 'sub_secret_billing'
    const answer = 'secret-answer-text'
    const driver = `database password=supersecret query=select brand_name from clients where email=${contact} subscription=${billing} brand=${brand} answer=${answer}`
    const logs: unknown[] = []
    const info = vi.spyOn(console, 'info').mockImplementation((...args) => { logs.push(args) })
    const error = vi.spyOn(console, 'error').mockImplementation((...args) => { logs.push(args) })
    try {
      const empty = await get(`?accountId=${uppercase}&page=2&q=${encodeURIComponent(search)}&view=activation`)
      const body = await empty.json()
      expect(empty.status).toBe(200)
      expect(empty.headers.get('cache-control')).toBe('no-store')
      expect(readActivationCohorts).toHaveBeenCalledTimes(1)
      expect(readActivationCohorts.mock.calls[0][0]).toBe(uppercase.toLowerCase())
      const observedAt = readActivationCohorts.mock.calls[0][1]
      expect(observedAt).toBeInstanceOf(Date)
      expect(body).toEqual({
        view: 'activation-cohorts',
        observedAt: observedAt.toISOString(),
        rows: [],
      })
      expect(Object.keys(body)).toEqual(['view', 'observedAt', 'rows'])
      expect(info).toHaveBeenCalledWith({
        event: 'admin_directory_read',
        actorId: 'admin',
        view: 'activation-cohorts',
        accountId: uppercase.toLowerCase(),
        rows: 0,
      })
      expect(sql).not.toHaveBeenCalled()

      readActivationCohorts.mockResolvedValueOnce([validRow])
      const populated = await get(`?accountId=${uppercase}`)
      const populatedBody = await populated.json()
      expect(populated.status).toBe(200)
      expect(populatedBody).toEqual({
        view: 'activation-cohorts',
        observedAt: readActivationCohorts.mock.calls[1][1].toISOString(),
        rows: [validRow],
      })
      expect(info).toHaveBeenCalledWith({
        event: 'admin_directory_read',
        actorId: 'admin',
        view: 'activation-cohorts',
        accountId: uppercase.toLowerCase(),
        rows: 1,
      })

      readActivationCohorts.mockResolvedValueOnce([{
        ...validRow,
        raw_answer: answer,
        brand,
        email: contact,
        subscription: billing,
      }])
      const malformed = await get(`?accountId=${account}&q=${encodeURIComponent(search)}`)
      const malformedText = await malformed.text()
      expect(malformed.status).toBe(503)
      expect(malformed.headers.get('cache-control')).toBe('no-store')
      expect(JSON.parse(malformedText)).toEqual({ error: 'DIRECTORY_UNAVAILABLE' })
      expect(malformedText).not.toContain(answer)
      expect(malformedText).not.toContain(brand)
      expect(malformedText).not.toContain(contact)

      readActivationCohorts.mockResolvedValueOnce({
        view: 'activation-cohorts',
        observedAt: '2026-12-18T01:30:00.000Z',
        rows: [validRow],
        raw_answer: answer,
        brand,
      } as never)
      const badEnvelope = await get(`?accountId=${account}`)
      const badEnvelopeText = await badEnvelope.text()
      expect(badEnvelope.status).toBe(503)
      expect(JSON.parse(badEnvelopeText)).toEqual({ error: 'DIRECTORY_UNAVAILABLE' })
      expect(badEnvelopeText).not.toContain(answer)
      expect(error).toHaveBeenCalledWith({ event: 'admin_directory_unavailable', view: 'activation-cohorts' })

      readActivationCohorts.mockRejectedValueOnce(new Error(driver))
      const unavailable = await get(`?accountId=${account}&q=${encodeURIComponent(search)}`)
      const unavailableText = await unavailable.text()
      expect(unavailable.status).toBe(503)
      expect(JSON.parse(unavailableText)).toEqual({ error: 'DIRECTORY_UNAVAILABLE' })
      expect(unavailableText).not.toContain('supersecret')
      expect(error).toHaveBeenCalledWith({ event: 'admin_directory_unavailable', view: 'activation-cohorts' })

      profile.mockResolvedValue(null)
      const anonymous = await get(`?accountId=${account}`)
      expect(anonymous.headers.get('cache-control')).toBe('no-store')
      expect(await anonymous.json()).toEqual({ error: 'Unauthorized' })
      profile.mockResolvedValue({ id: 'member', account_id: account, is_admin: false })
      const member = await get(`?accountId=${account}`)
      expect(member.headers.get('cache-control')).toBe('no-store')
      expect(await member.json()).toEqual({ error: 'Forbidden' })
      profile.mockRejectedValue(new Error(driver))
      const lookup = await get(`?accountId=${account}`)
      expect(lookup.headers.get('cache-control')).toBe('no-store')
      expect(await lookup.json()).toEqual({ error: 'DIRECTORY_UNAVAILABLE' })

      const serialized = JSON.stringify(logs)
      for (const secret of [search, brand, contact, billing, driver, 'supersecret', 'brand_name', 'Harbor', answer]) {
        expect(serialized).not.toContain(secret)
        expect(JSON.stringify(body)).not.toContain(secret)
        expect(JSON.stringify(populatedBody)).not.toContain(secret)
      }
    } finally {
      info.mockRestore()
      error.mockRestore()
    }
  })
})
