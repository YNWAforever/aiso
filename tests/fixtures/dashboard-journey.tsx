import { createRoot } from 'react-dom/client'
import { NextIntlClientProvider } from 'next-intl'
import { PortfolioView } from '@/components/dashboard/PortfolioView'
import { DashboardChrome } from '@/components/dashboard/shell/DashboardChrome'
import { DashboardSidebar } from '@/components/dashboard/DashboardSidebar'
import { TopBar } from '@/components/dashboard/shell/TopBar'
import { ScanStep } from '@/components/dashboard/ScanStep'
import { SettingsView } from '@/components/dashboard/SettingsView'
import { OperatingSectionTabs } from '@/components/dashboard/shell/OperatingSectionTabs'
import { readOperatingPickerDestination } from '@/lib/operating-nav'
import { resolveCommercialEntitlement } from '@/lib/tier'
import type { Portfolio } from '@/lib/view-models/portfolio'
import { portfolioFixture } from './portfolio'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const lang = location.pathname.startsWith('/zh-HK/') ? 'zh-HK' : 'en'
const messages = lang === 'en' ? en : zh
const entitlement = resolveCommercialEntitlement({ plan: 'pro', status: 'active', stripe_subscription_id: 'fixture' })
const base = portfolioFixture('ready')
const seed = base.clients[0]!
const names = [
  'Harbour Books • 海港書店', '永安國際設計與建築顧問有限公司', 'Northside Bakery', 'South Street Market',
  'Cliffside Cycles', 'Redwood Dental', 'Field & Finch', 'Juniper Travel', 'Central Optics', 'Orchard Furniture',
  'Quarry Bay Arts', 'West End Coffee', 'Island Florists', 'Clearwater Studio',
]
const states = ['ready', 'partial', 'pending', 'error', 'blocked', 'empty', 'failed', 'running', 'not_configured', 'complete'] as const
const clients: Portfolio['clients'] = names.map((name, index) => {
  const state = states[index] ?? 'complete'
  const measured = state === 'ready' || state === 'partial' || state === 'complete'
  return {
    ...seed, id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    brand_name: name, domain: index === 1 ? 'designpartners.example' : `${name.split(' ')[0]!.toLowerCase()}.example`,
    visibility: {
      state, freshness: 'unknown', observedAt: measured ? '2026-12-07' : null,
      data: measured ? { ...seed.visibility.data!, scanWeek: '2026-12-07', brandMentions: index % 4, sovScore: (index % 4) * 25 } : null,
    },
  }
})
const portfolio: Portfolio = { ...base, clients, capacity: { state: 'known', plan: 'pro', count: clients.length, limit: null, canCreate: true } }
const brands = clients.map(client => ({ id: client.id, name: client.brand_name, domain: client.domain }))
const brand = clients.find(client => location.pathname.split('/')[3] === client.id)
const params = new URLSearchParams(location.search)
const scan = params.get('step') === 'scan'
if (params.get('guided') === '1') sessionStorage.setItem('fixture-guided', '1')
const guided = sessionStorage.getItem('fixture-guided') === '1'
const account = location.pathname.endsWith('/settings')
const profilePage = location.pathname.endsWith('/entities')
const accountView = params.get('view')

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale={lang} messages={messages} timeZone="UTC">
    <DashboardChrome
      smeCopilot conversationStudio guided={guided}
      sectionTabs={guided ? <OperatingSectionTabs lang={lang} brands={brands} features={entitlement.features} /> : undefined}
      sidebar={<DashboardSidebar smeCopilot conversationStudio guided={guided} guidedBrands={brands} entitlement={entitlement} profile={{ display_name: 'Fixture Owner' }} />}
      topbar={<TopBar lang={lang} brands={brands} unreadCount={0} features={entitlement.features} conversationStudio smeCopilot
        guided={guided} guidedAssistantBrands={[brand?.id ?? clients[1]!.id]}
        profile={{ displayName: 'Fixture Owner', email: null, plan: 'pro', isAdmin: false }} />}
    >
      {guided && account ? accountView === 'team' || accountView === 'integrations'
        ? <main className="mx-auto max-w-5xl p-6"><h1 className="text-2xl font-bold">{messages.dashboard.operating[accountView]}</h1></main>
        : <SettingsView lang={lang} plan="pro" status="active" hasStripe={false} heading={messages.dashboard.operating.account} />
      : brand ? <main className="mx-auto w-full max-w-3xl space-y-5 px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold">{profilePage && guided ? messages.dashboard.nav_brand_profile : scan ? messages.dashboard.run_new_scan : brand.brand_name}</h1>
        {scan && <ScanStep lang={lang} clientId={brand.id} client={brand} scan={null} scanHistory={base.history.data ?? []} />}
      </main> : <PortfolioView portfolio={portfolio} lang={lang} creationControl={null} activation={{ state: 'unavailable' }} firstRunScanId={null}
        destination={guided && params.get('view') === 'brands' ? readOperatingPickerDestination(params.get('destination')) : undefined} />}
    </DashboardChrome>
  </NextIntlClientProvider>,
)
