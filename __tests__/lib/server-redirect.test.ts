import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

class RedirectSignal extends Error {
  constructor(readonly url: string) { super(url) }
}

vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw new RedirectSignal(url) },
}))

const dbMock = vi.hoisted(() => vi.fn(async (..._args: unknown[]): Promise<unknown[]> => []))
vi.mock('@/lib/db', () => ({ db: () => dbMock }))

import {
  legacyBrandRedirect, legacyCombinedRedirect, legacyPulseRedirect, legacyStepRedirect, legacyThisMonthRedirect,
} from '@/lib/operating-loop/server-redirect'
import type { RawSearchParams } from '@/lib/operating-loop/redirects'

const BRAND = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const WORK = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const VERSION = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const REPORT = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const THREAD = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const UPPER_BRAND = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA'

function capture(run: () => never): string {
  try {
    run()
  } catch (error) {
    if (error instanceof RedirectSignal) return error.url
    throw error
  }
  throw new Error('expected a redirect')
}

function brand(
  segment: string,
  rest: string[] = [],
  raw: RawSearchParams = {},
  lang = 'en',
  clientId = BRAND,
): string {
  return capture(() => legacyBrandRedirect(lang, clientId, segment, rest, raw))
}

let info: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.clearAllMocks()
  info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
})

afterEach(() => {
  info.mockRestore()
  vi.unstubAllEnvs()
})

describe('brand legacy redirect adapters', () => {
  it('redirects every module alias to its canonical destination without querying the database', () => {
    const base = `/en/dashboard/${BRAND}`
    expect(brand('observations')).toBe(`${base}/monitor/answers`)
    expect(brand('competitors')).toBe(`${base}/monitor/competitors`)
    expect(brand('prompts')).toBe(`${base}/monitor/questions`)
    expect(brand('citations')).toBe(`${base}/monitor/citations?page=1&pageSize=25`)
    expect(brand('opportunities')).toBe(`${base}/actions?view=opportunities`)
    expect(brand('tasks')).toBe(`${base}/actions`)
    expect(brand('visibility')).toBe(`${base}/actions?view=results&layer=visibility`)
    expect(brand('outcomes')).toBe(`${base}/actions?view=results&layer=outcomes`)
    expect(brand('work-items', [WORK, 'versions'])).toBe(`${base}/actions/${WORK}?view=review`)
    expect(brand('result', ['scan-a'])).toBe(`${base}/actions/scans/scan-a`)
    expect(dbMock).not.toHaveBeenCalled()
  })

  it('preserves only allow-listed filters and drops repeated or unknown values', () => {
    const base = `/en/dashboard/${BRAND}`
    expect(brand('observations', [], { week: '2026-12-07', result: 'success', evil: '1' }))
      .toBe(`${base}/monitor/answers?week=2026-12-07&result=success`)
    expect(brand('observations', [], { week: ['2026-12-07', '2026-12-14'], result: 'success' }))
      .toBe(`${base}/monitor/answers?result=success`)
    expect(brand('prompts', [], { starter: 'ready' })).toBe(`${base}/monitor/questions?starter=ready`)
    expect(brand('prompts', [], { starter: 'bogus' })).toBe(`${base}/monitor/questions`)
    expect(brand('citations', [], { kind: 'owned', page: '2', evil: '1' }))
      .toBe(`${base}/monitor/citations?page=2&pageSize=25&kind=owned`)
    expect(brand('citations', [], { kind: 'owned', page: ['1', '2'] })).toBe(`${base}/monitor/citations?page=1&pageSize=25&kind=owned`)
    expect(brand('opportunities', [], { draft: UPPER_BRAND })).toBe(`${base}/actions/${UPPER_BRAND.toLowerCase()}?view=draft`)
    expect(brand('opportunities', [], { draft: 'not-a-uuid' })).toBe(`${base}/actions?view=opportunities`)
    expect(brand('work-items', [WORK, 'versions'], { version: VERSION.toUpperCase() }))
      .toBe(`${base}/actions/${WORK}?view=review&version=${VERSION}`)
    expect(brand('work-items', [WORK, 'versions'], { version: 'bad' }))
      .toBe(`${base}/actions/${WORK}?view=review`)
  })

  it('fails closed for malformed route ids and encodings without leaking them', () => {
    const base = `/en/dashboard/${BRAND}`
    expect(brand('result', ['%E0%A4%A'])).toBe(`${base}/actions?view=results`)
    expect(brand('result', ['not a scan'])).toBe(`${base}/actions?view=results`)
    expect(brand('work-items', ['%E0%A4%A', 'versions'])).toBe(`${base}/actions`)
    expect(brand('work-items', ['not-a-uuid', 'versions'])).toBe(`${base}/actions`)
    expect(brand('work-items', [WORK])).toBe(`${base}/actions`)
    expect(brand('reports', ['not-a-report'])).toBe(`/en/dashboard/reports?brand=${BRAND}`)
  })

  it('normalises uppercase brand ids and redirects malformed ids to the account home', () => {
    expect(brand('tasks', [], {}, 'en', UPPER_BRAND)).toBe(`/en/dashboard/${BRAND}/actions`)
    expect(brand('tasks', [], {}, 'en', 'not-a-uuid')).toBe('/en/dashboard')
    info.mockClear()
    expect(brand('tasks', [], {}, 'zh-HK', 'not-a-uuid')).toBe('/zh-HK/dashboard')
    expect(info).not.toHaveBeenCalled()
  })

  it('redirects every report, month, enterprise and combined legacy shape', () => {
    expect(brand('reports', [], { kind: 'monthly', scanId: 'scan-a' }))
      .toBe(`/en/dashboard/reports?brand=${BRAND}&type=monthly&scanId=scan-a`)
    expect(brand('reports', [], { kind: 'bogus', scanId: 'bad id' })).toBe(`/en/dashboard/reports?brand=${BRAND}`)
    expect(brand('reports', ['new'], { scanId: 'scan-a' }))
      .toBe(`/en/dashboard/reports/new?brand=${BRAND}&scanId=scan-a`)
    expect(brand('reports', [REPORT.toUpperCase()])).toBe(`/en/dashboard/reports/${REPORT}`)
    expect(brand('month', [], { m: '2026-11' })).toBe(`/en/dashboard/reports/monthly/${BRAND}?m=2026-11`)
    expect(brand('month', [], { m: '2026-13' })).toMatch(new RegExp(`^/en/dashboard/reports/monthly/${BRAND}\\?m=\\d{4}-\\d{2}$`))
    expect(brand('month', ['report'], { m: '2026-11' }))
      .toBe(`/en/dashboard/reports/monthly/${BRAND}?m=2026-11&view=report`)
    expect(brand('enterprise', [], { report: REPORT })).toBe(`/en/dashboard/reports/executive/${BRAND}?report=${REPORT}`)
    expect(brand('enterprise', [], { report: 'bad' })).toBe(`/en/dashboard/reports/executive/${BRAND}`)
  })

  it('redirects Studio aliases into Assistant with validated context', () => {
    const base = `/en/dashboard/${BRAND}/assistant`
    expect(brand('studio', [], { thread: THREAD })).toBe(`${base}?thread=${THREAD}`)
    expect(brand('studio', ['overview'], { thread: THREAD })).toBe(`${base}?thread=${THREAD}`)
    expect(brand('studio', [], { panel: 'history', archived: '1', archivedX: '1' })).toBe(`${base}?panel=history&archived=1`)
    expect(brand('studio', ['threads'], { archived: '1', thread: THREAD })).toBe(`${base}?panel=history&thread=${THREAD}&archived=1`)
    expect(brand('studio', ['weekly'], { week: '2026-12-07' })).toBe(`${base}?panel=weekly&week=2026-12-07`)
    expect(brand('studio', ['weekly'], { week: '2026-02-29' })).toBe(`${base}?panel=weekly`)
    expect(brand('studio', [], { panel: 'documents' })).toBe(`${base}?panel=documents`)
    expect(brand('studio', ['tools'])).toBe(`${base}?panel=tools`)
    expect(brand('studio', [], { ask: 'Why did we drop?', task: 'pulse' })).toBe(`${base}?ask=Why+did+we+drop%3F&task=pulse`)
    expect(brand('studio', [], { ask: 'drop me', task: 'bogus' })).toBe(`${base}?ask=drop+me`)
    expect(brand('studio', ['connections'], { drive: 'error', reason: 'scope_missing' }))
      .toBe(`${base}/connections?drive=error&reason=scope_missing`)
    expect(brand('studio', ['connections'], { drive: 'error', reason: 'other' })).toBe(`${base}/connections?drive=error`)
    expect(brand('studio', ['connections'], { drive: 'bogus' })).toBe(`${base}/connections`)
    expect(brand('studio', ['improvements'], { id: WORK })).toBe(`${base}/improvements?id=${WORK}`)
    expect(brand('studio', ['improvements'], { observation: THREAD })).toBe(`${base}/improvements?observation=${THREAD}`)
    expect(brand('studio', ['improvements'], { id: 'bad', from: 'a'.repeat(64) }))
      .toBe(`${base}/improvements?from=${'a'.repeat(64)}`)
    expect(brand('studio', ['improvements'], { reviewUpdated: '1' })).toBe(`${base}/improvements`)
  })

  it('logs only sealed route ids and locale, never the brand, path or query values', () => {
    brand('observations', [], { question: 'private customer question' }, 'zh-HK')
    expect(info).toHaveBeenCalledOnce()
    expect(info).toHaveBeenCalledWith('[funnel]', JSON.stringify({
      name: 'guided_legacy_redirect', locale: 'zh-HK', legacyRoute: 'observations', targetRoute: 'monitor-answers',
    }))
    const logged = String(info.mock.calls[0]![1])
    expect(logged).not.toContain(BRAND)
    expect(logged).not.toContain('private customer question')
    expect(logged).not.toContain('/dashboard/')
  })

  it('drops telemetry for an unknown legacy segment but still fails closed to the account home', () => {
    expect(brand('unknown-segment')).toBe('/en/dashboard')
    expect(info).not.toHaveBeenCalled()
  })
})

describe('step redirect adapter', () => {
  it('normalises every legacy step alias without loops', () => {
    const base = `/en/dashboard/${BRAND}`
    const step = (raw: RawSearchParams, lang = 'en') => capture(() => legacyStepRedirect(lang, BRAND, raw))
    expect(step({ step: 'home' })).toBe(base)
    expect(step({ step: 'overview' })).toBe(base)
    expect(step({ step: 'overview', scanId: 'scan-a' })).toBe(`${base}?scanId=scan-a`)
    expect(step({ step: '' })).toBe(base)
    expect(step({ step: 'roi' })).toBe(`${base}?view=roi`)
    expect(step({ step: 'monitor', run: VERSION.toUpperCase() })).toBe(`${base}/monitor?run=${VERSION}`)
    expect(step({ step: 'monitor', run: 'stale' })).toBe(`${base}/monitor`)
    expect(step({ step: 'scan', scanId: 'scan-a' })).toBe(`${base}/actions/scan?scanId=scan-a`)
    expect(step({ step: 'scan', scanId: 'scan-a', url: 'https://brand.example/landing?x=1' }))
      .toBe(`${base}/actions/scan?scanId=scan-a&url=${encodeURIComponent('https://brand.example/landing?x=1')}`)
    expect(step({ step: 'scan', url: 'javascript:alert(1)' })).toBe(`${base}/actions/scan`)
    expect(step({ step: 'results', scanId: 'scan-a' })).toBe(`${base}/actions/scans/scan-a`)
    expect(step({ step: 'results' })).toBe(`${base}/actions?view=opportunities`)
    expect(step({ step: 'improve', scanId: VERSION })).toBe(`${base}/actions?view=opportunities&scanId=${VERSION}`)
    expect(step({ step: ['scan', 'monitor'] })).toBe(base)
    expect(step({ step: '__proto__' })).toBe(base)
    expect(step({ step: 'monitor' }, 'zh-HK')).toBe(`/zh-HK/dashboard/${BRAND}/monitor`)
  })

  it('falls back to the account home for an invalid brand id and never logs it', () => {
    expect(capture(() => legacyStepRedirect('en', 'not-a-uuid', { step: 'monitor' }))).toBe('/en/dashboard')
    expect(info).not.toHaveBeenCalled()
  })

  it('logs the sealed step route and target', () => {
    capture(() => legacyStepRedirect('en', BRAND, { step: 'monitor', run: VERSION }))
    expect(info).toHaveBeenCalledWith('[funnel]', JSON.stringify({
      name: 'guided_legacy_redirect', locale: 'en', legacyRoute: 'step', targetRoute: 'monitor',
    }))
  })
})

describe('account and cross-brand legacy adapters', () => {
  it('redirects this-month to the Reports library view and logs a sealed route', () => {
    expect(capture(() => legacyThisMonthRedirect('zh-HK'))).toBe('/zh-HK/dashboard/reports?view=this-month')
    expect(info).toHaveBeenCalledWith('[funnel]', JSON.stringify({
      name: 'guided_legacy_redirect', locale: 'zh-HK', legacyRoute: 'this-month', targetRoute: 'reports-this-month',
    }))
  })

  it('redirects combined and pulse aliases with locale support', () => {
    expect(capture(() => legacyCombinedRedirect('en', BRAND))).toBe(`/en/dashboard/reports/combined/${BRAND}`)
    expect(info).toHaveBeenCalledWith('[funnel]', JSON.stringify({
      name: 'guided_legacy_redirect', locale: 'en', legacyRoute: 'combined', targetRoute: 'reports-combined',
    }))
    expect(capture(() => legacyPulseRedirect('zh-HK', BRAND))).toBe(`/zh-HK/dashboard/${BRAND}/monitor`)
    expect(info).toHaveBeenCalledWith('[funnel]', JSON.stringify({
      name: 'guided_legacy_redirect', locale: 'zh-HK', legacyRoute: 'pulse', targetRoute: 'monitor',
    }))
  })

  it('fails closed to the account home for malformed ids without logging', () => {
    expect(capture(() => legacyCombinedRedirect('en', 'bad'))).toBe('/en/dashboard')
    expect(capture(() => legacyPulseRedirect('zh-HK', 'bad'))).toBe('/zh-HK/dashboard')
    expect(info).not.toHaveBeenCalled()
  })
})
