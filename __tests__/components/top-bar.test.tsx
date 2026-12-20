import { beforeEach, describe, expect, it, vi } from 'vitest'

const nav = vi.hoisted(() => ({
  params: { lang: 'en' } as { lang: string; clientId?: string; scanId?: string },
  query: new URLSearchParams(),
  pathname: '/en/dashboard',
}))
vi.mock('next/navigation', () => ({
  useParams: () => nav.params,
  useSearchParams: () => nav.query,
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn() }),
}))
vi.mock('@/components/dashboard/NotificationBell', () => ({ NotificationBell: () => <span data-bell /> }))

import { TopBar } from '@/components/dashboard/shell/TopBar'
import { renderWithIntl } from '@/__tests__/helpers/intl'
import en from '@/messages/en.json'

const brands = [{ id: 'c1', name: 'Acme', domain: 'acme.test' }, { id: 'c2', name: 'Globex', domain: null }]
const features = { agent_recs: true, edit_prompts: true }
const profile = { displayName: 'Owner', email: null, plan: 'pro', isAdmin: false }

function crumbs(html: string) {
  const trail = /<nav aria-label="Breadcrumb"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? ''
  return [...trail.matchAll(/<(a|span)\b[^>]*>([^<]+)<\/\1>/g)].map(m => m[2].replace(/&amp;/g, '&'))
}

describe('TopBar', () => {
  beforeEach(() => {
    nav.params = { lang: 'en' }
    nav.query = new URLSearchParams()
    nav.pathname = '/en/dashboard'
  })

  it('shows no branded context on the multi-brand portfolio', () => {
    const html = renderWithIntl(<TopBar lang="en" brands={brands} unreadCount={0} features={features} />)
    expect(crumbs(html)).toEqual([])
    expect(html).toContain(en.dashboard.shell.switch_brand)
    expect(html).not.toContain('aria-current="true"')
  })

  it('opens the sole owned brand and account controls on a single-brand account home', () => {
    const html = renderWithIntl(<TopBar lang="en" brands={[brands[0]!]} unreadCount={0} features={features} profile={profile} />)
    expect(crumbs(html)).toEqual([])
    expect(html).toContain(en.dashboard.shell.brand_menu.replace('{name}', 'Acme'))
    expect(html).toContain('href="/en/dashboard?view=brands#portfolio-brands"')
    expect(html).toContain('href="/en/dashboard/c1/entities"')
    expect(html).toContain('href="/en/dashboard/billing?brand=c1"')
    expect(html).toMatch(/<a aria-current="true"[^>]*href="\/en\/dashboard\/c1"/)
  })

  it('keeps the account menu available on the multi-brand portfolio', () => {
    const html = renderWithIntl(<TopBar lang="en" brands={brands} unreadCount={0} features={features} profile={profile} />)
    expect(crumbs(html)).toEqual([])
    expect(html).toContain('href="/en/dashboard/settings?view=overview"')
    expect(html).toContain('href="/en/dashboard/billing"')
    expect(html).toContain('href="/en/dashboard/settings?view=team"')
  })

  it('walks the operating section and item and marks the last crumb current', () => {
    nav.pathname = '/en/dashboard/c1/monitor/citations'
    const html = renderWithIntl(<TopBar lang="en" brands={brands} unreadCount={0} features={features} />)

    expect(crumbs(html)).toEqual([en.dashboard.operating.monitor, en.dashboard.cited_sources])
    expect(html).toMatch(new RegExp(`aria-current="page"[^>]*>${en.dashboard.cited_sources}<`))
    expect(html.match(/aria-current="page"/g)).toHaveLength(1)
  })

  it('names Local visibility under the canonical Home section', () => {
    nav.pathname = '/en/dashboard/c1'
    nav.query = new URLSearchParams('view=roi')
    const html = renderWithIntl(<TopBar lang="en" brands={brands} unreadCount={0} features={features} />)
    expect(crumbs(html)).toEqual([en.dashboard.operating.home, en.dashboard.local_visibility])
    expect(html).not.toContain('step=roi')
  })

  it('keeps the Monitor trail on a legacy question-bank alias', () => {
    nav.pathname = '/en/dashboard/c1/prompts'
    const html = renderWithIntl(<TopBar lang="en" brands={brands} unreadCount={0} features={features} />)
    expect(crumbs(html)).toEqual([en.dashboard.operating.monitor, en.dashboard.question_bank])
    expect(html).not.toContain('step=monitor')
  })

  it('lists every owned brand in the switcher and preserves the current destination', () => {
    nav.params = { lang: 'en', clientId: 'c2' }
    nav.pathname = '/en/dashboard/c2/monitor'
    const html = renderWithIntl(<TopBar lang="en" brands={brands} unreadCount={0} features={features} />)
    expect(html).toContain('href="/en/dashboard/c1/monitor"')
    expect(html).toMatch(/<a aria-current="true"[^>]*href="\/en\/dashboard\/c2\/monitor"/)
    expect(html).not.toMatch(/<a aria-current="true"[^>]*href="\/en\/dashboard\/c1/)
    expect(html).toContain('aria-expanded="false"')
  })

  it('says the brand list is unavailable rather than showing none', () => {
    nav.pathname = '/en/dashboard/c1'
    const html = renderWithIntl(<TopBar lang="en" brands={null} unreadCount={null} features={features} />)
    expect(html).toContain(en.dashboard.shell.brands_unavailable)
  })

  it('gates the Assistant dock by owned brand capability and hides unrelated brands on a foreign staff path', () => {
    nav.pathname = '/en/dashboard/c1'
    const allowed = renderWithIntl(<TopBar lang="en" brands={brands} unreadCount={0} features={features} assistantBrands={['c1']} profile={profile} />)
    expect(allowed).toContain(en.operatingLoop.assistantDock.open.replace('{brand}', 'Acme'))

    const denied = renderWithIntl(<TopBar lang="en" brands={brands} unreadCount={0} features={features} assistantBrands={['c2']} profile={profile} />)
    expect(denied).not.toContain(en.operatingLoop.assistantDock.open.replace('{brand}', 'Acme'))

    // A platform admin viewing a granted foreign brand never receives the
    // admin's own account as selected brand context.
    const foreign = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    nav.pathname = `/en/dashboard/${foreign}/assistant`
    nav.params = { lang: 'en', clientId: foreign }
    const staff = renderWithIntl(<TopBar lang="en" brands={brands} unreadCount={0} features={features} assistantBrands={['c1', 'c2']} profile={{ ...profile, isAdmin: true }} />)
    expect(staff).not.toContain(en.dashboard.shell.switch_brand)
    expect(staff).not.toContain(en.operatingLoop.assistantDock.open.replace('{brand}', ''))
    expect(crumbs(staff)).toEqual([en.dashboard.operating.assistant])
  })

  it('keeps billing and account navigation available on account pages', () => {
    nav.pathname = '/en/dashboard/billing'
    const html = renderWithIntl(<TopBar lang="en" brands={brands} unreadCount={0} features={features} profile={profile} />)
    expect(crumbs(html)).toEqual([en.dashboard.operating.account, en.dashboard.nav_billing])
    expect(html).toContain('href="/en/dashboard/settings?view=overview"')
    expect(html).toContain('href="/en/dashboard/billing"')
  })

  it('renders one mobile navigation trigger with expanded state and controls', () => {
    nav.pathname = '/en/dashboard/c1'
    const html = renderWithIntl(<TopBar lang="en" brands={brands} unreadCount={0} features={features} />)
    expect(html).toContain(`aria-label="${en.dashboard.toggle_navigation}"`)
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('aria-controls="dashboard-sidebar"')
  })
})
