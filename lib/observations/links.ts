import type { UserPulseRun } from '@/lib/pulse/runs/user-dispatch'

export const observationQueryKeys = ['run', 'promptId', 'question', 'platform', 'week', 'result', 'mention', 'limit', 'cursor'] as const

const observationSelectionKeys = [...observationQueryKeys, 'observation', 'runStatus', 'runCursor'] as const
export type ObservationSelection = Partial<Record<(typeof observationSelectionKeys)[number], string>>

export function observationSelection(params: URLSearchParams): ObservationSelection {
  const selection: ObservationSelection = {}
  for (const key of observationSelectionKeys) {
    const value = params.get(key)
    if (value) selection[key] = value
  }
  return selection
}

export function observationSearch(selection: ObservationSelection) {
  const query = new URLSearchParams()
  for (const key of observationQueryKeys) {
    const value = selection[key]
    if (value) query.set(key, value)
  }
  return query
}

export function observationsPath(lang: string, clientId: string) {
  return `/${lang}/dashboard/${encodeURIComponent(clientId)}/observations`
}

export function observationsHref(lang: string, clientId: string, selection: ObservationSelection = {}, anchor = '') {
  const query = new URLSearchParams()
  for (const key of observationSelectionKeys) {
    const value = selection[key]
    if (value) query.set(key, value)
  }
  return `${observationsPath(lang, clientId)}${query.size ? `?${query}` : ''}${anchor}`
}

export function monitoringRunLinks(lang: string, clientId: string, run: Pick<UserPulseRun, 'id' | 'week' | 'coverage'>) {
  const scope = { run: run.id, week: run.week }
  const { pending, failed, blocked, status, succeeded, absent } = run.coverage
  const runStatus = pending ? 'pending' : failed || blocked ? 'failed' : status === 'completed' ? 'all' : 'unclassified'
  const statusHref = observationsHref(lang, clientId, { ...scope, runStatus }, '#run-status')
  if (succeeded > 0) return { kind: 'answers', href: observationsHref(lang, clientId, scope), statusHref } as const
  if (absent) return { kind: 'absent', href: observationsHref(lang, clientId, { ...scope, result: 'no_overview' }), statusHref } as const
  return { kind: 'status', href: statusHref, statusHref } as const
}

export function monitoringHref(lang: string, clientId: string, run?: string) {
  const query = new URLSearchParams({ step: 'monitor' })
  if (run) query.set('run', run)
  return `/${lang}/dashboard/${encodeURIComponent(clientId)}?${query}#first-monitoring`
}
