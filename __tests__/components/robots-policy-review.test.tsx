import { describe, expect, it, vi } from 'vitest'
import { ResultClient } from '@/components/result/ResultClient'
import { checkRobots } from '@/lib/checks/robots'
import { buildPublicResultSummary } from '@/lib/result-access'
import { buildScanEvidence, describeEvidenceUrl, parsedHeaderSignals } from '@/lib/scan-evidence'
import { createScanEvidenceCapture } from '@/lib/scan-evidence-capture'
import { emitFetchEvidence } from '@/lib/scan-evidence-context'
import { assignGrade, calculateGeoScore, calculateScore, capScore, GEO_PTS } from '@/lib/scoring'
import type { CheckResult, CollectorAccess, Scan } from '@/lib/types'
import { renderWithIntl } from '../helpers/intl'

vi.mock('@/components/result/ClaimScanOnReturn', () => ({ ClaimScanOnReturn: () => null }))
vi.mock('@/lib/auth-client', () => ({ authClient: {}, buildAuthCompleteUrl: vi.fn() }))

const origin = 'https://fabricated-catalog.example'
const checkingTime = '2026-12-30T09:30:00.000Z'
const trainingOnly = 'User-agent: GPTBot\nDisallow: /\nUser-agent: Claude-User\nDisallow: /'
const check = (status: CheckResult['status'] = 'pass'): CheckResult => ({ status, message: 'fabricated_check' })

async function captureScan({
  body = 'User-agent: *\nAllow: /\n',
  status = 200,
  mime = 'text/plain',
  failure = false,
}: { body?: string; status?: number; mime?: string; failure?: boolean } = {}): Promise<Scan> {
  const transport = vi.fn(async input => {
    expect(input).toBe(`${origin}/robots.txt`)
    if (failure) {
      emitFetchEvidence({ collection: 'failed', target: describeEvidenceUrl(`${origin}/robots.txt`) })
      throw new Error('Fabricated collection timeout')
    }
    const response = new Response(body, { status, headers: { 'Content-Type': mime } })
    emitFetchEvidence({
      target: describeEvidenceUrl(`${origin}/robots.txt`),
      collection: response.ok || status === 404 || status === 410 ? 'complete' : 'failed',
      httpStatus: status,
      signals: parsedHeaderSignals(response.headers),
    })
    return response
  })
  const capture = createScanEvidenceCapture(transport)
  const robots = await checkRobots(origin, capture.forCheck('c1_robots'))
  expect(transport).toHaveBeenCalledTimes(1)
  const geo = Object.fromEntries(Object.entries(GEO_PTS).map(([key, weight]) => [key, check(weight < 7 ? 'warn' : 'pass')]))
  const results: Scan['results'] = {
    c1_robots: robots,
    c2_llms_txt: check(),
    c3_bot_access: { ...check('warn'), collectorAccess: [
      { crawler: 'PerplexityBot', role: 'search', policy: 'unknown', probe: 'unreachable' },
    ] },
    c4_structured_data: check(),
    c5_extractability: check(),
    c6_llms_full_txt: check(),
    c8_sitemap: check(),
    c9_meta_desc: check(),
    c12_canonical: check(),
    c15_entity: check(),
    ...geo,
    evidence: buildScanEvidence({
      requestedUrl: origin, evaluatedUrl: origin, industry: null, region: null, sitemapSource: null,
      collectedAt: checkingTime,
      checks: {
        ...capture.checks([{ status: 'fulfilled', value: robots }], ['c1_robots']),
        c3_bot_access: { collection: 'complete', assessment: 'warn' },
      },
      observations: [
        { check: 'page', target: describeEvidenceUrl(origin), httpStatus: 200, collection: 'complete' },
        ...capture.observations,
      ],
    }),
  }
  const score = capScore(calculateScore(results) + calculateGeoScore(geo))
  return { id: 'fabricated-robots-review', url: origin, domain: 'fabricated-catalog.example', score,
    grade: assignGrade(score), account_id: null, created_at: checkingTime, results }
}

describe('independent offline robots review', () => {
  it.each([
    { status: 404, mime: 'text/html', body: '<p>Fabricated missing file</p>', policy: 'no_file', score: 60.5, grade: 'C' },
    { status: 410, mime: 'text/html', body: '<p>Fabricated gone file</p>', policy: 'no_file', score: 60.5, grade: 'C' },
    { status: 403, mime: 'text/html', body: '<p>Fabricated access denial</p>', policy: 'unknown', score: 60.5, grade: 'C' },
    { status: 429, mime: 'text/html', body: '<p>Fabricated rate limit</p>', policy: 'unknown', score: 60.5, grade: 'C' },
    { status: 503, mime: 'text/html', body: '<p>Fabricated outage</p>', policy: 'unknown', score: 60.5, grade: 'C' },
    { status: 200, mime: 'text/plain', body: trainingOnly, policy: 'not_restricted', score: 60.5, grade: 'C' },
    { status: 200, mime: 'text/plain', body: 'User-agent: *\nAllow: /', policy: 'not_restricted', score: 66.5, grade: 'C' },
    { status: 200, mime: 'text/plain', body: 'User-agent: GPTBot\nAllow: /', policy: 'not_restricted', score: 72.5, grade: 'B' },
    { status: 200, mime: 'text/plain', body: 'User-agent: Claude-SearchBot\nDisallow: /', policy: 'restricted', score: 60.5, grade: 'C' },
  ] as const)('keeps $status evidence ($policy) separate from the exact score $score/$grade', async fixture => {
    const scan = await captureScan(fixture)
    const before = JSON.stringify(scan)
    const summary = buildPublicResultSummary(scan)
    expect(summary.score).toBe(fixture.score)
    expect(summary.grade).toBe(fixture.grade)
    expect(summary.teaser.searchRobotsPolicy).toBe(fixture.policy)
    expect(summary.teaser.platformVisibility.every(platform => platform.status === 'not_measured')).toBe(true)
    expect(JSON.stringify(scan)).toBe(before)
  })

  it('does not present a thrown collection as a missing file or change the scorer', async () => {
    const scan = await captureScan({ failure: true })
    const summary = buildPublicResultSummary(scan)
    expect(summary).toMatchObject({ score: 60.5, grade: 'C', checks: { c1_robots: 'unknown' }, teaser: { searchRobotsPolicy: 'unknown' } })
  })

  it.each([
    ['en', 'GPTBot · training · Rule: blocked; scanner test: not measured',
      'Claude-User · user-triggered · Rule: blocked; scanner test: not measured',
      'PerplexityBot · search · Rule: allowed; scanner test: unreachable'],
    ['zh-HK', 'GPTBot · 訓練 · 規則：封鎖；掃描器測試：未量度',
      'Claude-User · 使用者觸發 · 規則：封鎖；掃描器測試：未量度',
      'PerplexityBot · 搜尋 · 規則：允許；掃描器測試：不可存取'],
  ] as const)('keeps all three crawler roles and the probe distinct in %s', async (locale, ...labels) => {
    const summary = buildPublicResultSummary(await captureScan({ body: trainingOnly }))
    const html = renderWithIntl(<ResultClient lang={locale} summary={summary} continuation="owner" />, locale)
    for (const label of labels) expect(html).toContain(label)
    expect(html).toContain('data-policy="not_restricted"')
  })

  it('does not let scanner-request rows replace a declared rule', async () => {
    const scan = await captureScan()
    scan.results.c3_bot_access.collectorAccess![0].policy = 'blocked'
    const summary = buildPublicResultSummary(scan)
    expect(summary.teaser.searchRobotsPolicy).toBe('not_restricted')
    expect(summary.teaser.collectorAccess).toContainEqual({
      crawler: 'PerplexityBot', role: 'search', policy: 'allowed', probe: 'unreachable',
    })
  })

  it('does not let an incompatible scanner row relabel a search crawler', async () => {
    const scan = await captureScan()
    scan.results.c3_bot_access.collectorAccess![0].role = 'training'
    expect(buildPublicResultSummary(scan).teaser.collectorAccess).toContainEqual({
      crawler: 'PerplexityBot', role: 'search', policy: 'allowed', probe: 'not_measured',
    })
  })

  it('does not take a probe or opaque metadata from a robots rule row', async () => {
    const scan = await captureScan()
    const row = scan.results.c1_robots.collectorAccess!.find(crawler => crawler.crawler === 'Claude-SearchBot')!
    Object.assign(row, { probe: 'reachable', fabricatedPrivateDetail: 'fabricated-row-metadata-not-public' })
    const summary = buildPublicResultSummary(scan)
    expect(summary.teaser.collectorAccess).toContainEqual({
      crawler: 'Claude-SearchBot', role: 'search', policy: 'allowed', probe: 'not_measured',
    })
    expect(JSON.stringify(summary)).not.toContain('fabricated-row-metadata-not-public')
  })

  it('does not let the last of two contradictory rules decide the public row', async () => {
    const scan = await captureScan()
    scan.results.c1_robots.collectorAccess!.push({
      crawler: 'PerplexityBot', role: 'search', policy: 'blocked', probe: 'not_measured',
    })
    const summary = buildPublicResultSummary(scan)
    expect(summary.teaser.searchRobotsPolicy).toBe('unknown')
    expect(summary.teaser.collectorAccess).toContainEqual({
      crawler: 'PerplexityBot', role: 'search', policy: 'unknown', probe: 'unreachable',
    })
  })

  it('keeps an absent-file receipt with contradictory stored rules unknown', async () => {
    const scan = await captureScan({ status: 410 })
    const inconsistent: CollectorAccess = { crawler: 'PerplexityBot', role: 'search', policy: 'blocked', probe: 'not_measured' }
    scan.results.c1_robots.collectorAccess = [inconsistent]
    const summary = buildPublicResultSummary(scan)
    expect(summary.teaser.searchRobotsPolicy).toBe('unknown')
    expect(summary.teaser.collectorAccess).toContainEqual({
      crawler: 'PerplexityBot', role: 'search', policy: 'unknown', probe: 'unreachable',
    })
  })
})
