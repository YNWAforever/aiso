import { createElement } from 'react'
import { renderWithIntl } from '../helpers/intl'
import { describe, expect, it } from 'vitest'
import { DeepGeoSection } from '@/components/result/DeepGeoSection'
import { ExpandableCheckItem } from '@/components/ExpandableCheckItem'
import { ScanSummary } from '@/components/dashboard/ScanSummary'
import { buildPublicResultSummary } from '@/lib/result-access'
import { buildScanEvidence } from '@/lib/scan-evidence'
import type { Scan } from '@/lib/types'

// Rendered with the real catalogue so assertions read the strings users see.
const locale = { value: 'en' }
const zeros = { topicalCoverageScore: 0, totalClusters: 0, detectedClusters: [] }

describe('missing topical evidence', () => {
  it.each(['en', 'zh-HK'])('hides placeholder zeros and remedial controls in %s', lang => {
    locale.value = lang
    for (const collection of ['unsupported', 'failed', 'unknown']) {
      const check = { status: 'warn', message: 'topical_authority_no_sitemap', diagnostic: { collection, reason: 'no-input' } }
      const html = renderWithIntl(createElement(DeepGeoSection, { c19: zeros, c19Check: check } as never), locale.value)
      expect(html).toContain(lang === 'en' ? 'Unavailable' : '未能取得')
      expect(html).not.toContain('0/100')
      expect(html).not.toContain(lang === 'en' ? '0 topic clusters' : '偵測到 0 個主題群組')
      const item = renderWithIntl(<ExpandableCheckItem label="Topical authority" result={check as never} message="Incomplete topical coverage" explanation={{ question: 'Coverage?', why: 'Context.', fix: { pass: 'Good', warn: 'Build pillar pages', fail: 'Build pillar pages' } }} />, locale.value)
      expect(item).not.toContain('<button')
      expect(item).not.toContain('Incomplete topical coverage')
      expect(item).toContain(lang === 'en' ? 'Unavailable' : '未能取得')
    }
  })
  it('does not treat historical numeric placeholders as observed evidence', () => {
    locale.value = 'en'
    const html = renderWithIntl(<DeepGeoSection c19={zeros} />, locale.value)
    expect(html).toContain('Legacy')
    expect(html).not.toContain('0/100')
  })
  it.each(['en', 'zh-HK'])('retains an inferred zero and cluster count while labelling the estimate in %s', lang => {
    locale.value = lang
    const check = { status: 'fail', message: 'topical_authority_fail', diagnostic: { collection: 'partial', reason: 'inferred-only' } }
    const html = renderWithIntl(createElement(DeepGeoSection, {
      c19: { ...zeros, hasOrphanPages: 987, totalClusters: 2 }, c19Check: check,
    } as never), locale.value)
    expect(html).toContain('0/100')
    expect(html).toContain(lang === 'en' ? '2 inferred topic clusters' : '2 個推論主題群組')
    expect(html).toContain(lang === 'en' ? 'Inferred topical coverage estimate' : '推論主題覆蓋估算')
    expect(html).toContain(lang === 'en' ? 'not a verified page assessment' : '並非經驗證的頁面評估')
    expect(html).not.toContain('Unavailable')
    expect(html).not.toMatch(/orphan|孤立頁面/i)
    expect(html).not.toContain('987')
  })

  it('keeps a completed record as observed and hides historical orphan values', () => {
    locale.value = 'en'
    const check = { status: 'pass', message: 'topical_authority_pass', diagnostic: { collection: 'complete' } }
    const html = renderWithIntl(createElement(DeepGeoSection, {
      c19: { topicalCoverageScore: 93, totalClusters: 5, hasOrphanPages: 987 }, c19Check: check,
    } as never), locale.value)
    expect(html).toContain('Topical coverage score')
    expect(html).toContain('5 topic clusters detected')
    expect(html).not.toContain('Inferred topical coverage estimate')
    expect(html).not.toMatch(/orphan/i)
    expect(html).not.toContain('987')
  })

  it.each(['en', 'zh-HK'])('keeps an absent sitemap and an unavailable model separate in %s', lang => {
    locale.value = lang
    for (const check of [
      undefined,
      { status: 'warn', message: 'topical_authority_no_sitemap', diagnostic: { collection: 'unsupported', reason: 'no-input' } },
      { status: 'warn', message: 'topical_authority_unavailable', diagnostic: { collection: 'failed', reason: 'provider-fallback' } },
    ]) {
      const html = renderWithIntl(createElement(DeepGeoSection, { c19: { ...zeros, hasOrphanPages: 6 }, c19Check: check } as never), locale.value)
      expect(html).toContain(lang === 'en' ? (check ? 'Unavailable' : 'Legacy') : (check ? '未能取得' : '歷史'))
      expect(html).not.toMatch(/orphan|孤立頁面/i)
      expect(html).not.toContain('Inferred topical coverage estimate')
    }
  })

  it.each(['en', 'zh-HK'])('marks the concise check row as inferred without hiding it in %s', lang => {
    locale.value = lang
    const check = { status: 'warn', message: 'topical_authority_warn', diagnostic: { collection: 'partial', reason: 'inferred-only' } }
    const item = renderWithIntl(<ExpandableCheckItem label="Topical authority" result={check as never}
      message={lang === 'en' ? 'Partial topic coverage' : '主題覆蓋率不足'}
      explanation={{ question: 'Coverage?', why: 'Context.', fix: { pass: 'Good', warn: 'Build pillar pages', fail: 'Build pillar pages' } }} />, lang)
    expect(item).toContain('<button')
    expect(item).toContain(lang === 'en' ? 'Inferred estimate — Partial topic coverage' : '推論估算 — 主題覆蓋率不足')
  })
})

describe.each(['en', 'zh-HK'] as const)('C19 pass counts in %s', language => {
  const origin = 'https://catalog.example'
  const english = language === 'en'

  it.each([
    ['inferred', { collection: 'partial', reason: 'inferred-only' }, false],
    ['inferred despite completion', { collection: 'complete', reason: 'inferred-only' }, false],
    ['legacy', undefined, false],
    ['unavailable', { collection: 'complete', reason: 'provider-fallback' }, false],
    ['observed', { collection: 'complete' }, true],
  ] as const)('keeps stored scores but counts a %s pass only when observed', (_state, diagnostic, observed) => {
    const evidence = buildScanEvidence({
      requestedUrl: origin, evaluatedUrl: origin, industry: null, region: null, sitemapSource: 'unknown',
      observations: [{ check: 'page', collection: 'complete', httpStatus: 200, target: { origin } }],
      checks: {
        c1_robots: { assessment: 'pass', collection: 'complete' },
        c19_topical_authority: { assessment: 'pass', collection: 'complete' },
      },
    })
    const scan = {
      id: 'scan', url: origin, score: 74, grade: 'B', domain: 'catalog.example', created_at: '2026-12-30T00:00:00Z',
      results: {
        c1_robots: { status: 'pass', message: 'robots_ai_allowed' },
        c19_topical_authority: { status: 'pass', message: 'topical_authority_pass', diagnostic, details: '987 orphan pages' },
        c19_topical_authority_data: { hasOrphanPages: 987, topicalCoverageScore: 81 },
        evidence,
      },
    } as unknown as Scan
    const retained = structuredClone(scan)
    const html = renderWithIntl(<ScanSummary scan={scan} />, language)
    expect(html).toContain(observed ? '2/20' : '1/20')
    expect(html).toContain(observed ? '1/4' : '0/4')
    expect(html).toContain('1/5')
    expect(html).toContain(english ? 'all checks' : '所有檢查項目')
    expect(html).toContain('>74<')
    expect(html).toContain('>B<')
    expect(html).not.toMatch(/987|orphan|孤立頁面/i)
    if (_state.startsWith('inferred')) expect(html).toContain(english ? 'Inferred estimate' : '推論估算')
    const summary = buildPublicResultSummary(scan)
    expect(summary).toMatchObject({ score: 74, grade: 'B', counts: { pass: observed ? 2 : 1, total: 20 } })
    expect(summary.checks.c19_topical_authority).toBe(observed ? 'pass' : 'unknown')
    expect(scan).toEqual(retained)
  })

  it('identifies a historical check by key even when its stored message is not a current translation code', () => {
    const scan = {
      id: 'scan', score: 74, grade: 'B', domain: 'catalog.example', created_at: '2026-12-30T00:00:00Z',
      results: { c19_topical_authority: { status: 'pass', message: 'authority_thin', details: '987 orphan pages' } },
    } as unknown as Scan
    const html = renderWithIntl(<ScanSummary scan={scan} />, language)
    expect(html).toContain(english ? 'Legacy / unverifiable' : '歷史／未能核實')
    expect(html).toContain('0/4')
    expect(html).not.toMatch(/authority_thin|987|orphan/i)
  })
})
