import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { renderWithIntl } from './helpers/intl'
import type { PublicResultSummary } from '@/lib/result-access'
import type { ResultContinuation } from '@/components/result/ClaimScanOnReturn'
import type { Scan } from '@/lib/types'
import { buildScanEvidence, CHECK_VERSIONS } from '@/lib/scan-evidence'
import type { OwnedResultEvidence } from '@/lib/result-evidence'

const { getProfileMock, notFoundMock, sqlMock } = vi.hoisted(() => ({
  getProfileMock: vi.fn(),
  notFoundMock: vi.fn(() => { throw new Error('NOT_FOUND') }),
  sqlMock: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ getProfile: getProfileMock }))
vi.mock('@/lib/db', () => ({ db: () => sqlMock }))
vi.mock('next/navigation', () => ({ notFound: notFoundMock }))
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl')
  const en = (await import('@/messages/en.json')).default
  const zh = (await import('@/messages/zh-HK.json')).default
  return { getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) =>
    createTranslator({ locale, messages: locale === 'zh-HK' ? zh : en, namespace: namespace as never }) }
})
vi.mock('@/components/result/ResultClient', () => ({ ResultClient: () => null }))

import ResultPage, {generateMetadata} from '@/app/[lang]/result/[id]/page'

const RAW_EVIDENCE = 'SENTINEL_RAW_PRIVATE_EVIDENCE'
const PRIVATE_REMEDIATION = 'SENTINEL_PRIVATE_REMEDIATION'

function scan(id: string, accountId: string | null): Scan {
  return {
    id,
    account_id: accountId,
    url: 'https://example.com',
    domain: 'example.com',
    score: 62,
    grade: 'C',
    industry: 'technology',
    region: 'HK',
    created_at: '2026-07-16T00:00:00.000Z',
    results: {
      c1_robots: { status: 'pass', message: 'robots_ai_allowed', details: RAW_EVIDENCE },
      c2_llms_txt: { status: 'warn', message: 'llms_txt_missing', details: PRIVATE_REMEDIATION },
      c3_bot_access: { status: 'pass', message: 'bots_allowed' },
      c4_structured_data: { status: 'pass', message: 'structured_data_present' },
      c5_extractability: { status: 'pass', message: 'extractable' },
    },
  }
}

type ResultClientProps = {
  lang: string
  summary: PublicResultSummary
  fullScan?: Scan
  ownedEvidence?: OwnedResultEvidence | null
  continuation?: ResultContinuation
  workspaceHref?: string
}

async function renderPage(id: string): Promise<ResultClientProps> {
  const element = await ResultPage({ params: Promise.resolve({ lang: 'en', id }) })
  return (element as ReactElement<ResultClientProps>).props
}

function expectSanitized(props: ResultClientProps) {
  const serialized = JSON.stringify(props)
  expect(props.fullScan).toBeUndefined()
  expect(props.ownedEvidence).toBeUndefined()
  expect(props.summary).not.toHaveProperty('results')
  expect(serialized).not.toContain('"results"')
  expect(serialized).not.toContain(RAW_EVIDENCE)
  expect(serialized).not.toContain(PRIVATE_REMEDIATION)
}

describe('public result route access boundary', () => {
  it('withholds failed collection grades from social/search metadata',async()=>{
    const row=scan('failed-page',null)
    Object.assign(row.results,{evidence:buildScanEvidence({requestedUrl:row.url,evaluatedUrl:row.url,industry:null,region:null,sitemapSource:'unknown',checks:{},
      observations:[{check:'page',collection:'failed',httpStatus:503,target:{origin:row.url}}]})})
    sqlMock.mockResolvedValue([row])
    const metadata=await generateMetadata({params:Promise.resolve({id:row.id,lang:'en'})})
    expect(metadata.title).toContain('could not be completed')
    expect(JSON.stringify(metadata)).not.toContain('/100')
  })
  beforeEach(() => {
    vi.clearAllMocks()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('returns not-found before looking up the viewer profile', async () => {
    sqlMock.mockResolvedValue([])

    await expect(renderPage('missing-scan')).rejects.toThrow('NOT_FOUND')

    expect(getProfileMock).not.toHaveBeenCalled()
  })

  it('keeps the public teaser available when Neon profile lookup has an expected config failure', async () => {
    sqlMock.mockResolvedValue([scan('auth-failure', 'account-1')])
    getProfileMock.mockRejectedValue(
      new TypeError("Cannot read properties of undefined (reading 'endsWith')"),
    )

    expectSanitized(await renderPage('auth-failure'))
  })

  it('logs unexpected profile errors and still fails closed to the public teaser', async () => {
    const error = new Error('unexpected profile database failure')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    sqlMock.mockResolvedValue([scan('unexpected-auth-failure', 'account-1')])
    getProfileMock.mockRejectedValue(error)

    expectSanitized(await renderPage('unexpected-auth-failure'))
    expect(consoleError).toHaveBeenCalledWith(
      '[result] Unexpected profile lookup failure',
      error,
    )
    consoleError.mockRestore()
  })

  it('does not serialize private scan results for an anonymous viewer', async () => {
    sqlMock.mockResolvedValue([scan('anonymous', 'account-1')])
    getProfileMock.mockResolvedValue(null)

    expectSanitized(await renderPage('anonymous'))
  })

  it('does not serialize private scan results for an authenticated non-owner', async () => {
    sqlMock.mockResolvedValue([scan('non-owner', 'account-1')])
    getProfileMock.mockResolvedValue({ account_id: 'account-2' })

    expectSanitized(await renderPage('non-owner'))
  })

  it.each([null, 'account-2'])('withholds the new evidence projection from viewer %s', async viewer => {
    const row = scan('evidence-private', 'account-1')
    Object.assign(row.results, { evidence: buildScanEvidence({
      requestedUrl: 'https://example.com/private?token=SECRET', evaluatedUrl: 'https://example.com',
      industry: 'technology', region: 'HK', sitemapSource: 'unknown', checks: {},
    }) })
    sqlMock.mockResolvedValue([row])
    getProfileMock.mockResolvedValue(viewer ? { account_id: viewer } : null)
    expectSanitized(await renderPage('evidence-private'))
  })

  it('projects validated evidence for the exact owner, retaining raw storage while withholding an unproven score', async () => {
    const row = scan('evidence-owner', 'account-1')
    Object.assign(row.results, { evidence: buildScanEvidence({
      requestedUrl: 'https://example.com/private?token=SECRET', evaluatedUrl: 'https://example.com',
      industry: 'technology', region: 'HK', sitemapSource: 'unknown', checks: {},
    }) })
    sqlMock.mockResolvedValue([row])
    getProfileMock.mockResolvedValue({ account_id: 'account-1' })
    const props = await renderPage('evidence-owner')
    expect(props.ownedEvidence?.checks).toHaveLength(20)
    expect(JSON.stringify(props.ownedEvidence)).not.toMatch(/SECRET|example\.com|comparisonSignature/)
    expect(props.fullScan?.score).toBe(62)
    expect(props.summary.score).toBeNull()
    expect(props.summary.grade).toBeNull()
  })
  it('serializes the full scan only for the exact owning account', async () => {
    sqlMock.mockResolvedValue([scan('owner', 'account-1')])
    getProfileMock.mockResolvedValue({ account_id: 'account-1' })

    const props = await renderPage('owner')
    const serialized = JSON.stringify(props)
    expect(props.fullScan?.account_id).toBe('account-1')
    expect(serialized).toContain('"results"')
    expect(serialized).toContain(RAW_EVIDENCE)
    expect(serialized).toContain(PRIVATE_REMEDIATION)
  })

  function withPageEvidence(row: Scan, industry: string | null = null) {
    // Complete collection on every check: the only kind of earlier scan a score can be compared with.
    const checks = Object.fromEntries(Object.keys(CHECK_VERSIONS).map(key => [key, { assessment: 'pass', collection: 'complete' }]))
    Object.assign(row.results, { evidence: buildScanEvidence({ requestedUrl: 'https://example.com', evaluatedUrl: 'https://example.com', industry, region: null, sitemapSource: 'fetched', checks,
      observations: [{ check: 'page', collection: 'complete', httpStatus: 200, target: { origin: 'https://example.com' } }] }) })
    return row
  }

  it('looks up the previous score only for the owner, filtered by the viewer account', async () => {
    const current = withPageEvidence(scan('owner-rescan', 'account-1'))
    const earlier = withPageEvidence(scan('owner-earlier', 'account-1'))
    sqlMock.mockResolvedValueOnce([current]).mockResolvedValueOnce([{ score: '55.5', grade: 'D', evidence: (earlier.results as Record<string, unknown>).evidence }])
    getProfileMock.mockResolvedValue({ account_id: 'account-1' })
    const props = await renderPage('owner-rescan') as ResultClientProps & { previous?: unknown }
    expect(props.previous).toEqual({ score: 55.5, grade: 'D' })
    const [, ...values] = sqlMock.mock.calls[1]!
    expect(values[0]).toBe('account-1')
    expect(String((sqlMock.mock.calls[1]![0] as TemplateStringsArray).join('?'))).toMatch(/where account_id = \?/)
  })

  it('ignores a previous scan that is not comparable, so a method or scope change never celebrates', async () => {
    const current = withPageEvidence(scan('owner-rescan-2', 'account-1'))
    const otherScope = withPageEvidence(scan('owner-earlier-2', 'account-1'), 'finance')
    sqlMock.mockResolvedValueOnce([current]).mockResolvedValueOnce([{ score: '40', grade: 'F', evidence: (otherScope.results as Record<string, unknown>).evidence }])
    getProfileMock.mockResolvedValue({ account_id: 'account-1' })
    const props = await renderPage('owner-rescan-2') as ResultClientProps & { previous?: unknown }
    expect(props.previous).toBeNull()
  })

  it('never looks up a previous score for a non-owner', async () => {
    sqlMock.mockResolvedValue([scan('non-owner-rescan', 'account-1')])
    getProfileMock.mockResolvedValue({ account_id: 'account-2' })
    const props = await renderPage('non-owner-rescan') as ResultClientProps & { previous?: unknown }
    expect(props.previous).toBeNull()
    expect(sqlMock).toHaveBeenCalledTimes(1)
  })

  describe('activation continuity on the public result', () => {
    beforeEach(() => {
      vi.stubEnv('FEATURE_ACTIVATION_CONTINUITY', '1')
    })

    it.each(['en', 'zh-HK'] as const)('marks a signed-out visitor for sign-in continuation in %s', async lang => {
      sqlMock.mockResolvedValue([scan(`signed-out-${lang}`, 'account-1')])
      getProfileMock.mockResolvedValue(null)
      const element = await ResultPage({ params: Promise.resolve({ lang, id: `signed-out-${lang}` }) })
      const props = (element as ReactElement<ResultClientProps>).props
      expect(props.continuation).toBe('signed_out')
      expect(props.workspaceHref).toBeUndefined()
      expectSanitized(props)
    })

    it('offers save after sign-in for an authenticated viewer of an unowned scan', async () => {
      sqlMock.mockResolvedValue([scan('signed-in-unowned', null)])
      getProfileMock.mockResolvedValue({ account_id: 'account-2' })
      const props = await renderPage('signed-in-unowned')
      expect(props.continuation).toBe('save')
      expect(props.workspaceHref).toBeUndefined()
      expectSanitized(props)
    })

    it('keeps a foreign account on the public teaser without offering save', async () => {
      sqlMock.mockResolvedValue([scan('foreign-owned', 'account-1')])
      getProfileMock.mockResolvedValue({ account_id: 'account-2' })
      const props = await renderPage('foreign-owned')
      expect(props.continuation).toBe('inaccessible')
      expect(props.workspaceHref).toBeUndefined()
      expectSanitized(props)
    })

    it('marks the exact owner without exposing a save prompt', async () => {
      sqlMock.mockResolvedValue([scan('verified-owner', 'account-1')])
      getProfileMock.mockResolvedValue({ account_id: 'account-1' })
      const props = await renderPage('verified-owner')
      expect(props.continuation).toBe('owner')
      expect(props.fullScan?.account_id).toBe('account-1')
    })

    it('sends a verified owner with a linked scan to its exact brand overview', async () => {
      const linkedScan = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
      const linkedClient = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
      const row = scan(linkedScan, 'account-1')
      Object.assign(row, { client_id: linkedClient })
      sqlMock.mockResolvedValue([row])
      getProfileMock.mockResolvedValue({ account_id: 'account-1' })
      const props = await renderPage(linkedScan)
      expect(props.continuation).toBe('owner')
      expect(props.workspaceHref).toBe(`/en/dashboard/${linkedClient}?step=overview&scanId=${linkedScan}`)
    })

    it('sends a verified owner of an unassigned scan to onboarding with that scan', async () => {
      const unassignedScan = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
      sqlMock.mockResolvedValue([scan(unassignedScan, 'account-1')])
      getProfileMock.mockResolvedValue({ account_id: 'account-1' })
      const props = await renderPage(unassignedScan)
      expect(props.continuation).toBe('owner')
      expect(props.workspaceHref).toBe(`/en/onboarding?scan=${unassignedScan}`)
    })

    it('does not disclose a linked brand target when the viewer is a different tenant', async () => {
      const linkedScan = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
      const linkedClient = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
      const row = scan(linkedScan, 'account-1')
      Object.assign(row, { client_id: linkedClient })
      sqlMock.mockResolvedValue([row])
      getProfileMock.mockResolvedValue({ account_id: 'account-2' })
      const props = await renderPage(linkedScan)
      expect(props.continuation).toBe('inaccessible')
      expect(props.workspaceHref).toBeUndefined()
      expect(JSON.stringify(props)).not.toContain(linkedClient)
    })

    it('keeps sign-in unavailable when the viewer lookup fails', async () => {
      sqlMock.mockResolvedValue([scan('viewer-unavailable', 'account-1')])
      getProfileMock.mockRejectedValue(new TypeError('fetch failed'))
      const props = await renderPage('viewer-unavailable')
      expect(props.continuation).toBe('unavailable')
      expectSanitized(props)
    })

    it('leaves the flag-off result unchanged', async () => {
      vi.stubEnv('FEATURE_ACTIVATION_CONTINUITY', '0')
      const row = scan('continuity-off', 'account-1')
      Object.assign(row, { client_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' })
      sqlMock.mockResolvedValue([row])
      getProfileMock.mockResolvedValue({ account_id: 'account-1' })
      const props = await renderPage('continuity-off')
      expect(props).not.toHaveProperty('continuation')
      expect(props).not.toHaveProperty('workspaceHref')
    })
  })

  it('keeps a database failure reloadable instead of turning it into a missing scan', async () => {
    sqlMock.mockRejectedValue(new Error('connect ECONNREFUSED private-host'))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const page = await ResultPage({ params: Promise.resolve({ lang: 'en', id: 'database-down' }) }) as ReactElement
    const html = renderWithIntl(page, 'en')
    expect(html).toContain('We couldn’t load this report')
    expect(html).toContain('Try again')
    expect(html).not.toContain('private-host')
    expect(notFoundMock).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it('keeps a confirmed malformed scan identifier at not-found', async () => {
    sqlMock.mockRejectedValue(new Error('invalid input syntax for type uuid'))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(renderPage('not-a-uuid')).rejects.toThrow('NOT_FOUND')
    consoleError.mockRestore()
  })
})
