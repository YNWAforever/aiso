import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

describe('SME copilot single shell wiring', () => {
  it('renders Studio inside the dashboard chrome only under the flag', () => {
    const chrome = read('components/dashboard/shell/DashboardChrome.tsx')
    expect(chrome).toContain('smeCopilot: smeCopilotProp = false')
    expect(chrome).toContain('resolveGuidedShellMode(guidedScope, pathname')
    expect(chrome).toContain('if (studio && !smeCopilot && !guided)')
    const layout = read('app/[lang]/dashboard/layout.tsx')
    expect(layout).toContain('<DashboardChrome conversationStudio={conversationStudio} smeCopilot={smeCopilot}')
  })

  it('drops the Studio-owned rail only for the SME copilot, keeping the staff view intact', () => {
    const layout = read('app/[lang]/dashboard/[clientId]/studio/layout.tsx')
    expect(layout).toContain('isSmeCopilotUiEnabled({ clientId, accountId })')
    expect(layout).toContain('const smeCopilot = !staff && isSmeCopilotUiEnabled({ clientId, accountId })')
    expect(layout).toContain('<div id="aiso-studio">{children}</div>')
    expect(layout).toContain('<StudioShell')
    // The legacy path must still render StudioShell whenever the flag is off.
    expect(layout).toContain(': <StudioShell')
  })

  it('sends the retired Studio overview to Today for members but not for staff', () => {
    const overview = read('app/[lang]/dashboard/[clientId]/studio/overview/page.tsx')
    expect(overview).toContain('isSmeCopilotUiEnabled({ clientId, accountId })')
    expect(overview).toContain('if (!staff && isSmeCopilotUiEnabled({ clientId, accountId })) redirect')
  })

  it('keeps destination tabs out of the sidebar as well (no duplicate child list)', () => {
    const sidebar = read('components/dashboard/DashboardSidebar.tsx')
    expect(sidebar).toContain('guided || smeCopilot ? inSection')
    expect(sidebar).toContain('!guided && !smeCopilot && section.items.length > 0')
  })

  it('does not add a second sidebar or nav to the Chat landing', () => {
    const studio = read('components/dashboard/ConversationStudio.tsx')
    // Secondary Studio destinations are links in one disclosure, not a rail.
    expect(studio).toContain("t('chatMoreTitle')")
    // An empty history offers three example asks instead of one dead paragraph.
    expect(studio).toContain("['exampleOne', 'exampleTwo', 'exampleThree']")
    expect(studio).toContain("t('examplesTitle')")
  })
})
