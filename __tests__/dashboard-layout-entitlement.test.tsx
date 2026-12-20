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
import { OperatingSectionTabs } from '@/components/dashboard/shell/OperatingSectionTabs'

afterEach(() => vi.unstubAllEnvs())

it.each([['0', '0'], ['1', '0'], ['0', '1'], ['1', '1']])(
  'renders one unified shell regardless of SME %s and guided %s flags',
  async (sme, guided) => {
    vi.stubEnv('FEATURE_SME_COPILOT_UI', sme)
    vi.stubEnv('FEATURE_GUIDED_OPERATING_LOOP', guided)
    headersMock.mockResolvedValue(new Headers())
    const layout = await renderLayout(account())
    const chrome = findElementOfType<Record<string, unknown>>(layout, DashboardChrome)
    expect(chrome).toBeDefined()
    expect(chrome?.props).not.toHaveProperty('guided')
    expect(chrome?.props).not.toHaveProperty('guidedScope')
    expect(chrome?.props).not.toHaveProperty('conversationStudio')
    expect(chrome?.props).not.toHaveProperty('smeCopilotUi')
    expect(findElementOfType<{ lang: string }>(layout, OperatingSectionTabs)?.props.lang).toBe('en')
    for (const type of [TopBar, DashboardSidebar]) {
      const props = findElementOfType<Record<string, unknown>>(layout, type)?.props
      expect(props).toBeDefined()
      expect(props).not.toHaveProperty('guided')
      expect(props).not.toHaveProperty('conversationStudio')
    }
  },
)

it('passes Assistant capability per owned brand without using guided presentation as a prerequisite', async () => {
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
  vi.stubEnv('STUDIO_ROLLOUT_CLIENT_IDS', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
  const rows = [
    { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', brand_name: 'Listed', domain: 'listed.example' },
    { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', brand_name: 'Unlisted', domain: 'unlisted.example' },
  ]
  dbNextResults.push([{ n: 0 }], rows)
  headersMock.mockResolvedValue(new Headers())
  const layout = await renderLayout(account())
  expect(findElementOfType<{ assistantBrands: string[] }>(layout, TopBar)?.props.assistantBrands).toEqual(['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'])
  expect(findElementOfType<{ brands: unknown }>(layout, DashboardSidebar)?.props.brands).toEqual(rows.map(row => ({ id: row.id, name: row.brand_name, domain: row.domain })))
})

it('offers no Assistant entry when the capability flag is off', async () => {
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '0')
  dbNextResults.push([{ n: 0 }], [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', brand_name: 'Listed', domain: null }])
  headersMock.mockResolvedValue(new Headers())
  const layout = await renderLayout(account())
  expect(findElementOfType<{ assistantBrands: string[] }>(layout, TopBar)?.props.assistantBrands).toEqual([])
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
  const props = node.props as { children?: ReactNode; sidebar?: ReactNode; topbar?: ReactNode; banner?: ReactNode; sectionTabs?: ReactNode }
  for (const child of Children.toArray([props.children, props.sidebar, props.topbar, props.banner, props.sectionTabs])) {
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

  type TopBarProps = { unreadCount: number | null; brands: { id: string; name: string }[] | null }

  it('passes the unread count and the brands to the top bar and sidebar', async () => {
    dbNextResults.push([{ n: 3 }], [{ id: 'c1', brand_name: 'Acme', domain: 'acme.test' }])

    const layout = await renderLayout(account())
    const bar = findElementOfType<TopBarProps>(layout, TopBar)

    expect(bar?.props.unreadCount).toBe(3)
    expect(bar?.props.brands).toEqual([{ id: 'c1', name: 'Acme', domain: 'acme.test' }])
    expect(findElementOfType<{ brands?: unknown }>(layout, DashboardSidebar)?.props.brands).toEqual([{ id: 'c1', name: 'Acme', domain: 'acme.test' }])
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
