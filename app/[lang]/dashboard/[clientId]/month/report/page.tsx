import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { MonthlyReportBody } from '@/components/monthly-report/MonthlyReportBody'
import { RecordSnapshotsButton } from '@/components/brand-month/RecordSnapshotsButton'
import { MonthlyReportEditor } from '@/components/monthly-report/MonthlyReportEditor'
import { MonthlyReportPublish } from '@/components/monthly-report/MonthlyReportPublish'
import { MonthlyReviewStatus } from '@/components/monthly-report/MonthlyReviewStatus'
import { requireAuth } from '@/lib/auth'
import { isGuidedOperatingLoopEnabled } from '@/lib/flags'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { db } from '@/lib/db'
import { dueSnapshots, hongKongMonthKey, isViewableMonth, periodOf } from '@/lib/brand-month/period'
import { readRecordedSnapshotKinds } from '@/lib/brand-month/store'
import { loadMonthlyReport } from '@/lib/monthly-report/store'
import { monthLabel, monthlyShareUrl } from '@/lib/monthly-report/service'
import { monthlyReviewLink, readReviewState } from '@/lib/monthly-report/review'
import { ReportDocument } from '@/components/reports/ReportDocument'
import { serveGuidedMigration } from '@/lib/operating-loop/server-redirect'
import { guidedMonthlyReportHref, guidedReportsHref } from '@/lib/operating-loop/links'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Retainer OS Slice C1: the brand's monthly report draft. Reads only; saving is the editor's POST. */
export default async function MonthlyReportPage({ params, searchParams, canonical = false }: {
  params: Promise<{ lang: string; clientId: string }>
  searchParams?: Promise<{ m?: string | string[] }>
  canonical?: boolean
}) {
  const { lang, clientId } = await params
  const locale = lang === 'zh-HK' ? 'zh-HK' : 'en'
  const rawSearch = (await searchParams) ?? {}
  const profile = await requireAuth(locale)
  if (!canonical) await serveGuidedMigration(locale, clientId, 'month', ['report'], rawSearch, { accountId: profile.account_id })
  if (!resolveCommercialEntitlement(profile.accounts).features.client_reports_online) notFound()
  const now = new Date(), asked = rawSearch.m
  const key = typeof asked === 'string' ? asked : hongKongMonthKey(now)
  const period = periodOf(key)
  // Drafting and publishing stay within the month view's lookback; an older month opens only to stop sharing its report.
  const canDraft = isViewableMonth(key, now)
  if (!UUID.test(clientId) || !period || key > hongKongMonthKey(now)) notFound()
  const [client] = await db()`select brand_name, domain from clients where id = ${clientId}::uuid and account_id = ${profile.account_id}::uuid`
  if (!client) notFound()
  const report = await loadMonthlyReport(profile.account_id, clientId, period.month)
  if (!canDraft && !report) notFound()
  const recordedKinds = canDraft ? await readRecordedSnapshotKinds(profile.account_id, clientId, period).catch(() => null) : []
  const pendingFigures = recordedKinds && canDraft ? dueSnapshots(period, now).filter(kind => !recordedKinds.includes(kind)) : []
  // Each search entry is marked not_recorded only when its whole month snapshot was absent at save time.
  const hasNewFigures = report && recordedKinds?.some(kind => report.snapshot.search[kind].state === 'not_recorded')
  const pendingMessage = pendingFigures.length === 2 ? 'figures_pending'
    : pendingFigures[0] === 'opening' ? 'opening_figures_pending' : 'closing_figures_pending'
  const t = await getTranslations('monthlyReport')
  const recordFailed = pendingFigures.length ? (await getTranslations('month'))('record_failed') : ''
  // The report renders in its own language, whatever the dashboard's: a zh-HK report reads the same from /en and /zh-HK.
  const reportLang = report?.snapshot.locale ?? locale
  const latestIsPublished = report?.status === 'published' && report.publishedVersionId === report.versionId
  const brandName = String(client.brand_name ?? client.domain ?? '')
  const brandDomain = client.domain ? String(client.domain) : undefined
  const r = await getTranslations({ locale: reportLang, namespace: 'monthlyReport' })
  // Phase 3 (advisory): the review link and the client's recorded decision. It is
  // shown next to the publish controls, never as a gate on them.
  let reviewBlock: {
    reviewUrl: string | null
    statusLine: string
    comment: string | null
    copy: { title: string; intro: string; copyLink: string; commentHeading: string }
  } | null = null
  if (report && canDraft) {
    const rv = await getTranslations({ locale, namespace: 'monthlyReview' })
    const state = await readReviewState({
      accountId: profile.account_id, clientId, reportId: report.reportId, latestVersionId: report.versionId, versionNumber: report.versionNumber,
    }).catch(() => null)
    const date = (value: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'Asia/Hong_Kong' }).format(new Date(value))
    const review = state?.current ?? state?.earlier
    let statusLine = state ? rv('no_decision') : rv('status_unavailable')
    if (review) {
      const approved = review.decision === 'approved'
      const message = state?.earlier ? (approved ? 'earlier_approved' : 'earlier_changes')
        : review.reviewerName ? (approved ? 'recorded_by_approved' : 'recorded_by_changes')
        : (approved ? 'recorded_approved' : 'recorded_changes')
      statusLine = rv(message, { date: date(review.decidedAt), n: review.versionNumber, name: review.reviewerName ?? '' })
    }
    reviewBlock = {
      reviewUrl: report.status === 'revoked' ? null
        : monthlyReviewLink({ locale: report.snapshot.locale, publicSlug: report.publicSlug, reportId: report.reportId, versionId: report.versionId }),
      statusLine,
      comment: review?.comment ?? null,
      copy: { title: rv('title'), intro: rv(report.status === 'revoked' ? 'withdrawn' : 'dashboard_intro'),
        copyLink: rv('copy_link'), commentHeading: rv('comment_heading') },
    }
  }
  return (
    <main className="mx-auto w-full max-w-4xl space-y-6 px-4 py-8 sm:px-6">
      {canonical ? <div className="print:hidden">
        <Link href={canonical ? guidedReportsHref(locale, { brand: clientId, type: 'monthly' }) : `/${locale}/dashboard/${clientId}/reports`}
          className="inline-flex min-h-11 items-center rounded-md border border-border px-3 text-sm hover:bg-muted">{t('back_to_month')}</Link>
      </div> : <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-medium text-primary">{String(client.brand_name ?? client.domain ?? '')}</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">{t('title')} · {monthLabel(locale, period)}</h1>
          {report ? <p className="mt-1 text-sm text-muted-foreground">{t(latestIsPublished ? 'published_version' : 'draft_version', { n: report.versionNumber })}</p> : null}
        </div>
        {canDraft ? <Link href={`/${locale}/dashboard/${clientId}/month?m=${key}`} className="inline-flex min-h-11 items-center rounded-md border border-border px-3 text-sm hover:bg-muted">{t('back_to_month')}</Link> : null}
      </header>}
      {(pendingFigures.length > 0 || hasNewFigures || recordedKinds === null) ? (
        <section className="space-y-3 rounded-lg border border-border p-4 text-sm">
          {pendingFigures.length > 0 ? <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="status">{t(pendingMessage)}</p>
            <RecordSnapshotsButton key={`${clientId}/${key}`} clientId={clientId} month={key} label={t('record_figures')} failed={recordFailed} />
          </div> : null}
          {hasNewFigures ? <p role="status">{t('figures_new_draft')}</p> : null}
          {recordedKinds === null ? <p role="status">{t('figures_unavailable')}</p> : null}
        </section>
      ) : null}
      {report ? (() => {
        const view = <MonthlyReportBody snapshot={report.snapshot} lang={reportLang} copy={{
        delivered: r('delivered'), verifiedLive: r('verified_live'), selfReported: r('self_reported'), none: r('none'),
        aioCoverage: r.raw('aio_coverage'), aioNoSearches: r('aio_no_searches'),
        visibility: r('visibility'), visibilityPending: r('visibility_pending'),
        visibilityOpening: r('visibility_opening'), visibilityClosing: r('visibility_closing'),
        visibilityChange: r('visibility_change'), visibilityVerdict: r('visibility_verdict'),
        visibilityRising: r('visibility_rising'), visibilityFalling: r('visibility_falling'),
        visibilityPlatform: r('visibility_platform'), visibilityRuleNote: r.raw('visibility_rule_note'),
        search: r('search'), before: r('before'), searchCoverage: r.raw('search_coverage'), endOfMonth: r('end_of_month'),
        clicks: r('clicks'), impressions: r('impressions'), notConnected: r('not_connected'), notRecorded: r('not_recorded'), nextMonth: r('next_month'),
        }} />
        return canonical
          ? <ReportDocument
              locale={reportLang}
              mode="preview"
              reportType="monthly"
              telemetry={isGuidedOperatingLoopEnabled({ clientId, accountId: profile.account_id })}
              title={`${t('title')} · ${monthLabel(locale, period)}`}
              brand={{ name: brandName, domain: brandDomain }}
              preparedBy={{ name: report.snapshot.branding.agencyName, logoUrl: report.snapshot.branding.logoUrl }}
              periodLabel={period.month}
              state={latestIsPublished ? 'published' : 'draft'}
              accentColor={report.snapshot.branding.primaryColor}
              returnHref={guidedMonthlyReportHref(locale, clientId, key)}
            >{view}</ReportDocument>
          : view
      })() : null}
      {report ? <MonthlyReportPublish key={`sharing/${clientId}/${key}`} clientId={clientId} month={key} versionId={report.versionId} canPublish={canDraft}
        latestIsPublished={latestIsPublished} shareUrl={monthlyShareUrl(report)}
         shareVersion={report.shareVersion} publishedVersionId={report.publishedVersionId}
        copy={{ shared: t('shared'), notShared: t('not_shared'), shareLink: t('share_link'), publish: t('publish_latest'), revoke: t('revoke'),
          failed: t('publish_failed'), stale: t('stale'), sharingChanged: t('sharing_changed') }} /> : null}
      {reviewBlock ? <MonthlyReviewStatus copy={reviewBlock.copy} reviewUrl={reviewBlock.reviewUrl}
        statusLine={reviewBlock.statusLine} comment={reviewBlock.comment} /> : null}
      {canDraft ? <MonthlyReportEditor key={`${clientId}/${key}`} clientId={clientId} month={key} locale={report?.snapshot.locale ?? locale} narrative={report?.snapshot.executiveSummary ?? null} versionId={report?.versionId ?? null}
        copy={{ language: t('language'), narrative: t('narrative'), save: t('save'), failed: t('failed'), brandingRequired: t('branding_required'), invalidNarrative: t('invalid_narrative'),
           saveConflict: t('save_conflict'), keepEdits: t('keep_edits'), useSavedDraft: t('use_saved_draft'),
          aiDraft: t('ai_draft'), aiDrafting: t('ai_drafting'), aiDraftNote: t('ai_draft_note'), aiDraftUnavailable: t('ai_draft_unavailable'),
          aiDraftInvalid: t('ai_draft_invalid'), aiDraftFirstSave: t('ai_draft_requires_draft'), aiDraftSuperseded: t('ai_draft_superseded') }} /> : null}
    </main>
  )
}
