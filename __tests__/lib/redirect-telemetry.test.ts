import { describe, expect, it, vi } from 'vitest'
import {
  describeLegacyRedirect, guidedTargetRouteId, legacyRouteId, logLegacyRedirect,
} from '@/lib/operating-loop/redirect-telemetry'

const BRAND = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const WORK = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const REPORT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const SCAN = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

describe('sealed legacy route ids', () => {
  it('maps legacy file-route segments to closed ids', () => {
    expect(legacyRouteId('step')).toBe('step')
    expect(legacyRouteId('tasks')).toBe('tasks')
    expect(legacyRouteId('reports')).toBe('reports')
    expect(legacyRouteId('reports', ['new'])).toBe('reports-new')
    expect(legacyRouteId('reports', [REPORT])).toBe('reports-detail')
    expect(legacyRouteId('month')).toBe('month')
    expect(legacyRouteId('month', ['report'])).toBe('month-report')
    expect(legacyRouteId('work-items', [WORK, 'versions'])).toBe('work-items')
    expect(legacyRouteId('studio')).toBe('studio')
    expect(legacyRouteId('studio', ['threads'])).toBe('studio-threads')
    expect(legacyRouteId('studio', ['connections'])).toBe('studio-connections')
  })

  it('rejects unknown shapes and prototype keys', () => {
    expect(legacyRouteId('nope')).toBeNull()
    expect(legacyRouteId('work-items', [WORK])).toBeNull()
    expect(legacyRouteId('reports', ['new', 'extra'])).toBeNull()
    expect(legacyRouteId('month', ['other'])).toBeNull()
    expect(legacyRouteId('studio', ['__proto__'])).toBe('studio')
    expect(legacyRouteId('studio', ['constructor'])).toBe('studio')
    expect(legacyRouteId('studio', ['toString'])).toBe('studio')
  })
})

describe('guidedTargetRouteId', () => {
  it('classifies canonical guided targets', () => {
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}`)).toBe('home')
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}?view=roi`)).toBe('home')
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}/monitor?run=${WORK}`)).toBe('monitor')
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}/monitor/answers?run=${WORK}`)).toBe('monitor-answers')
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}/monitor/competitors`)).toBe('monitor-competitors')
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}/monitor/questions?starter=ready`)).toBe('monitor-questions')
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}/monitor/citations`)).toBe('monitor-citations')
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}/actions`)).toBe('actions')
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}/actions?view=opportunities`)).toBe('actions-opportunities')
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}/actions?view=results&layer=visibility`)).toBe('actions-results')
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}/actions/scan?scanId=${SCAN}`)).toBe('actions-scan')
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}/actions/scans/${SCAN}`)).toBe('actions-scan-result')
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}/actions/${WORK}?view=review`)).toBe('work-review')
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}/actions/${WORK}?view=draft`)).toBe('work-draft')
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}/actions/${WORK}`)).toBe('work')
    expect(guidedTargetRouteId(`/zh-HK/dashboard/reports`)).toBe('reports-library')
    expect(guidedTargetRouteId(`/en/dashboard/reports?view=this-month`)).toBe('reports-this-month')
    expect(guidedTargetRouteId(`/en/dashboard/reports/new?brand=${BRAND}`)).toBe('reports-new')
    expect(guidedTargetRouteId(`/en/dashboard/reports/${REPORT}`)).toBe('reports-detail')
    expect(guidedTargetRouteId(`/en/dashboard/reports/monthly/${BRAND}?m=2026-12`)).toBe('reports-monthly')
    expect(guidedTargetRouteId(`/en/dashboard/reports/combined/${BRAND}`)).toBe('reports-combined')
    expect(guidedTargetRouteId(`/en/dashboard/reports/executive/${BRAND}`)).toBe('reports-executive')
    expect(guidedTargetRouteId(`/en/dashboard/this-month`)).toBe('reports-this-month')
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}/assistant`)).toBe('assistant')
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}/assistant?panel=history`)).toBe('assistant-panel')
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}/assistant/connections?drive=connected`)).toBe('assistant-connections')
  })

  it('returns null for unknown, absolute or malformed targets', () => {
    expect(guidedTargetRouteId('https://evil.test/en/dashboard/reports')).toBeNull()
    expect(guidedTargetRouteId('/fr/dashboard/reports')).toBeNull()
    expect(guidedTargetRouteId('/en/pricing')).toBeNull()
    expect(guidedTargetRouteId(`/en/dashboard/not-a-uuid/actions`)).toBeNull()
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}/monitor/unknown`)).toBeNull()
    expect(guidedTargetRouteId(`/en/dashboard/reports/monthly/not-a-uuid`)).toBeNull()
    expect(guidedTargetRouteId(`/en/dashboard/${BRAND}/actions/not-a-uuid`)).toBeNull()
  })
})

describe('logLegacyRedirect', () => {
  it('logs only sealed route ids and locale, never the brand, path or query values', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    logLegacyRedirect({
      locale: 'zh-HK',
      legacySegment: 'work-items',
      rest: [WORK, 'versions'],
      target: `/zh-HK/dashboard/${BRAND}/actions/${WORK}?view=review&version=${SCAN}&secret=private-value`,
    })
    expect(info).toHaveBeenCalledOnce()
    expect(info).toHaveBeenCalledWith('[funnel]', JSON.stringify({
      name: 'guided_legacy_redirect', locale: 'zh-HK', legacyRoute: 'work-items', targetRoute: 'work-review',
    }))
    const line = String(info.mock.calls[0]![1])
    expect(line).not.toContain(BRAND)
    expect(line).not.toContain(WORK)
    expect(line).not.toContain('private-value')
    expect(line).not.toContain('version=')
    info.mockRestore()
  })

  it('normalises an unknown locale and drops unrecognised route shapes instead of logging raw input', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    logLegacyRedirect({ locale: 'fr', legacySegment: 'pulse', target: `/en/dashboard/${BRAND}/monitor` })
    expect(info).toHaveBeenCalledWith('[funnel]', JSON.stringify({
      name: 'guided_legacy_redirect', locale: 'en', legacyRoute: 'pulse', targetRoute: 'monitor',
    }))
    info.mockClear()
    logLegacyRedirect({ locale: 'en', legacySegment: 'private-segment', target: `/en/dashboard/${BRAND}/monitor` })
    logLegacyRedirect({ locale: 'en', legacySegment: 'tasks', target: `https://evil.test/${BRAND}` })
    logLegacyRedirect({ locale: 'en', legacySegment: 'tasks', target: `/en/dashboard/${BRAND}/unknown/${WORK}` })
    expect(info).not.toHaveBeenCalled()
    info.mockRestore()
  })

  it('describes known legacy-to-guided pairs', () => {
    expect(describeLegacyRedirect('step', [], `/en/dashboard/${BRAND}?view=roi`)).toEqual({ legacyRoute: 'step', targetRoute: 'home' })
    expect(describeLegacyRedirect('studio', ['connections'], `/en/dashboard/${BRAND}/assistant/connections`)).toEqual({ legacyRoute: 'studio-connections', targetRoute: 'assistant-connections' })
    expect(describeLegacyRedirect('studio', ['improvements'], `/en/dashboard/${BRAND}/assistant/improvements?id=${REPORT}`))
      .toEqual({ legacyRoute: 'studio-improvements', targetRoute: 'assistant-improvements' })
    expect(describeLegacyRedirect('tasks', [], `/en/dashboard/${BRAND}/monitor`)).toEqual({ legacyRoute: 'tasks', targetRoute: 'monitor' })
    expect(describeLegacyRedirect('tasks', [], 'not-a-url')).toBeNull()
  })
})
