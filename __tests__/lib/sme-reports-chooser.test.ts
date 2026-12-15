import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('reports destination', () => {
  it('uses the section tabs for report types instead of adding a chooser and nested tabs', () => {
    const page = readFileSync('app/[lang]/dashboard/[clientId]/reports/page.tsx', 'utf8')
    expect(page).not.toContain('report-chooser-title')
    expect(page).not.toContain("t('chooser_scan')")
    expect(page).not.toContain("t('chooser_monthly')")
    // The copilot keeps one direct create action; section tabs already switch report types.
    expect(page).toContain("t('create_share_report')")
    expect(page).toContain("reports/new${scanQuery}")
    expect(page).toContain("{!smeCopilot && <nav aria-label={t('tabs_label')}")
  })
})
