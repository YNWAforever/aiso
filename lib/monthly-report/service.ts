import 'server-only'
import { db } from '@/lib/db'
import { loadReportBranding } from '@/lib/reports/store'
import type { ReportLocale } from '@/lib/reports/types'
import type { BrandMonthPeriod } from '@/lib/brand-month/period'
import { readBrandMonth, readMonthPulseWeeks, readMonthAiOverviews } from '@/lib/brand-month/store'
import { buildMonthlyReportSnapshot, normalizeNarrative } from './snapshot'
import { appendMonthlyReport, createMonthlyReport, loadMonthlyReport, loadOpenWorkItems, MonthlyReportExistsError, MonthlyReportSharingChangedError, MonthlyReportStaleError, publishMonthlyReport, revokeMonthlyReport, type MonthlyShareTarget } from './store'
import { buildReportShareUrl, prepareReportShareUrl } from '@/lib/reports/share'
import { appOrigin } from '@/lib/app-origin'

export type DraftResult =
  | { state: 'not_found' }
  | { state: 'branding_required' }
  | { state: 'invalid_narrative' }
  | { state: 'stale' }
  | { state: 'ok'; reportId: string; versionNumber: number }

export const monthLabel = (locale: ReportLocale, period: BrandMonthPeriod) =>
  new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${period.month}T00:00:00Z`))

/**
 * Saves a draft of the brand's monthly report: the month's first draft creates
 * the report, every later one appends a version (098's RPCs, which re-check
 * tenancy and kind). The snapshot is rebuilt from stored rows each time. An
 * omitted narrative keeps the previous draft's, or starts from the default.
 */
export async function draftMonthlyReport(input: {
  accountId: string; clientId: string; actorId: string; period: BrandMonthPeriod; locale: ReportLocale
  narrative?: string | null; baseVersionId?: string | null; now: Date
}): Promise<DraftResult> {
  const { accountId, clientId, period, locale } = input
  const [client] = await db()`select brand_name, domain from clients where id = ${clientId}::uuid and account_id = ${accountId}::uuid`
  if (!client) return { state: 'not_found' }
  const month = await readBrandMonth(accountId, clientId, period)
  if (month.state === 'not_found') return { state: 'not_found' }
  const branding = await loadReportBranding({ accountId })
  if (!branding) return { state: 'branding_required' }
  let narrative: string | null = null
  if (input.narrative !== undefined && input.narrative !== null) {
    narrative = normalizeNarrative(input.narrative)
    if (!narrative) return { state: 'invalid_narrative' }
  }
  const existing = await loadMonthlyReport(accountId, clientId, period.month)
  if (input.baseVersionId !== undefined && input.baseVersionId !== (existing?.versionId ?? null)) return { state: 'stale' }
  if (narrative === null && existing) narrative = existing.snapshot.executiveSummary
  const [pulseWeeks, aiOverview, openWorkItems] = await Promise.all([
    readMonthPulseWeeks(accountId, clientId, period), readMonthAiOverviews(accountId, clientId, period), loadOpenWorkItems(accountId, clientId),
  ])
  const snapshot = buildMonthlyReportSnapshot({
    locale, period, monthLabel: monthLabel(locale, period), branding,
    client: { name: String(client.brand_name ?? client.domain ?? ''), domain: String(client.domain ?? '') },
    activity: month.activity, snapshots: month.snapshots, pulseWeeks, aiOverview, openWorkItems,
    narrative, now: input.now,
  })
  const write = { accountId, clientId, locale, narrative: snapshot.executiveSummary, snapshot, actorId: input.actorId }
  if (existing) {
    try {
      return { state: 'ok', ...await appendMonthlyReport({ ...write, reportId: existing.reportId, baseVersionId: input.baseVersionId ?? undefined }) }
    } catch (error) {
      if (error instanceof MonthlyReportStaleError) return { state: 'stale' }
      throw error
    }
  }
  try {
    return { state: 'ok', ...await createMonthlyReport({ ...write, month: period.month }) }
  } catch (error) {
    if (!(error instanceof MonthlyReportExistsError)) throw error
    if (input.baseVersionId !== undefined) return { state: 'stale' }
    const raced = await loadMonthlyReport(accountId, clientId, period.month)
    if (!raced) throw error
    return { state: 'ok', ...await appendMonthlyReport({ ...write, reportId: raced.reportId }) }
  }
}

export type PublishResult =
  | { state: 'not_found' } | { state: 'stale' } | { state: 'sharing_changed' }
  | { state: 'ok'; shareUrl: string; versionNumber: number }

/**
 * Publishes the draft the operator reviewed. 027's RPC refuses it when a newer
 * draft has been saved since ('reviewed version is stale'), so what goes out is
 * exactly what was looked at.
 */
export async function publishMonthly(input: { accountId: string; clientId: string; period: BrandMonthPeriod; reviewedVersionId: string; shareVersion?: number }): Promise<PublishResult> {
  const report = await loadMonthlyReport(input.accountId, input.clientId, input.period.month)
  if (!report) return { state: 'not_found' }
  if (report.versionId !== input.reviewedVersionId) return { state: 'stale' }
  try {
    const shareUrlBuilder = prepareReportShareUrl(appOrigin())
    const published = await publishMonthlyReport({ accountId: input.accountId, clientId: input.clientId, reportId: report.reportId,
      reviewedVersionId: input.reviewedVersionId, shareVersion: input.shareVersion })
    return { state: 'ok', versionNumber: report.versionNumber,
      shareUrl: shareUrlBuilder({ locale: report.snapshot.locale, slug: published.publicSlug, shareVersion: published.shareVersion }) }
  } catch (error) {
    if (error instanceof MonthlyReportSharingChangedError) return { state: 'sharing_changed' }
    if (error instanceof Error && /reviewed version is stale/.test(error.message)) return { state: 'stale' }
    throw error
  }
}

export async function revokeMonthly(input: { accountId: string; clientId: string; period: BrandMonthPeriod; target?: MonthlyShareTarget }): Promise<{ state: 'not_found' | 'sharing_changed' | 'ok' }> {
  const report = await loadMonthlyReport(input.accountId, input.clientId, input.period.month)
  if (!report?.publishedVersionId || (report.status !== 'published' && !input.target)) return { state: 'not_found' }
  const target = input.target ?? { publishedVersionId: report.publishedVersionId, shareVersion: report.shareVersion }
  try {
    await revokeMonthlyReport({ accountId: input.accountId, clientId: input.clientId, reportId: report.reportId, target })
    return { state: 'ok' }
  } catch (error) {
    if (error instanceof MonthlyReportSharingChangedError) return { state: 'sharing_changed' }
    throw error
  }
}

/** The live share link for a published monthly report, or null. Built server-side; the signature never leaves the server otherwise. */
export function monthlyShareUrl(report: { status: string; publicSlug: string; shareVersion: number; publishedLocale: 'en' | 'zh-HK' | null }): string | null {
  return report.status === 'published' && report.publishedLocale
    ? buildReportShareUrl({ origin: appOrigin(), locale: report.publishedLocale, slug: report.publicSlug, shareVersion: report.shareVersion })
    : null
}
