import { describe, expect, it } from 'vitest'
import {
  guidedAssistantConnectionsHref, guidedAssistantHref, guidedCombinedReportHref,
  guidedExecutiveReportHref, guidedMonthlyReportHref, guidedReportHref, guidedReportNewHref,
  guidedReportsHref, hongKongMonthKey, isMonthKey,
} from '@/lib/operating-loop/links'
import { guidedLegacyRedirect } from '@/lib/operating-loop/redirects'
import { assistantContextFromLocation, assistantSurfaceForPath, readAssistantPanel } from '@/lib/operating-loop/assistant'
import { defaultSectionIds, readReportType, validateReportDraftInput } from '@/lib/operating-loop/reports'

const lang = 'en'
const clientId = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'
const reportId = '33333333-3333-4333-8333-333333333333'
const threadId = '44444444-4444-4444-8444-444444444444'
const base = `/${lang}/dashboard/${clientId}`

describe('phase 3 links', () => {
  it('builds account Reports and Assistant routes with allow-listed context', () => {
    expect(guidedReportsHref(lang, { brand: clientId })).toBe(`/en/dashboard/reports?brand=${clientId}`)
    expect(guidedReportsHref(lang, { brand: clientId, type: 'monthly', period: '2026-12', scanId: 'scan-a' }))
      .toBe(`/en/dashboard/reports?brand=${clientId}&type=monthly&period=2026-12&scanId=scan-a`)
    expect(guidedReportsHref(lang, { brand: 'not-a-brand', period: 'bad' })).toBe('/en/dashboard/reports')
    expect(guidedReportNewHref(lang, { brand: clientId, scanId: 'scan-a', type: 'scan' }))
      .toBe(`/en/dashboard/reports/new?brand=${clientId}&scanId=scan-a&type=scan`)
    expect(guidedReportHref(lang, reportId)).toBe(`/en/dashboard/reports/${reportId}`)
    expect(guidedCombinedReportHref(lang, clientId)).toBe(`/en/dashboard/reports/combined/${clientId}`)
    expect(guidedMonthlyReportHref(lang, clientId, '2026-12', { view: 'report' }))
      .toBe(`/en/dashboard/reports/monthly/${clientId}?m=2026-12&view=report`)
    expect(guidedExecutiveReportHref(lang, clientId, reportId)).toBe(`/en/dashboard/reports/executive/${clientId}?report=${reportId}`)
    expect(guidedAssistantHref(lang, clientId, { thread: threadId, task: 'pulse' })).toBe(`${base}/assistant?thread=${threadId}&task=pulse`)
    expect(guidedAssistantHref(lang, clientId, { panel: 'history', archived: true })).toBe(`${base}/assistant?panel=history&archived=1`)
    expect(guidedAssistantConnectionsHref(lang, clientId, { drive: 'error', reason: 'scope_missing' }))
      .toBe(`${base}/assistant/connections?drive=error&reason=scope_missing`)
    expect(isMonthKey('2026-12')).toBe(true)
    expect(isMonthKey('2026-13')).toBe(false)
    expect(/^\d{4}-\d{2}$/.test(hongKongMonthKey())).toBe(true)
  })

  it('redirects legacy report and studio routes to canonical destinations', () => {
    expect(guidedLegacyRedirect(lang, clientId, 'reports', [], { kind: 'monthly', scanId: 'scan-a' }))
      .toBe(`/en/dashboard/reports?brand=${clientId}&type=monthly&scanId=scan-a`)
    expect(guidedLegacyRedirect(lang, clientId, 'reports', ['new'], { scanId: 'scan-a' }))
      .toBe(`/en/dashboard/reports/new?brand=${clientId}&scanId=scan-a`)
    expect(guidedLegacyRedirect(lang, clientId, 'reports', [reportId])).toBe(`/en/dashboard/reports/${reportId}`)
    expect(guidedLegacyRedirect(lang, clientId, 'month', [], { m: '2026-11' }))
      .toBe(`/en/dashboard/reports/monthly/${clientId}?m=2026-11`)
    expect(guidedLegacyRedirect(lang, clientId, 'month', ['report'], { m: '2026-11' }))
      .toBe(`/en/dashboard/reports/monthly/${clientId}?m=2026-11&view=report`)
    expect(guidedLegacyRedirect(lang, clientId, 'month', [], {})).toBe(`/en/dashboard/reports/monthly/${clientId}?m=${hongKongMonthKey()}`)
    expect(guidedLegacyRedirect(lang, clientId, 'enterprise', [], { report: reportId }))
      .toBe(`/en/dashboard/reports/executive/${clientId}?report=${reportId}`)
    expect(guidedLegacyRedirect(lang, clientId, 'enterprise')).toBe(`/en/dashboard/reports/executive/${clientId}`)
    expect(guidedLegacyRedirect(lang, clientId, 'studio', [], { thread: threadId })).toBe(`${base}/assistant?thread=${threadId}`)
    expect(guidedLegacyRedirect(lang, clientId, 'studio', ['threads'], { archived: '1' })).toBe(`${base}/assistant?panel=history&archived=1`)
    expect(guidedLegacyRedirect(lang, clientId, 'studio', ['weekly'], { week: '2026-12-07' })).toBe(`${base}/assistant?panel=weekly&week=2026-12-07`)
    expect(guidedLegacyRedirect(lang, clientId, 'studio', ['documents'])).toBe(`${base}/assistant?panel=documents`)
    expect(guidedLegacyRedirect(lang, clientId, 'studio', ['tools'])).toBe(`${base}/assistant?panel=tools`)
    expect(guidedLegacyRedirect(lang, clientId, 'studio', ['connections'], { drive: 'connected' })).toBe(`${base}/assistant/connections?drive=connected`)
    expect(guidedLegacyRedirect(lang, clientId, 'studio', ['improvements'])).toBe(`${base}/assistant/improvements`)
    expect(guidedLegacyRedirect(lang, clientId, 'studio', ['improvements'], { id: reportId, reviewUpdated: '1' }))
      .toBe(`${base}/assistant/improvements?id=${reportId}&reviewUpdated=1`)
  })
})

describe('assistant context', () => {
  it.each([
    [`${base}`, 'home'], [`${base}/monitor`, 'monitor'], [`${base}/actions`, 'actions'],
    [`${base}/actions/scan`, 'actions'], [`${base}/actions/scans/scan-a`, 'actions'],
    [`${base}/actions/${reportId}`, 'work'], [`/en/dashboard/reports?brand=${clientId}`, 'reports'],
    [`${base}/monitor/answers`, 'monitor'], [`${base}/assistant`, 'home'],
  ] as const)('maps %s to the %s surface', (path, surface) => {
    expect(assistantSurfaceForPath(path)).toBe(surface)
  })

  it('derives brand and record context without guessing another brand', () => {
    expect(assistantContextFromLocation(`${base}/actions/${reportId}`, new URLSearchParams())).toEqual({
      brandId: clientId, surface: 'work', workId: reportId,
    })
    expect(assistantContextFromLocation(`/en/dashboard/reports?brand=${other}`, new URLSearchParams(`brand=${other}`))).toEqual({
      brandId: other, surface: 'reports',
    })
    expect(assistantContextFromLocation('/en/dashboard/reports', new URLSearchParams())).toBeNull()
    expect(assistantContextFromLocation(`${base}/actions/scans/scan-a`, new URLSearchParams())).toEqual({
      brandId: clientId, surface: 'actions', scanId: 'scan-a',
    })
    expect(readAssistantPanel('history')).toBe('history')
    expect(readAssistantPanel('bogus')).toBeUndefined()
  })
})

describe('report draft contracts', () => {
  it('validates report type, brand, period and scan context', () => {
    expect(readReportType('monthly')).toBe('monthly')
    expect(readReportType('yearly')).toBeUndefined()
    expect(defaultSectionIds('scan')).toEqual(['summary', 'actions', 'methodology'])
    expect(validateReportDraftInput({ type: 'monthly', brandId: clientId, period: '2026-12' })).toMatchObject({
      ok: true, value: { type: 'monthly', brandId: clientId, period: '2026-12' },
    })
    expect(validateReportDraftInput({ type: 'monthly', brandId: clientId, period: 'bad' })).toEqual({ ok: false, error: 'period' })
    expect(validateReportDraftInput({ type: 'scan', brandId: 'nope' })).toEqual({ ok: false, error: 'brand' })
    expect(validateReportDraftInput({ type: 'scan', brandId: clientId, scanId: 'bad id' })).toEqual({ ok: false, error: 'scan' })
    const check = validateReportDraftInput({ type: 'scan', brandId: clientId, sectionIds: ['summary', 'unknown'] })
    expect(check.ok && check.value.sectionIds).toEqual(['summary'])
  })
})
