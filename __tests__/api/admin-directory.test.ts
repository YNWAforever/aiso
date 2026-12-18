import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const { profile, sql, readActivationHealth, readAdminDirectory } = vi.hoisted(() => ({
  profile: vi.fn(),
  sql: vi.fn(),
  readActivationHealth: vi.fn(),
  readAdminDirectory: vi.fn(),
}))
vi.mock('@/lib/auth', () => ({ getProfile: profile }))
vi.mock('@/lib/db', () => ({ db: () => sql }))
vi.mock('@/lib/admin/activation-health', () => ({ readActivationHealth }))
vi.mock('@/lib/admin/directory', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/admin/directory')>()
  readAdminDirectory.mockImplementation(query => actual.readAdminDirectory(query))
  return { ...actual, readAdminDirectory }
})
const account = '11111111-1111-4111-8111-111111111111'
const uppercase = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA'
const emptyPage = { view: 'activation' as const, rows: [], page: 1, hasMore: false }
async function get(query = '') {
  const { GET } = await import('@/app/api/admin/directory/route')
  return GET(new NextRequest('http://localhost/api/admin/directory' + query))
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  profile.mockResolvedValue({ id: 'admin', account_id: account, is_admin: true })
  sql.mockResolvedValue([])
  readActivationHealth.mockResolvedValue(emptyPage)
})
afterEach(() => vi.unstubAllEnvs())
describe('platform directory', () => {
  it.each([null, { id: 'tenant', is_admin: false }])('does not query any account data for unauthorized sessions', async user => {
    profile.mockResolvedValue(user); expect((await get()).status).toBe(user ? 403 : 401); expect(sql).not.toHaveBeenCalled()
  })
  it.each(['?view=secrets', '?page=0', '?page=1.5', '?accountId=bad', '?q=' + 'x'.repeat(121)])('rejects invalid directory query %s', async query => { expect((await get(query)).status).toBe(400); expect(sql).not.toHaveBeenCalled() })
  it('bounds each page and reports more rows without leaking an extra row', async () => {
    sql.mockResolvedValue(Array.from({ length: 26 }, (_, i) => ({ id: String(i), account_id: account, display_name: 'User ' + i })))
    const response = await get('?view=users&page=2'); const body = await response.json()
    expect(body.rows).toHaveLength(25); expect(body.hasMore).toBe(true); expect(body.page).toBe(2)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(sql.mock.calls[0].slice(1)).toContain(25)
  })
  it.each(['users','accounts','brands','scans','prompts','observations','runs','sources','work'])('keeps %s account drilldowns parameterized and scoped', async view => {
    const response = await get(`?view=${view}&accountId=${account}&q=needle`)
    expect(response.status).toBe(200)
    const call = sql.mock.calls[0]; expect(call.slice(1)).toContain(account)
    expect(call[0].join(' ')).not.toContain(account)
    expect(call[0].join(' ')).toMatch(/account_id|a\.id/)
  })
  it('shows a dataset outage as unavailable rather than an empty successful directory', async () => {
    sql.mockRejectedValue(new Error('database password=secret')); const response = await get('?view=runs')
    expect(response.status).toBe(503); expect(await response.text()).not.toContain('secret')
  })
  it('authorizes each activation read before checking scope', async () => {
    const scoped = `?view=activation&accountId=${account}`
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
    expect(readActivationHealth).not.toHaveBeenCalled()
    expect(readAdminDirectory).not.toHaveBeenCalled()

    profile.mockResolvedValue({ id: 'member', account_id: account, is_admin: false })
    await record(scoped)
    expect(sql).not.toHaveBeenCalled()
    expect(readActivationHealth).not.toHaveBeenCalled()
    expect(readAdminDirectory).not.toHaveBeenCalled()

    profile.mockRejectedValue(new Error('session store down'))
    await record(scoped)
    expect(sql).not.toHaveBeenCalled()
    expect(readActivationHealth).not.toHaveBeenCalled()
    expect(readAdminDirectory).not.toHaveBeenCalled()

    profile.mockResolvedValue({ id: 'admin', account_id: account, is_admin: true })
    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_HEALTH', '0')
    await record(scoped)
    expect(sql).not.toHaveBeenCalled()
    expect(readActivationHealth).not.toHaveBeenCalled()
    expect(readAdminDirectory).not.toHaveBeenCalled()

    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_HEALTH', '1')
    await record('?view=activation&accountId=bad')
    expect(sql).not.toHaveBeenCalled()
    expect(readActivationHealth).not.toHaveBeenCalled()
    expect(readAdminDirectory).not.toHaveBeenCalled()

    readActivationHealth.mockResolvedValueOnce(null)
    await record(scoped)

    readActivationHealth.mockRejectedValueOnce(new Error('PULSE_BUDGET_UNAVAILABLE'))
    await record(scoped)

    await record(scoped)
    expect(statuses).toEqual([401, 403, 503, 404, 400, 404, 503, 200])

    sql.mockClear()
    readActivationHealth.mockClear()
    readAdminDirectory.mockClear()
    const mixed = await get(`?view=users&view=activation&accountId=${account}`)
    expect(mixed.status).toBe(400)
    expect(mixed.headers.get('cache-control')).toBe('no-store')
    expect(await mixed.json()).toEqual({ error: 'INVALID_DIRECTORY_QUERY' })
    expect(sql).not.toHaveBeenCalled()
    expect(readActivationHealth).not.toHaveBeenCalled()
    expect(readAdminDirectory).not.toHaveBeenCalled()

    const reversed = await get(`?view=activation&view=users&accountId=${account}`)
    expect(reversed.status).toBe(400)
    expect(readAdminDirectory).not.toHaveBeenCalled()

    const repeated = await get(`?view=activation&accountId=${account}&accountId=${account}`)
    expect(repeated.status).toBe(400)
    expect(readAdminDirectory).not.toHaveBeenCalled()
    expect(sql).not.toHaveBeenCalled()

    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_HEALTH', '0')
    const mixedOff = await get(`?view=users&view=activation&accountId=${account}`)
    expect(mixedOff.status).toBe(404)
    expect(mixedOff.headers.get('cache-control')).toBe('no-store')
    expect(readAdminDirectory).not.toHaveBeenCalled()
    expect(sql).not.toHaveBeenCalled()
  })
  it('returns only scoped data and audit metadata', async () => {
    vi.stubEnv('FEATURE_ADMIN_ACTIVATION_HEALTH', '1')
    const search = 'Harbor %Brand_search'
    const brand = 'Harbor Yacht'
    const contact = 'owner@harbor.test'
    const billing = 'sub_secret_billing'
    const driver = `database password=supersecret query=select brand_name from clients where email=${contact} subscription=${billing} brand=${brand}`
    const logs: unknown[] = []
    const info = vi.spyOn(console, 'info').mockImplementation((...args) => { logs.push(args) })
    const error = vi.spyOn(console, 'error').mockImplementation((...args) => { logs.push(args) })
    try {
      const empty = await get(`?view=activation&accountId=${uppercase}&q=${encodeURIComponent(search)}`)
      const body = await empty.json()
      expect(empty.status).toBe(200)
      expect(body).toEqual({ view: 'activation', rows: [], page: 1, hasMore: false })
      expect(readActivationHealth).toHaveBeenCalledTimes(1)
      expect(readAdminDirectory).not.toHaveBeenCalled()
      expect(readActivationHealth.mock.calls[0][0]).toEqual({
        view: 'activation', q: search, page: 1, accountId: uppercase.toLowerCase(),
      })
      expect(readActivationHealth.mock.calls[0][1]).toBeInstanceOf(Date)
      expect(info).toHaveBeenCalledWith({
        event: 'admin_directory_read', actorId: 'admin', view: 'activation',
        accountId: uppercase.toLowerCase(), page: 1, rows: 0,
      })

      vi.stubEnv('FEATURE_ADMIN_ACTIVATION_HEALTH', '0')
      const disabled = await get(`?view=activation&accountId=${account}&q=${encodeURIComponent(search)}`)
      expect(disabled.status).toBe(404)
      expect(await disabled.json()).toEqual({ error: 'NOT_FOUND' })
      expect(sql).not.toHaveBeenCalled()

      vi.stubEnv('FEATURE_ADMIN_ACTIVATION_HEALTH', '1')
      const malformed = await get(`?view=activation&accountId=bad&q=${encodeURIComponent(search)}`)
      expect(malformed.status).toBe(400)
      expect(await malformed.json()).toEqual({ error: 'INVALID_DIRECTORY_QUERY' })
      expect(sql).not.toHaveBeenCalled()

      readActivationHealth.mockResolvedValueOnce(null)
      const unknown = await get(`?view=activation&accountId=${account}`)
      expect(unknown.status).toBe(404)
      expect(await unknown.json()).toEqual({ error: 'NOT_FOUND' })

      readActivationHealth.mockRejectedValueOnce(new Error(driver))
      const unavailable = await get(`?view=activation&accountId=${account}`)
      expect(unavailable.status).toBe(503)
      expect(await unavailable.json()).toEqual({ error: 'DIRECTORY_UNAVAILABLE' })
      expect(error).toHaveBeenCalledWith({ event: 'admin_directory_unavailable', view: 'activation' })

      profile.mockResolvedValue(null)
      expect(await (await get(`?view=activation&accountId=${account}`)).json()).toEqual({ error: 'Unauthorized' })
      profile.mockResolvedValue({ id: 'member', account_id: account, is_admin: false })
      expect(await (await get(`?view=activation&accountId=${account}`)).json()).toEqual({ error: 'Forbidden' })
      profile.mockRejectedValue(new Error(driver))
      expect(await (await get(`?view=activation&accountId=${account}`)).json()).toEqual({ error: 'DIRECTORY_UNAVAILABLE' })

      const serialized = JSON.stringify(logs)
      for (const secret of [search, brand, contact, billing, driver, 'supersecret', 'brand_name', 'Harbor']) {
        expect(serialized).not.toContain(secret)
        expect(JSON.stringify(body)).not.toContain(secret)
      }
    } finally {
      info.mockRestore()
      error.mockRestore()
    }
  })
})
