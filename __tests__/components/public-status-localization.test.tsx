import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { ScanSummary } from '@/components/dashboard/ScanSummary'
import { ResultClient } from '@/components/result/ResultClient'
import { buildPublicResultSummary } from '@/lib/result-access'
import { buildScanEvidence } from '@/lib/scan-evidence'
import type { Scan } from '@/lib/types'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import { robotsPolicyScan } from '../fixtures/result-robots-policy'

// The claim flow requires a Next router. Status rendering and translations stay real.
vi.mock('@/components/result/ClaimScanOnReturn', async importOriginal => ({
  ...await importOriginal<typeof import('@/components/result/ClaimScanOnReturn')>(),
  ClaimScanOnReturn: () => null,
}))
vi.mock('@/lib/auth-client', () => ({ authClient: {}, buildAuthCompleteUrl: vi.fn() }))

function results(): Scan['results'] {
  return {
    evidence: buildScanEvidence({
      requestedUrl: 'https://example.com', evaluatedUrl: 'https://example.com',
      industry: 'general_b2c', region: 'HK', sitemapSource: null,
      checks: {},
      observations: [{ target: 'https://example.com', check: 'page', collection: 'complete', provenance: 'validated-fetch', httpStatus: 200 }],
    }),
    c1_robots: { status: 'fail', message: 'robots_not_found' },
    c2_llms_txt: { status: 'fail', message: 'llms_txt_missing' },
    c3_bot_access: { status: 'warn', message: 'bots_partially_blocked' },
    c4_structured_data: { status: 'fail', message: 'schema_missing' },
    c5_extractability: { status: 'warn', message: 'extractability_partial' },
    c17_citation_density: { status: 'fail', message: 'citation_density_fail', details: 'Quality score 0/100' },
    c18_factual_density: { status: 'warn', message: 'factual_density_warn', details: 'Quality score 20.016/100' },
    c18_factual_density_data: { qualityScore: 20.016, uniquenessScore: 15, uniquenessStatus: 'observed' },
    c20_chunkability: { status: 'fail', message: 'chunkability_no_headings' },
  }
}

function scanFixture(checks: Scan['results']): Scan {
  return {
    id: 'synthetic-status-badges', url: 'https://example.com', domain: 'example.com',
    score: 14.17, grade: 'F', industry: 'general_b2c', region: 'HK',
    account_id: 'synthetic-account', created_at: '2026-10-16T00:00:00Z', results: checks,
  }
}

function render(locale: 'en' | 'zh-HK', checks = results(), owned = true) {
  const scan = scanFixture(checks)
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : zh} timeZone="UTC">
      <ResultClient lang={locale} summary={buildPublicResultSummary(scan)} fullScan={owned ? scan : undefined} />
    </NextIntlClientProvider>,
  )
}

describe('public result status badges', () => {
  // Returning to the raw message prop must fail these real-render locale tests.
  it.each([
    ['en', 'robots.txt not found', 'Very few citations', 'Moderate factual density', 'No section headings found'],
    ['zh-HK', '找不到 robots.txt', '引用極少', '事實密度一般', '未找到段落標題'],
  ] as const)('localizes stored statuses in %s without changing the scan', (locale, robots, citation, factual, chunk) => {
    const checks = results()
    const before = JSON.stringify(checks)
    const html = render(locale, checks)
    for (const label of [robots, citation, factual, chunk]) expect(html).toContain(label)
    for (const key of ['robots_not_found', 'citation_density_fail', 'factual_density_warn', 'chunkability_no_headings']) {
      expect(html).not.toContain(`>${key}</span>`)
    }
    expect(JSON.stringify(checks)).toBe(before)
  })

  it.each(['en', 'zh-HK'] as const)('keeps an unknown or prototype-named legacy status readable in %s', locale => {
    for (const message of ['legacy_status_unmapped', 'toString']) {
      const checks = results()
      checks.c20_chunkability = { status: 'warn', message }
      expect(render(locale, checks)).toContain(`>${message}</span>`)
    }
  })

  it.each(['en', 'zh-HK'] as const)('retains the unavailable evidence override in %s', locale => {
    const checks = results()
    checks.c18_factual_density = { status: 'fail', message: 'factual_density_unavailable' }
    checks.c18_factual_density_data = { qualityScore: null, uniquenessScore: null, uniquenessStatus: 'unavailable' }
    const html = render(locale, checks)
    expect(html).toContain(locale === 'en' ? 'Unavailable — retry to obtain provider evidence' : '未能取得資料 — 請重試以取得供應商證據')
    expect(html).not.toContain('>factual_density_unavailable</span>')
  })

  it.each(['en', 'zh-HK'] as const)('keeps detailed status badges out of the anonymous teaser in %s', locale => {
    const html = render(locale, results(), false)
    expect(html).not.toContain('full-check-breakdown')
    expect(html).not.toContain('>citation_density_fail</span>')
    expect(html).not.toContain('>Very few citations</span>')
    expect(html).not.toContain('>引用極少</span>')
  })

  it.each(['en', 'zh-HK'] as const)('keeps private inventory and orphan claims out of public and owner projections in %s', locale => {
    const checks = Object.assign(results(), {
      c19_topical_authority: { status: 'fail', message: 'topical_authority_fail', diagnostic: { collection: 'partial', reason: 'inferred-only' } },
      c19_topical_authority_data: { topicalCoverageScore: 18, totalClusters: 1, hasOrphanPages: 987,
        detectedClusters: [{ topic: 'Sample topic', pillarPageUrl: 'https://example.com/private-path-sentinel', completenessScore: 50 }] },
      sitemapUrls: ['https://example.com/private-sitemap-sentinel'],
      homepageLinks: ['/private-homepage-sentinel'],
    })
    const owned = render(locale, checks)
    const publicView = render(locale, checks, false)
    const inferred = (locale === 'en' ? en : zh).geoDetail.c19Inferred
    expect(owned).toContain(inferred)
    expect(publicView).not.toContain(inferred)
    for (const html of [owned, publicView]) {
      expect(html).not.toMatch(/orphan|孤立頁面|987|private-[-\w]+-sentinel|site-sample-preview/i)
    }
  })

  it.each(['en', 'zh-HK'] as const)('localizes inferred topical status in the owner scan summary in %s', locale => {
    const scan = scanFixture(Object.assign(results(), {
      c19_topical_authority: { status: 'fail', message: 'topical_authority_fail', diagnostic: { collection: 'partial', reason: 'inferred-only' } },
    }))
    const messages = locale === 'en' ? en : zh
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
        <ScanSummary scan={scan} />
      </NextIntlClientProvider>,
    )
    expect(html).toContain(messages.checkItem.topicalInferred.replace('{message}', messages.checks.topical_authority_fail))
    expect(html).toContain(messages.checks.c19_topical_authority)
    expect(html).not.toContain('topical_authority_fail')
  })

  it.each([
    ['en', 'The observed robots.txt does not block the checked search crawlers on the homepage.',
      'PerplexityBot · search · Rule: allowed; scanner test: unreachable',
      'This scan does not measure AI exposure or verify visits by real crawlers.'],
    ['zh-HK', '取得的 robots.txt 沒有禁止所檢查的搜尋爬蟲存取首頁。',
      'PerplexityBot · 搜尋 · 規則：允許；掃描器測試：不可存取',
      '此掃描不量度 AI 實際曝光，亦不能證實真正的爬蟲曾到訪。'],
  ] as const)('separates robots rules, scanner probes and consumer exposure in %s', async (locale, policy, probe, limit) => {
    const scan = await robotsPolicyScan({ rules: 'User-agent: GPTBot\nDisallow: /' })
    const html = render(locale, scan.results, false)
    expect(html).toContain(`data-policy="not_restricted"`)
    expect(html).toContain(policy)
    expect(html).toContain(probe)
    expect(html).toContain(limit)
    expect(html).not.toContain('Disallow:')
  })

  it.each([
    ['en', 'robots.txt was not found (404 or 410). No robots.txt rules apply by default.',
      'This scan could not establish the homepage rules for the checked search crawlers.'],
    ['zh-HK', '找不到 robots.txt（404 或 410），預設不套用 robots.txt 規則。',
      '此掃描未能確認所檢查的搜尋爬蟲在首頁適用的規則。'],
  ] as const)('does not present unknown collection as a missing robots file in %s', async (locale, absent, unknown) => {
    const missing = await robotsPolicyScan({ status: 404 })
    const forbidden = await robotsPolicyScan({ status: 403 })
    expect(render(locale, missing.results, false)).toContain(absent)
    const incomplete = render(locale, forbidden.results, false)
    expect(incomplete).toContain(unknown)
    expect(incomplete).not.toContain(absent)
  })

  it.each([
    ['en', 'The observed robots.txt blocks at least one checked search crawler on the homepage.'],
    ['zh-HK', '取得的 robots.txt 禁止至少一個所檢查的搜尋爬蟲存取首頁。'],
  ] as const)('names confirmed search restrictions without inferring exposure in %s', async (locale, blocked) => {
    const scan = await robotsPolicyScan({ rules: 'User-agent: OAI-SearchBot\nDisallow: /' })
    expect(render(locale, scan.results, false)).toContain(blocked)
  })
})
