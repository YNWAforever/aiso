import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createTranslator, NextIntlClientProvider } from 'next-intl'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

process.env.REPORT_SHARE_SECRET = 'test-report-share-secret-that-is-at-least-32-characters'
const h = vi.hoisted(() => ({ report: null as unknown, recorded: [] as string[] | Error,
  review: { current: null, earlier: null } as unknown, locale: 'en' as 'en' | 'zh-HK' }))
vi.mock('server-only', () => ({}))
vi.mock('next-intl/server', () => ({
  getTranslations: async (arg: string | { locale: string; namespace: string }) => {
    const { locale, namespace } = typeof arg === 'string' ? { locale: h.locale, namespace: arg } : arg
    return createTranslator({ locale, messages: locale === 'zh-HK' ? zh : en, namespace: namespace as never, onError(error) { throw error } })
  },
}))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') }, useRouter: () => ({ refresh: () => {} }) }))
vi.mock('@/lib/auth', () => ({ requireAuth: async () => ({ account_id: 'acc', accounts: { plan: 'pro', status: 'active', stripe_subscription_id: 'sub_1' } }) }))
vi.mock('@/lib/db', () => ({ db: () => async () => [{ brand_name: 'Bakery', domain: 'bakery.hk' }] }))
vi.mock('@/lib/monthly-report/store', () => ({ loadMonthlyReport: async () => h.report }))
vi.mock('@/lib/monthly-report/review', () => ({
  readReviewState: async () => {
    if (h.review instanceof Error) throw h.review
    return h.review
  },
  monthlyReviewLink: vi.fn(({ locale }: { locale: string }) => `https://aiso.example/${locale}/r/${'s'.repeat(32)}?review=token`),
}))
vi.mock('@/lib/brand-month/store', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/brand-month/store')>()
  return { ...actual, readRecordedSnapshotKinds: async () => {
    if (h.recorded instanceof Error) throw h.recorded
    return h.recorded
  } }
})

import { MonthlyReportScreen as MonthlyReportPage } from '@/components/workspace/MonthlyReportScreen'
import { monthlyReviewLink } from '@/lib/monthly-report/review'

const CLIENT = '11111111-1111-4111-8111-111111111111'
const snapshot = (locale: 'en' | 'zh-HK', summary: string) => ({
  snapshotSchemaVersion: 2, kind: 'monthly', locale, month: '2026-11', period: { start: 'a', end: 'b' },
  branding: { agencyName: 'Fimmick', logoUrl: null, primaryColor: '#111827', contactLabel: null, contactUrl: null },
  client: { name: 'Bakery', domain: 'bakery.hk' }, delivered: { verifiedLive: [], selfReported: [] },
  visibility: { state: 'not_enough_data', reason: 'movement_rule_pending' },
  search: { opening: { state: 'not_connected' }, closing: { state: 'not_recorded' } }, nextMonth: { openWorkItems: [] },
  executiveSummary: summary, builtAt: 'x',
})
const render = async (m: string | null = '2026-11', lang: 'en' | 'zh-HK' = 'en') => {
  h.locale = lang
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={lang} messages={lang === 'zh-HK' ? zh : en} timeZone="UTC">{await MonthlyReportPage({ params: Promise.resolve({ lang, clientId: CLIENT }), searchParams: Promise.resolve(m === null ? {} : { m }) })}</NextIntlClientProvider>)
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-05T00:00:00Z')); h.report = null; h.review = { current: null, earlier: null }; h.recorded = ['opening', 'closing'] })

describe('monthly report page', () => {
  it.each(['en', 'zh-HK'] as const)('opens the first draft from Today in the current Hong Kong month in %s', async lang => {
    vi.setSystemTime(new Date('2026-11-30T17:00:00Z'))
    const html = await render(null, lang)
    expect(html).toContain(`href="/${lang}/dashboard/reports?brand=${CLIENT}&amp;type=monthly"`)
    expect(html).toContain((lang === 'en' ? en : zh).monthlyReport.save)
  })

  it.each(['en','zh-HK'] as const)('renders the frozen visibility threshold in the report locale without an ICU fallback %s', async locale => {
    h.report = { reportId: 'r1', status: 'draft', versionId: 'v2', versionNumber: 2, snapshot: { ...snapshot(locale, 'Recorded report'), visibility: { state: 'recorded', rule: 'fixture-frozen-rule', minAnswersPerWeek: 17, minDelta: 0.01, platforms: [] } } }
    const html = await render()
    const note = (locale === 'en' ? en : zh).monthlyReport.visibility_rule_note.replace('{answers}', '17')
    expect(html).toContain(note)
    expect(html).not.toContain('{answers}')
    expect(html).not.toContain('monthlyReport.visibility_rule_note')
    expect(html).toContain('>Draft<')
  })
  it('renders a zh-HK report in zh-HK from the English dashboard, with the page chrome in English', async () => {
    h.report = { reportId: 'r1', status: 'draft', versionId: 'v2', versionNumber: 2, snapshot: snapshot('zh-HK', '十一月摘要。') }
    const html = await render()
    expect(html).toContain('lang="zh-HK"')
    expect(html).toContain('本月已交付')
    expect(html).toContain('數據尚未足夠。')
    expect(html).not.toContain('Delivered this month')
    expect(html).toContain('>Draft<')
    expect(html).toContain('Save draft')
  })

  it('fills the editor with the stored summary, including one the server wrote by default', async () => {
    h.report = { reportId: 'r1', status: 'draft', versionId: 'v1', versionNumber: 1, snapshot: snapshot('en', 'November 2026: 0 changes verified live and 0 self-reported.') }
    const html = await render()
    expect(html).toMatch(/<textarea[^>]*>November 2026: 0 changes verified live and 0 self-reported\.<\/textarea>/)
  })

  it('labels the latest draft correctly while a previous version is still published', async () => {
    h.report = { reportId: 'r1', status: 'published', versionId: 'v2', versionNumber: 2, publicSlug: 'p'.repeat(32), shareVersion: 1,
      publishedVersionId: 'v1', publishedLocale: 'en', snapshot: snapshot('en', 'Updated summary.') }
    const html = await render()
    expect(html).toContain('>Draft<')
    expect(html).toContain('Publish this version')
  })

  it('opens a month older than the lookback only to stop sharing its report, and 404s one with no report', async () => {
    h.report = { reportId: 'r1', status: 'published', versionId: 'v1', versionNumber: 1, publicSlug: 'p'.repeat(32), shareVersion: 1,
      publishedVersionId: 'v1', publishedLocale: 'en', snapshot: snapshot('en', 'Old month.') }
    const html = await render('2024-03')
    expect(html).toContain('Stop sharing')
    expect(html).toContain('>Published<')
    expect(html).not.toContain('Save draft')
    expect(html).not.toContain('Publish this version')
    h.report = null
    await expect(render('2024-03')).rejects.toThrow('NEXT_NOT_FOUND')
    await expect(render('2027-01')).rejects.toThrow('NEXT_NOT_FOUND')
  })

  it('offers to record the month figures before drafting, and stays quiet once they are recorded', async () => {
    // Production had never recorded a snapshot, so a drafted report would freeze
    // "Not recorded" into a published document with no way to fix it from here.
    h.report = null
    h.recorded = []
    const html = await render()
    expect(html).toContain('Record month figures')
    expect(html).toContain(en.monthlyReport.figures_pending)
    h.recorded = ['opening', 'closing']
    expect(await render()).not.toContain('Record month figures')
  })

  it.each([
    ['during the month with no figures', '2026-11-20T00:00:00Z', [], 'Opening figures are due to be recorded.'],
    ['after closing with only opening recorded', '2026-12-05T00:00:00Z', ['opening'], 'Closing figures are due to be recorded.'],
  ] as const)('identifies the missing figures %s', async (_case, time, recorded, expected) => {
    vi.setSystemTime(new Date(time))
    h.recorded = [...recorded]
    const html = await render()
    expect(html).toContain(expected)
    expect(html).toContain('Record month figures')
    expect(html).not.toContain('Opening and closing figures are due to be recorded.')
  })

  it('keeps the draft editor available when figure status cannot be read', async () => {
    h.recorded = new Error('Temporary snapshot read failure')
    const html = await render()
    expect(html).toContain(en.monthlyReport.figures_unavailable)
    expect(html).toContain(en.monthlyReport.save)
    expect(html).not.toContain(en.monthlyReport.record_figures)
  })

  it('prompts a new draft when recorded figures are missing from the saved version', async () => {
    h.report = { reportId: 'r1', status: 'draft', versionId: 'v1', versionNumber: 1, publicSlug: 's'.repeat(32), snapshot: snapshot('en', 'Saved report text.') }
    const html = await render()
    expect(html).toContain('Save a new draft to include the recorded figures missing from this version.')
    expect(html).toContain('Not recorded')
    expect(html).toContain('Saved report text.')
    expect(html).not.toContain('Record month figures')
  })

  it('shows an unavailable status when the decision read fails and keeps publishing available', async () => {
    h.report = { reportId: 'r1', status: 'draft', versionId: 'v2', versionNumber: 2, publicSlug: 's'.repeat(32), snapshot: snapshot('en', 'Reviewed version.') }
    h.review = new Error('Review lookup unavailable')
    const html = await render()
    expect(html).toContain(en.monthlyReview.status_unavailable)
    expect(html).toContain(en.monthlyClose.unavailable)
    expect(html).toContain('Publish this version')
    expect(html).not.toContain(en.monthlyReview.no_decision)
  })

  it.each(['en', 'zh-HK'] as const)('shows the same version-bound close state and share detail as the queue in %s', async locale => {
    const messages = locale === 'zh-HK' ? zh : en
    const slug = 's'.repeat(32)
    const base = { reportId: 'r1', status: 'draft' as const, versionId: 'v2', versionNumber: 2, publicSlug: slug, shareVersion: 1, snapshot: snapshot(locale, 'Draft.') }
    h.report = base
    let html = await render('2026-11', locale)
    expect(html).toContain(messages.monthlyClose.states.draft)
    expect(html).toContain(messages.monthlyClose.version.replace('{n}', '2'))
    expect(html).toContain(messages.monthlyReport.not_shared)

    h.review = { current: { versionId: 'v2', versionNumber: 2, decision: 'changes_requested', reviewerName: null, comment: 'Fix section 2', decidedAt: '2026-12-04T02:00:00.000Z' }, earlier: null }
    html = await render('2026-11', locale)
    expect(html).toContain(messages.monthlyClose.states.changes_requested)

    h.review = { current: { versionId: 'v2', versionNumber: 2, decision: 'approved', reviewerName: null, comment: null, decidedAt: '2026-12-05T02:00:00.000Z' }, earlier: null }
    html = await render('2026-11', locale)
    expect(html).toContain(messages.monthlyClose.states.approved)

    h.report = { ...base, status: 'published', publishedVersionId: 'v2', publishedVersionNumber: 2, publishedLocale: locale }
    h.review = { current: null, earlier: null }
    html = await render('2026-11', locale)
    expect(html).toContain(messages.monthlyClose.states.published)
    expect(html).toContain(messages.monthlyClose.shared_version.replace('{n}', '2'))
    expect(html).toContain(messages.monthlyClose.slug.replace('{slug}', slug))
  })

  it('shows the latest version awaiting review after an earlier decision, never the older approval', async () => {
    const slug = 'p'.repeat(32)
    h.report = { reportId: 'r1', status: 'published', versionId: 'v2', versionNumber: 2, publicSlug: slug, shareVersion: 2,
      publishedVersionId: 'v1', publishedVersionNumber: 1, publishedLocale: 'en', snapshot: snapshot('en', 'Newer draft.') }
    h.review = { current: null, earlier: { versionId: 'v1', versionNumber: 1, decision: 'approved', reviewerName: null, comment: null, decidedAt: '2026-12-01T00:00:00.000Z' } }
    const html = await render('2026-11')
    expect(html).toContain(en.monthlyClose.states.awaiting_review)
    expect(html).toContain(en.monthlyClose.version.replace('{n}', '2'))
    expect(html).toContain(en.monthlyClose.shared_version.replace('{n}', '1'))
    expect(html).toContain(en.monthlyClose.slug.replace('{slug}', slug))
    expect(html).not.toContain(`>${en.monthlyClose.states.approved}<`)
    expect(html).toContain('>Draft<')
  })

  it('distinguishes a stopped share and shows the last shared version and slug', async () => {
    const slug = 'q'.repeat(32)
    h.report = { reportId: 'r1', status: 'revoked', versionId: 'v2', versionNumber: 2, publicSlug: slug, shareVersion: 3,
      publishedVersionId: 'v2', publishedVersionNumber: 2, publishedLocale: 'en', snapshot: snapshot('en', 'Stopped report.') }
    h.review = { current: null, earlier: null }
    const html = await render('2026-11')
    expect(html).toContain(en.monthlyClose.states.revoked)
    expect(html).toContain(en.monthlyClose.last_shared_version.replace('{n}', '2'))
    expect(html).toContain(en.monthlyClose.slug.replace('{slug}', slug))
    expect(html).toContain(en.monthlyReport.sharing_stopped)
    expect(html).not.toContain('>Draft<')
  })

  it('shows not started before the month has a report', async () => {
    h.report = null
    const html = await render()
    expect(html).toContain(en.monthlyClose.states.not_started)
    expect(html).not.toContain(en.monthlyClose.slug.replace('{slug}', ''))
  })

  it('uses the dashboard language for review controls and the report language for its review link', async () => {
    h.report = { reportId: 'r1', status: 'draft', versionId: 'v2', versionNumber: 2, publicSlug: 's'.repeat(32), snapshot: snapshot('zh-HK', '繁體中文報告') }
    const html = await render()
    expect(html).toContain(en.monthlyReview.copy_link)
    expect(html).toContain('繁體中文報告')
    expect(monthlyReviewLink).toHaveBeenLastCalledWith({ locale: 'zh-HK', publicSlug: 's'.repeat(32), reportId: 'r1', versionId: 'v2' })
    expect(html).not.toContain(zh.monthlyReview.copy_link)
  })

  it.each(['en', 'zh-HK'] as const)('shows the recorded decision without a new link after withdrawal in %s', async locale => {
    const messages = locale === 'zh-HK' ? zh : en
    h.report = { reportId: 'r1', status: 'revoked', versionId: 'v2', versionNumber: 2, publicSlug: 's'.repeat(32), shareVersion: 2, snapshot: snapshot(locale, 'Withdrawn report.') }
    h.review = { current: { versionId: 'v2', versionNumber: 2, decision: 'approved', reviewerName: 'Mei', comment: 'Looks good.', decidedAt: '2026-12-05T02:00:00.000Z' }, earlier: null }
    const html = await render('2026-11', locale)
    expect(html).toContain('Mei')
    expect(html).toContain('Looks good.')
    expect(html).toContain(messages.monthlyReview.withdrawn)
    expect(html).not.toContain(messages.monthlyReview.copy_link)
    expect(html).toContain(messages.monthlyReport.publish_latest)
  })

  it('shows the client review link and a recorded decision without gating publishing', async () => {
    h.report = { reportId: 'r1', status: 'draft', versionId: 'v2', versionNumber: 2, publicSlug: 's'.repeat(32), shareVersion: 1, snapshot: snapshot('en', 'Reviewable.') }
    const html = await render()
    expect(html).toContain('Client review')
    expect(html).toContain('Copy review link')
    expect(html).toContain(en.monthlyReview.no_decision)
    expect(html).not.toContain('Sent for review')
    // Advisory: the publish control is still rendered.
    expect(html).toContain('Publish this version')

    h.review = { current: { versionId: 'v2', versionNumber: 2, decision: 'approved', reviewerName: 'Mei', comment: 'Looks good.', decidedAt: '2026-12-05T02:00:00.000Z' }, earlier: null }
    const decided = await render()
    expect(decided).toContain('Approved by Mei on')
    expect(decided).toContain('Client comment')
    expect(decided).toContain('Looks good.')
    expect(decided).not.toContain('No decision recorded yet')

    h.review = { current: null, earlier: { versionId: 'v1', versionNumber: 1, decision: 'changes_requested', reviewerName: null, comment: 'Fix section 2', decidedAt: '2026-12-04T02:00:00.000Z' } }
    const earlier = await render()
    expect(earlier).toContain('asked for changes on version 1')
    expect(earlier).toContain('Fix section 2')
  })
})
