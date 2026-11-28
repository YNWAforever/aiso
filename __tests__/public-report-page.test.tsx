import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import type { ReactNode } from 'react'
import enMessages from '@/messages/en.json'
import zhMessages from '@/messages/zh-HK.json'

vi.mock('server-only', () => ({}))

const h = vi.hoisted(() => ({
  resolvePublishedClientReport: vi.fn(),
  incrementClientReportView: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
}))

vi.mock('@/lib/reports/public', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/reports/public')>()
  return {
    ...actual,
    resolvePublishedClientReport: h.resolvePublishedClientReport,
  }
})

vi.mock('@/lib/reports/store', () => ({
  incrementClientReportView: h.incrementClientReportView,
}))

vi.mock('next/navigation', () => ({ notFound: h.notFound, redirect: (url: string) => { throw new Error(`Redirect to ${url}`) } }))

import PublicReportPage, {
  dynamic,
  generateMetadata,
} from '@/app/[lang]/r/[slug]/page'
import PublicReportNotFound from '@/app/[lang]/r/[slug]/not-found'

const slug = 'a'.repeat(32)
const signature = 'b'.repeat(43)

function fixes(count = 6) {
  return Array.from({ length: count }, (_, index) => ({
    key: `fix-${index + 1}`,
    title: `Priority ${index + 1}`,
    rationale: `Evidence-backed rationale ${index + 1}.`,
    expectedImpact: index === 0 ? 'high' as const : 'medium' as const,
    nextStep: `Take next step ${index + 1}.`,
  }))
}

const resolved = {
  dto: {
    publishedAt: '2026-07-21T08:30:00.000Z',
    logoProxyUrl: `/api/public/client-reports/${slug}/logo?v=2&s=${signature}`,
    contactProxyUrl: `/api/public/client-reports/${slug}/contact?v=2&s=${signature}`,
    report: {
      snapshotSchemaVersion: 1 as const,
      locale: 'en' as const,
      branding: {
        agencyName: 'Acme Agency',
        logoUrl: 'https://agency.example/logo.png',
        primaryColor: '#123ABC',
        contactLabel: 'Contact Acme',
        contactUrl: 'https://agency.example/contact',
      },
      client: { name: 'Example Client', domain: 'example.com' },
      evidence: {
        scanDate: '2026-07-21T08:00:00.000Z',
        evidenceTimestamp: '2026-07-21T08:05:00.000Z',
      },
      score: {
        current: 82,
        grade: 'A',
        comparisonState: 'baseline' as const,
      },
      changes: [
        { key: 'robots', label: 'Robots access', kind: 'improved' as const },
        { key: 'schema', label: 'Organization schema', kind: 'regressed' as const },
      ],
      priorityFixes: fixes(),
      executiveSummary: 'Published summary remains stable while a newer draft exists.',
      methodology: 'This report uses only checks captured in the selected scans.',
    },
  },
  assets: {
    logoUrl: 'https://agency.example/logo.png',
    contactUrl: 'https://agency.example/contact',
  },
}

function render(node: ReactNode, lang = 'en') {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={lang} messages={lang === 'zh-HK' ? zhMessages : enMessages} timeZone="UTC">{node}</NextIntlClientProvider>,
  )
}

function props(lang = 'en') {
  return {
    params: Promise.resolve({ lang, slug }),
    searchParams: Promise.resolve({ v: '2', s: signature }),
  }
}

describe('public client report page', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.resolvePublishedClientReport.mockResolvedValue(resolved)
  })

  it('renders the published snapshot as one semantic, responsive, server-only report', async () => {
    h.incrementClientReportView.mockRejectedValue(new Error('counter unavailable'))

    const markup = render(await PublicReportPage(props()))

    expect((markup.match(/<main/g) ?? [])).toHaveLength(1)
    expect(markup).toContain('Acme Agency')
    expect(markup).toContain('Example Client')
    expect(markup).toContain('example.com')
    expect(markup).toContain('Published summary remains stable')
    expect(markup).toContain('82')
    expect(markup).toContain('Grade A')
    expect(markup).toContain('first measured benchmark')
    expect(markup).not.toContain('Powered by Fimmick AISO')
    expect(markup).toContain('Methodology and coverage')
    expect(markup).toContain('--report-primary:#123ABC')
    expect(markup).toContain(resolved.dto.logoProxyUrl.replaceAll('&', '&amp;'))
    expect(markup).toContain(resolved.dto.contactProxyUrl.replaceAll('&', '&amp;'))
    expect(markup).not.toContain('https://agency.example')
    expect(markup).toContain('Priority 3')
    expect(markup).not.toContain('Priority 4')
    expect(markup).toContain('Download PDF')
    // A version published before the one-page report says what it lacks rather than drawing zeros.
    expect(markup).toContain('published before check details were recorded')
    expect(markup).toContain('A trend appears once there is more than one scan')
    expect(h.incrementClientReportView).toHaveBeenCalledWith({
      publicSlug: slug,
      shareVersion: 2,
    })
  })

  it.each([['en', 'zh-HK'], ['zh-HK', 'en']])('opens a %s report from a %s link in its published language and counts one view', async (publishedLocale, linkLocale) => {
    h.resolvePublishedClientReport.mockResolvedValue({ ...resolved, dto: { ...resolved.dto, report: { ...resolved.dto.report, locale: publishedLocale } } })
    await expect(PublicReportPage(props(linkLocale))).rejects.toThrow(`Redirect to /${publishedLocale}/r/${slug}?v=2&s=${signature}`)
    expect(h.incrementClientReportView).not.toHaveBeenCalled()
    const markup = render(await PublicReportPage(props(publishedLocale)), publishedLocale)
    expect(markup).toContain((publishedLocale === 'en' ? enMessages : zhMessages).reports.current_score)
    expect(h.incrementClientReportView).toHaveBeenCalledOnce()
  })

  it('shows truthful comparable delta copy and prior scan date only when comparable', async () => {
    h.resolvePublishedClientReport.mockResolvedValue({
      ...resolved,
      dto: {
        ...resolved.dto,
        report: {
          ...resolved.dto.report,
          score: {
            current: 82,
            grade: 'A',
            comparisonState: 'comparable',
            previous: 75,
            delta: 7,
            previousScanDate: '2026-07-20T08:00:00.000Z',
          },
        },
      },
    })

    const markup = render(await PublicReportPage(props()))

    expect(markup).toContain('+7')
    expect(markup).toContain('closest eligible scan')
    expect(markup).not.toContain('first measured benchmark')
  })

  it('falls back from a valid but inaccessible Agency color', async () => {
    h.resolvePublishedClientReport.mockResolvedValue({
      ...resolved,
      dto: {
        ...resolved.dto,
        report: {
          ...resolved.dto.report,
          branding: { ...resolved.dto.report.branding, primaryColor: '#FFFFFF' },
        },
      },
    })

    const markup = render(await PublicReportPage(props()))

    expect(markup).toContain('--report-primary:#1D4ED8')
    expect(markup).not.toContain('--report-primary:#FFFFFF')
  })
  it('uses a safe fallback instead of applying an invalid Agency color', async () => {
    h.resolvePublishedClientReport.mockResolvedValue({
      ...resolved,
      dto: {
        ...resolved.dto,
        report: {
          ...resolved.dto.report,
          branding: { ...resolved.dto.report.branding, primaryColor: 'red;position:fixed' },
        },
      },
    })

    const markup = render(await PublicReportPage(props()))

    expect(markup).toContain('--report-primary:#1D4ED8')
    expect(markup).not.toContain('position:fixed')
  })

  it('returns the same not-found path before counting any invalid report view', async () => {
    h.resolvePublishedClientReport.mockResolvedValue(null)

    await expect(PublicReportPage(props())).rejects.toThrow('NEXT_NOT_FOUND')
    expect(h.notFound).toHaveBeenCalledOnce()
    expect(h.incrementClientReportView).not.toHaveBeenCalled()
  })

  it('waits for the resolver before selecting the non-streamed not-found path', async () => {
    let release!: (value: typeof resolved | null) => void
    h.resolvePublishedClientReport.mockReturnValueOnce(new Promise(resolve => {
      release = resolve
    }))

    const pendingPage = PublicReportPage(props())
    await Promise.resolve()

    expect(h.notFound).not.toHaveBeenCalled()
    expect(h.incrementClientReportView).not.toHaveBeenCalled()

    release(null)
    await expect(pendingPage).rejects.toThrow('NEXT_NOT_FOUND')
    expect(h.incrementClientReportView).not.toHaveBeenCalled()
  })

  it('forces request-time rendering and exposes only the neutral visible not-found message', () => {
    const markup = renderToStaticMarkup(<PublicReportNotFound />)
    const visibleText = markup.replace(/<[^>]+>/g, '')

    expect(dynamic).toBe('force-dynamic')
    expect(visibleText).toBe('Not Found')
    expect(markup).toContain('<h1')
    expect(markup).not.toMatch(/report|Fimmick|href|zh-HK/i)
  })

  it.each([
    ['en', 'Client report'],
    ['zh-HK', '客戶報告'],
  ])('returns localized generic noindex metadata for %s', async (lang, title) => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ lang, slug }),
      searchParams: Promise.resolve({ v: '2', s: signature }),
    })

    expect(metadata).toEqual({
      title,
      robots: { index: false, follow: false, nocache: true },
      referrer: 'no-referrer',
    })
    expect(h.resolvePublishedClientReport).not.toHaveBeenCalled()
  })
})
