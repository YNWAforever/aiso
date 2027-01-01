import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { LoadError } from '@/components/dashboard/states/LoadError'
import { ResultsStep } from '@/components/dashboard/ResultsStep'
import { PageReviewPlanner } from '@/components/operating/PageReviewPlanner'
import { requireAuth } from '@/lib/auth'
import { db } from '@/lib/db'
import { projectScanStatus } from '@/lib/view-models/scan-status'
import { readScanEvidence } from '@/lib/scan-evidence'
import { normalizeReviewOrigin } from '@/lib/site-audit-sample'
import { redactSecrets } from '@/lib/security/redact-secrets'
import { guidedActionsHref, guidedScanHref } from '@/lib/operating-loop/links'
import type { Scan } from '@/lib/types'

function withNumericScore<T extends { score: unknown } | null>(row: T): T {
  if (row === null || typeof row.score !== 'string') return row
  return { ...row, score: Number(row.score) }
}

export default async function ActionsScanResultPage({
  params,
}: {
  params: Promise<{ lang: string; clientId: string; scanId: string }>
}) {
  const { lang: requestedLang, clientId, scanId } = await params
  const lang = requestedLang === 'zh-HK' ? 'zh-HK' : 'en'
  const profile = await requireAuth(lang)
  const t = await getTranslations('dashboard')
  const portfolioT = await getTranslations('portfolio')
  let scan: Scan | null = null
  let loadError = false
  try {
    const rows = await db()`
      select * from scans
      where id = ${scanId} and account_id = ${profile.account_id} and client_id = ${clientId}
      limit 1
    `
    scan = withNumericScore((rows[0] ?? null) as Scan | null)
  } catch (error) {
    loadError = true
    const message = error instanceof Error ? error.message : 'unknown'
    console.error('[actions-scan-result] load failed:', redactSecrets(message))
  }
  if (loadError) {
    return <LoadError title={t('workspace_load_error_title')} body={t('workspace_load_error_body')} retryHref={`/${lang}/dashboard/${clientId}/actions/scans/${scanId}`} backHref={guidedActionsHref(lang, clientId)} />
  }
  if (!scan) notFound()
  const display = projectScanStatus({ score: scan.score, grade: scan.grade ?? null, evidence: scan.results?.evidence })
  const origin = normalizeReviewOrigin(scan.url)
  const evidence = readScanEvidence(scan.results?.evidence)
  const sameSite = origin && evidence?.requested.origin === origin
    && evidence.evaluated.origin === origin && evidence.final?.origin === origin
  const redirectedOrigin = !sameSite && origin && evidence?.requested.origin === origin
    && evidence.evaluated.origin === origin ? normalizeReviewOrigin(evidence.final?.origin) : null

  return (
    <main className="mx-auto w-full min-w-0 max-w-3xl px-4 pb-10 sm:px-6">
      <header className="mb-6 pt-8">
        <Link href={guidedActionsHref(lang, clientId)} className="inline-flex min-h-11 items-center text-sm font-semibold text-primary-accessible underline underline-offset-4">
          {t('operating.actions')}
        </Link>
        <h1 className="mt-2 break-words text-2xl font-bold tracking-tight text-foreground">{t('step_results_title')}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{t('step_results_body')}</p>
      </header>
      {display.score != null ? (
        <>
          <ResultsStep scan={scan} lang={lang} clientId={clientId} />
          {sameSite ? (
            <PageReviewPlanner key={crypto.randomUUID()} origin={origin} clientId={clientId} />
          ) : (
            <p role="status" className="mt-5 text-sm text-muted-foreground print:hidden">
              {redirectedOrigin && redirectedOrigin !== origin
                ? t('page_review_redirected', { origin: redirectedOrigin })
                : t('page_review_no_origin')}
            </p>
          )}
        </>
      ) : (
        <div className="space-y-4 rounded-xl border border-dash-border bg-dash-surface p-8">
          <p className="break-all text-sm text-dash-muted">{scan.domain}</p>
          <h2 className="text-lg font-semibold text-dash-text">{portfolioT(display.state === 'failed' ? 'scanIncomplete' : 'scanUnknown')}</h2>
          <p className="text-sm text-dash-muted">{t(display.state === 'failed' ? 'scan_collection_failed_body' : 'scan_collection_unknown_body')}</p>
          <Link
            href={guidedScanHref(lang, clientId, { scanId: scan.id })}
            className="inline-flex min-h-11 items-center rounded-lg border border-dash-border px-4 text-sm font-medium text-dash-text hover:bg-dash-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t('run_new_scan')}
          </Link>
        </div>
      )}
    </main>
  )
}
