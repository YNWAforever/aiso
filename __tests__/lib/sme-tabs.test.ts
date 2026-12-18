import { describe, expect, it } from 'vitest'
import { smeTabState } from '@/lib/sme-tabs'

const base = '/en/dashboard/11111111-1111-4111-8111-111111111111'

describe('SME section tabs', () => {
  it('places a brand step page under the right destination and marks the active tab', () => {
    expect(smeTabState({ base, segment: '', step: 'monitor' })).toMatchObject({ section: 'what_ai_says', active: 'visibility' })
    expect(smeTabState({ base, segment: '', step: 'scan' })).toMatchObject({ section: 'improve', active: 'scan' })
    expect(smeTabState({ base, segment: '', step: 'results' })).toMatchObject({ section: 'improve', active: 'results' })
    expect(smeTabState({ base, segment: '', step: 'improve' })).toMatchObject({ section: 'improve', active: 'suggestions' })
  })

  it('keeps every tab on an existing route so consolidation needs no redirect', () => {
    const what = smeTabState({ base, segment: 'observations', step: null })
    expect(what?.tabs.map(tab => tab.href)).toEqual([
      `${base}?step=monitor`, `${base}/observations`, `${base}/citations`, `${base}/competitors`, `${base}/prompts`,
    ])
    const improve = smeTabState({ base, segment: 'tasks', step: null })
    expect(improve?.tabs.map(tab => tab.href)).toEqual([
      `${base}?step=scan`, `${base}?step=results`, `${base}?step=improve`, `${base}/tasks`,
    ])
  })

  it('maps the page URLs to the same destination as their canonical tab URL', () => {
    expect(smeTabState({ base, segment: 'opportunities', step: null })).toMatchObject({ section: 'improve', active: 'suggestions' })
    expect(smeTabState({ base, segment: 'prompts', step: null })).toMatchObject({ section: 'what_ai_says', active: 'questions' })
    expect(smeTabState({ base, segment: 'citations', step: null })).toMatchObject({ active: 'citations' })
    expect(smeTabState({ base, segment: 'competitors', step: null })).toMatchObject({ active: 'competitors' })
  })

  it('puts both report routes under Reports with the account-wide queue as the third tab', () => {
    const accountBase = '/en/dashboard/this-month'
    const reports = smeTabState({ base, segment: 'reports', step: null, accountBase })
    expect(reports).toMatchObject({ section: 'reports', active: 'shareable' })
    expect(reports?.tabs.map(tab => tab.href)).toEqual([`${base}/reports`, `${base}/reports?kind=monthly`, accountBase])
    const monthly = smeTabState({ base, segment: 'reports', step: null, reportKind: 'monthly', scanId: 'selected/scan' })
    expect(monthly?.active).toBe('monthly')
    expect(monthly?.tabs[0]?.href).toBe(`${base}/reports?scanId=selected%2Fscan`)
    expect(monthly?.tabs[1]?.href).toBe(`${base}/reports?kind=monthly&scanId=selected%2Fscan`)
    expect(smeTabState({ base, segment: 'reports/new', step: null, reportKind: 'monthly' })?.active).toBe('shareable')
    expect(smeTabState({ base, segment: 'reports/new', step: null })).toMatchObject({ section: 'reports', active: 'shareable' })
    expect(smeTabState({ base, segment: 'month', step: null })).toMatchObject({ section: 'reports', active: 'monthly' })
    expect(smeTabState({ base, segment: 'month/report', step: null })).toMatchObject({ section: 'reports', active: 'monthly' })
  })

  it('never adds tabs to Today, account pages or unknown steps', () => {
    for (const input of [
      { base, segment: '', step: null },
      { base, segment: '', step: 'home' },
      { base, segment: '', step: 'overview' },
      { base, segment: '', step: 'roi' },
      { base, segment: '', step: 'settings' },
      { base, segment: 'this-month', step: null },
      { base, segment: 'studio', step: null },
      { base, segment: 'entities', step: null },
    ]) expect(smeTabState(input)).toBeNull()
  })
})
