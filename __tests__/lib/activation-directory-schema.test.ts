import { afterEach, describe, expect, it, vi } from 'vitest'
import { isFeatureEnabled } from '@/lib/flags'
import {
  DIRECTORY_COLUMNS,
  DIRECTORY_VIEWS,
  directoryViewsFor,
  parseDirectoryQuery,
  requestsActivation,
} from '@/lib/admin/directory-schema'
import { readAdminDirectory } from '@/lib/admin/directory'

const db = vi.hoisted(() => vi.fn(() => {
  throw new Error('SQL should not run')
}))
vi.mock('@/lib/db', () => ({ db }))

const accountId = '11111111-1111-4111-8111-111111111111'
const uppercaseId = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA'

describe('activation directory access', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('requires exact server opt-in and one selected account', () => {
    vi.stubEnv('FEATURE_SME_COPILOT_UI', '0')
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '0')
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '0')
    vi.stubEnv('FEATURE_PULSE_FIRST_ANSWER', '0')
    vi.stubEnv('FEATURE_ACTIVATION_CONTINUITY', '0')
    const enabled = [undefined, '', '0', 'true', ' 1', '1 ', '1'].map(value => {
      vi.stubEnv('FEATURE_ADMIN_ACTIVATION_HEALTH', value)
      return isFeatureEnabled('admin_activation_health')
    })
    expect(enabled).toEqual([false, false, false, false, false, false, true])
    expect(DIRECTORY_VIEWS).toHaveLength(9)
    expect(DIRECTORY_VIEWS).not.toContain('activation')
    expect(directoryViewsFor(null, true)).toEqual(DIRECTORY_VIEWS)
    expect(directoryViewsFor('', true)).toEqual(DIRECTORY_VIEWS)
    expect(directoryViewsFor('not-a-uuid', true)).toEqual(DIRECTORY_VIEWS)
    expect(directoryViewsFor(accountId, false)).toEqual(DIRECTORY_VIEWS)
    expect(directoryViewsFor(accountId, true).at(-1)).toBe('activation')
    expect(directoryViewsFor(accountId, true)).toEqual([...DIRECTORY_VIEWS, 'activation'])
    expect(DIRECTORY_COLUMNS.activation).toEqual([
      'brand', 'state', 'reason', 'week', 'active', 'expected', 'saved', 'classified', 'unresolved', 'first_useful_at', 'last_useful_at',
    ])
  })

  it('rejects ambiguous activation scope in either order', async () => {
    const scoped = new URLSearchParams({ view: 'activation', accountId, page: '1' })
    expect(requestsActivation(new URLSearchParams('view=users&view=activation'))).toBe(true)
    expect(requestsActivation(new URLSearchParams('view=activation&view=users'))).toBe(true)
    expect(requestsActivation(new URLSearchParams({ view: 'users' }))).toBe(false)
    expect(() => parseDirectoryQuery(new URLSearchParams('view=users&view=activation&accountId=' + accountId), true)).toThrow('Invalid directory query')
    expect(() => parseDirectoryQuery(new URLSearchParams('view=activation&view=users&accountId=' + accountId), true)).toThrow('Invalid directory query')

    for (const key of ['view', 'page', 'q', 'accountId'] as const) {
      const params = new URLSearchParams({ view: 'activation', accountId, page: '2', q: 'acme' })
      params.append(key, params.get(key)!)
      expect(() => parseDirectoryQuery(params, true), key).toThrow('Invalid directory query')
    }

    const duplicateIds = new URLSearchParams({ view: 'activation', accountId })
    duplicateIds.append('accountId', accountId)
    expect(() => parseDirectoryQuery(duplicateIds, true)).toThrow('Invalid directory query')
    expect(() => parseDirectoryQuery(new URLSearchParams({ view: 'activation' }), true)).toThrow('Invalid directory query')
    expect(() => parseDirectoryQuery(new URLSearchParams({ view: 'activation', accountId: '' }), true)).toThrow('Invalid directory query')
    expect(() => parseDirectoryQuery(new URLSearchParams({ view: 'activation', accountId: 'not-a-uuid' }), true)).toThrow('Invalid directory query')
    expect(() => parseDirectoryQuery(new URLSearchParams({ view: 'activation', accountId, page: '0' }), true)).toThrow('Invalid directory query')
    expect(() => parseDirectoryQuery(new URLSearchParams({ view: 'activation', accountId, page: '10000' }), true)).toThrow('Invalid directory query')
    expect(() => parseDirectoryQuery(new URLSearchParams({ view: 'activation', accountId, q: 'x'.repeat(121) }), true)).toThrow('Invalid directory query')
    expect(() => parseDirectoryQuery(new URLSearchParams({ view: 'activation', accountId, q: `  ${'x'.repeat(121)}  ` }), true)).toThrow('Invalid directory query')
    expect(() => parseDirectoryQuery(scoped)).toThrow('Invalid directory query')
    expect(() => parseDirectoryQuery(scoped, false)).toThrow('Invalid directory query')

    expect(parseDirectoryQuery(new URLSearchParams({ view: 'activation', accountId: uppercaseId }), true)).toEqual({
      view: 'activation', q: '', page: 1, accountId: uppercaseId.toLowerCase(),
    })
    expect(parseDirectoryQuery(new URLSearchParams({ view: 'activation', accountId, page: '1' }), true).page).toBe(1)
    expect(parseDirectoryQuery(new URLSearchParams({ view: 'activation', accountId, page: '9999' }), true).page).toBe(9999)
    expect(parseDirectoryQuery(new URLSearchParams({ view: 'activation', accountId, q: `  ${'s'.repeat(120)}  ` }), true).q).toBe('s'.repeat(120))

    await expect(readAdminDirectory({ view: 'activation', page: 1, q: '', accountId })).rejects.toThrow('Invalid directory query')
    expect(db).not.toHaveBeenCalled()
  })
})
