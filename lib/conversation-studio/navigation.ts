import { buildOperatingNav, type NavFeatures, type NavItem } from '@/lib/operating-nav'

/** Assistant tool links resolve through the same operating navigation model as the shell. */
export function buildStudioTools({ lang, clientId, features, admin }: {
  lang: string
  clientId: string
  features: NavFeatures
  admin: boolean
}): NavItem[] {
  const nav = buildOperatingNav({ lang, clientId, features })
  const section = (key: string) => nav.find(item => item.key === key)
  const item = (sectionKey: string, key: string) => section(sectionKey)?.items.find(entry => entry.key === key)
  const home = section('home')
  const monitor = section('monitor')
  const reports = section('reports')
  const brandPath = `/${lang}/dashboard/${encodeURIComponent(clientId)}`
  const entry = (key: string, labelKey: string, href: string | undefined, flags: Pick<NavItem, 'locked' | 'badge'> = {}): NavItem | null =>
    href ? { key, labelKey, href, ...flags } : null
  return [
    entry('overview', 'nav_overview', home?.href),
    entry('scan', 'nav_scan', item('actions', 'scan')?.href),
    entry('results', 'nav_results', item('actions', 'results')?.href),
    entry('improve', 'nav_fixes', item('actions', 'opportunities')?.href, { locked: !features.agent_recs }),
    entry('monitor', 'nav_monitor', monitor?.href),
    entry('roi', 'local_visibility', `${brandPath}?view=roi`),
    entry('entities', 'nav_brand_profile', item('account', 'entities')?.href),
    entry('opportunities', 'opportunities', item('actions', 'opportunities')?.href),
    entry('observations', 'observations', item('monitor', 'observations')?.href),
    entry('sources', 'nav_verified_facts', item('account', 'sources')?.href),
    entry('prompts', 'question_bank', item('monitor', 'prompts')?.href, { badge: item('monitor', 'prompts')?.badge }),
    entry('competitors', 'competitors', item('monitor', 'competitors')?.href),
    entry('citations', 'cited_sources', item('monitor', 'citations')?.href),
    entry('reports', 'nav_reports', reports?.href),
    entry('account', 'nav_account', item('account', 'account')?.href),
    ...(admin ? [{ key: 'admin', labelKey: 'admin', href: `/admin?lang=${lang}` }] : []),
  ].filter((row): row is NavItem => Boolean(row))
}
