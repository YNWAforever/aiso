import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildOperatingNav, locateOperatingRoute, operatingBrandHref, operatingBrandId, operatingScanId } from '@/lib/operating-nav'

const brand = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'
const base = `/en/dashboard/${brand}`
const brands = [{ id: brand }, { id: other }]

function locate(path: string) {
  const url = new URL(path, 'https://fixture.invalid')
  return locateOperatingRoute(url.pathname, url.searchParams)
}

describe('guided operating navigation', () => {
  it.each([null, brand])('has the same five primary destinations for brand %s', clientId => {
    const nav = buildOperatingNav({ lang: 'en', clientId, features: {} })
    expect(nav.map(section => section.key)).toEqual(['home', 'monitor', 'actions', 'reports', 'account'])
    expect(nav.map(section => section.labelKey)).toEqual(['operating.home', 'operating.monitor', 'operating.actions', 'operating.reports', 'operating.account'])
  })

  it.each([
    ['monitor', `/en/dashboard/${brand}/monitor`],
    ['actions', `/en/dashboard/${brand}/actions`],
    ['reports', `/en/dashboard/reports?brand=${brand}`],
  ] as const)(
    'preserves %s when selecting an account brand',
    (destination, target) => {
      const nav = buildOperatingNav({ lang: 'en', features: {} })
      const href = nav.find(section => section.key === destination)!.href
      expect(href).toBe(`/en/dashboard?view=brands&destination=${destination}#portfolio-brands`)
      const location = locate(href)
      expect(location.section).toBe(destination)
      expect(operatingBrandHref('en', brand, location)).toBe(target)
    },
  )

  it.each([
    ['', 'home', null], ['?step=monitor', 'monitor', 'monitor'],
    ['/observations', 'monitor', 'observations'], ['/competitors', 'monitor', 'competitors'],
    ['/prompts', 'monitor', 'prompts'], ['/citations', 'monitor', 'citations'],
    ['/monitor', 'monitor', 'monitor'], ['/monitor/answers', 'monitor', 'observations'],
    ['/monitor/competitors', 'monitor', 'competitors'], ['/monitor/questions', 'monitor', 'prompts'],
    ['/monitor/citations', 'monitor', 'citations'],
    ['/actions', 'actions', 'tasks'], ['/actions?view=opportunities', 'actions', 'opportunities'],
    ['/actions?view=results', 'actions', 'results'], ['/actions/scan', 'actions', 'scan'],
    ['/actions/scans/scan-1', 'actions', 'results'], [`/actions/${brand}`, 'actions', 'tasks'],
    ['?step=scan', 'actions', 'scan'], ['?step=results', 'actions', 'results'],
    ['?step=improve', 'actions', 'improve'], ['/opportunities', 'actions', 'opportunities'],
    ['/tasks', 'actions', 'tasks'], ['/work-items/id/versions', 'actions', 'tasks'],
    ['/result/id', 'actions', 'results'], ['/visibility', 'actions', 'results'],
    ['/outcomes', 'actions', 'results'], ['/reports', 'reports', 'reports'],
    ['/reports?kind=monthly', 'reports', 'month'], ['/month/report', 'reports', 'month'],
    ['/enterprise', 'reports', 'enterprise'], ['/entities', 'account', 'entities'],
    ['/sources', 'account', 'sources'], ['/assets', 'account', 'assets'],
    ['/studio', null, 'assistant'], ['/studio/threads', null, 'assistant'],
    ['/assistant', null, 'assistant'], ['/assistant/connections', null, 'assistant'],
  ])('places %s in %s', (suffix, section, item) => {
    expect(locate(`${base}${suffix}`)).toEqual({ section, item, clientId: brand })
  })

  it('covers every existing brand dashboard page', () => {
    const root = join(process.cwd(), 'app', '[lang]', 'dashboard', '[clientId]')
    const paths = readdirSync(root, { recursive: true }).map(path => String(path).replaceAll('\\', '/'))
      .filter(path => path === 'page.tsx' || path.endsWith('/page.tsx'))
    expect(paths.length).toBeGreaterThan(20)
    for (const path of paths) {
      const suffix = path === 'page.tsx' ? '' : '/' + path.replace(/\/page\.tsx$/, '').replace(/\[[^\]]+\]/g, 'record')
      const location = locate(`${base}${suffix}`)
      expect(location.section !== null || location.item === 'assistant', path).toBe(true)
    }
  })

  it('rejects ambiguous and unknown views without throwing', () => {
    expect(locate(`${base}?step=__proto__`).section).toBeNull()
    expect(locate(`${base}/constructor`).section).toBeNull()
    expect(locate(`${base}?step=scan&step=monitor`).section).toBe('home')
    expect(locate('/en/dashboard/settings?view=team&view=integrations').item).toBe('account')
  })

  it('places account Reports routes and keeps the selected brand in context', () => {
    expect(locate(`/en/dashboard/reports?brand=${brand}`)).toEqual({ section: 'reports', item: 'reports', clientId: null })
    expect(locate('/en/dashboard/reports/new')).toEqual({ section: 'reports', item: 'reports', clientId: null })
    expect(locate('/en/dashboard/reports?view=this-month')).toEqual({ section: 'reports', item: 'this-month', clientId: null })
    expect(locate('/en/dashboard/reports?type=monthly')).toEqual({ section: 'reports', item: 'month', clientId: null })
    expect(locate(`/en/dashboard/reports/monthly/${brand}?m=2026-12`)).toEqual({ section: 'reports', item: 'month', clientId: brand })
    expect(locate(`/en/dashboard/reports/combined/${brand}`)).toEqual({ section: 'reports', item: 'reports', clientId: brand })
    expect(locate('/en/dashboard/reports/55555555-5555-4555-8555-555555555555')).toEqual({ section: 'reports', item: 'reports', clientId: null })
    expect(operatingBrandId('/en/dashboard/reports', new URLSearchParams(`brand=${brand}`), brands)).toBe(brand)
    expect(operatingBrandId(`/en/dashboard/reports/monthly/${brand}`, new URLSearchParams(), brands)).toBe(brand)
  })

  it('maintains account brand context only for an owned selection', () => {
    const path = '/en/dashboard/settings'
    expect(operatingBrandId(path, new URLSearchParams(`brand=${brand}`), brands)).toBe(brand)
    expect(operatingBrandId(path, new URLSearchParams(`brand=${brand}&brand=${other}`), brands)).toBeUndefined()
    expect(operatingBrandId(path, new URLSearchParams('brand=unknown'), brands)).toBeUndefined()
    expect(operatingBrandId(`${base}/studio`, new URLSearchParams(), [{ id: other }])).toBeUndefined()
    expect(operatingBrandId(`${base}/studio`, new URLSearchParams(), null)).toBeUndefined()
    expect(locate(`${path}?view=team&brand=${brand}`).item).toBe('team')
    expect(locate(`${path}?view=integrations&brand=${brand}`).item).toBe('integrations')
    expect(operatingBrandHref('en', other, locate(`${path}?view=team&brand=${brand}`))).toBe(`/en/dashboard/settings?view=team&brand=${other}`)
  })

  it('uses the only brand on Home while respecting the portfolio link', () => {
    expect(operatingBrandId('/en/dashboard', new URLSearchParams(), [{ id: brand }])).toBe(brand)
    expect(operatingBrandId('/en/dashboard', new URLSearchParams('view=brands'), [{ id: brand }])).toBeUndefined()
    expect(operatingBrandId('/en/dashboard', new URLSearchParams(`view=brands&destination=monitor&brand=${brand}`), brands)).toBeUndefined()
  })

  it('preserves a scan in the source brand but discards it on a brand switch', () => {
    const actions = buildOperatingNav({ lang: 'en', clientId: brand, features: {}, scanId: 'scan-1' }).find(section => section.key === 'actions')!
    expect(actions.items.find(item => item.key === 'scan')?.href).toBe(`${base}/actions/scan?scanId=scan-1`)
    expect(actions.items.find(item => item.key === 'tasks')?.href).toBe(`${base}/actions`)
    expect(actions.items.find(item => item.key === 'opportunities')?.href).toBe(`${base}/actions?view=opportunities&scanId=scan-1`)
    expect(actions.items.find(item => item.key === 'results')?.href).toBe(`${base}/actions?view=results&scanId=scan-1`)
    expect(operatingBrandHref('en', other, locate(`${base}?step=scan&scanId=scan-1`))).toBe(`/en/dashboard/${other}/actions/scan`)
    expect(operatingBrandHref('en', other, locate(`${base}/observations?run=stale`))).toBe(`/en/dashboard/${other}/monitor/answers`)
    expect(operatingBrandHref('en', other, locate(`${base}/monitor/answers`))).toBe(`/en/dashboard/${other}/monitor/answers`)
    expect(operatingBrandHref('en', other, locate(`${base}/studio?thread=old`), true)).toBe(`/en/dashboard/${other}/assistant`)
    expect(operatingBrandHref('en', other, locate(`${base}/studio?thread=old`))).toBe(`/en/dashboard/${other}`)
    expect(operatingBrandHref('en', other, locate(`/en/dashboard/reports?brand=${brand}`))).toBe(`/en/dashboard/reports?brand=${other}`)
  })

  it('reads scan context from canonical result paths and owned query values', () => {
    expect(operatingScanId(`${base}/actions/scans/scan-1`, new URLSearchParams())).toBe('scan-1')
    expect(operatingScanId(`${base}/result/scan-2`, new URLSearchParams())).toBe('scan-2')
    expect(operatingScanId(`${base}/actions/scans/bad%2Fid`, new URLSearchParams('scanId=scan-3'))).toBeUndefined()
    expect(operatingScanId(base, new URLSearchParams('scanId=scan-3'))).toBe('scan-3')
    expect(operatingScanId(base, new URLSearchParams('scanId=scan-3&scanId=scan-4'))).toBeUndefined()
    expect(operatingScanId(`${base}/actions/scans/%E0%A4%A`, new URLSearchParams())).toBeUndefined()
  })

  it('places the canonical ROI view under Home', () => {
    expect(locate(`${base}?view=roi`)).toEqual({ section: 'home', item: 'roi', clientId: brand })
  })
})
