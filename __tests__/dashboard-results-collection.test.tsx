import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement } from 'react'
import { createTranslator } from 'next-intl'
import { buildScanEvidence } from '@/lib/scan-evidence'
import { ResultsStep } from '@/components/dashboard/ResultsStep'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

vi.mock('server-only', () => ({}))
const h = vi.hoisted(() => ({ lang: 'en' as 'en' | 'zh-HK', sql: vi.fn() }))
vi.mock('@/lib/auth', () => ({ requireAuth: async () => ({ account_id: 'account-a', accounts: { plan: 'free' } }) }))
vi.mock('@/lib/db', () => ({ db: () => h.sql }))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND') } }))
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: 'dashboard' | 'portfolio' | 'reports') =>
    createTranslator({ locale: h.lang, messages: h.lang === 'en' ? en : zh, namespace }),
}))
import Page from '@/app/[lang]/dashboard/[clientId]/actions/scans/[scanId]/page'

const CLIENT = 'client-a'
const SCAN = 'selected_scan'

function elements(node: unknown): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Record<string, unknown>>(node)) return []
  return [node, ...elements(node.props.children)]
}
function text(node: unknown): string {
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(text).join(' ')
  return isValidElement<{ children?: unknown }>(node) ? text(node.props.children) : ''
}
function evidence(collection: 'complete' | 'failed' | 'blocked', httpStatus: number) {
  return buildScanEvidence({
    requestedUrl: 'https://example.com', evaluatedUrl: 'https://example.com', industry: null, region: null, sitemapSource: 'unknown', checks: {},
    observations: [{ check: 'page', collection, httpStatus, target: { origin: 'https://example.com' } }],
  })
}
async function render(score: unknown, collectionEvidence: unknown) {
  h.sql.mockImplementation(async (strings: TemplateStringsArray) => {
    const query = strings.join('?')
    if (query.includes('from scans')) {
      return [{ id: SCAN, account_id: 'account-a', url: 'https://example.com', domain: 'example.com', score, grade: 'F', created_at: '2026-10-01T08:00:00.000Z', results: { evidence: collectionEvidence } }]
    }
    return []
  })
  return Page({ params: Promise.resolve({ lang: h.lang, clientId: CLIENT, scanId: SCAN }) })
}
beforeEach(() => { vi.clearAllMocks() })

describe.each(['en', 'zh-HK'] as const)('canonical scan result collection status in %s', lang => {
  beforeEach(() => { h.lang = lang })

  it.each([
    ['failed', 401, 74],
    ['failed', 403, '14.17'],
    ['blocked', 429, 0],
    ['failed', 503, 52],
  ] as const)('withholds the stored score for %s HTTP %s and offers the same scan for retry', async (collection, httpStatus, score) => {
    const page = await render(score, evidence(collection, httpStatus))
    const rendered = elements(page)
    expect(rendered.some(element => element.type === ResultsStep)).toBe(false)
    expect(rendered.some(element => element.props.origin)).toBe(false)
    expect(text(page)).toContain((lang === 'en' ? en : zh).portfolio.scanIncomplete)
    expect(rendered.find(element => element.props.href === `/${lang}/dashboard/${CLIENT}/actions/scan?scanId=${SCAN}`)).toBeDefined()
    expect(rendered.some(element => typeof element.props.href === 'string' && element.props.href.includes('/reports/new'))).toBe(false)
  })

  it.each([undefined, { schemaVersion: 'unsupported' }])('explains unavailable collection evidence instead of showing a score: %j', async collectionEvidence => {
    const page = await render('14.17', collectionEvidence)
    expect(elements(page).some(element => element.type === ResultsStep)).toBe(false)
    expect(elements(page).some(element => element.props.origin)).toBe(false)
    expect(text(page)).toContain((lang === 'en' ? en : zh).portfolio.scanUnknown)
    expect(elements(page).some(element => element.props.href === `/${lang}/dashboard/${CLIENT}/actions/scan?scanId=${SCAN}`)).toBe(true)
  })

  it.each([null, 'NaN', 'Infinity'])('keeps an owned scan with an unusable score out of the measured summary: %s', async score => {
    const page = await render(score, evidence('complete', 200))
    expect(elements(page).some(element => element.type === ResultsStep)).toBe(false)
    expect(text(page)).toContain((lang === 'en' ? en : zh).portfolio.scanUnknown)
  })

  it.each([['14.17', 14.17], ['0', 0], [42, 42]] as const)('preserves a verified stored score of %s', async (stored, expected) => {
    const page = await render(stored, evidence('complete', 200))
    const results = elements(page).find(element => element.type === ResultsStep)
    expect(results?.props.scan).toMatchObject({ id: SCAN, score: expected })
  })
})
