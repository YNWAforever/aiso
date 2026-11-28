import { startTransition, Suspense, use, useState, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { AppRouterContext, type AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { NextIntlClientProvider } from 'next-intl'
import { ReportsList } from '@/components/reports/ReportsList'
import { MonthlyReportsList } from '@/components/reports/MonthlyReportsList'
import { MonthlyReportEditor } from '@/components/monthly-report/MonthlyReportEditor'
import { MonthlyReportPublish } from '@/components/monthly-report/MonthlyReportPublish'
import { MonthlyReviewForm, type ExistingReview } from '@/components/monthly-report/MonthlyReviewForm'
import { RecordSnapshotsButton } from '@/components/brand-month/RecordSnapshotsButton'
import en from '@/messages/en.json'

export type ListData =
  | { kind: 'scan'; rows: ComponentProps<typeof ReportsList>['reports'] }
  | { kind: 'monthly'; rows: ComponentProps<typeof MonthlyReportsList>['rows'] }
  | { kind: 'month-record'; month: string; pending: boolean }
  | { kind: 'review'; versionId: string; token?: string; existing: ExistingReview | null }
  | { kind: 'monthly-detail'; versionId: string | null; narrative: string | null; locale: 'en' | 'zh-HK'; shareUrl: string | null; shareVersion?: number; publishedVersionId?: string | null }

function Detail({ data }: { data: Extract<ListData, { kind: 'monthly-detail' }> }) {
  const t = en.monthlyReport
  return <>
    {data.versionId && <MonthlyReportPublish clientId="client" month="2026-10" versionId={data.versionId}
      latestIsPublished={false} shareUrl={data.shareUrl} shareVersion={data.shareVersion ?? 1} publishedVersionId={data.publishedVersionId ?? null} copy={{ shared: t.shared, notShared: t.not_shared,
        shareLink: t.share_link, publish: t.publish_latest, revoke: t.revoke, failed: t.publish_failed, stale: t.stale, sharingChanged: t.sharing_changed }} />}
    <MonthlyReportEditor key="client/2026-10" clientId="client" month="2026-10" locale={data.locale}
      narrative={data.narrative} versionId={data.versionId} copy={{ language: t.language, narrative: t.narrative,
        save: t.save, failed: t.failed, brandingRequired: t.branding_required, invalidNarrative: t.invalid_narrative,
        saveConflict: t.save_conflict, keepEdits: t.keep_edits, useSavedDraft: t.use_saved_draft,
        aiDraft: t.ai_draft, aiDrafting: t.ai_drafting, aiDraftNote: t.ai_draft_note, aiDraftUnavailable: t.ai_draft_unavailable,
        aiDraftInvalid: t.ai_draft_invalid, aiDraftFirstSave: t.ai_draft_requires_draft, aiDraftSuperseded: t.ai_draft_superseded }} />
  </>
}
const initial = JSON.parse(document.getElementById('list-data')!.textContent!) as ListData
function List({ data }: { data: ListData }) {
  if (data.kind === 'month-record') {
    return data.pending ? <RecordSnapshotsButton key={data.month} clientId="client" month={data.month} label={en.month.record} failed={en.month.record_failed} />
      : <p role="status">Figures recorded</p>
  }
  if (data.kind === 'review') {
    const rc = en.monthlyReview
    const token = data.token ?? data.versionId
    return <MonthlyReviewForm key={`fixture/${data.versionId}/${token}`} slug="fixture" token={token} existing={data.existing} locale="en"
      copy={{ title: rc.title, intro: rc.intro, approve: rc.approve, requestChanges: rc.request_changes,
        nameLabel: rc.name_label, namePlaceholder: rc.name_placeholder, commentLabel: rc.comment_label,
        commentPlaceholder: rc.comment_placeholder, commentRequired: rc.comment_required, submit: rc.submit,
        submitting: rc.submitting, recordedApproved: rc.recorded_approved, recordedByApproved: rc.recorded_by_approved,
        recordedChanges: rc.recorded_changes, recordedByChanges: rc.recorded_by_changes, failed: rc.failed, linkUnavailable: rc.link_unavailable, already: rc.already }} />
  }
  if (data.kind === 'monthly-detail') return <Detail data={data} />
  return data.kind === 'monthly'
    ? <MonthlyReportsList lang="en" clientId="client" rows={data.rows} />
    : <ReportsList lang="en" clientId="client" clientName="Example" domain="example.com" reports={data.rows} />
}
function Fixture() {
  const [refresh, setRefresh] = useState<Promise<ListData> | null>(null)
  const router = {
    refresh: () => startTransition(() => setRefresh(fetch('/list-data').then(response => response.json()))),
  } as AppRouterInstance
  return <AppRouterContext.Provider value={router}>
    <button onClick={router.refresh}>Refresh rows</button>
    <List data={refresh ? use(refresh) : initial} />
  </AppRouterContext.Provider>
}
createRoot(document.getElementById('root')!).render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
  <Suspense fallback={null}><Fixture /></Suspense>
</NextIntlClientProvider>)
