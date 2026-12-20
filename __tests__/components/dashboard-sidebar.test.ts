import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

function read(path: string) {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

/** Source with comments stripped, so prose cannot satisfy a behavioural check. */
function code(path: string) {
  return read(path)
    .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

const SHELL = 'components/dashboard/shell/DashboardChrome.tsx'
const SIDEBAR = 'components/dashboard/DashboardSidebar.tsx'
const TOPBAR = 'components/dashboard/shell/TopBar.tsx'
const TABS = 'components/dashboard/shell/OperatingSectionTabs.tsx'
const LAYOUT = 'app/[lang]/dashboard/layout.tsx'

describe('dashboard shell wiring', () => {
  it('uses one operating navigation model across shell consumers', () => {
    for (const file of [SIDEBAR, TOPBAR, TABS]) {
      expect(code(file), file).toContain('buildOperatingNav(')
      expect(code(file), file).toContain('locateOperatingRoute(')
      expect(code(file), file).not.toContain('buildDashboardNav')
      expect(code(file), file).not.toContain('locateDashboard')
    }
  })

  it('keeps the unified layout free of legacy shell-mode props and obsolete flags', () => {
    const layout = code(LAYOUT)
    expect(layout).toContain('sectionTabs={<OperatingSectionTabs')
    expect(layout).toContain('assistantBrands={assistantBrands}')
    expect(layout).not.toContain('guidedScope')
    expect(layout).not.toContain('isSmeCopilotUiEnabled')
    expect(layout).not.toContain('FEATURE_SME_COPILOT_UI')
    expect(layout).not.toContain('AISO_PATHNAME_HEADER')
  })

  it('renders one responsive chrome without Studio full-bleed or SME tab branches', () => {
    const chrome = code(SHELL)
    expect(chrome).toContain('DashboardMobileNavProvider')
    expect(chrome).toContain('Suspense')
    expect(chrome).toContain('sectionTabs')
    expect(chrome).not.toContain('SmeSectionTabs')
    expect(chrome).not.toContain('StudioShell')
    expect(chrome).not.toContain('resolveGuidedShellMode')
    expect(chrome).not.toContain('conversationStudio')
  })

  it('retires the legacy Studio layout shell and module', () => {
    expect(existsSync(join(process.cwd(), 'components/dashboard/StudioShell.tsx'))).toBe(false)
    expect(existsSync(join(process.cwd(), 'components/dashboard/shell/SmeSectionTabs.tsx'))).toBe(false)
    expect(existsSync(join(process.cwd(), 'lib/sme-tabs.ts'))).toBe(false)
    expect(existsSync(join(process.cwd(), 'app/[lang]/dashboard/[clientId]/studio/layout.tsx'))).toBe(false)
  })

  it('never blocks a link for a plan limit', () => {
    expect(code(SIDEBAR)).not.toContain('pointer-events-none')
    expect(code(SIDEBAR)).not.toContain('aria-disabled')
  })

  it('keeps the mobile drawer inside a focus-managed dialog', () => {
    const sidebar = code(SIDEBAR)
    expect(sidebar).toContain("import * as Dialog from '@radix-ui/react-dialog'")
    expect(sidebar).toContain('fixed inset-y-0 left-0')
    expect(sidebar).toContain('overflow-y-auto')
    expect(sidebar).toContain('md:hidden')
    expect(code(TOPBAR)).toContain('aria-expanded={mobileNavOpen}')
    expect(code(TOPBAR)).toContain('aria-controls="dashboard-sidebar"')
  })
})

describe('navigation copy', () => {
  it('has every operating destination and item label in both locales', () => {
    for (const locale of ['en', 'zh-HK'] as const) {
      const dashboard = JSON.parse(read(`messages/${locale}.json`)).dashboard
      for (const key of ['home', 'monitor', 'actions', 'reports', 'account']) {
        expect(dashboard.operating[key], `${locale} operating.${key}`).toBeTruthy()
      }
      for (const key of [
        'nav_monitor_desc', 'nav_improve_desc', 'nav_reports_desc', 'nav_account_desc',
        'operating.visibility', 'operating.answers', 'operating.work', 'operating.reportsLibrary',
        'operating.thisMonth', 'operating.accountOverview', 'operating.team', 'operating.integrations',
        'operating.assistant', 'nav_scan', 'nav_results', 'opportunities', 'competitors', 'question_bank',
        'cited_sources', 'nav_monthly_reports', 'nav_billing', 'nav_brand_profile', 'nav_verified_facts', 'nav_pages',
      ]) {
        const value = key.split('.').reduce<unknown>((node, part) => node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined, dashboard)
        expect(value, `${locale} ${key}`).toBeTruthy()
      }
    }
  })
})
