import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LifecyclePreferencesPanel } from '@/components/dashboard/LifecyclePreferencesPanel'
import { defaultLifecyclePreferencesView } from '@/lib/lifecycle/habit-state'
import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'

describe('lifecycle preference panel', () => {
  it.each(['en', 'zh-HK'] as const)('renders one bilingual weekly checkbox and save action in %s', lang => {
    const copy = (lang === 'zh-HK' ? zhHK : en).settings.reminders
    const html = renderToStaticMarkup(
      <LifecyclePreferencesPanel lang={lang} initial={defaultLifecyclePreferencesView()} />,
    )
    expect(html).toContain(copy.title)
    expect(html).toContain(copy.weeklyNextMove)
    expect(html).toContain(copy.weeklyNextMoveBody)
    expect(html).toContain(copy.emailOff)
    expect(html).toContain(copy.save)
    expect(html).toContain('id="lifecycle-weekly-next-move"')
    expect(html).toContain('type="checkbox"')
    expect(html).not.toContain('checked=""')
    expect((html.match(/type="submit"/g) ?? [])).toHaveLength(1)
    expect((html.match(/min-h-11/g) ?? []).length).toBeGreaterThanOrEqual(2)
    expect(html).not.toContain('<a ')
  })

  it('reflects an existing weekly opt-in and withholds the form on read failure', () => {
    const initial = { ...defaultLifecyclePreferencesView(), inAppEnabled: true, weeklyNextMove: true, locale: 'en' as const }
    const checked = renderToStaticMarkup(<LifecyclePreferencesPanel lang="en" initial={initial} />)
    expect(checked).toContain('checked=""')
    const failed = renderToStaticMarkup(<LifecyclePreferencesPanel lang="en" initial={null} />)
    expect(failed).toContain(en.settings.reminders.loadError)
    expect(failed).not.toContain('type="checkbox"')
    expect(failed).not.toContain('type="submit"')
  })

  it('writes only to the authenticated preference endpoint and the page is master-flag gated', () => {
    const source = readFileSync('components/dashboard/LifecyclePreferencesPanel.tsx', 'utf8')
    expect(source).toContain("fetch('/api/account/lifecycle-preferences'")
    expect(source).toContain("method: 'PUT'")
    expect(source).not.toContain('/api/report-branding')
    const page = readFileSync('app/[lang]/dashboard/settings/page.tsx', 'utf8')
    expect(page).toContain('isLifecycleInAppMasterEnabled()')
    expect(page).toContain('<LifecyclePreferencesPanel')
    expect(page).toMatch(/lifecycleRemindersOn\s*\?/)
  })
})
