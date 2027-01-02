import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement } from 'react'
import { createTranslator } from 'next-intl'
import type { Scan } from '@/lib/types'
import { buildScanEvidence, compareScanEvidence, readScanEvidence } from '@/lib/scan-evidence'
import { ResultsStep } from '@/components/dashboard/ResultsStep'
import { PageReviewPlanner } from '@/components/operating/PageReviewPlanner'
import { SiteSamplePreview } from '@/components/operating/SiteSamplePreview'
import { LoadError } from '@/components/dashboard/states/LoadError'
import { resolvePillarScores } from '@/lib/pillar-scores'
import { topicalAuthorityState } from '@/lib/topical-authority-evidence'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import historical from './fixtures/scan-c19-20261010.json'
import { renderWithIntl } from './helpers/intl'

const h = vi.hoisted(() => ({
  auth: vi.fn(),
  notFound: vi.fn(() => { throw new Error('NOT_FOUND') }),
  sql: vi.fn(),
  lang: 'en' as 'en' | 'zh-HK',
}))
vi.mock('@/lib/auth', () => ({ requireAuth: h.auth }))
vi.mock('@/lib/db', () => ({ db: () => h.sql }))
vi.mock('next/navigation', () => ({ notFound: h.notFound }))
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: 'dashboard' | 'portfolio' | 'reports') =>
    createTranslator({ locale: h.lang, messages: h.lang === 'en' ? en : zh, namespace }),
}))
import ActionsScanResultPage from '@/app/[lang]/dashboard/[clientId]/actions/scans/[scanId]/page'

function scan(overrides: Partial<Scan> = {}): Scan {
  const evidence = buildScanEvidence({
    requestedUrl: 'https://example.com', evaluatedUrl: 'https://example.com', industry: 'technology', region: 'HK', sitemapSource: null,
    checks: { c1_robots: { assessment: 'fail', collection: 'complete' } },
    observations: [{ collection: 'complete', target: { origin: 'https://example.com' }, httpStatus: 200, check: 'page' }],
    collectedAt: '2026-07-16T00:00:00.000Z',
  })
  return {
    id: 'scan-1', account_id: 'account-1', url: 'https://example.com', domain: 'example.com',
    score: 62, grade: 'C', industry: 'technology', region: 'HK', created_at: '2026-07-16T00:00:00.000Z',
    results: { c1_robots: { status: 'pass', message: 'robots_ai_allowed' }, evidence },
    ...overrides,
  } as Scan
}
function renderPage(overrides: { lang?: 'en' | 'zh-HK'; clientId?: string; scanId?: string } = {}) {
  h.lang = overrides.lang ?? 'en'
  return ActionsScanResultPage({
    params: Promise.resolve({
      lang: h.lang, clientId: overrides.clientId ?? 'client-1', scanId: overrides.scanId ?? 'scan-1',
    }),
  })
}
function renderedElements(value: unknown): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(value)) return value.flatMap(renderedElements)
  if (!isValidElement<Record<string, unknown>>(value)) return []
  return [value, ...renderedElements(value.props.children)]
}

beforeEach(() => {
  vi.clearAllMocks()
  h.lang = 'en'
  h.auth.mockResolvedValue({ account_id: 'account-1' })
})

describe('canonical scan result page brand scoping', () => {
  it('scopes the scan lookup to id, account_id, AND client_id', async () => {
    h.sql.mockResolvedValue([scan()])
    await renderPage({ clientId: 'client-1', scanId: 'scan-1' })
    expect(h.sql).toHaveBeenCalledTimes(1)
    const [strings, ...params] = h.sql.mock.calls[0]!
    const query = (strings as unknown as string[]).join('?')
    expect(query).toMatch(/from scans/i)
    expect(query).toMatch(/account_id = \?/i)
    expect(query).toMatch(/client_id = \?/i)
    expect(params).toEqual(['scan-1', 'account-1', 'client-1'])
  })

  it('renders not-found for a foreign or anonymous scan id', async () => {
    h.sql.mockResolvedValue([])
    await expect(renderPage({ clientId: 'brand-b', scanId: 'scan-from-brand-a' })).rejects.toThrow('NOT_FOUND')
    await expect(renderPage({ clientId: 'client-1', scanId: 'anon-scan' })).rejects.toThrow('NOT_FOUND')
  })

  it('renders the scan with canonical navigation when it belongs to the requested brand', async () => {
    h.sql.mockResolvedValue([scan({ domain: 'brand-a.example' })])
    const elements = renderedElements(await renderPage({ clientId: 'client-1', scanId: 'scan-1' }))
    expect(h.notFound).not.toHaveBeenCalled()
    expect(elements.find(element => element.type === ResultsStep)?.props.scan).toMatchObject({ domain: 'brand-a.example' })
    expect(elements.some(element => element.type === SiteSamplePreview)).toBe(false)
    const planner = elements.find(element => element.props.origin === 'https://example.com')
    expect(planner?.props).toEqual({ origin: 'https://example.com', clientId: 'client-1' })
    expect(planner?.key).toBeTruthy()
    expect(elements.some(element => element.props.href === '/en/dashboard/client-1/actions')).toBe(true)
  })

  it.each(['observed', 'inferred'] as const)('renders %s C19 alongside PageReviewPlanner for the signed-in owner', async state => {
    const saved = scan()
    const observed = state === 'observed'
    saved.results.c19_topical_authority = {
      status: 'pass', message: 'topical_authority_pass',
      diagnostic: observed ? { collection: 'complete' } : { collection: 'partial', reason: 'inferred-only' },
    }
    h.sql.mockResolvedValue([saved])

    const page = await renderPage()
    expect(h.auth).toHaveBeenCalledWith('en')
    expect(renderedElements(page).find(element => element.type === PageReviewPlanner)?.props)
      .toEqual({ origin: 'https://example.com', clientId: 'client-1' })
    const html = renderWithIntl(page)
    expect(html).toContain('data-testid="page-review"')
    expect(html).toContain(observed ? '2/20' : '1/20')
    expect(html).toContain(observed ? '1/4' : '0/4')
    expect(html).toContain(observed ? 'Strong topical clusters' : 'Inferred estimate')
  })

  it.each(['inferred', 'legacy'] as const)('renders an outgoing 2026-10-10.v1 scan as %s with its original score and pillar snapshot', async state => {
    const stored = structuredClone(historical.scan)
    if (state === 'legacy') Reflect.deleteProperty(stored.results.c19_topical_authority, 'diagnostic')
    const before = JSON.stringify(stored)
    const evidence = readScanEvidence(stored.results.evidence)
    expect(evidence?.scannerVersion).toBe('2026-10-10.v1')
    expect(JSON.stringify(evidence)).toBe(JSON.stringify(historical.scan.results.evidence))
    const current = buildScanEvidence({
      requestedUrl: stored.url, evaluatedUrl: stored.url, industry: stored.industry, region: stored.region,
      sitemapSource: 'fetched', checks: stored.results.evidence.checks, observations: stored.results.evidence.observations,
    })
    expect(current.scannerVersion).toBe('2027-01-03.v1')
    expect({
      ...current.comparison, scannerVersion: evidence?.scannerVersion, checkVersions: evidence?.comparison.checkVersions,
    }).toEqual(evidence?.comparison)
    expect(compareScanEvidence(evidence, current))
      .toEqual({ comparable: false, reason: 'different-methods-or-scope' })
    expect(resolvePillarScores(stored.results)).toBe(stored.results.pillarScores)
    expect(topicalAuthorityState(stored.results.c19_topical_authority)).toBe(state)

    h.sql.mockResolvedValue([stored])
    const html = renderWithIntl(await renderPage())
    expect(html).toContain('>96.5<')
    expect(html).toContain('19/20')
    expect(html).toContain('3/4')
    expect(html).toContain(state === 'inferred' ? 'Inferred estimate' : 'Legacy / unverifiable')
    expect(JSON.stringify(stored)).toBe(before)
  })

  it('remounts private inputs on a new authorized render, even at the same brand and URL', async () => {
    h.sql.mockResolvedValue([scan()])
    const key = async () => renderedElements(await renderPage()).find(element => element.props.origin)?.key
    const first = await key()
    expect(first).toBeTruthy()
    expect(await key()).not.toBe(first)
    h.auth.mockResolvedValueOnce({ id: 'another-member', account_id: 'account-1' })
    expect(await key()).not.toBe(first)
  })

  it.each(['https://other.example', 'https://example.com/secret', 'https://@example.com', '', undefined])(
    'never derives a page target from the display domain or a conflicting saved origin: %s', async url => {
      h.sql.mockResolvedValue([scan({ url, domain: 'example.com' })])
      const elements = renderedElements(await renderPage())
      expect(elements.some(element => element.type === ResultsStep)).toBe(true)
      expect(elements.some(element => element.props.origin)).toBe(false)
    },
  )

  it.each(['en', 'zh-HK'] as const)('does not switch sites after a cross-origin redirect and suggests scanning the final origin (%s)', async lang => {
    const saved = scan()
    saved.results.evidence = buildScanEvidence({
      requestedUrl: saved.url, evaluatedUrl: saved.url, industry: null, region: null, sitemapSource: null,
      checks: {}, observations: [{ check: 'page', collection: 'complete', httpStatus: 200, target: { origin: 'https://redirect.example' } }],
    })
    h.sql.mockResolvedValue([saved])
    const elements = renderedElements(await renderPage({ lang }))
    expect(elements.some(element => element.type === ResultsStep)).toBe(true)
    expect(elements.some(element => element.props.origin)).toBe(false)
    const messages = lang === 'en' ? en : zh
    const notice = messages.dashboard.page_review_redirected.replace('{origin}', 'https://redirect.example')
    expect(elements.some(element => element.props.children === notice)).toBe(true)
    expect(notice).toContain(lang === 'en' ? 'Run a new scan' : '重新掃描')
    expect(notice).toContain('https://redirect.example')
  })

  it.each(['en', 'zh-HK'] as const)('keeps the generic unavailable message when no final address can be suggested (%s)', async lang => {
    h.sql.mockResolvedValue([scan({ url: 'https://example.com/path', domain: 'example.com' })])
    const elements = renderedElements(await renderPage({ lang }))
    const messages = lang === 'en' ? en : zh
    expect(elements.some(element => element.props.origin)).toBe(false)
    expect(elements.some(element => element.props.children === messages.dashboard.page_review_no_origin)).toBe(true)
  })

  it('does not start a scan or question lookup if authentication fails', async () => {
    h.auth.mockRejectedValueOnce(new Error('Login required'))
    await expect(renderPage()).rejects.toThrow('Login required')
    expect(h.sql).not.toHaveBeenCalled()
  })

  it('renders a localized load error state rather than not-found when the database fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    h.sql.mockRejectedValue(new Error('connection terminated unexpectedly'))
    const elements = renderedElements(await renderPage())
    expect(h.notFound).not.toHaveBeenCalled()
    expect(elements.some(element => element.type === LoadError)).toBe(true)
    expect(elements.find(element => element.type === LoadError)?.props).toMatchObject({
      title: en.dashboard.workspace_load_error_title,
      body: en.dashboard.workspace_load_error_body,
      retryHref: '/en/dashboard/client-1/actions/scans/scan-1',
      backHref: '/en/dashboard/client-1/actions',
    })
    consoleError.mockRestore()
  })

  it('redacts connection strings from the logged error', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    h.sql.mockRejectedValue(new Error('failed: postgresql://user:secretpass@host/db'))
    await renderPage()
    const logged = consoleError.mock.calls.map(call => call.join(' ')).join(' ')
    expect(logged).not.toContain('secretpass')
    expect(logged).toContain('[actions-scan-result]')
    consoleError.mockRestore()
  })
})
