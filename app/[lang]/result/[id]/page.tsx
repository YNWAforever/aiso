import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { cache } from 'react'
import { db } from '@/lib/db'
import { getE2EScanFixture } from '@/lib/e2e-fixtures'
import { ResultClient } from '@/components/result/ResultClient'
import type { ResultContinuation } from '@/components/result/ClaimScanOnReturn'
import { getProfile } from '@/lib/auth'
import { buildOwnedResultEvidence } from '@/lib/result-evidence'
import { buildPublicResultSummary, canViewFullResult, hasFailedScanPage } from '@/lib/result-access'
import { compareScanEvidence } from '@/lib/scan-evidence'
import { isFeatureEnabled } from '@/lib/flags'
import { workspaceAfterSetup } from '@/lib/onboarding/continuation'
import { redactSecrets } from '@/lib/security/redact-secrets'
import type { Scan } from '@/lib/types'
import type { Metadata } from 'next'

type ScanRead =
  | { status: 'ok'; scan: Scan }
  | { status: 'missing' }
  | { status: 'unavailable' }

function isMalformedScanLookup(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const code = 'code' in error ? String(error.code) : ''
  const message = 'message' in error ? String(error.message) : ''
  return code === '22P02' || /invalid input syntax for type uuid/i.test(message)
}

// Deduped across generateMetadata + page render for the same request.
// Malformed ids are missing; dependency failures remain reloadable.
const getScan = cache(async (id: string): Promise<ScanRead> => {
  const fixture = getE2EScanFixture(id)
  if (fixture) return { status: 'ok', scan: fixture }

  try {
    const rows = await db()`select * from scans where id = ${id} limit 1`
    const row = rows[0] as Record<string, unknown> | undefined
    if (!row) return { status: 'missing' }
    return {
      status: 'ok',
      scan: {
        ...row,
        // numeric comes back as string; timestamptz as Date — normalise to the Scan type
        score: row.score === null ? null : Number(row.score),
        created_at: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
      } as Scan,
    }
  } catch (error) {
    if (isMalformedScanLookup(error)) return { status: 'missing' }
    console.error('[result] scan lookup failed', redactSecrets(error instanceof Error ? error.message : String(error)))
    return { status: 'unavailable' }
  }
})

const EXPECTED_PROFILE_FAILURE_PATTERNS = [
  /NEON_AUTH_BASE_URL/i,
  /Invalid URL/i,
  /endsWith/i,
  /fetch failed/i,
  /network/i,
  /ECONNREFUSED/i,
  /ENOTFOUND/i,
  /ETIMEDOUT/i,
  /timeout/i,
]

function isExpectedProfileLookupFailure(error: unknown) {
  if (!(error instanceof Error)) return false
  const cause = 'cause' in error ? String(error.cause) : ''
  const detail = [error.name, error.message, cause].join(': ')
  return EXPECTED_PROFILE_FAILURE_PATTERNS.some(pattern => pattern.test(detail))
}

type ViewerRead =
  | { status: 'ok'; profile: Awaited<ReturnType<typeof getProfile>> }
  | { status: 'unavailable' }

async function getResultViewerProfile(): Promise<ViewerRead> {
  try {
    return { status: 'ok', profile: await getProfile() }
  } catch (error) {
    if (!isExpectedProfileLookupFailure(error)) {
      console.error('[result] Unexpected profile lookup failure', error)
    }
    return { status: 'unavailable' }
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ lang: string; id: string }>
}): Promise<Metadata> {
  const { lang, id } = await params
  const t = await getTranslations({ locale: lang, namespace: 'resultPage.meta' })
  const read = await getScan(id)

  if (read.status !== 'ok') {
    return { title: t('default_title') }
  }
  const scan = read.scan

  if (hasFailedScanPage(scan.results as Record<string, unknown>)) {
    const title = t('failed_title', { domain: scan.domain })
    return { title, openGraph: { title }, twitter: { card: 'summary', title } }
  }
  const display = buildPublicResultSummary(scan)
  if (display.score === null || display.grade === null) {
    const title = t('unknown_title', { domain: scan.domain })
    return { title, openGraph: { title }, twitter: { card: 'summary', title } }
  }
  const score = Math.round(display.score)
  const grade = display.grade
  const title = t('title', { domain: scan.domain, score, grade })
  const description = t('description', { domain: scan.domain })
  return {
    title,
    description,
    openGraph: { title, description },
    twitter: { card: 'summary_large_image', title, description },
  }
}

/**
 * The owner's most recent earlier scan of the same domain, for the score
 * delta and the one celebration. Filtered by the viewer's own account, never
 * the scan's: only an owner reaches this. Only a comparable scan counts (same
 * scanner method, checks, industry, region and scope, per its evidence
 * signature): otherwise a method or scope change would read as an improvement.
 * A failed lookup just skips the celebration.
 */
async function getPreviousOwnedScan(scan: Scan, accountId: string): Promise<{ score: number; grade: string } | null> {
  if (!scan.created_at) return null
  try {
    const rows = await db()`
      select score, grade, results->'evidence' as evidence from scans
      where account_id = ${accountId} and domain = ${scan.domain} and id <> ${scan.id}
        and created_at < ${scan.created_at} and score is not null and grade is not null
      order by created_at desc limit 1`
    const row = rows[0] as { score: unknown; grade: unknown; evidence: unknown } | undefined
    const score = row ? Number(row.score) : NaN
    if (!row || !Number.isFinite(score) || typeof row.grade !== 'string') return null
    const current = (scan.results as Record<string, unknown>).evidence
    return compareScanEvidence(row.evidence, current).comparable ? { score, grade: row.grade } : null
  } catch {
    return null
  }
}

export default async function ResultPage({
  params,
}: {
  params: Promise<{ lang: string; id: string }>
}) {
  const { lang, id } = await params
  const read = await getScan(id)

  if (read.status === 'missing') notFound()
  if (read.status === 'unavailable') {
    const t = await getTranslations({ locale: lang, namespace: 'resultPage' })
    return (
      <main className="mx-auto max-w-2xl space-y-4 px-4 py-12" data-testid="result-unavailable">
        <h1 className="text-2xl font-bold text-foreground">{t('unavailable_title')}</h1>
        <p className="text-sm text-muted-foreground">{t('unavailable_body')}</p>
        <Link
          href={`/${lang}/result/${encodeURIComponent(id)}`}
          className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground"
        >
          {t('retry')}
        </Link>
      </main>
    )
  }

  const scan = read.scan
  const viewer = await getResultViewerProfile()
  const viewerAccountId = viewer.status === 'ok' ? viewer.profile?.account_id : undefined
  const unlocked = canViewFullResult(scan.account_id, viewerAccountId)
  const summary = buildPublicResultSummary(scan)
  const previous = unlocked && viewerAccountId ? await getPreviousOwnedScan(scan, viewerAccountId) : null

  let continuation: ResultContinuation | undefined
  let workspaceHref: string | undefined
  const continuityEnabled = isFeatureEnabled('activation_continuity')
  if (continuityEnabled) {
    if (viewer.status === 'unavailable') continuation = 'unavailable'
    else if (unlocked) continuation = 'owner'
    else if (viewer.profile === null) continuation = 'signed_out'
    else if (scan.account_id === null) continuation = 'save'
    else continuation = 'inaccessible'
    if (unlocked) {
      const linkedClientId = 'client_id' in scan && typeof scan.client_id === 'string' ? scan.client_id : null
      workspaceHref = linkedClientId
        ? workspaceAfterSetup(lang, linkedClientId, scan.id)
        : `/${lang}/onboarding?scan=${encodeURIComponent(scan.id)}`
    }
  }

  return (
    <ResultClient
      lang={lang}
      summary={summary}
      fullScan={unlocked ? scan : undefined}
      ownedEvidence={unlocked ? buildOwnedResultEvidence((scan.results as Record<string, unknown>).evidence, scan.results as Record<string, unknown>) : undefined}
      previous={previous}
      {...(continuation ? { continuation } : {})}
      {...(workspaceHref ? { workspaceHref } : {})}
    />
  )
}
