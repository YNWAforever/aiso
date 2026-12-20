import { guidedAssistantHref, guidedReportsHref, isOpaqueId } from './operating-loop/links'

export type OperatingSection = 'home' | 'monitor' | 'actions' | 'reports' | 'account'
export type OperatingPickerDestination = 'monitor' | 'actions' | 'reports'

export interface NavFeatures {
  agent_recs?: boolean
  edit_prompts?: boolean
}

export interface NavItem {
  key: string
  labelKey: string
  href: string
  /** The plan does not include it: shown with a lock, still clickable. */
  locked?: boolean
  /** A short badge, e.g. "Pro" on the question bank for plans without prompt editing. */
  badge?: string
}

export interface NavSection {
  key: OperatingSection
  labelKey: string
  descKey: string
  href: string
  /** Its pages need a brand in the route; without one the link goes to the brand list. */
  needsBrand: boolean
  items: NavItem[]
}

export interface NavOptions {
  lang: string
  clientId?: string | null
  features: NavFeatures
  scanId?: string | null
}

export interface DashboardLocation {
  section: OperatingSection | null
  item: string | null
  clientId: string | null
}

export function readOperatingPickerDestination(value: unknown): OperatingPickerDestination | undefined {
  return value === 'monitor' || value === 'actions' || value === 'reports' ? value : undefined
}

export function operatingBrandListHref(lang: string, destination?: OperatingPickerDestination): string {
  return `/${lang}/dashboard?view=brands${destination ? `&destination=${destination}` : ''}#portfolio-brands`
}

export function buildOperatingNav({ lang, clientId, features, scanId }: NavOptions): NavSection[] {
  const root = `/${lang}/dashboard`
  const brand = clientId ? `${root}/${encodeURIComponent(clientId)}` : null
  const src = scanId ? encodeURIComponent(scanId) : ''
  const brandQuery = clientId ? `?brand=${encodeURIComponent(clientId)}` : ''
  const accountView = (view: string) => `${root}/settings?view=${view}${clientId ? `&brand=${encodeURIComponent(clientId)}` : ''}`
  return [
    { key: 'home', labelKey: 'operating.home', descKey: 'nav_home_desc', href: brand ?? root, needsBrand: false, items: [] },
    { key: 'monitor', labelKey: 'operating.monitor', descKey: 'nav_monitor_desc', href: brand ? `${brand}/monitor` : operatingBrandListHref(lang, 'monitor'), needsBrand: true, items: brand ? [
      { key: 'monitor', labelKey: 'operating.visibility', href: `${brand}/monitor` },
      { key: 'observations', labelKey: 'operating.answers', href: `${brand}/monitor/answers` },
      { key: 'competitors', labelKey: 'competitors', href: `${brand}/monitor/competitors` },
      { key: 'prompts', labelKey: 'question_bank', href: `${brand}/monitor/questions`, badge: features.edit_prompts ? undefined : 'Pro' },
      { key: 'citations', labelKey: 'cited_sources', href: `${brand}/monitor/citations` },
    ] : [] },
    { key: 'actions', labelKey: 'operating.actions', descKey: 'nav_improve_desc', href: brand ? `${brand}/actions` : operatingBrandListHref(lang, 'actions'), needsBrand: true, items: brand ? [
      { key: 'tasks', labelKey: 'operating.work', href: `${brand}/actions` },
      { key: 'opportunities', labelKey: 'opportunities', href: `${brand}/actions?view=opportunities${src ? `&scanId=${src}` : ''}` },
      { key: 'scan', labelKey: 'nav_scan', href: `${brand}/actions/scan${src ? `?scanId=${src}` : ''}` },
      { key: 'results', labelKey: 'nav_results', href: `${brand}/actions?view=results${src ? `&scanId=${src}` : ''}` },
    ] : [] },
    { key: 'reports', labelKey: 'operating.reports', descKey: 'nav_reports_desc', href: clientId ? guidedReportsHref(lang, { brand: clientId, ...(scanId ? { scanId } : {}) }) : operatingBrandListHref(lang, 'reports'), needsBrand: true, items: clientId ? [
      { key: 'reports', labelKey: 'operating.reportsLibrary', href: guidedReportsHref(lang, { brand: clientId, ...(scanId ? { scanId } : {}) }) },
      { key: 'month', labelKey: 'nav_monthly_reports', href: guidedReportsHref(lang, { brand: clientId, type: 'monthly' }) },
      { key: 'this-month', labelKey: 'operating.thisMonth', href: guidedReportsHref(lang, { brand: clientId, view: 'this-month' }) },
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

export function operatingScanId(
  pathname: string,
  query: Pick<URLSearchParams, 'get' | 'getAll'>,
): string | undefined {
  const routeMatch = /^\/[^/]+\/dashboard\/[^/]+\/(?:actions\/scans|result)\/([^/]+)\/?$/.exec(pathname)
  if (routeMatch) {
    try {
      const decoded = decodeURIComponent(routeMatch[1]!)
      return isOpaqueId(decoded) ? decoded : undefined
    } catch {
      return undefined
    }
  }
  const queryScan = query.getAll('scanId').length === 1 ? query.get('scanId') : null
  return isOpaqueId(queryScan) ? queryScan : undefined
}

export function operatingBrandId(
  pathname: string,
  query: Pick<URLSearchParams, 'get' | 'getAll'>,
  brands: readonly { id: string }[] | null,
): string | undefined {
  const location = locateOperatingRoute(pathname, query)
  const accountContext = location.section === 'account' || (location.section === 'reports' && !location.clientId)
  const selected = location.clientId ?? (accountContext && query.getAll('brand').length === 1 ? query.get('brand') : null)
  if (selected) return brands?.find(brand => brand.id.toLowerCase() === selected.toLowerCase())?.id
  if (location.section === 'home' && !location.clientId && query.get('view') !== 'brands' && brands?.length === 1) {
    return brands[0]!.id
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
  visibility: ['actions', 'results'], outcomes: ['actions', 'results'],
  opportunities: ['actions', 'opportunities'], tasks: ['actions', 'tasks'],
  'work-items': ['actions', 'tasks'], result: ['actions', 'results'],
  reports: ['reports', 'reports'], month: ['reports', 'month'], enterprise: ['reports', 'enterprise'],
  entities: ['account', 'entities'], sources: ['account', 'sources'], assets: ['account', 'assets'],
}

const MONITOR_SUBVIEWS: Record<string, string> = {
  answers: 'observations', competitors: 'competitors', questions: 'prompts', citations: 'citations',
}

export function locateOperatingRoute(pathname: string, query: Pick<URLSearchParams, 'get' | 'getAll'>): DashboardLocation {
  const [, dashboard, clientId, ...rest] = pathname.split('/').filter(Boolean)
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
  if (clientId === 'reports') {
    const view = query.getAll('view').length === 1 ? query.get('view') : null
    const type = query.getAll('type').length === 1 ? query.get('type') : null
    const first = rest[0]
    let item = 'reports'
    if (!first) item = view === 'this-month' ? 'this-month' : type === 'monthly' ? 'month' : 'reports'
    else if (first === 'monthly') item = 'month'
    const subClient = (first === 'combined' || first === 'monthly' || first === 'executive')
      && rest[1] && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(rest[1])
      ? rest[1].toLowerCase()
      : null
    return { section: 'reports', item, clientId: subClient }
  }
  if (rest[0] === 'studio' || rest[0] === 'assistant') return { section: null, item: 'assistant', clientId }
  if (rest[0] === 'monitor') {
    if (rest.length === 1) return { section: 'monitor', item: 'monitor', clientId }
    const item = rest.length === 2 ? MONITOR_SUBVIEWS[rest[1]!] ?? null : null
    return { section: item ? 'monitor' : null, item, clientId }
  }
  if (rest[0] === 'actions') {
    if (rest[1] === 'scan' && rest.length === 2) return { section: 'actions', item: 'scan', clientId }
    if (rest[1] === 'scans' && rest.length === 3) return { section: 'actions', item: 'results', clientId }
    if (rest.length === 1) {
      const view = query.getAll('view').length === 1 ? query.get('view') : null
      return { section: 'actions', item: view === 'opportunities' ? 'opportunities' : view === 'results' ? 'results' : 'tasks', clientId }
    }
    if (rest.length === 2) return { section: 'actions', item: 'tasks', clientId }
    return { section: null, item: null, clientId }
  }
  const [segment, sub] = rest
  if (!segment) {
    if (query.getAll('step').length > 0) {
      const key = query.getAll('step').length === 1 ? query.get('step') ?? 'home' : 'home'
      const [section, item] = (Object.hasOwn(STEPS, key) ? STEPS[key] : undefined) ?? [null, null]
      return { section, clientId, item }
    }
    const view = query.getAll('view').length === 1 ? query.get('view') : null
    return { section: 'home', item: view === 'roi' ? 'roi' : null, clientId }
  }
  if (segment === 'reports' && query.getAll('kind').length === 1 && query.get('kind') === 'monthly') {
    return { section: 'reports', item: 'month', clientId }
  }
  if (segment === 'month' && sub === 'report') return { section: 'reports', item: 'month', clientId }
  if (segment === 'reports') return { section: 'reports', item: 'reports', clientId }
  if (segment === 'work-items' && rest[2] === 'versions') return { section: 'actions', item: 'tasks', clientId }
  if (segment === 'result' && rest.length === 2) return { section: 'actions', item: 'results', clientId }
  if (rest.length !== 1) return { section: null, item: null, clientId }
  const entry = Object.hasOwn(SEGMENTS, segment) ? SEGMENTS[segment] : undefined
  return { section: entry?.[0] ?? null, item: entry?.[1] ?? null, clientId }
}

/** Switching brands keeps the destination, with a fresh scope for record selections. */
export function operatingBrandHref(lang: string, clientId: string, location: DashboardLocation, assistantAvailable = false): string {
  const brand = `/${lang}/dashboard/${encodeURIComponent(clientId)}`
  if (location.item === 'assistant') return assistantAvailable ? guidedAssistantHref(lang, clientId) : brand
  const destinations = buildOperatingNav({ lang, clientId, features: {} })
  const section = destinations.find(item => item.key === location.section)
  if (location.section === 'account') {
    return section?.items.find(item => item.key === location.item)?.href ?? `${brand}/entities`
  }
  return section?.items.find(item => item.key === location.item)?.href ?? section?.href ?? brand
}
