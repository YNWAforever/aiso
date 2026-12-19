import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, type NextResponse } from 'next/server'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import * as claimReturn from '@/components/result/ClaimScanOnReturn'
import { CLAIM_INTENT_COOKIE } from '@/lib/security/scan-claim-intent'
import type { Scan } from '@/lib/types'

const state = vi.hoisted(() => ({
  account: null as string | null, failNextUpdate: false, loseNextClaimResponse: false,
  attempts: new Set<string>(), calls: [] as string[], cookie: '',
  search: 'claim=1',
  slots: [] as unknown[], cursor: 0, effects: [] as Array<() => unknown>,
  cleanups: [] as Array<() => void>,
  navigate: vi.fn(), replace: vi.fn(), track: vi.fn(),
}))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState(initial: unknown) {
    const index = state.cursor++
    if (!(index in state.slots)) state.slots[index] = initial
    return [state.slots[index], (value: unknown) => { state.slots[index] = value }]
  },
  useRef(initial: unknown) {
    const index = state.cursor++
    if (!(index in state.slots)) state.slots[index] = { current: initial }
    return state.slots[index]
  },
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => unknown) => {
    state.effects.push(() => {
      const cleanup = effect()
      if (typeof cleanup === 'function') state.cleanups.push(cleanup as () => void)
      return cleanup
    })
  },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: state.replace }),
  useSearchParams: () => new URLSearchParams(state.search),
  notFound: () => { throw new Error('NOT_FOUND') },
}))
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
vi.mock('@/lib/funnel-client', () => ({ trackFunnelEvent: state.track }))
vi.mock('@/components/result/ResultClient', () => ({ ResultClient: () => null }))
vi.mock('@/lib/auth', () => ({ getProfile: async () => ({ account_id: 'owner-account' }) }))
vi.mock('@/lib/security/public-scan-rate-limit', () => ({
  consumePublicScanRateLimit: async () => ({ allowed: true, remaining: 4, resetAt: 2_000_000_000 }),
}))
vi.mock('@/lib/db', () => ({ db: () => async (strings: TemplateStringsArray, ...values: unknown[]) => {
  const query = strings.join('?')
  if (query.includes('insert into scan_claim_attempts')) {
    const attempt = String(values[0])
    if (state.attempts.has(attempt)) return []
    state.attempts.add(attempt)
    return [{ attempt_id: attempt }]
  }
  if (query.includes('update scans')) {
    if (state.failNextUpdate) { state.failNextUpdate = false; throw new Error('Local fixture write failure') }
    if (state.account !== null) return []
    state.account = String(values[0])
    return [{ id: values[1] }]
  }
  if (query.includes('select id, account_id')) return [{ id: values[0], account_id: state.account }]
  if (query.includes('select account_id')) return [{ account_id: state.account }]
  if (query.includes('select * from scans')) return [{ id: values[0], account_id: state.account,
    domain: 'example.com', url: 'https://example.com', score: 62, grade: 'C', industry: null, region: null,
    created_at: '2026-10-08T00:00:00Z', results: {
      c1_robots: { status: 'pass', message: 'robots_ai_allowed', details: 'PRIVATE_OWNER_EVIDENCE' },
    } }]
  throw new Error('Unexpected local fixture query')
} }))
import { POST as prepareIntent } from '@/app/api/scans/[id]/claim-intent/route'
import { POST as claimScan } from '@/app/api/scans/[id]/claim/route'
import ResultPage from '@/app/[lang]/result/[id]/page'

const scanId = '11111111-1111-4111-8111-111111111111'
async function localRequest(input: string, init?: RequestInit) {
  state.calls.push(input)
  const headers = new Headers(init?.headers)
  if (state.cookie) headers.set('cookie', `${CLAIM_INTENT_COOKIE}=${state.cookie}`)
  const request = new NextRequest(new Request(`https://aiso.test${input}`, { ...init, headers }))
  const context = { params: Promise.resolve({ id: scanId }) }
  const response: NextResponse = input.endsWith('/claim-intent')
    ? await prepareIntent(request, context) : await claimScan(request, context)
  if (input.endsWith('/claim') && response.ok && state.loseNextClaimResponse) {
    state.loseNextClaimResponse = false
    throw new Error('Response lost after the local claim committed')
  }
  const cookie = response.cookies.get(CLAIM_INTENT_COOKIE)
  if (cookie) state.cookie = cookie.value
  return response
}
beforeEach(async () => {
  state.account = null; state.failNextUpdate = false; state.loseNextClaimResponse = false; state.cookie = ''
  state.search = 'claim=1'
  state.attempts.clear(); state.calls.length = 0
  state.slots = []; state.cursor = 0; state.effects = []
  state.cleanups = []
  state.navigate.mockClear(); state.replace.mockClear(); state.track.mockClear()
  vi.stubEnv('REPORT_SHARE_SECRET', 'local-test-signing-secret-that-is-long-enough')
  vi.stubGlobal('fetch', localRequest)
  vi.stubGlobal('window', { location: { replace: state.navigate },
    requestAnimationFrame: (callback: () => void) => { callback(); return 1 }, cancelAnimationFrame: vi.fn() })
  await localRequest(`/api/scans/${scanId}/claim-intent`, { method: 'POST', body: JSON.stringify({ lang: 'en' }) })
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

type Element = ReactElement<{ children?: ReactNode; role?: string; onClick?: () => void; href?: string; disabled?: boolean }>
function nodes(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap(child => isValidElement(child)
    ? [child as Element, ...nodes((child as Element).props.children)] : [])
}
function mountClaim(lang = 'en', props: { continuation?: claimReturn.ResultContinuation } = {}) {
  const render = () => { state.cursor = 0; return claimReturn.ClaimScanOnReturn({ scanId, lang, ...props }) }
  render()
  const mountedEffects = state.effects.splice(0)
  mountedEffects.forEach(effect => effect())
  return {
    message: () => nodes(render()).find(node => node.props.role === 'status')?.props.children,
    render,
    linkHrefs: () => nodes(render()).map(node => node.props.href).filter((href): href is string => typeof href === 'string'),
    buttons: () => nodes(render()).filter(node => node.type === 'button'),
    links: () => nodes(render()).filter(node => typeof node.props.href === 'string'),
    unmount: () => { state.cleanups.splice(0).forEach(cleanup => cleanup()) },
    retry: () => {
      const button = nodes(render()).find(node => node.type === 'button')
      expect(button).toBeDefined()
      return button!.props.onClick?.()
    },
  }
}

async function canonicalResult(lang = 'en') {
  const page = await ResultPage({ params: Promise.resolve({ id: scanId, lang }) })
  return (page as ReactElement<{ fullScan?: Scan }>).props
}

describe('scan claim retry after a consumed attempt', () => {
  it('renews the signed intent after a failed write and then claims once successfully', async () => {
    expect(claimReturn.requestScanClaim).toBeTypeOf('function')
    state.failNextUpdate = true
    const first = await claimReturn.requestScanClaim(scanId, 'en')
    expect(first.status).toBe(500)
    expect(state.account).toBeNull()
    expect(state.attempts.size).toBe(1)

    const retry = await claimReturn.requestScanClaim(scanId, 'en', true)
    expect(retry.status).toBe(200)
    expect(await retry.json()).toEqual({ ok: true, alreadyOwned: false })
    expect(state.attempts.size).toBe(2)
    expect(state.account).toBe('owner-account')
    expect(state.calls).toEqual([
      `/api/scans/${scanId}/claim-intent`, `/api/scans/${scanId}/claim`,
      `/api/scans/${scanId}/claim-intent`, `/api/scans/${scanId}/claim`,
    ])
  })

  it('preserves the existing owner readback on the initial signed claim', async () => {
    expect(claimReturn.requestScanClaim).toBeTypeOf('function')
    state.account = 'owner-account'
    const response = await claimReturn.requestScanClaim(scanId, 'en')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, alreadyOwned: true })
  })

  it('preserves denial when another account wins the initial claim race', async () => {
    expect(claimReturn.requestScanClaim).toBeTypeOf('function')
    state.account = 'foreign-account'
    const response = await claimReturn.requestScanClaim(scanId, 'en')
    expect(response.status).toBe(409)
    expect(state.account).toBe('foreign-account')
  })

  it('does not replay a spent token when renewal is refused for a foreign-owned report', async () => {
    expect(claimReturn.requestScanClaim).toBeTypeOf('function')
    state.failNextUpdate = true
    expect((await claimReturn.requestScanClaim(scanId, 'en')).status).toBe(500)
    state.account = 'foreign-account'
    const response = await claimReturn.requestScanClaim(scanId, 'en', true)
    expect(response.status).toBe(409)
    expect(state.attempts.size).toBe(1)
    expect(state.account).toBe('foreign-account')
    expect(state.calls.filter(path => path.endsWith('/claim'))).toHaveLength(1)
  })

  it.each(['en', 'zh-HK'])('rechecks the canonical result after a successful claim response was lost (%s)', async lang => {
    state.loseNextClaimResponse = true
    const view = mountClaim(lang)
    await vi.waitFor(() => expect(view.message()).toBe('claim_failed'))
    expect(state.account).toBe('owner-account')
    expect(state.attempts.size).toBe(1)
    state.track.mockClear()

    view.retry()
    await vi.waitFor(() => expect(state.navigate).toHaveBeenCalledWith(`/${lang}/result/${scanId}`))
    expect(view.message()).not.toBe('report_saved')
    expect(view.message()).not.toBe('scan_conflict')
    expect(state.replace).not.toHaveBeenCalled()
    expect(state.track.mock.calls.map(([event]) => event.name)).toEqual(['scan_retry_clicked'])
    expect(state.calls.filter(path => path.endsWith('/claim'))).toHaveLength(1)
    expect(state.attempts.size).toBe(1)
    expect((await canonicalResult(lang)).fullScan?.account_id).toBe('owner-account')
  })

  it('makes the same neutral navigation for a foreign-owned renewal and the server withholds its evidence', async () => {
    state.failNextUpdate = true
    const view = mountClaim()
    await vi.waitFor(() => expect(view.message()).toBe('claim_failed'))
    state.account = 'foreign-account'
    state.track.mockClear()

    view.retry()
    await vi.waitFor(() => expect(state.navigate).toHaveBeenCalledWith(`/en/result/${scanId}`))
    expect(view.message()).not.toBe('report_saved')
    expect(view.message()).not.toBe('scan_conflict')
    expect(state.track.mock.calls.map(([event]) => event.name)).toEqual(['scan_retry_clicked'])
    expect(state.attempts.size).toBe(1)
    expect(state.calls.filter(path => path.endsWith('/claim'))).toHaveLength(1)
    const result = await canonicalResult()
    expect(result.fullScan).toBeUndefined()
    expect(JSON.stringify(result)).not.toContain('PRIVATE_OWNER_EVIDENCE')
    expect(state.account).toBe('foreign-account')
  })

  it('keeps an actual claim conflict visible when another account wins after successful renewal', async () => {
    state.failNextUpdate = true
    const view = mountClaim()
    await vi.waitFor(() => expect(view.message()).toBe('claim_failed'))
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const response = await localRequest(input, init)
      if (input.endsWith('/claim-intent')) state.account = 'foreign-account'
      return response
    })
    view.retry()
    await vi.waitFor(() => expect(view.message()).toBe('scan_conflict'))
    expect(state.navigate).not.toHaveBeenCalled()
    expect(state.replace).not.toHaveBeenCalled()
    expect(state.track).toHaveBeenCalledWith(expect.objectContaining({ name: 'scan_claim_failed', errorCode: 'conflict' }))
    expect(state.attempts.size).toBe(2)
    expect(state.calls.filter(path => path.endsWith('/claim'))).toHaveLength(2)
    expect((await canonicalResult()).fullScan).toBeUndefined()
  })

  it('does not recheck the result for an unrelated renewal conflict', async () => {
    state.failNextUpdate = true
    const view = mountClaim()
    await vi.waitFor(() => expect(view.message()).toBe('claim_failed'))
    vi.stubGlobal('fetch', async () => Response.json({ error: 'Unrelated conflict' }, { status: 409 }))
    view.retry()
    await vi.waitFor(() => expect(view.message()).toBe('scan_conflict'))
    expect(state.navigate).not.toHaveBeenCalled()
    expect(state.account).toBeNull()
  })

  it.each(['en', 'zh-HK'])('offers a fresh single-click save on an authenticated unowned result (%s)', async lang => {
    state.account = null
    state.search = ''
    state.calls.length = 0
    const view = mountClaim(lang, { continuation: 'save' })
    expect(state.calls).toEqual([])
    expect(view.buttons()).toHaveLength(1)
    await view.retry()
    await vi.waitFor(() => expect(state.account).toBe('owner-account'))
    expect(state.calls).toEqual([
      `/api/scans/${scanId}/claim-intent`,
      `/api/scans/${scanId}/claim`,
    ])
    expect(state.attempts.size).toBe(1)
    expect(state.replace).toHaveBeenCalledWith(`/${lang}/result/${scanId}`)
    expect(view.linkHrefs()).toContain(`/${lang}/dashboard?scan=${scanId}`)
  })

  it('lets a signed-in owner retry explicitly after a forbidden claim without replaying the spent intent', async () => {
    state.account = null
    state.search = ''
    state.calls.length = 0
    const view = mountClaim('en', { continuation: 'save' })
    let refused = true
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (input.endsWith('/claim') && refused) {
        refused = false
        state.calls.push(input)
        return Response.json({ error: 'Claim unavailable' }, { status: 403 })
      }
      return localRequest(input, init)
    })
    await view.retry()
    await vi.waitFor(() => expect(state.calls.filter(path => path.endsWith('/claim'))).toHaveLength(1))
    expect(view.buttons()).toHaveLength(1)
    expect(view.buttons()[0]!.props.disabled).toBeFalsy()
    await view.retry()
    await vi.waitFor(() => expect(state.account).toBe('owner-account'))
    expect(state.calls.filter(path => path.endsWith('/claim-intent'))).toHaveLength(2)
    expect(state.calls.filter(path => path.endsWith('/claim'))).toHaveLength(2)
    expect(state.attempts.size).toBe(1)
  })

  it('offers sign-in after a 401 without retrying automatically', async () => {
    state.search = 'claim=1'
    state.calls.length = 0
    vi.stubGlobal('fetch', async () => Response.json({ error: 'Unauthorized' }, { status: 401 }))
    const view = mountClaim('en', { continuation: 'save' })
    await vi.waitFor(() => expect(view.message()).toBe('claim_unauthorized'))
    expect(view.buttons()).toHaveLength(0)
    expect(view.linkHrefs()).toContain(`/en/auth/login?next=${encodeURIComponent(`/en/result/${scanId}`)}`)
    expect(state.calls).toEqual([])
  })

  it('does not auto-claim a signed-out result', async () => {
    state.account = null
    state.search = 'claim=1'
    state.calls.length = 0
    const view = mountClaim('en', { continuation: 'signed_out' })
    expect(view.render()).toBeNull()
    expect(state.calls).toEqual([])
    expect(state.attempts.size).toBe(0)
  })

  it.each([
    [404, { error: 'Scan not found' }, 'scan_not_found'],
    [409, { error: 'Scan belongs to another account' }, 'scan_conflict'],
    [429, { error: 'Too many requests' }, 'claim_rate_limited'],
  ] as const)('does not retry an explicit save after a terminal %s response', async (status, body, message) => {
    state.search = ''
    state.calls.length = 0
    vi.stubGlobal('fetch', async (input: string) => {
      state.calls.push(input)
      return input.endsWith('/claim-intent')
        ? Response.json({ ok: true })
        : Response.json(body, { status })
    })
    const view = mountClaim('en', { continuation: 'save' })
    await view.retry()
    await vi.waitFor(() => expect(view.message()).toBe(message))
    expect(view.buttons()).toHaveLength(0)
    if (status === 429) expect(view.linkHrefs()).toContain(`/en/result/${scanId}`)
    expect(state.calls.filter(path => path.endsWith('/claim'))).toHaveLength(1)
  })

  it('offers a read-only result reload after an ambiguous explicit save', async () => {
    state.search = ''
    state.calls.length = 0
    vi.stubGlobal('fetch', async (input: string) => {
      state.calls.push(input)
      return input.endsWith('/claim-intent')
        ? Response.json({ ok: true })
        : Response.json({ error: 'Temporarily unavailable' }, { status: 503 })
    })
    const view = mountClaim('en', { continuation: 'save' })
    await view.retry()
    await vi.waitFor(() => expect(view.message()).toBe('claim_recheck'))
    expect(view.buttons()).toHaveLength(0)
    expect(view.linkHrefs()).toContain(`/en/result/${scanId}`)
    expect(state.calls.filter(path => path.endsWith('/claim'))).toHaveLength(1)
  })

  it('aborts an in-flight save on unmount and ignores a late completion', async () => {
    state.search = ''
    state.calls.length = 0
    vi.stubGlobal('fetch', (_input: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    }))
    const view = mountClaim('en', { continuation: 'save' })
    void view.retry()
    view.unmount()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(state.replace).not.toHaveBeenCalled()
    expect(state.track).not.toHaveBeenCalled()
  })

  it.each([
    ['unavailable', 'claim_access_unavailable', `/en/result/${scanId}`],
    ['inaccessible', 'scan_conflict', '/en/dashboard'],
  ] as const)('renders a distinct read-only recovery for %s ownership', (continuation, message, href) => {
    state.calls.length = 0
    const view = mountClaim('en', { continuation })
    expect(view.message()).toBe(message)
    expect(view.linkHrefs()).toContain(href)
    expect(view.buttons()).toHaveLength(0)
    expect(state.calls).toEqual([])
  })
})
