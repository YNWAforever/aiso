import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const dbNextResults = vi.hoisted((): unknown[] => [])
const { requireAuthMock, headersMock, dbMock } = vi.hoisted(() => ({
  requireAuthMock: vi.fn(),
  headersMock: vi.fn(),
  dbMock: vi.fn(() => {
    const result = dbNextResults.shift()
    if (result instanceof Error) throw result
    return Promise.resolve(result ?? [])
  }),
}))

vi.mock('@/lib/auth', () => ({ requireAuth: requireAuthMock }))
vi.mock('next/headers', () => ({ headers: headersMock }))
vi.mock('@/lib/db', () => ({ db: () => dbMock }))
vi.mock('@/components/dashboard/DashboardSidebar', () => ({
  DashboardSidebar: () => null,
}))
vi.mock('@/components/dashboard/TrialBanner', () => ({
  TrialBanner: () => null,
}))
vi.mock('@/components/dashboard/shell/TopBar', () => ({
  TopBar: () => null,
}))
vi.mock('server-only', () => ({}))

import DashboardLayout from '@/app/[lang]/dashboard/layout'
import { TrialBanner } from '@/components/dashboard/TrialBanner'
import { TopBar } from '@/components/dashboard/shell/TopBar'
import { DashboardSidebar } from '@/components/dashboard/DashboardSidebar'
import { DashboardChrome } from '@/components/dashboard/shell/DashboardChrome'

afterEach(() => vi.unstubAllEnvs())
it.each([['0','0'],['1','0'],['0','1'],['1','1']])('passes the server-selected shell mode with SME %s and guided %s', async (sme, guided) => {
  vi.stubEnv('FEATURE_SME_COPILOT_UI', sme)
  vi.stubEnv('FEATURE_GUIDED_OPERATING_LOOP', guided)
  headersMock.mockResolvedValue(new Headers())
  const layout = await renderLayout(account())
  for (const type of [TopBar, DashboardSidebar, DashboardChrome]) {
    const props = findElementOfType<{ guided: boolean; smeCopilot: boolean }>(layout, type)?.props
    expect(props).toMatchObject({ guided: guided === '1', smeCopilot: guided === '1' || sme === '1' })
  }
})
it.each([undefined, 'true', '1'])('passes the server studio flag %s to both navigation consumers', async value => {
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', value)
  headersMock.mockResolvedValue(new Headers())
  const layout = await renderLayout(account())
  for (const type of [TopBar, DashboardSidebar]) {
    expect(findElementOfType<{ conversationStudio: boolean }>(layout, type)?.props.conversationStudio).toBe(value === '1')
  }
})

type TrialBannerProps = {
  daysRemaining: number
  lang: string
}

function account(overrides: Record<string, unknown> = {}) {
  return {
    plan: 'basic',
    status: 'active',
    stripe_subscription_id: null,
    trial_ends_at: null,
    ...overrides,
  }
}

function findElementOfType<P>(node: ReactNode, type: unknown): ReactElement<P> | undefined {
  if (!isValidElement(node)) return undefined
  if (node.type === type) return node as ReactElement<P>

  // DashboardChrome receives the ordinary chrome as named server-rendered slots.
  const props = node.props as { children?: ReactNode; sidebar?: ReactNode; topbar?: ReactNode; banner?: ReactNode }
  for (const child of Children.toArray([props.children, props.sidebar, props.topbar, props.banner])) {
    const found = findElementOfType<P>(child, type)
    if (found) return found
  }
  return undefined
}

async function renderLayout(accounts: Record<string, unknown>) {
  requireAuthMock.mockResolvedValue({ account_id: 'account-1', accounts })
  return DashboardLayout({
    children: <main>Dashboard</main>,
    params: Promise.resolve({ lang: 'en' }),
  })
}

describe('dashboard trial banner entitlement', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    headersMock.mockResolvedValue(new Headers())
    dbNextResults.length = 0
  })

  it('renders for a live trial entitlement', async () => {
    const layout = await renderLayout(account({
      trial_ends_at: '2999-01-08T00:00:00.000Z',
    }))

    const banner = findElementOfType<TrialBannerProps>(layout, TrialBanner)
    expect(banner).toBeDefined()
    expect(banner?.props.lang).toBe('en')
    expect(banner?.props.daysRemaining).toBeGreaterThan(0)
  })

  it.each([
    ['active paid with a stale future trial', account({
      plan: 'pro',
      stripe_subscription_id: 'sub_paid',
      trial_ends_at: '2999-01-08T00:00:00.000Z',
    })],
    ['past due with a future trial date', account({
      status: 'past_due',
      stripe_subscription_id: 'sub_stale',
      trial_ends_at: '2999-01-08T00:00:00.000Z',
    })],
    ['cancelled with a future trial date', account({
      status: 'cancelled',
      stripe_subscription_id: 'sub_stale',
      trial_ends_at: '2999-01-08T00:00:00.000Z',
    })],
    ['expired trial', account({
      trial_ends_at: '2000-01-01T00:00:00.000Z',
    })],
    ['malformed trial date', account({
      trial_ends_at: 'not-a-date',
    })],
    ['free account with a future trial date', account({
      plan: 'free',
      trial_ends_at: '2999-01-08T00:00:00.000Z',
    })],
  ])('does not render for %s', async (_case, accounts) => {
    const layout = await renderLayout(accounts)

    expect(findElementOfType<TrialBannerProps>(layout, TrialBanner)).toBeUndefined()
  })
})

describe('dashboard notification bell', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    headersMock.mockResolvedValue(new Headers())
    dbNextResults.length = 0
  })

  // The bell lives in the top bar now (Phase 4); the layout still owns the count.
  type TopBarProps = { unreadCount: number | null; brands: { id: string; name: string }[] | null }

  it('passes the unread count and the brands to the top bar', async () => {
    dbNextResults.push([{ n: 3 }], [{ id: 'c1', brand_name: 'Acme', domain: 'acme.test' }])

    const layout = await renderLayout(account())
    const bar = findElementOfType<TopBarProps>(layout, TopBar)

    expect(bar?.props.unreadCount).toBe(3)
    expect(bar?.props.brands).toEqual([{ id: 'c1', name: 'Acme', domain: 'acme.test' }])
    expect(findElementOfType<{ singleBrandId?: string }>(layout, DashboardSidebar)?.props.singleBrandId).toBe('c1')
  })

  it('preserves an unknown count and unknown brands without failing the page', async () => {
    dbNextResults.push(new Error('connection terminated'), new Error('connection terminated'))

    const layout = await renderLayout(account())
    const bar = findElementOfType<TopBarProps>(layout, TopBar)

    expect(bar).toBeDefined()
    expect(bar?.props.unreadCount).toBeNull()
    expect(bar?.props.brands).toBeNull()
  })
})

describe('dashboard layout scoped guided rollout (Phase 4.0)', () => {
  const ACCOUNT = '11111111-1111-4111-8111-111111111111'
  const BRAND = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const BRAND_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

  async function renderScoped(input: {
    pathname: string
    flag?: string
    accounts?: string
    clients?: string
    accountId?: string
    brands?: unknown[]
  }) {
    vi.clearAllMocks()
    headersMock.mockResolvedValue(new Headers({ 'x-aiso-pathname': input.pathname }))
    dbNextResults.length = 0
    dbNextResults.push([{ n: 0 }], input.brands ?? [])
    requireAuthMock.mockResolvedValue({ account_id: input.accountId ?? ACCOUNT, accounts: account() })
    vi.stubEnv('FEATURE_SME_COPILOT_UI', '0')
    vi.stubEnv('FEATURE_GUIDED_OPERATING_LOOP', input.flag ?? '1')
    vi.stubEnv('GUIDED_ROLLOUT_ACCOUNT_IDS', input.accounts)
    vi.stubEnv('GUIDED_ROLLOUT_CLIENT_IDS', input.clients)
    return DashboardLayout({ children: <main>Dashboard</main>, params: Promise.resolve({ lang: 'en' }) })
  }

  type ScopedProps = { guided: boolean; smeCopilot: boolean; guidedScope?: { unrestricted: boolean; accountListed: boolean; guidedBrandIds: string[]; smeCopilotLegacy: boolean } }
  const propsFor = (layout: ReactNode, type: unknown) => findElementOfType<ScopedProps>(layout, type)?.props

  it('guides only the listed brand under a brand allow-list and exposes the scope to the client shell', async () => {
    const brands = [{ id: BRAND, brand_name: 'Listed', domain: 'listed.example' }, { id: BRAND_B, brand_name: 'Unlisted', domain: 'unlisted.example' }]
    const listed = await renderScoped({ pathname: `/en/dashboard/${BRAND}/actions`, clients: BRAND, brands })
    for (const type of [TopBar, DashboardSidebar, DashboardChrome]) {
      expect(propsFor(listed, type)).toMatchObject({ guided: true, smeCopilot: true })
    }
    expect(propsFor(listed, TopBar)?.guidedScope).toEqual({ unrestricted: false, accountListed: false, guidedBrandIds: [BRAND], smeCopilotLegacy: false })

    const unlisted = await renderScoped({ pathname: `/en/dashboard/${BRAND_B}/actions`, clients: BRAND, brands })
    for (const type of [TopBar, DashboardSidebar, DashboardChrome]) {
      expect(propsFor(unlisted, type)).toMatchObject({ guided: false, smeCopilot: false })
    }
    expect(propsFor(unlisted, TopBar)?.guidedScope).toMatchObject({ unrestricted: false, guidedBrandIds: [BRAND] })
  })

  it('guides a listed account on any branded path even when the brand allow-list is empty', async () => {
    const layout = await renderScoped({ pathname: `/en/dashboard/${BRAND_B}/monitor`, accounts: ACCOUNT, brands: [{ id: BRAND_B, brand_name: 'B', domain: null }] })
    expect(propsFor(layout, TopBar)).toMatchObject({ guided: true, smeCopilot: true })
    expect(propsFor(layout, TopBar)?.guidedScope).toMatchObject({ accountListed: true, guidedBrandIds: [BRAND_B] })
  })

  it('guides account-level paths when at least one owned brand is listed, and not otherwise', async () => {
    const withListed = await renderScoped({ pathname: '/en/dashboard/reports', clients: BRAND, brands: [{ id: BRAND, brand_name: 'Listed', domain: null }] })
    expect(propsFor(withListed, TopBar)).toMatchObject({ guided: true, smeCopilot: true })
    const withoutListed = await renderScoped({ pathname: '/en/dashboard/reports', clients: BRAND, brands: [{ id: BRAND_B, brand_name: 'Unlisted', domain: null }] })
    expect(propsFor(withoutListed, TopBar)).toMatchObject({ guided: false, smeCopilot: false })
  })

  it('fails closed for invalid-only allow-lists and stays legacy when the flag is off', async () => {
    const invalid = await renderScoped({ pathname: `/en/dashboard/${BRAND}/actions`, accounts: 'not-a-uuid', clients: 'also-not-a-uuid', brands: [{ id: BRAND, brand_name: 'Listed', domain: null }] })
    expect(propsFor(invalid, TopBar)).toMatchObject({ guided: false, smeCopilot: false })
    const off = await renderScoped({ pathname: `/en/dashboard/${BRAND}/actions`, flag: '0', clients: BRAND, brands: [{ id: BRAND, brand_name: 'Listed', domain: null }] })
    expect(propsFor(off, TopBar)).toMatchObject({ guided: false, smeCopilot: false })
    expect(propsFor(off, TopBar)?.guidedScope).toMatchObject({ unrestricted: true })
  })
})
