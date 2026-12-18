import type { OwnedPortfolio } from '@/lib/workspace/load-owned-portfolio'
import type { WorkspaceSection } from '@/lib/view-models/workspace-home'
import type { WorkspaceClient } from '@/lib/workspace/load-owned-workspace'
import type { ClientOverview } from '@/lib/types'
import type { EffectivePlan } from '@/lib/tier'

export type Portfolio = {
  clients: Array<WorkspaceClient & { visibility: WorkspaceSection<NonNullable<ClientOverview['pulseKpi']>> }>
  history: WorkspaceSection<ClientOverview['scanHistory']>
  capacity: { state: 'known' | 'unknown'; count: number | null; limit: number | null; canCreate: boolean | null; plan: EffectivePlan }
}

export type PortfolioGroup = 'results' | 'progress' | 'review' | 'empty'

export function portfolioSignal(visibility: Portfolio['clients'][number]['visibility']) {
  const { state, coverage, data } = visibility
  if (state === 'error' || state === 'failed' || state === 'blocked' || state === 'locked') {
    return { group: 'review', status: state, result: null } as const
  }
  if (state === 'pending' || state === 'running') {
    return { group: 'progress', status: state, result: null } as const
  }
  if ((state === 'complete' || state === 'ready' || state === 'partial') && data && data.totalQueries > 0) {
    return { group: state === 'partial' ? 'review' : 'results', status: state, result: data } as const
  }
  if (state === 'complete' && coverage && coverage.declined > 0 && coverage.collected === 0) {
    return { group: 'empty', status: 'declined', result: null } as const
  }
  if (coverage && coverage.collected > 0 && coverage.classified === 0) {
    return { group: 'review', status: 'classifying', result: null } as const
  }
  if (state === 'partial') return { group: 'review', status: state, result: null } as const
  return { group: 'empty', status: state === 'not_configured' ? state : 'empty', result: null } as const
}

/** Narrow, pure display projection: no raw observations, rankings or improvement inference. */
export function buildPortfolio(owned: OwnedPortfolio): Portfolio {
  const known = owned.count.status === 'ok' && owned.count.data !== null
  return {
    clients: owned.clients.map(client => {
      const pulse = owned.pulse.data[client.id]
      const state = owned.pulse.status === 'error' ? 'error' : pulse?.state ?? (pulse?.kpi ? 'complete' : 'empty')
      return { ...client, visibility: { state, data: state !== 'error' ? pulse?.kpi ?? null : null, coverage:pulse?.coverage??null, observedAt: pulse?.latestWeek ?? null, freshness: 'unknown' } }
    }),
    history: { state: owned.history.status === 'error' ? 'error' : owned.history.data.length ? 'ready' : 'empty',
      data: owned.history.status === 'ok' && owned.history.data.length ? owned.history.data : null,
      observedAt: owned.history.data[0]?.created_at || null, freshness: 'unknown' },
    capacity: { state: known ? 'known' : 'unknown', count: known ? owned.count.data : null, limit: owned.limit,
      // `null` limit is uncapped (an account holding a platform admin), never "zero".
      canCreate: known ? owned.limit === null || owned.count.data! < owned.limit : null, plan: owned.plan },
  }
}
