import 'server-only'
import { db } from '@/lib/db'
import { isFeatureEnabled } from '@/lib/flags'
import { resolveCommercialEntitlement, type CommercialAccount } from '@/lib/tier'
import { loadOwnedPortfolio } from '@/lib/workspace/load-owned-portfolio'
import { projectScanStatus, type ScanDisplayState } from '@/lib/view-models/scan-status'
import { loadBinding, loadPanelData } from '@/lib/integrations/search-console/store'
import { bindingMatchesDomain } from '@/lib/integrations/search-console/binding'
import type { StudioOpportunities } from './types'

/**
 * Studio redesign R1b: the Overview snapshot and the Weekly report rows.
 *
 * Saved data only. Nothing here calls a model, a provider or Google: every
 * number is read from rows earlier work already wrote, through the same
 * account-scoped readers the dashboard uses, so Overview never shows a figure
 * Monitor or the scan page would contradict. Each section fails on its own:
 * an outage reads `unavailable`, never as zero or as "not connected".
 */
type Section<T> = { status: 'ok'; data: T } | { status: 'empty' | 'unavailable' }

/**
 * `partial` marks a week that has saved canonical answers but no all-platform
 * rollup row yet (collection or classification is still incomplete). Its figures
 * are computed the same way the portfolio computes them, so the Weekly report
 * never shows an older week as "latest" while the portfolio shows a newer one.
 */
export type StudioWeek = { week: string; sovScore: number | null; brandMentions: number; totalQueries: number; partial?: true
  /** Answers the rate is computed over, when that differs from all recorded answers (no rollup yet). */
  classifiedQueries?: number }
export type StudioOverview = {
  visibility: Section<{ sovScore: number; brandMentions: number; totalQueries: number; platformCount: number; week: string }>
  /** Weekly rollup rows (all platforms), newest first; at most 12. */
  weeks: Section<StudioWeek[]>
  scan: Section<{ state: ScanDisplayState; score: number | null; grade: string | null; recordedAt: string }>
  searchConsole: Section<{ clicks: number; impressions: number; dataThrough: string | null }> | { status: 'unbound' | 'not_entitled' }
  opportunities: Section<{ count: number; week: string | null }>
}

const WEEK_LIMIT = 12

/**
 * The classified-answer count a stored rate implies, or null when the rate already equals
 * mentions ÷ recorded answers or no whole count fits it. The stored rate has one decimal place.
 */
export function rollupRateBase(mentions: number, total: number, sov: number): number | null {
  if (!(sov > 0) || !(total > 0) || !(mentions > 0)) return null
  const close = (count: number) => Math.abs(Math.round(1000 * mentions / count) / 10 - sov) <= 0.05
  if (close(total)) return null
  const count = Math.round(100 * mentions / sov)
  return count >= mentions && count < total && close(count) ? count : null
}
const fail = (name: string) => { console.error(`[studio-overview] ${name} read failed`); return { status: 'unavailable' as const } }
const iso = (value: unknown) => value instanceof Date ? value.toISOString() : String(value)

/**
 * Weekly rows (all platforms) for one owned brand, newest first. A finished week
 * comes from its rollup row; a week with canonical answers but no rollup yet is
 * computed from those answers, exactly as `loadOwnedPortfolio` does, and marked
 * `partial`.
 */
export async function loadStudioWeeks(accountId: string, clientId: string, throughWeek: string | null = null): Promise<StudioOverview['weeks']> {
  try {
    // Tenancy inside the statement: the client must be this account's.
    const rows = await db()`
      with owned as (
        select id from clients where id = ${clientId}::uuid and account_id = ${accountId}::uuid
      ), rollup as (
        select s.scan_week, s.sov_score, s.brand_mentions, s.total_queries
        from pulse_weekly_summary s join owned c on c.id = s.client_id
        where s.platform is null
      ), observed as (
        select m.scan_week,
          count(*) filter (where to_jsonb(m)->>'classification_status' = 'classified' and m.brand_mentioned = true and m.raw_answer ~ '[^[:space:]]')::int as brand_mentions,
          count(*) filter (where to_jsonb(m)->>'classification_status' = 'classified' and m.raw_answer ~ '[^[:space:]]' and m.brand_mentioned is not null)::int as classified,
          count(*) filter (where m.raw_answer ~ '[^[:space:]]')::int as collected
        from pulse_metrics m join owned c on c.id = m.client_id
        where (m.run_item_id is null or exists(
            select 1 from pulse_run_items scope_item join pulse_runs scope_run
              on scope_run.id = scope_item.run_id and scope_run.account_id = scope_item.account_id and scope_run.client_id = scope_item.client_id
            where scope_item.id = m.run_item_id and scope_item.client_id = m.client_id and scope_run.purpose = 'canonical'))
          and not exists (select 1 from rollup r where r.scan_week = m.scan_week)
        group by m.scan_week
      ), weeks as (
        select scan_week, sov_score, brand_mentions, total_queries, null::int as classified, false as partial from rollup
        union all
        select scan_week, case when classified > 0 then 100.0 * brand_mentions / classified end, brand_mentions, collected, classified, true from observed
      )
      -- Only the newest week can still be collecting. An older week without a rollup will not
      -- change any more, so it is not labelled partial (its rate base is shown instead).
      select to_char(scan_week, 'YYYY-MM-DD') as scan_week, sov_score, brand_mentions, total_queries,
        partial and scan_week = (select max(newest.scan_week) from weeks newest) as partial, classified
      from weeks
      where scan_week <= coalesce(${throughWeek}::date, 'infinity'::date)
      order by weeks.scan_week desc limit ${WEEK_LIMIT}`
    const parsed = rows.flatMap((row): StudioWeek[] => {
      const sov = row.sov_score == null ? null : Number(row.sov_score)
      const mentions = Number(row.brand_mentions), total = Number(row.total_queries)
      // A finished week stores its rate but not the classified count it was computed over.
      // When that rate is not mentions ÷ recorded answers, recover the count from the rate.
      const classified = row.classified == null ? (sov === null ? null : rollupRateBase(mentions, total, sov)) : Number(row.classified)
      const rateBase = classified !== null && Number.isSafeInteger(classified) && classified >= mentions && classified < total ? { classifiedQueries: classified } : {}
      return typeof row.scan_week === 'string' && row.brand_mentions != null && row.total_queries != null &&
        (sov === null || (Number.isFinite(sov) && sov >= 0 && sov <= 100)) && Number.isSafeInteger(mentions) && Number.isSafeInteger(total) && mentions >= 0 && mentions <= total
        ? [{ week: row.scan_week, sovScore: sov, brandMentions: mentions, totalQueries: total, ...(row.partial === true && { partial: true as const }), ...rateBase }] : []
    })
    return parsed.length ? { status: 'ok', data: parsed } : { status: 'empty' }
  } catch { return fail('weeks') }
}

export async function loadStudioOverview(
  profile: { account_id: string; accounts?: CommercialAccount },
  clientId: string,
  opportunities: StudioOpportunities | null,
  { staff = false }: { staff?: boolean } = {},
): Promise<StudioOverview> {
  const accountId = profile.account_id
  const sql = db()
  const [visibility, weeks, scan, searchConsole] = await Promise.all([
    (async (): Promise<StudioOverview['visibility']> => {
      try {
        const portfolio = await loadOwnedPortfolio({ profile })
        if (portfolio.pulse.status === 'error') return fail('visibility')
        const kpi = portfolio.pulse.data[clientId]?.kpi
        return kpi ? { status: 'ok', data: { sovScore: kpi.sovScore, brandMentions: kpi.brandMentions, totalQueries: kpi.totalQueries, platformCount: kpi.platformCount, week: kpi.scanWeek } } : { status: 'empty' }
      } catch { return fail('visibility') }
    })(),
    loadStudioWeeks(accountId, clientId),
    (async (): Promise<StudioOverview['scan']> => {
      try {
        const [row] = await sql`
          select s.score, s.grade, s.created_at, s.results->'evidence' as evidence
          from scans s join clients c on c.id = s.client_id
          where s.client_id = ${clientId}::uuid and s.account_id = ${accountId}::uuid and c.account_id = ${accountId}::uuid
          order by s.created_at desc nulls last, s.id desc limit 1`
        if (!row) return { status: 'empty' }
        const score = row.score === null || row.score === undefined ? null : Number(row.score)
        const display = projectScanStatus({ score: Number.isFinite(score) ? score : null, grade: typeof row.grade === 'string' ? row.grade : null, evidence: row.evidence })
        return { status: 'ok', data: { state: display.state, score: display.score, grade: display.grade, recordedAt: iso(row.created_at) } }
      } catch { return fail('scan') }
    })(),
    (async (): Promise<StudioOverview['searchConsole']> => {
      if (staff) return { status: 'unavailable' }
      if (!isFeatureEnabled('search_console') || !resolveCommercialEntitlement(profile.accounts).features.search_console) return { status: 'not_entitled' }
      try {
        const binding = await loadBinding(accountId, clientId)
        if (!binding || binding.connectionStatus !== 'active' || !bindingMatchesDomain(binding, binding.currentDomain)) return { status: 'unbound' }
        const panel = await loadPanelData(accountId, clientId)
        return panel.property ? { status: 'ok', data: { clicks: panel.property.clicks, impressions: panel.property.impressions, dataThrough: panel.lastGoodDataThrough } } : { status: 'empty' }
      } catch { return fail('search_console') }
    })(),
  ])
  const opportunitySection: StudioOverview['opportunities'] = opportunities === null ? { status: 'unavailable' }
    : opportunities.state === 'ready' ? { status: 'ok', data: { count: opportunities.suggestions.length, week: opportunities.pulseWeek } }
    : { status: 'empty' }
  return { visibility, weeks, scan, searchConsole, opportunities: opportunitySection }
}
