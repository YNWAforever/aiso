import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const nav = vi.hoisted(() => ({
  params: { lang: 'en' } as { lang: string; clientId?: string },
  query: new URLSearchParams(),
  pathname: '/en/dashboard',
}))
vi.mock('next/navigation', () => ({
  useParams: () => nav.params,
  useSearchParams: () => nav.query,
  usePathname: () => nav.pathname,
}))
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}))
vi.mock('@/components/dashboard/ThemeToggle', () => ({ ThemeToggle: () => null }))

import { DashboardSidebar } from '@/components/dashboard/DashboardSidebar'
import { resolveCommercialEntitlement } from '@/lib/tier'

const entitlement = resolveCommercialEntitlement({
  plan: 'pro', status: 'active', stripe_subscription_id: 'sub_1',
  trial_ends_at: null, override_plan: null, override_expires_at: null,
} as never)
const BRAND = '11111111-1111-4111-8111-111111111111'
const SECOND = '22222222-2222-4222-8222-222222222222'
const brands = [{ id: BRAND }, { id: SECOND }]

function links(html: string) {
  const navigation = /<nav aria-label="workspace_navigation"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? ''
  return [...navigation.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map(([, attrs, inner]) => ({
    href: /href="([^"]*)"/.exec(attrs)?.[1]?.replaceAll('&amp;', '&'),
    current: /aria-current="page"/.test(attrs),
    disabled: /aria-disabled="true"/.test(attrs),
    label: inner.replace(/<[^>]+>/g, ''),
  }))
}

const render = () => links(renderToStaticMarkup(<DashboardSidebar entitlement={entitlement} brands={brands} />))

describe('unified dashboard sidebar', () => {
  beforeEach(() => {
    nav.params = { lang: 'en' }
    nav.query = new URLSearchParams()
    nav.pathname = '/en/dashboard'
  })

  it('renders the five operating destinations in order on the portfolio', () => {
    const items = render()
    expect(items.map(item => item.label)).toEqual([
      'operating.home', 'operating.monitor', 'operating.actions', 'operating.reports', 'operating.account',
    ])
    expect(items.find(item => item.label === 'operating.home')).toMatchObject({ href: '/en/dashboard', current: true })
    expect(items.find(item => item.label === 'operating.monitor')?.href).toBe('/en/dashboard?view=brands&destination=monitor#portfolio-brands')
    expect(items.find(item => item.label === 'operating.actions')?.href).toBe('/en/dashboard?view=brands&destination=actions#portfolio-brands')
    expect(items.find(item => item.label === 'operating.reports')?.href).toBe('/en/dashboard?view=brands&destination=reports#portfolio-brands')
    expect(items.find(item => item.label === 'operating.account')?.href).toBe('/en/dashboard/settings?view=overview')
  })

  it('links every destination to the current owned brand and marks the active section', () => {
    nav.params = { lang: 'en', clientId: BRAND }
    nav.pathname = `/en/dashboard/${BRAND}/actions/scan`
    const items = render()
    expect(items.find(item => item.label === 'operating.home')?.href).toBe(`/en/dashboard/${BRAND}`)
    expect(items.find(item => item.label === 'operating.monitor')?.href).toBe(`/en/dashboard/${BRAND}/monitor`)
    expect(items.find(item => item.label === 'operating.actions')).toMatchObject({
      href: `/en/dashboard/${BRAND}/actions`, current: true,
    })
    expect(items.find(item => item.label === 'operating.reports')?.href).toBe(`/en/dashboard/reports?brand=${BRAND}`)
    expect(items.find(item => item.label === 'operating.account')?.href).toBe(`/en/dashboard/settings?view=overview&brand=${BRAND}`)
  })

  it('keeps the brand context on account views from the query string', () => {
    nav.pathname = '/en/dashboard/settings'
    nav.query = new URLSearchParams(`view=team&brand=${BRAND}`)
    const items = render()
    expect(items.find(item => item.label === 'operating.account')).toMatchObject({ current: true })
    expect(items.find(item => item.label === 'operating.reports')?.href).toBe(`/en/dashboard/reports?brand=${BRAND}`)
  })

  it('resolves the sole owned brand on the account home without a route segment', () => {
    const items = links(renderToStaticMarkup(<DashboardSidebar entitlement={entitlement} brands={[brands[0]!]} />))
    expect(items.find(item => item.label === 'operating.home')?.href).toBe(`/en/dashboard/${BRAND}`)
    expect(items.find(item => item.label === 'operating.reports')?.href).toBe(`/en/dashboard/reports?brand=${BRAND}`)
  })

  it('never hides a destination behind a disabled control', () => {
    for (const item of render()) expect(item.disabled).toBe(false)
  })
})
