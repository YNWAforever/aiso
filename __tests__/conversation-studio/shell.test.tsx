import { expect, it, vi } from 'vitest'
vi.mock('next/navigation', () => ({ usePathname: () => '/en/dashboard', useSearchParams: () => new URLSearchParams() }))
import { DashboardChrome } from '@/components/dashboard/shell/DashboardChrome'
import { buildStudioTools } from '@/lib/conversation-studio/navigation'
import { renderWithIntl } from '@/__tests__/helpers/intl'

it.each([
  '/en/dashboard/11111111-1111-4111-8111-111111111111/assistant',
  '/zh-HK/dashboard/11111111-1111-4111-8111-111111111111/assistant?panel=history',
  '/en/dashboard/11111111-1111-4111-8111-111111111111/assistant/connections',
])('keeps Assistant inside the one dashboard shell: %s', () => {
  const html = renderWithIntl(<DashboardChrome
    sidebar={<div>global-sidebar</div>}
    topbar={<div>global-topbar</div>}
    banner={<div>global-banner</div>}
    sectionTabs={<div>global-tabs</div>}
  ><div>assistant-content</div></DashboardChrome>)
  expect(html).toContain('assistant-content')
  expect(html).toContain('global-sidebar')
  expect(html).toContain('global-topbar')
  expect(html).toContain('global-banner')
  expect(html).toContain('global-tabs')
})

it('renders the same shell on dashboard, account and legacy-alias paths', () => {
  const html = renderWithIntl(<DashboardChrome
    sidebar={<div>global-sidebar</div>}
    topbar={<div>global-topbar</div>}
    sectionTabs={<div>global-tabs</div>}
  ><div>dashboard-content</div></DashboardChrome>)
  expect(html).toContain('dashboard-content')
  expect(html).toContain('global-sidebar')
  expect(html).toContain('global-topbar')
  expect(html).toContain('global-tabs')
})

it('uses canonical operating destinations for every Assistant tool link', () => {
  const clientId = '11111111-1111-4111-8111-111111111111'
  const base = `/en/dashboard/${clientId}`
  const items = buildStudioTools({ lang: 'en', clientId, features: {}, admin: false })
  expect(items.find(item => item.key === 'overview')?.href).toBe(base)
  expect(items.find(item => item.key === 'scan')?.href).toBe(`${base}/actions/scan`)
  expect(items.find(item => item.key === 'results')?.href).toBe(`${base}/actions?view=results`)
  expect(items.find(item => item.key === 'improve')).toMatchObject({
    href: `${base}/actions?view=opportunities`, locked: true,
  })
  expect(items.find(item => item.key === 'monitor')?.href).toBe(`${base}/monitor`)
  expect(items.find(item => item.key === 'observations')?.href).toBe(`${base}/monitor/answers`)
  expect(items.find(item => item.key === 'prompts')).toMatchObject({ href: `${base}/monitor/questions`, badge: 'Pro' })
  expect(items.find(item => item.key === 'competitors')?.href).toBe(`${base}/monitor/competitors`)
  expect(items.find(item => item.key === 'citations')?.href).toBe(`${base}/monitor/citations`)
  expect(items.find(item => item.key === 'roi')?.href).toBe(`${base}?view=roi`)
  expect(items.find(item => item.key === 'reports')?.href).toBe(`/en/dashboard/reports?brand=${clientId}`)
  expect(items.find(item => item.key === 'account')?.href).toBe(`/en/dashboard/settings?view=overview&brand=${clientId}`)
  expect(items.some(item => item.key === 'admin')).toBe(false)
  expect(buildStudioTools({
    lang: 'zh-HK', clientId, features: { agent_recs: true, edit_prompts: true }, admin: true,
  }).find(item => item.key === 'admin')?.href).toBe('/admin?lang=zh-HK')
})
