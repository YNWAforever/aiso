import { notFound, redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { LoadError } from '@/components/dashboard/states/LoadError'
import { ScanStep, type ScanQuota } from '@/components/dashboard/ScanStep'
import { requireAuth } from '@/lib/auth'
import { db } from '@/lib/db'
import { readAuthenticatedScanQuota } from '@/lib/security/authenticated-scan-quota'
import { loadOwnedScanChoices } from '@/lib/workspace/scan-choices'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { brandBase, guidedScanHref, isOpaqueId } from '@/lib/operating-loop/links'
import { isGuidedOperatingLoopEnabled, isGuidedRolloutRestricted } from '@/lib/flags'
import type { Client, Scan } from '@/lib/types'

function withNumericScore<T extends { score: unknown } | null>(row: T): T {
  if (row === null || typeof row.score !== 'string') return row
  return { ...row, score: Number(row.score) }
}

export default async function ActionsScanPage({
  params, searchParams,
}: {
  params: Promise<{ lang: string; clientId: string }>
  searchParams: Promise<{ scanId?: string | string[] }>
}) {
  const { lang: requestedLang, clientId } = await params
  const lang = requestedLang === 'zh-HK' ? 'zh-HK' : 'en'
  const profile = await requireAuth(lang)
  const t = await getTranslations('dashboard')
  const entitlement = resolveCommercialEntitlement(profile.accounts)
  const { scanId } = await searchParams
  const selectedScanId = typeof scanId === 'string' && isOpaqueId(scanId) ? scanId : undefined
  if (isGuidedRolloutRestricted() && !isGuidedOperatingLoopEnabled({ clientId, accountId: profile.account_id })) {
    redirect(`${brandBase(lang, clientId)}?step=scan${selectedScanId ? `&scanId=${encodeURIComponent(selectedScanId)}` : ''}`)
  }

  let scanQuota: ScanQuota = { kind: 'unlimited' }
  if (entitlement.plan === 'free') scanQuota = { kind: 'upgrade' }
  else if (entitlement.monthlyScanLimit !== null) {
    try {
      scanQuota = { kind: 'metered', ...(await readAuthenticatedScanQuota(profile.account_id)) }
    } catch {
      scanQuota = { kind: 'metered', limit: entitlement.monthlyScanLimit, remaining: null }
    }
  }

  const sql = db()
  let client: Client | null = null
  let scan: Scan | null = null
  let scanHistory: Awaited<ReturnType<typeof loadOwnedScanChoices>> = []
  try {
    const rows = await sql`
      select id, brand_name, domain, industry, competitors, status, created_at, region
      from clients where id = ${clientId} and account_id = ${profile.account_id} limit 1
    `
    client = (rows[0] as Client | undefined) ?? null
    if (client) {
      scanHistory = await loadOwnedScanChoices({ accountId: profile.account_id, clientId })
      if (selectedScanId) {
        const specific = await sql`select * from scans where id = ${selectedScanId} and account_id = ${profile.account_id} and client_id = ${clientId} limit 1`
        scan = withNumericScore((specific[0] ?? null) as Scan | null)
      } else {
        const latest = await sql`select * from scans where client_id = ${clientId} and account_id = ${profile.account_id} order by created_at desc limit 1`
        scan = withNumericScore((latest[0] ?? null) as Scan | null)
      }
    }
  } catch (error) {
    console.error('[actions-scan] load failed:', error instanceof Error ? error.message : 'unknown')
    return <LoadError title={t('workspace_load_error_title')} body={t('workspace_load_error_body')} retryHref={guidedScanHref(lang, clientId)} backHref={guidedScanHref(lang, clientId)} />
  }
  if (!client) notFound()

  return (
    <main className="mx-auto w-full min-w-0 max-w-3xl px-4 pb-10 sm:px-6">
      <header className="mb-6 pt-8">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{t('step_scan_title')}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{t('step_scan_body')}</p>
      </header>
      <ScanStep
        key={scan?.id ?? clientId}
        lang={lang}
        clientId={clientId}
        client={client}
        scan={scan}
        scanHistory={scanHistory}
        quota={scanQuota}
      />
    </main>
  )
}
