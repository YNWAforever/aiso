import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

class RedirectSignal extends Error {
  constructor(readonly url: string) { super(url) }
}

vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw new RedirectSignal(url) },
}))

const dbMock = vi.hoisted(() => vi.fn(async (..._args: unknown[]): Promise<unknown[]> => []))
vi.mock('@/lib/db', () => ({ db: () => dbMock }))

import { serveGuidedMigration } from '@/lib/operating-loop/server-redirect'
import type { RawSearchParams } from '@/lib/operating-loop/redirects'

const ACCOUNT = '11111111-1111-4111-8111-111111111111'
const ACCOUNT_OTHER = '22222222-2222-4222-8222-222222222222'
const BRAND = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const BRAND_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

function env(input: { flag?: string; accounts?: string; clients?: string } = {}) {
  vi.stubEnv('FEATURE_GUIDED_OPERATING_LOOP', input.flag ?? '1')
  vi.stubEnv('GUIDED_ROLLOUT_ACCOUNT_IDS', input.accounts)
  vi.stubEnv('GUIDED_ROLLOUT_CLIENT_IDS', input.clients)
}

async function migrate(
  segment: string,
  rest: readonly string[] = [],
  raw: RawSearchParams = {},
  viewer?: { accountId?: string | null },
  lang = 'en',
  clientId = BRAND,
): Promise<string | null> {
  try {
    await serveGuidedMigration(lang, clientId, segment, rest, raw, viewer)
    return null
  } catch (error) {
    if (error instanceof RedirectSignal) return error.url
    throw error
  }
}

let info: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.clearAllMocks()
  dbMock.mockResolvedValue([])
  info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
})

afterEach(() => {
  info.mockRestore()
  vi.unstubAllEnvs()
})

describe('scoped legacy redirect adapter', () => {
  it('does nothing and logs nothing while the flag is off, even with allow-lists configured', async () => {
    env({ flag: '0', accounts: ACCOUNT, clients: BRAND })
    expect(await migrate('tasks', [], {}, { accountId: ACCOUNT })).toBeNull()
    expect(dbMock).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
  })

  it('redirects every brand in flag-only mode and logs a redacted redirect line', async () => {
    env({ flag: '1' })
    expect(await migrate('tasks')).toBe(`/en/dashboard/${BRAND}/actions`)
    expect(dbMock).not.toHaveBeenCalled()
    expect(info).toHaveBeenCalledWith('[funnel]', JSON.stringify({
      name: 'guided_legacy_redirect', locale: 'en', legacyRoute: 'tasks', targetRoute: 'actions',
    }))
    const logged = String(info.mock.calls[0]![1])
    expect(logged).not.toContain(BRAND)
    expect(logged).not.toContain('/dashboard/')
  })

  it('logs the zh-HK locale and preserves no raw query values in the log', async () => {
    env({ flag: '1' })
    const url = await migrate('observations', [], { question: 'private customer question', run: 'not-a-uuid' }, undefined, 'zh-HK')
    expect(url).toContain(`/zh-HK/dashboard/${BRAND}/monitor/answers`)
    expect(info).toHaveBeenCalledWith('[funnel]', JSON.stringify({
      name: 'guided_legacy_redirect', locale: 'zh-HK', legacyRoute: 'observations', targetRoute: 'monitor-answers',
    }))
    expect(String(info.mock.calls[0]![1])).not.toContain('private customer question')
  })

  it('redirects a listed brand without requiring an account (pre-auth brand check)', async () => {
    env({ clients: BRAND })
    expect(await migrate('tasks')).toBe(`/en/dashboard/${BRAND}/actions`)
    expect(dbMock).not.toHaveBeenCalled()
  })

  it('never redirects an unlisted brand for an unlisted account', async () => {
    env({ clients: BRAND })
    expect(await migrate('tasks', [], {}, { accountId: ACCOUNT_OTHER }, 'en', BRAND_B)).toBeNull()
    expect(dbMock).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
  })

  it('requires an owned brand before redirecting an account-allow-listed viewer', async () => {
    env({ accounts: ACCOUNT })
    dbMock.mockResolvedValue([{ owned: 1 }])
    expect(await migrate('tasks', [], {}, { accountId: ACCOUNT })).toBe(`/en/dashboard/${BRAND}/actions`)
    expect(dbMock).toHaveBeenCalledOnce()
    expect(info).toHaveBeenCalledWith('[funnel]', JSON.stringify({
      name: 'guided_legacy_redirect', locale: 'en', legacyRoute: 'tasks', targetRoute: 'actions',
    }))
  })

  it('does not redirect or log an account-allow-listed viewer for an unowned brand', async () => {
    env({ accounts: ACCOUNT })
    dbMock.mockResolvedValue([])
    expect(await migrate('tasks', [], {}, { accountId: ACCOUNT })).toBeNull()
    expect(dbMock).toHaveBeenCalledOnce()
    expect(info).not.toHaveBeenCalled()
  })

  it('does not probe ownership or redirect when the viewer account is missing or unlisted', async () => {
    env({ accounts: ACCOUNT })
    expect(await migrate('tasks')).toBeNull()
    expect(await migrate('tasks', [], {}, { accountId: ACCOUNT_OTHER })).toBeNull()
    expect(dbMock).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
  })

  it('fails closed for malformed client ids before probing ownership', async () => {
    env({ accounts: ACCOUNT })
    expect(await migrate('tasks', [], {}, { accountId: ACCOUNT }, 'en', 'not-a-uuid')).toBeNull()
    expect(dbMock).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
  })

  it('prefers the brand allow-list over account ownership when both are configured', async () => {
    env({ accounts: ACCOUNT, clients: BRAND })
    expect(await migrate('tasks', [], {}, { accountId: ACCOUNT_OTHER })).toBe(`/en/dashboard/${BRAND}/actions`)
    expect(dbMock).not.toHaveBeenCalled()
  })

  it('fails closed for invalid-only allow-lists', async () => {
    env({ accounts: 'not-a-uuid', clients: 'also-not-a-uuid' })
    expect(await migrate('tasks', [], {}, { accountId: ACCOUNT })).toBeNull()
    expect(dbMock).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
  })

  it('does not log when there is no redirect target', async () => {
    env({ clients: BRAND })
    expect(await migrate('studio', ['unknown-subroute'])).not.toBeNull()
    info.mockClear()
    env({ accounts: ACCOUNT })
    dbMock.mockResolvedValue([{ owned: 1 }])
    // `work-items` needs a versions sub-shape: a malformed shape produces no target.
    expect(await migrate('work-items', ['only-one'], {}, { accountId: ACCOUNT })).toBeNull()
    expect(info).not.toHaveBeenCalled()
  })
})
