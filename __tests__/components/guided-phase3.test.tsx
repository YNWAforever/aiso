import { describe, expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { createTranslator, NextIntlClientProvider } from 'next-intl'
import type { ComponentPropsWithoutRef } from 'react'
vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({
  default: ({ href, children, prefetch, ...props }: ComponentPropsWithoutRef<'a'> & { href: string; prefetch?: boolean }) => {
    void prefetch
    return <a href={href} {...props}>{children}</a>
  },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/en/dashboard/11111111-1111-4111-8111-111111111111',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ lang: 'en', clientId: '11111111-1111-4111-8111-111111111111' }),
}))
import { ReportDocument } from '@/components/reports/ReportDocument'
import { ReportWizard } from '@/components/reports/ReportWizard'
import { AssistantDock } from '@/components/operating/AssistantDock'
import { SampleReport } from '@/components/reports/SampleReport'
import { GuidedLoopExplainer } from '@/components/marketing/GuidedLoopExplainer'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const testLocale = vi.hoisted(() => ({ value: 'en' as 'en' | 'zh-HK' }))
vi.mock('next-intl/server', () => ({
  getTranslations: async ({ locale }: { locale?: string; namespace?: string }) => {
    const language = (locale ?? testLocale.value) === 'zh-HK' ? 'zh-HK' : 'en'
    return createTranslator({ locale: language, messages: language === 'en' ? en : zh, namespace: 'operatingLoop' })
  },
}))

const clientId = '11111111-1111-4111-8111-111111111111'
const render = async (node: React.ReactNode, lang: 'en' | 'zh-HK' = 'en') => renderToString(
  <NextIntlClientProvider locale={lang} messages={lang === 'en' ? en : zh} timeZone="UTC">{node}</NextIntlClientProvider>,
)
const copy = (lang: 'en' | 'zh-HK') => (lang === 'en' ? en : zh).operatingLoop

describe('ReportDocument', () => {
  it.each(['en', 'zh-HK'] as const)('renders one document shell with sections, state and print action in %s', async lang => {
    const c = copy(lang)
    const html = await render(<ReportDocument
      locale={lang}
      mode="preview"
      title="Harbour Books scan report"
      brand={{ name: 'Harbour Books', domain: 'harbour.example' }}
      periodLabel="2026-12"
      state="ready"
      sections={[
        { id: 'summary', kind: 'summary', title: c.reports.sections.summary, data: 'A safe summary <script>alert(1)</script>' },
        { id: 'visibility', kind: 'visibility', title: c.reports.sections.visibility, data: { mentions: 3, rate: '25%' } },
        { id: 'empty', kind: 'outcomes', title: c.reports.sections.outcomes, emptyState: { title: 'Not measured yet' } },
      ]}
      actions={[{ label: 'Open monthly report', href: `/en/dashboard/reports/monthly/${clientId}` }]}
      returnHref={`/en/dashboard/reports?brand=${clientId}`}
    />, lang)
    expect(html).toContain('data-report-document="preview"')
    expect(html).toContain('Harbour Books')
    expect(html).toContain('Harbour Books scan report')
    expect(html).toContain(c.reports.sections.summary)
    expect(html).toContain(c.reports.states.ready)
    expect(html).toContain(c.reports.backToReports)
    expect(html).toContain('Open monthly report')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html.match(/<h1\b/g)).toHaveLength(1)
  })

  it('public mode shows the sample watermark and never renders private actions or return links', async () => {
    const html = await render(<ReportDocument
      locale="en"
      mode="public"
      title="Sample report"
      brand={{ name: 'Sample Brand', domain: 'example.com' }}
      state="ready"
      watermark="sample"
      returnHref="/en/dashboard/reports"
      actions={[{ label: 'Edit report', href: '/en/dashboard/reports/new' }]}
      sections={[{ id: 'summary', kind: 'summary', title: 'Summary', data: 'Text' }]}
    />)
    expect(html).toContain(en.operatingLoop.reports.sampleWatermark)
    expect(html).not.toContain('Edit report')
    expect(html).not.toContain(en.operatingLoop.reports.backToReports)
  })
})

describe('SampleReport', () => {
  it('renders the sample through the single ReportDocument chrome with no edit controls', async () => {
    const html = await render(await SampleReport({ lang: 'en' }))
    expect(html).toContain('data-report-document="public"')
    expect(html).toContain(en.operatingLoop.reports.sampleWatermark)
    expect(html).toContain(en.sampleReport.scan)
    expect(html).not.toContain(en.operatingLoop.reports.create)
    expect(html.match(/<h1\b/g)).toHaveLength(1)
    expect(html).toContain(en.sampleReport.title)
    expect(html.split(en.reportPage.download_pdf)).toHaveLength(2)
  })

  it('renders one localised document shell in zh-HK', async () => {
    const html = await render(await SampleReport({ lang: 'zh-HK' }), 'zh-HK')
    expect(html).toContain('data-report-document="public"')
    expect(html).toContain(zh.operatingLoop.reports.sampleWatermark)
    expect(html).toContain(zh.sampleReport.title)
    expect(html.match(/<h1\b/g)).toHaveLength(1)
  })
})

describe('ReportWizard', () => {
  it.each(['en', 'zh-HK'] as const)('starts at the report type step with one Continue action in %s', async lang => {
    const c = copy(lang)
    const html = await render(<ReportWizard
      locale={lang}
      brands={[{ id: clientId, name: 'Harbour Books', domain: 'harbour.example' }]}
      scansByBrand={{ [clientId]: [{ id: 'scan-a', domain: 'harbour.example', score: 62 }] }}
      initialBrandId={clientId}
    />, lang)
    expect(html).toContain(c.reports.wizard.headings.type)
    expect(html).toContain(c.reports.types.scan)
    expect(html).toContain(c.reports.types.monthly)
    expect(html).toContain(c.reports.wizard.continue)
    expect(html).not.toContain(c.reports.wizard.create)
    expect(html).toContain('type="radio"')
  })

  it('respects available types and reports the four-step progress', async () => {
    const html = await render(<ReportWizard
      locale="en"
      brands={[{ id: clientId, name: 'Harbour Books' }]}
      availableTypes={['scan', 'monthly']}
    />)
    expect(html).toContain(en.operatingLoop.reports.types.scan)
    expect(html).toContain(en.operatingLoop.reports.types.monthly)
    expect(html).not.toContain(en.operatingLoop.reports.types.executive)
    expect(html.match(/aria-current="step"/g)).toHaveLength(1)
  })
})

describe('AssistantDock', () => {
  it.each(['en', 'zh-HK'] as const)('renders a labelled secondary trigger with shortcut and brand context in %s', async lang => {
    const html = await render(<AssistantDock
      lang={lang}
      brandName="Harbour Books"
      context={{ brandId: clientId, surface: 'work', workId: '44444444-4444-4444-8444-444444444444' }}
    />, lang)
    const c = copy(lang)
    expect(html).toContain(c.assistantDock.open.replace('{brand}', 'Harbour Books'))
    expect(html).toContain('aria-haspopup="dialog"')
    expect(html).toContain('aria-keyshortcuts="Alt+Shift+A"')
    expect(html).toContain(c.assistantDock.trigger)
    expect(html).not.toContain('role="dialog"')
  })
})

describe('GuidedLoopExplainer', () => {
  it.each(['en', 'zh-HK'] as const)('renders the five public loop stages with real destinations in %s', async lang => {
    testLocale.value = lang
    const html = await render(await GuidedLoopExplainer({ lang }), lang)
    const c = copy(lang)
    for (const stage of ['monitor', 'decide', 'act', 'deliver', 'measure'] as const) expect(html).toContain(c.loop.stages[stage])
    expect(html).toContain(`/${lang}/scan`)
    expect(html).toContain(`/${lang}/pricing`)
    expect(html).toContain(`/${lang}/sample-report`)
    expect(html.match(/<li\b/g)).toHaveLength(5)
  })
})
