import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { LoadError } from '@/components/dashboard/states/LoadError'
import { LocalTrustStep } from '@/components/dashboard/local-trust/LocalTrustStep'
import { requireAuth } from '@/lib/auth'
import { db } from '@/lib/db'
import { isSmeCopilotUiEnabled } from '@/lib/flags'
import { getLocalTrustProfile, getOrCreateLocalTrustSnapshot } from '@/lib/localTrust/store'
import { readMissedAnswers } from '@/lib/pulse/missed-answers'
import { redactSecrets } from '@/lib/security/redact-secrets'
import { resolveCommercialEntitlement } from '@/lib/tier'
import { guidedReportsHref } from '@/lib/operating-loop/links'
import type {
  Scan, AgentCompetitor, PulseWeeklySummary, PulseMetric, Client, LocalTrustProfile,
} from '@/lib/types'

function withNumericScore<T extends { score: unknown } | null>(row: T): T {
  if (row === null || typeof row.score !== 'string') return row
  return { ...row, score: Number(row.score) }
}

/** Canonical Local Trust ROI Home view (`/[lang]/dashboard/[clientId]?view=roi`). */
export async function BrandRoiScreen({ params, searchParams }: {
  params: Promise<{ lang: string; clientId: string }>
  searchParams?: Promise<{ scanId?: string | string[] }>
}) {
  const { lang, clientId } = await params
  const rawSearch = (await searchParams) ?? {}
  const scanId = typeof rawSearch.scanId === 'string' ? rawSearch.scanId : undefined
  const profile = await requireAuth(lang)
  const t = await getTranslations('dashboard')
  const entitlement = resolveCommercialEntitlement(profile.accounts)
  const { features } = entitlement
  const smeCopilot = isSmeCopilotUiEnabled({ clientId, accountId: profile.account_id })

  type Workspace = {
    typedClient: Client
    scan: Scan | null
    summary: PulseWeeklySummary[]
    missed: PulseMetric[]
    agentCompetitors: AgentCompetitor[]
    localTrustScan: Scan | null
    localTrustCompetitors: AgentCompetitor[]
    localTrustProfile: LocalTrustProfile | null
    localTrustData: Awaited<ReturnType<typeof getOrCreateLocalTrustSnapshot>> | null
  }

  const sql = db()
  let workspace: Workspace | null = null
  let clientMissing = false
  let loadError = false

  try {
    const clientRows = await sql`
      select id, brand_name, domain, industry, competitors, status, created_at, region
      from clients
      where id = ${clientId} and account_id = ${profile.account_id}
      limit 1
    `
    const client = clientRows[0] as Client | undefined
    if (!client) {
      clientMissing = true
    } else {
      const typedClient = client as Client
      const specificScanPromise = scanId
        ? sql`select * from scans where id = ${scanId} and account_id = ${profile.account_id} and client_id = ${clientId} limit 1`
        : Promise.resolve([])
      const localTrustScansPromise = sql`select * from scans where client_id = ${clientId} and account_id = ${profile.account_id}
              order by created_at desc limit 25`
      const [latestRows, specificRows, pulseSummaryRows, pulseMetricsRows, localTrustRows] = await Promise.all([
        sql`select * from scans where client_id = ${clientId} and account_id = ${profile.account_id}
              order by created_at desc limit 1`,
        specificScanPromise,
        sql`select * from pulse_weekly_summary
              where client_id = ${clientId} order by scan_week limit 40`,
        readMissedAnswers(sql, profile.account_id, clientId),
        localTrustScansPromise,
      ])

      const latestScan = withNumericScore((latestRows[0] ?? null) as Scan | null)
      const specificScan = withNumericScore((specificRows[0] ?? null) as Scan | null)
      const scan = scanId ? specificScan : latestScan
      const summary = pulseSummaryRows as unknown as PulseWeeklySummary[]
      const missed = pulseMetricsRows as unknown as PulseMetric[]
      const localTrustScanRows = (localTrustRows as unknown as Scan[]).map(withNumericScore)
      const localTrustScan = localTrustScanRows[0] ?? null

      // ROI has its own competitor permission; it never unlocks ImproveStep.
      const allowRoiCompetitors = features.local_trust_roi
      const [, , agentCompRows] = scan
        ? await Promise.all([
            features.agent_recs
              ? sql`select * from agent_recommendations where scan_id = ${scan.id} order by priority, impact_score desc`
              : Promise.resolve([]),
            features.agent_progress
              ? sql`select * from agent_progress where scan_id = ${scan.id}`
              : Promise.resolve([]),
            features.agent_competitors || allowRoiCompetitors
              ? sql`select * from agent_competitors where scan_id = ${scan.id} order by mention_rate desc`
              : Promise.resolve([]),
          ])
        : [[], [], []]
      const agentCompetitors = agentCompRows as unknown as AgentCompetitor[]
      const localTrustComps = (allowRoiCompetitors && localTrustScan && localTrustScan.id !== scan?.id)
        ? await sql`select * from agent_competitors where scan_id = ${localTrustScan.id} order by mention_rate desc`
        : []
      const localTrustCompetitors = localTrustScan
        ? (localTrustScan.id === scan?.id ? agentCompetitors : (localTrustComps as unknown as AgentCompetitor[]))
        : []
      const hasAggregatePulseBaseline = summary.some(row => !row.platform)
      const hasLocalTrustBaseline = Boolean(localTrustScan || hasAggregatePulseBaseline)
      const localTrustProfile = await getLocalTrustProfile(clientId, profile.account_id)
      const localTrustData = features.local_trust_roi && hasLocalTrustBaseline
        ? await getOrCreateLocalTrustSnapshot({
            client: typedClient,
            accountId: profile.account_id,
            latestScan: localTrustScan,
            profile: localTrustProfile,
            pulseSummary: summary,
            missed,
            competitors: localTrustCompetitors,
          })
        : null
      workspace = {
        typedClient, scan, summary, missed,
        agentCompetitors,
        localTrustScan, localTrustCompetitors,
        localTrustProfile, localTrustData,
      }
    }
  } catch (err) {
    loadError = true
    const message = err instanceof Error ? err.message : String(err)
    console.error('[dashboard] workspace query failed:', redactSecrets(message))
  }

  if (clientMissing) notFound()
  if (loadError || !workspace) {
    return (
      <LoadError title={t('workspace_load_error_title')} body={t('workspace_load_error_body')} retryHref={`/${lang}/dashboard/${clientId}?view=roi`} backHref={`/${lang}/dashboard`} />
    )
  }

  const { scan, localTrustCompetitors, localTrustProfile, localTrustData } = workspace
  const hasAggregatePulseBaseline = workspace.summary.some(row => !row.platform)
  const hasLocalTrustBaseline = Boolean(workspace.localTrustScan || hasAggregatePulseBaseline)
  const roiBody = features.local_trust_roi ? t('step_roi_body') : t('step_roi_locked')
  const reportT = await getTranslations('reports')
  const reportHref = guidedReportsHref(lang, { brand: clientId, ...(scan ? { scanId: scan.id } : {}) })

  return (
    <main className="mx-auto w-full max-w-3xl px-4 pb-10 sm:px-6">
      <header className="mb-6 pt-8">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{t('step_roi_title')}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{roiBody}</p>
      </header>
      {!smeCopilot && <div className="mb-5">
        <Link
          href={reportHref}
          className="flex min-h-11 items-center justify-between gap-4 rounded-xl border border-border bg-card px-4 py-3 text-sm shadow-e1 transition-colors hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <span>
            <span className="block font-semibold text-foreground">{reportT('list_title')}</span>
            <span className="block text-xs text-muted-foreground">{reportT('dashboard_entry_body')}</span>
          </span>
          <span className="shrink-0 font-semibold text-primary-accessible">
            {features.client_reports_online ? reportT('open_reports') : reportT('upgrade_badge')}
          </span>
        </Link>
      </div>}
      <LocalTrustStep
        lang={lang}
        clientId={clientId}
        features={features}
        profile={localTrustProfile}
        snapshot={hasLocalTrustBaseline ? (localTrustData?.snapshot ?? null) : null}
        actions={hasLocalTrustBaseline ? (localTrustData?.actions ?? []) : []}
        roiUnavailable={localTrustData?.roi.unavailable ?? null}
        competitors={localTrustCompetitors}
      />
    </main>
  )
}
