import 'server-only'
import {readUserPulseOptions} from '@/lib/pulse/runs/user-dispatch'
import type {PulseAvailability} from '@/lib/pulse/runs/availability'
import { isFirstWeekWindow, monitoringSetupFromRows, readMonitoringGuidanceFor } from '@/lib/pulse/runs/monitoring-guidance-read'
import type {MonitoringGuidanceRead} from '@/lib/view-models/monitoring-guidance'
import { projectScanStatus } from '@/lib/view-models/scan-status'
import { db } from '@/lib/db'
import { resolveCommercialEntitlement, type CommercialAccount } from '@/lib/tier'
import { projectObservedSummary, type ObservedPulseSummary } from '@/lib/pulse/observed-summary'
import { attachManifestCoverage } from '@/lib/pulse/runs/read-coverage'
import type { AgentCompetitor, AgentProgress, AgentRecommendation, Client, ClientOverview, Scan } from '@/lib/types'
import { loadMaintenanceSnapshot,type MaintenanceSnapshot } from './maintenance'
import {normalizeAgentNumbers} from './agent-numbers'
import type { TrendScan } from '@/lib/view-models/overview-stats'
import { listTasks } from '@/lib/tasks/list'
import type { TaskRow } from '@/lib/tasks/status'

export type WorkspaceRead<T> = { status: 'ok' | 'error' | 'locked'; data: T }
export type WorkspaceClient = Pick<Client, 'id' | 'brand_name' | 'domain' | 'industry' | 'status'>
export type OwnedWorkspace = {
  client: WorkspaceClient
  scan: WorkspaceRead<Scan | null>
  history: WorkspaceRead<ClientOverview['scanHistory']>
  pulse: WorkspaceRead<ObservedPulseSummary>
  missed: WorkspaceRead<ClientOverview['missedOpportunities']>
  recommendations: WorkspaceRead<AgentRecommendation[]>
  progress: WorkspaceRead<AgentProgress[]>
  competitors: WorkspaceRead<AgentCompetitor[]>
  monitoring?:WorkspaceRead<PulseAvailability|null>
  setup?:WorkspaceRead<{active:number;contextConfirmed:boolean;canEditPrompts?:boolean;unfinishedOnboarding?:boolean}|null>
  maintenance?:WorkspaceRead<MaintenanceSnapshot|null>
  /** The same rows as history, newest first, with their evidence. */
  trend?: WorkspaceRead<TrendScan[]>
  /** How many tasks (work items) this brand has ever saved. */
  tasks?: WorkspaceRead<number>
  /** Today only, explicitly opted in after ownership. Absent means not requested. */
  savedWork?: WorkspaceRead<TaskRow[]>
  /** Flag-enabled Today only; absent means no evidence/guidance reads. */
  activationGuidance?: MonitoringGuidanceRead
}
type HistoryRow = { id: string; domain: string; score: number | null; grade: string | null; created_at: string; evidence: unknown }

async function read<T>(name: string, work: () => Promise<T>, empty: T): Promise<WorkspaceRead<T>> {
  try { return { status: 'ok', data: await work() } } catch {
    console.error(`[workspace] ${name} read failed`)
    return { status: 'error', data: empty }
  }
}
function unavailable<T>(data: T, status: 'locked' | 'error' | 'ok' = 'ok'): WorkspaceRead<T> { return { status, data } }
function number(value: unknown): number | null {
  if ((typeof value !== 'number' && typeof value !== 'string') || typeof value==='string'&&value.trim()==='') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function timestamp(value: unknown): string {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : ''
  return typeof value === 'string' ? value : ''
}
function scanRow<T extends { score: unknown; created_at: unknown }>(row: T) {
  const score = number(row.score)
  if (row.score !== null && score === null) throw new Error('Invalid stored scan score')
  return { ...row, score, created_at: timestamp(row.created_at) }
}

/** Call only after the route/page authenticates. Ownership failure is null; lookup outage throws. */
export async function loadOwnedWorkspace({ clientId, profile, scanId, withTaskCount = false, withSavedWork = false, withActivation = false }: {
  clientId: string
  profile: { account_id: string; accounts?: CommercialAccount }
  scanId?: string
  /** Overview's checklist only; the overview API does not read it. */
  withTaskCount?: boolean
  /** Flag-enabled Today only; independent of the legacy checklist count. */
  withSavedWork?: boolean
  /** Flag-enabled Today only; adds one evidence read and current-run lookup. */
  withActivation?: boolean
}): Promise<OwnedWorkspace | null> {
  const sql = db()
  const accountId = profile.account_id
  const clientRows = await sql`
    select id, brand_name, domain, industry, status, created_at from clients
    where id = ${clientId} and account_id = ${accountId} limit 1
  `
  if (!clientRows[0]) return null
  const { created_at, ...client } = clientRows[0] as WorkspaceClient & { created_at?: unknown }
  const { features } = resolveCommercialEntitlement(profile.accounts)
  const [scan, historyRows, pulse, missed,setupContext,maintenance,monitoringOptions,tasks,savedWork] = await Promise.all([
    read('scan', async () => {
      const rows = scanId !== undefined
        ? await sql`select * from scans where id = ${scanId} and client_id = ${clientId} and account_id = ${accountId} limit 1`
        : await sql`select * from scans where client_id = ${clientId} and account_id = ${accountId} order by created_at desc, id desc limit 1`
      return rows[0] ? scanRow(rows[0] as Scan) : null
    }, null),
    read('history', async () => (await sql`
      select id, domain, score, grade, created_at, results->'evidence' as evidence from scans
      where client_id = ${clientId} and account_id = ${accountId} order by created_at desc, id desc limit 10
    `).map(row => ({ id: row.id as string, domain: row.domain as string, score: number(row.score), grade: typeof row.grade === 'string' ? row.grade : null, created_at: timestamp(row.created_at), evidence: row.evidence as unknown })), [] as HistoryRow[]),
    read('pulse', async () => {
      const rows = await sql`
        with recent_weeks as (
          select s.scan_week from pulse_weekly_summary s join clients c on c.id = s.client_id
          where c.id = ${clientId} and c.account_id = ${accountId}
          union
          select m.scan_week from pulse_metrics m join clients c on c.id = m.client_id and (m.run_item_id is null or exists(select 1 from pulse_run_items scope_item join pulse_runs scope_run on scope_run.id=scope_item.run_id and scope_run.account_id=scope_item.account_id and scope_run.client_id=scope_item.client_id where scope_item.id=m.run_item_id and scope_item.client_id=m.client_id and scope_run.purpose='canonical'))
          where c.id = ${clientId} and c.account_id = ${accountId}
          order by scan_week desc limit 40
        ), observations as (
          select m.scan_week, count(*)::int as observed_queries,
     count(*) filter(where m.raw_answer ~ '[^[:space:]]')::int as collected_queries,
            count(*) filter (where m.collection_outcome = 'declined')::int as declined_queries,
            count(*) filter (where to_jsonb(m)->>'classification_status'='classified' and m.brand_mentioned = true and m.raw_answer ~ '[^[:space:]]')::int as observed_brand_mentions,
            count(*) filter (where to_jsonb(m)->>'classification_status'='classified' and m.raw_answer ~ '[^[:space:]]' and m.brand_mentioned is not null)::int as successful_queries,
            count(distinct m.platform) filter (where to_jsonb(m)->>'classification_status'='classified' and m.raw_answer ~ '[^[:space:]]' and m.brand_mentioned is not null)::int as successful_platform_count
          from pulse_metrics m join clients c on c.id = m.client_id and (m.run_item_id is null or exists(select 1 from pulse_run_items scope_item join pulse_runs scope_run on scope_run.id=scope_item.run_id and scope_run.account_id=scope_item.account_id and scope_run.client_id=scope_item.client_id where scope_item.id=m.run_item_id and scope_item.client_id=m.client_id and scope_run.purpose='canonical'))
          join recent_weeks w on w.scan_week = m.scan_week
          where c.id = ${clientId} and c.account_id = ${accountId}
          group by m.scan_week
        )
        select s.*, w.scan_week, o.observed_queries,o.collected_queries, o.declined_queries, o.observed_brand_mentions, o.successful_queries, o.successful_platform_count
        from recent_weeks w
        left join pulse_weekly_summary s on s.scan_week = w.scan_week and s.client_id = ${clientId}
          and exists (select 1 from clients c where c.id = s.client_id and c.account_id = ${accountId})
        left join observations o on o.scan_week = w.scan_week
        order by w.scan_week, s.platform nulls first
      `
      return projectObservedSummary(await attachManifestCoverage(sql,accountId,[clientId],rows))
    }, { summary: [], kpi: null, latestWeek: null }),
    read('missed', async () => await sql`
      select m.platform, m.question, m.competitors_mentioned, m.scan_week
      from pulse_metrics m join clients c on c.id = m.client_id and (m.run_item_id is null or exists(select 1 from pulse_run_items scope_item join pulse_runs scope_run on scope_run.id=scope_item.run_id and scope_run.account_id=scope_item.account_id and scope_run.client_id=scope_item.client_id where scope_item.id=m.run_item_id and scope_item.client_id=m.client_id and scope_run.purpose='canonical'))
      where c.id = ${clientId} and c.account_id = ${accountId} and m.brand_mentioned = false
        and m.raw_answer ~ '[^[:space:]]'
        and to_jsonb(m)->>'classification_status'='classified'
        and not exists (select 1 from pulse_mention_conflicts conflict where conflict.id=m.id and conflict.client_id=c.id and conflict.account_id=c.account_id and conflict.matched_name is not null)
      order by m.scan_week desc, m.id desc limit 10
    ` as ClientOverview['missedOpportunities'], []),
    read('setup', async () => {
      const rows = await sql`select p.id, p.language, p.market, op.prompt_status from clients c
        left join prompt_bank p on p.client_id = c.id and p.is_active and p.purpose = 'monitor'
        left join onboarding_progress op on op.client_id = c.id and op.account_id = c.account_id
        where c.id = ${clientId} and c.account_id = ${accountId}`
      return monitoringSetupFromRows(rows, features.edit_prompts)
    }, null),
    read('maintenance',()=>loadMaintenanceSnapshot(accountId,clientId,features.platform_access.length>0),null),
    read('monitoring', () => readUserPulseOptions({ accountId, clientId }), null),
    // Only whether any task was ever saved: the getting-started checklist's third step.
    withTaskCount ? read('tasks', async () => {
      const rows = await sql`select count(*)::int as n from evidence_work_items
        where account_id = ${accountId} and client_id = ${clientId}
          and source_kind <> 'agent-recommendation'`
      return Number(rows[0]?.n ?? 0)
    }, 0) : undefined,
    withSavedWork ? read('saved work', () => listTasks(accountId, clientId), [] as TaskRow[]) : undefined,
  ])
  const setup = { status: setupContext.status, data: setupContext.data?.setup ?? null }
  const monitoring: WorkspaceRead<PulseAvailability | null> = {
    status: monitoringOptions.status,
    data: monitoringOptions.status === 'ok' ? monitoringOptions.data?.availability ?? null : null,
  }
  let activationGuidance: MonitoringGuidanceRead | undefined
  if (withActivation) {
    const brandCreatedAt = timestamp(created_at)
    const context = setupContext.data
    activationGuidance = context && monitoringOptions.data
      ? await readMonitoringGuidanceFor({ accountId, clientId }, monitoringOptions.data, { ...context, brandCreatedAt })
      : { status: 'unavailable', firstWeek: !!context?.hasOnboardingProgress && isFirstWeekWindow(brandCreatedAt) }
  }
  // One read, two projections: the overview API's history keeps its shape, and
  // the trend keeps the evidence it needs to decide whether two scans compare.
  const history: WorkspaceRead<ClientOverview['scanHistory']> = { status: historyRows.status, data: historyRows.data.map(({ evidence, ...row }) => {
    const display = projectScanStatus({ score: row.score, grade: row.grade, evidence })
    return { id: row.id, domain: row.domain, score: display.score, grade: display.grade, displayState: display.state, created_at: row.created_at }
  }) }
  const trend: WorkspaceRead<TrendScan[]> = { status: historyRows.status, data: historyRows.data }
  const selected = scan.data
  const platforms = features.platform_access
  const agentRead = async <T extends { platform: string }>(allowed: boolean, name: 'recommendations'|'progress'|'competitors', work: () => Promise<T[]>): Promise<WorkspaceRead<T[]>> => {
    if (!allowed) return unavailable([], 'locked')
    if (scan.status === 'error') return unavailable([], 'error')
    if (!selected) return unavailable([])
    return read(name, async () => (await work()).filter(row => name !== 'recommendations' || platforms.includes(row.platform))
      .map(row => normalizeAgentNumbers({ ...row, ...('created_at' in row ? { created_at: timestamp(row.created_at) } : {}) },name)), [])
  }
  const [recommendations, progress, competitors] = await Promise.all([
    agentRead<AgentRecommendation>(features.agent_recs, 'recommendations', async () => await sql`
      select a.* from agent_recommendations a join scans s on s.id = a.scan_id
      where s.id = ${selected!.id} and s.client_id = ${clientId} and s.account_id = ${accountId}
        and a.platform = any(${platforms}::text[]) order by a.priority, a.impact_score desc
    ` as AgentRecommendation[]),
    agentRead<AgentProgress>(features.agent_progress, 'progress', async () => await sql`
      select a.* from agent_progress a join scans s on s.id = a.scan_id
      where s.id = ${selected!.id} and s.client_id = ${clientId} and s.account_id = ${accountId}

    ` as AgentProgress[]),
    agentRead<AgentCompetitor>(features.agent_competitors, 'competitors', async () => await sql`
      select a.* from agent_competitors a join scans s on s.id = a.scan_id
      where s.id = ${selected!.id} and s.client_id = ${clientId} and s.account_id = ${accountId}
        order by a.mention_rate desc
    ` as AgentCompetitor[]),
  ])
  return { client, scan, history, trend, tasks, pulse, missed, recommendations, progress, competitors,maintenance,setup,monitoring,
    ...(activationGuidance ? { activationGuidance } : {}),
    ...(savedWork ? { savedWork } : {}),
  }
}

/** Existing API shape remains stable; unlike home it must not return partial success. */
export function workspaceOverview(workspace: OwnedWorkspace): ClientOverview {
  const { client, scan, history, pulse, missed, recommendations, progress, competitors } = workspace
  if ([scan, history, pulse, missed, recommendations, progress, competitors].some(section => section.status === 'error')) throw new Error('Failed to load overview')
  return { client: { brand_name: client.brand_name }, latestScan: scan.data, scanHistory: history.data,
    pulseSummary: pulse.data.summary, pulseKpi: pulse.data.kpi, missedOpportunities: missed.data,
    recommendations: recommendations.data, progress: progress.data, competitors: competitors.data }
}
