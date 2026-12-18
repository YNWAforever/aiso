import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement } from 'react'
const mocks = vi.hoisted(() => ({ requireAdmin: vi.fn(), readHealth: vi.fn(), isFeatureEnabled: vi.fn((_flag?: string) => false) }))
vi.mock('@/lib/auth', () => ({ requireAdmin: mocks.requireAdmin }))
vi.mock('@/lib/admin/schema-health', () => ({ readAdminSchemaHealth: mocks.readHealth }))
vi.mock('@/lib/flags', () => ({ isFeatureEnabled: mocks.isFeatureEnabled }))
vi.mock('next-intl/server', () => ({ getMessages: async () => ({}), getTranslations: async () => (key: string) => key }))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found') } }))
import AdminPage from '@/app/admin/page'
import { AdminDirectory } from '@/components/admin/AdminDirectory'

const accountId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const uppercaseId = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA'

function directory(node: unknown) {
  expect(isValidElement(node)).toBe(true)
  const child = (node as ReactElement<{ children: unknown }>).props.children
  expect(isValidElement(child)).toBe(true)
  expect((child as ReactElement).type).toBe(AdminDirectory)
  return child as ReactElement<{
    lang: string
    query: { view: string; q: string; page: number; accountId: string | null }
    activationEnabled?: boolean
    cohortsEnabled?: boolean
  }>
}

describe('admin page diagnostic boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.isFeatureEnabled.mockReturnValue(false)
  })

  it('denies a non-admin before constructing the streamed diagnostic', async () => {
    mocks.requireAdmin.mockRejectedValueOnce(new Error('redirect:dashboard'))
    await expect(AdminPage({ searchParams: Promise.resolve({ view: 'activation', accountId }) })).rejects.toThrow('redirect:dashboard')
    expect(mocks.readHealth).not.toHaveBeenCalled()
    expect(mocks.isFeatureEnabled).not.toHaveBeenCalled()
  })

  it('rejects malformed directory scope before reading metadata', async () => {
    mocks.requireAdmin.mockResolvedValueOnce({ is_admin: true })
    await expect(AdminPage({ searchParams: Promise.resolve({ accountId: 'invalid' }) })).rejects.toThrow('not found')
    expect(mocks.readHealth).not.toHaveBeenCalled()
  })

  it('guards the page before parsing or streaming', async () => {
    mocks.requireAdmin.mockResolvedValue({ is_admin: true })

    mocks.isFeatureEnabled.mockReturnValue(false)
    await expect(AdminPage({ searchParams: Promise.resolve({ view: 'activation', accountId }) })).rejects.toThrow('not found')
    expect(mocks.readHealth).not.toHaveBeenCalled()
    expect(mocks.isFeatureEnabled).toHaveBeenCalledWith('admin_activation_health')

    mocks.isFeatureEnabled.mockReturnValue(true)
    mocks.readHealth.mockClear()
    await expect(AdminPage({ searchParams: Promise.resolve({ view: ['users', 'activation'], accountId }) })).rejects.toThrow('not found')
    await expect(AdminPage({ searchParams: Promise.resolve({ view: ['activation', 'users'], accountId }) })).rejects.toThrow('not found')
    await expect(AdminPage({ searchParams: Promise.resolve({ view: 'activation', accountId: [accountId, accountId] }) })).rejects.toThrow('not found')
    await expect(AdminPage({ searchParams: Promise.resolve({ view: 'activation', accountId, page: ['1', '2'] }) })).rejects.toThrow('not found')
    await expect(AdminPage({ searchParams: Promise.resolve({ view: 'activation' }) })).rejects.toThrow('not found')
    await expect(AdminPage({ searchParams: Promise.resolve({ view: 'activation', accountId: 'not-a-uuid' }) })).rejects.toThrow('not found')
    expect(mocks.readHealth).not.toHaveBeenCalled()

    const page = await AdminPage({
      searchParams: Promise.resolve({ view: 'activation', accountId: uppercaseId, lang: 'zh-HK', page: '3', q: '  Harbour  ' }),
    })
    const scoped = directory(page)
    expect(scoped.props.activationEnabled).toBe(true)
    expect(scoped.props.lang).toBe('zh-HK')
    expect(scoped.props.query).toEqual({ view: 'activation', accountId, page: 3, q: 'Harbour' })
    expect(String(scoped.key)).toContain('zh-HK')
    expect(String(scoped.key)).toMatch(/1|true/)

    const repeatedOn = directory(await AdminPage({ searchParams: Promise.resolve({ view: ['users', 'brands'] }) }))
    expect(repeatedOn.props.query).toEqual({ view: 'users', q: '', page: 1, accountId: null })
    expect(repeatedOn.props.activationEnabled).toBe(true)

    mocks.isFeatureEnabled.mockReturnValue(false)
    const repeated = directory(await AdminPage({ searchParams: Promise.resolve({ view: ['users', 'brands'] }) }))
    expect(repeated.props.query).toEqual({ view: 'users', q: '', page: 1, accountId: null })
    expect(repeated.props.activationEnabled).toBe(false)

    const droppedScope = directory(await AdminPage({
      searchParams: Promise.resolve({ view: 'brands', accountId: [accountId, accountId] }),
    }))
    expect(droppedScope.props.query).toEqual({ view: 'brands', q: '', page: 1, accountId: null })
  })

  it('passes the server cohort flag to the directory', async () => {
    mocks.requireAdmin.mockRejectedValueOnce(new Error('redirect:dashboard'))
    await expect(AdminPage({ searchParams: Promise.resolve({ view: 'activation', accountId }) })).rejects.toThrow('redirect:dashboard')
    expect(mocks.readHealth).not.toHaveBeenCalled()
    expect(mocks.isFeatureEnabled).not.toHaveBeenCalled()

    mocks.requireAdmin.mockResolvedValue({ is_admin: true })
    const setFlags = (health: boolean, cohorts: boolean) => {
      mocks.isFeatureEnabled.mockImplementation((flag?: string) => {
        if (flag === 'admin_activation_health') return health
        if (flag === 'admin_activation_cohorts') return cohorts
        return false
      })
    }

    setFlags(true, true)
    const both = directory(await AdminPage({ searchParams: Promise.resolve({ view: 'activation', accountId: uppercaseId, lang: 'zh-HK' }) }))
    expect(both.props.activationEnabled).toBe(true)
    expect(both.props.cohortsEnabled).toBe(true)
    expect(String(both.key)).toMatch(/:zh-HK:1:1$/)
    expect(mocks.isFeatureEnabled).toHaveBeenCalledWith('admin_activation_health')
    expect(mocks.isFeatureEnabled).toHaveBeenCalledWith('admin_activation_cohorts')

    setFlags(true, false)
    const healthOnly = directory(await AdminPage({ searchParams: Promise.resolve({ view: 'activation', accountId }) }))
    expect(healthOnly.props.activationEnabled).toBe(true)
    expect(healthOnly.props.cohortsEnabled).toBe(false)
    expect(String(healthOnly.key)).toMatch(/:1:0$/)

    setFlags(false, true)
    await expect(AdminPage({ searchParams: Promise.resolve({ view: 'activation', accountId }) })).rejects.toThrow('not found')
    expect(mocks.readHealth).not.toHaveBeenCalled()
    const users = directory(await AdminPage({ searchParams: Promise.resolve({ view: 'users' }) }))
    expect(users.props.activationEnabled).toBe(false)
    expect(users.props.cohortsEnabled).toBe(false)
    expect(String(users.key)).toMatch(/:0:0$/)

    setFlags(true, true)
    await expect(AdminPage({ searchParams: Promise.resolve({ view: 'activation', accountId: 'not-a-uuid' }) })).rejects.toThrow('not found')
    expect(mocks.readHealth).not.toHaveBeenCalled()
    const repeated = directory(await AdminPage({ searchParams: Promise.resolve({ view: ['users', 'brands'] }) }))
    expect(repeated.props.query).toEqual({ view: 'users', q: '', page: 1, accountId: null })
    expect(repeated.props.activationEnabled).toBe(true)
    expect(repeated.props.cohortsEnabled).toBe(true)

    const directorySrc = readFileSync(resolve(process.cwd(), 'components/admin/AdminDirectory.tsx'), 'utf8')
    expect(directorySrc).not.toMatch(/isFeatureEnabled|FEATURE_ADMIN_ACTIVATION_COHORTS|process\.env/)
    const pageSrc = readFileSync(resolve(process.cwd(), 'app/admin/page.tsx'), 'utf8')
    expect(pageSrc.indexOf('requireAdmin()')).toBeGreaterThanOrEqual(0)
    expect(pageSrc.indexOf('requireAdmin()')).toBeLessThan(pageSrc.indexOf("isFeatureEnabled('admin_activation_health')"))
    expect(pageSrc).toMatch(/isFeatureEnabled\('admin_activation_cohorts'\)/)
  })

})
