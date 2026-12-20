import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('reports destination', () => {
  it('keeps one report library with a single create action and no nested chooser', () => {
    const page = readFileSync('app/[lang]/dashboard/reports/page.tsx', 'utf8')
    expect(page).not.toContain('report-chooser-title')
    expect(page).not.toContain("t('chooser_scan')")
    expect(page).not.toContain("t('chooser_monthly')")
    expect(page).toContain("t('reports.create')")
    expect(page).toContain('guidedReportNewHref(lang')
    expect(page).toContain("t('reports.shortcutsLabel')")
  })
})
