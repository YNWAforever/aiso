import {projectPrimaryNextStep,type PrimaryNextStep} from './primary-next-step'
import type { PulseDisplayState, PulseCoverageView } from '@/lib/pulse/observed-summary'
import { projectScanStatus } from '@/lib/view-models/scan-status'
import { isPillarScoreSnapshot, type PillarScoreSnapshot } from '@/lib/pillar-scores'
import type { OwnedWorkspace, WorkspaceClient, WorkspaceRead } from '@/lib/workspace/load-owned-workspace'
import { buildOwnerPriorities, type OwnerPriorities } from '@/lib/view-models/owner-priorities'
import type { AgentRecommendation, ClientOverview } from '@/lib/types'
import { buildDailyWorkSummary,type DailyWorkSummary } from './daily-work'
import { buildOverviewStats, type OverviewStats } from './overview-stats'
import { buildGettingStarted, type GettingStarted } from './getting-started'
import type { TaskRow } from '@/lib/tasks/status'
import type { ReportDisplayStatus } from '@/lib/reports/display-status'
import type { MonitoringGuidanceRead } from './monitoring-guidance'

export type WorkspaceSection<T> = {
  state: 'ready' | 'locked' | PulseDisplayState
  coverage?:PulseCoverageView|null
  data: T | null
  observedAt: string | null
  freshness: 'unknown'
}
/** The current month's saved deliverable, for the dashboard's one-line entry. */
export type MonthlyReportHomeEntry = {
  month: string
  status: ReportDisplayStatus
  versionNumber: number
}
export type MonthlyReportHomeRead = MonthlyReportHomeEntry | null | 'unavailable'
export type WorkspaceHome = {
  client: WorkspaceClient
  /**
   * What to do now. Derived from the same stored scan as siteHealth, but from its
   * evidence rather than its score, so a check nobody could observe never becomes
   * work to do. Carries its own state, because "nothing to do" and "could not
   * tell" are different answers and must not render the same way.
   */
  priorities: OwnerPriorities
  nextStep?:PrimaryNextStep
  dailyWork?:DailyWorkSummary
  /** Optional internal Today read; never part of the public overview response. */
  savedWork?: WorkspaceRead<TaskRow[]>
  siteHealth: WorkspaceSection<{ scanId: string; domain: string; score: number | null; displayState?: import('@/lib/view-models/scan-status').ScanDisplayState; grade: string | null; pillarScores: PillarScoreSnapshot | null }>
  history: WorkspaceSection<ClientOverview['scanHistory']>
  visibility: WorkspaceSection<NonNullable<ClientOverview['pulseKpi']>>
  recommendations: WorkspaceSection<AgentRecommendation[]> & { generated: true }
  /** Stat cards and score trend. Absent when the history could not be read. */
  stats?: OverviewStats | null
  /** First-run checklist; null once done or when it cannot be told. */
  gettingStarted?: GettingStarted
  /**
   * This month's monthly report, when one has been saved. Null when none exists
   * or the plan has no online reports. A failed lookup returns 'unavailable'.
   */
  monthlyReport?: MonthlyReportHomeRead
  /** Optional internal Today guidance facts; never exposed by the public overview. */
  activationGuidance?: MonitoringGuidanceRead
}
function section<T>(read: WorkspaceRead<unknown>, data: T | null, observedAt: string | null): WorkspaceSection<T> {
  const state = read.status === 'ok' ? data === null ? 'empty' : 'ready' : read.status
  return { state, data: state === 'ready' ? data : null, observedAt, freshness: 'unknown' }
}

/** Pure display adapter. It never recalculates historical diagnostics or asserts outcomes. */
export function buildWorkspaceHome(workspace: OwnedWorkspace, monthlyReport: MonthlyReportHomeRead = null): WorkspaceHome {
  const { scan, history, pulse, recommendations } = workspace
  const row = scan.data
  const persisted = row?.results?.pillarScores
  const display = projectScanStatus({ score: row?.score ?? null, grade: row?.grade ?? null, evidence: row?.results?.evidence })
  const dailyWork = buildDailyWorkSummary(workspace.maintenance?.status==='ok'?workspace.maintenance.data:null)
  return {
    client: workspace.client,
    ...(workspace.savedWork ? { savedWork: workspace.savedWork } : {}),
    ...(workspace.activationGuidance ? { activationGuidance: workspace.activationGuidance } : {}),
    // From the evidence envelope, not the score: an unobservable check must not
    // become a priority. buildOwnerPriorities returns 'unavailable' for a scan
    // that predates evidence recording rather than falling back to raw verdicts.
    priorities: buildOwnerPriorities(row?.results?.evidence),
    nextStep:projectPrimaryNextStep({lang:"__locale__",clientId:workspace.client.id,availability:workspace.monitoring?.status==='ok'?workspace.monitoring.data:null,setup:workspace.setup?.status==='ok'?workspace.setup.data:null,daily:dailyWork,guidance:workspace.activationGuidance}),
    dailyWork,
    siteHealth: section(scan, row ? { scanId: row.id, domain: row.domain, score: display.score, grade: display.grade, displayState: display.state,
      pillarScores: isPillarScoreSnapshot(persisted) ? persisted : null } : null, row?.created_at || null),
    history: section(history, history.data.length ? history.data : null, history.data[0]?.created_at || null),
    visibility: {...section(pulse,pulse.data.kpi,pulse.data.latestWeek),state:pulse.status==='error'?'error':pulse.status==='locked'?'locked':pulse.data.state??(pulse.data.kpi?'complete':'empty'),coverage:pulse.status==='ok'?pulse.data.coverage:null},
    stats: workspace.trend?.status === 'ok' ? buildOverviewStats(workspace.trend.data) : null,
    gettingStarted: buildGettingStarted({ scans: workspace.trend, tasks: workspace.tasks, setup: workspace.setup }),
    recommendations: { ...section(recommendations, recommendations.data.length ? recommendations.data : null,
      recommendations.data.map(row => row.created_at).filter(Boolean).sort().at(-1) ?? null), generated: true },
    monthlyReport,
  }
}
