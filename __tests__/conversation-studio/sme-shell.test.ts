import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

describe('single customer shell wiring', () => {
  it('renders the one dashboard chrome for Assistant without legacy mode props', () => {
    const chrome = read('components/dashboard/shell/DashboardChrome.tsx')
    expect(chrome).toContain('DashboardMobileNavProvider')
    expect(chrome).toContain('sectionTabs')
    expect(chrome).not.toContain('SmeSectionTabs')
    expect(chrome).not.toContain('conversationStudio')
    expect(chrome).not.toContain('resolveGuidedShellMode')
    const layout = read('app/[lang]/dashboard/layout.tsx')
    expect(layout).toContain('sectionTabs={<OperatingSectionTabs')
    expect(layout).toContain('assistantBrands={assistantBrands}')
    expect(layout).not.toContain('guidedScope')
    expect(layout).not.toContain('isSmeCopilotUiEnabled')
  })

  it('uses the canonical Assistant layout for authorization, audit and session scope', () => {
    expect(existsSync(join(process.cwd(), 'app/[lang]/dashboard/[clientId]/studio/layout.tsx'))).toBe(false)
    const layout = read('app/[lang]/dashboard/[clientId]/assistant/layout.tsx')
    expect(layout).toContain('requireStudioBrand(lang, clientId, { allowStaff: true })')
    expect(layout).toContain('if (staff) await auditStudioStaffOpen')
    expect(layout).toContain('const scope = `${accountId}:${clientId}:${profile.id}`')
    expect(layout).toContain('historyScope={scope}')
    expect(layout).toContain('key={scope}')
    expect(layout).toContain("t('staff.banner')")
  })

  it('retires every legacy Studio shell module', () => {
    expect(existsSync(join(process.cwd(), 'components/dashboard/StudioShell.tsx'))).toBe(false)
    expect(existsSync(join(process.cwd(), 'components/dashboard/shell/SmeSectionTabs.tsx'))).toBe(false)
    expect(existsSync(join(process.cwd(), 'lib/sme-tabs.ts'))).toBe(false)
    expect(existsSync(join(process.cwd(), 'lib/dashboard-nav.ts'))).toBe(true)
    expect(read('lib/dashboard-nav.ts')).not.toContain('buildDashboardNav')
  })

  it('retires the legacy Studio overview into a thin redirect adapter', () => {
    const overview = read('app/[lang]/dashboard/[clientId]/studio/overview/page.tsx')
    expect(overview).toContain('legacyBrandRedirect')
    expect(overview).not.toContain('StudioOverviewView')
  })

  it('keeps destination tabs out of the sidebar as well (no duplicate child list)', () => {
    const sidebar = read('components/dashboard/DashboardSidebar.tsx')
    expect(sidebar).toContain('buildOperatingNav')
    expect(sidebar).toContain('locateOperatingRoute')
    expect(sidebar).not.toContain('section.items.map')
    expect(sidebar).not.toContain('buildDashboardNav')
  })

  it('does not add a second sidebar or nav to the Chat landing', () => {
    const studio = read('components/dashboard/ConversationStudio.tsx')
    expect(studio).toContain("t('chatMoreTitle')")
    expect(studio).toContain("['exampleOne', 'exampleTwo', 'exampleThree']")
    expect(studio).toContain("t('examplesTitle')")
  })
})
