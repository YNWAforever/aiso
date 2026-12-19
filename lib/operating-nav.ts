import type { DashboardLocation, NavOptions, NavSection } from './dashboard-nav'

export type OperatingSection = 'home' | 'monitor' | 'actions' | 'reports' | 'account'
export type OperatingPickerDestination = 'monitor' | 'actions' | 'reports'

export function readOperatingPickerDestination(value: unknown): OperatingPickerDestination | undefined {
  return value === 'monitor' || value === 'actions' || value === 'reports' ? value : undefined
}

export function operatingBrandListHref(lang: string, destination?: OperatingPickerDestination): string {
  return `/${lang}/dashboard?view=brands${destination ? `&destination=${destination}` : ''}#portfolio-brands`
}

export function buildOperatingNav({ lang, clientId, features, scanId }: NavOptions): NavSection[] {
  const root = `/${lang}/dashboard`
  const brand = clientId ? `${root}/${clientId}` : null
  const scan = scanId ? `&scanId=${encodeURIComponent(scanId)}` : ''
  const reportScan = scanId ? `?scanId=${encodeURIComponent(scanId)}` : ''
  const brandQuery = clientId ? `?brand=${encodeURIComponent(clientId)}` : ''
  const accountView = (view: string) => `${root}/settings?view=${view}${clientId ? `&brand=${encodeURIComponent(clientId)}` : ''}`
  return [
    { key: 'home', labelKey: 'operating.home', descKey: 'nav_home_desc', href: brand ?? root, needsBrand: false, items: [] },
    { key: 'monitor', labelKey: 'operating.monitor', descKey: 'nav_monitor_desc', href: brand ? `${brand}?step=monitor` : operatingBrandListHref(lang, 'monitor'), needsBrand: true, items: brand ? [
      { key: 'monitor', labelKey: 'operating.visibility', href: `${brand}?step=monitor` },
      { key: 'observations', labelKey: 'operating.answers', href: `${brand}/observations` },
      { key: 'competitors', labelKey: 'competitors', href: `${brand}/competitors` },
      { key: 'prompts', labelKey: 'question_bank', href: `${brand}/prompts`, badge: features.edit_prompts ? undefined : 'Pro' },
      { key: 'citations', labelKey: 'cited_sources', href: `${brand}/citations` },
    ] : [] },
    { key: 'actions', labelKey: 'operating.actions', descKey: 'nav_improve_desc', href: brand ? `${brand}/tasks` : operatingBrandListHref(lang, 'actions'), needsBrand: true, items: brand ? [
      { key: 'tasks', labelKey: 'operating.work', href: `${brand}/tasks` },
      { key: 'opportunities', labelKey: 'opportunities', href: `${brand}/opportunities` },
      { key: 'scan', labelKey: 'nav_scan', href: `${brand}?step=scan${scan}` },
      { key: 'results', labelKey: 'nav_results', href: `${brand}?step=results${scan}` },
      { key: 'improve', labelKey: 'nav_fixes', href: `${brand}?step=improve${scan}`, locked: !features.agent_recs },
    ] : [] },
    { key: 'reports', labelKey: 'operating.reports', descKey: 'nav_reports_desc', href: brand ? `${brand}/reports${reportScan}` : operatingBrandListHref(lang, 'reports'), needsBrand: true, items: brand ? [
      { key: 'reports', labelKey: 'nav_shared_reports', href: `${brand}/reports${reportScan}` },
      { key: 'month', labelKey: 'nav_monthly_reports', href: `${brand}/reports?kind=monthly${scan}` },
      { key: 'this-month', labelKey: 'nav_all_brands', href: `${root}/this-month${brandQuery}` },
    ] : [] },
    { key: 'account', labelKey: 'operating.account', descKey: 'nav_account_desc', href: accountView('overview'), needsBrand: false, items: [
      { key: 'account', labelKey: 'operating.accountOverview', href: accountView('overview') },
      { key: 'team', labelKey: 'operating.team', href: accountView('team') },
      { key: 'billing', labelKey: 'nav_billing', href: `${root}/billing${brandQuery}` },
      { key: 'integrations', labelKey: 'operating.integrations', href: accountView('integrations') },
      ...(brand ? [
        { key: 'entities', labelKey: 'nav_brand_profile', href: `${brand}/entities` },
        { key: 'sources', labelKey: 'nav_verified_facts', href: `${brand}/sources` },
        { key: 'assets', labelKey: 'nav_pages', href: `${brand}/assets` },
      ] : []),
    ] },
  ]
}

export function operatingBrandId(
  pathname: string,
  query: Pick<URLSearchParams, 'get' | 'getAll'>,
  brands: readonly { id: string }[] | null,
): string | undefined {
  const location = locateOperatingRoute(pathname, query)
  const accountContext = location.section === 'account' || location.item === 'this-month'
  const selected = location.clientId ?? (accountContext && query.getAll('brand').length === 1 ? query.get('brand') : null)
  if (selected) return brands?.find(brand => brand.id.toLowerCase() === selected.toLowerCase())?.id
  if (location.section === 'home' && !location.clientId && query.get('view') !== 'brands' && brands?.length === 1) {
    return brands[0].id
  }
  return undefined
}

const STEPS: Record<string, [OperatingSection, string | null]> = {
  home: ['home', null], overview: ['home', null], roi: ['home', 'roi'],
  monitor: ['monitor', 'monitor'], scan: ['actions', 'scan'],
  results: ['actions', 'results'], improve: ['actions', 'improve'],
}

const SEGMENTS: Record<string, [OperatingSection, string]> = {
  observations: ['monitor', 'observations'], competitors: ['monitor', 'competitors'],
  prompts: ['monitor', 'prompts'], citations: ['monitor', 'citations'],
  // These remain deep links until the core-loop pages are redesigned.
  visibility: ['actions', 'visibility'], outcomes: ['actions', 'outcomes'],
  opportunities: ['actions', 'opportunities'], tasks: ['actions', 'tasks'],
  'work-items': ['actions', 'tasks'], result: ['actions', 'results'],
  reports: ['reports', 'reports'], month: ['reports', 'month'], enterprise: ['reports', 'enterprise'],
  entities: ['account', 'entities'], sources: ['account', 'sources'], assets: ['account', 'assets'],
}

export function locateOperatingRoute(pathname: string, query: Pick<URLSearchParams, 'get' | 'getAll'>): DashboardLocation {
  const [, dashboard, clientId, segment] = pathname.split('/').filter(Boolean)
  if (dashboard !== 'dashboard') return { section: null, item: null, clientId: null }
  if (!clientId) {
    const destination = query.get('view') === 'brands' && query.getAll('view').length === 1 && query.getAll('destination').length === 1
      ? readOperatingPickerDestination(query.get('destination'))
      : undefined
    return { section: destination ?? 'home', item: null, clientId: null }
  }
  if (clientId === 'settings' || clientId === 'billing') {
    const view = query.getAll('view').length === 1 ? query.get('view') : null
    const item = clientId === 'billing' ? 'billing' : view === 'team' || view === 'integrations' ? view : 'account'
    return { section: 'account', item, clientId: null }
  }
  if (clientId === 'this-month') return { section: 'reports', item: 'this-month', clientId: null }
  if (segment === 'studio') return { section: null, item: 'assistant', clientId }
  const table = segment ? SEGMENTS : STEPS
  const key = segment ?? (query.getAll('step').length === 1 ? query.get('step') ?? 'home' : 'home')
  const [section, item] = (Object.hasOwn(table, key) ? table[key] : undefined) ?? [null, null]
  return {
    section, clientId,
    item: segment === 'reports' && !pathname.split('/').filter(Boolean)[4] && query.getAll('kind').length === 1 && query.get('kind') === 'monthly' ? 'month' : item,
  }
}

/** Switching brands keeps the destination, with a fresh scope for record selections. */
export function operatingBrandHref(lang: string, clientId: string, location: DashboardLocation, assistantAvailable = false): string {
  const brand = `/${lang}/dashboard/${encodeURIComponent(clientId)}`
  if (location.item === 'assistant') return assistantAvailable ? `${brand}/studio` : brand
  const destinations = buildOperatingNav({ lang, clientId, features: {} })
  const section = destinations.find(item => item.key === location.section)
  if (location.section === 'account') {
    return section?.items.find(item => item.key === location.item)?.href ?? `${brand}/entities`
  }
  return section?.items.find(item => item.key === location.item && item.key !== 'this-month')?.href ?? section?.href ?? brand
}
