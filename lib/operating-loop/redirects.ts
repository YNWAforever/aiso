import { citationQueryParams, parseCitationQuery } from '@/lib/citations/query'
import { readStudioAsk, readStudioTask } from '@/lib/conversation-studio/task-handoff'
import type { GuidedWorkView } from './contracts'
import {
  brandBase, filterObservationQuery, guidedActionsHref, guidedAssistantConnectionsHref, guidedAssistantHref,
  guidedExecutiveReportHref, guidedMonitorAnswersHref, guidedMonitorHref,
  guidedMonitorSubHref, guidedMonthlyReportHref, guidedReportHref, guidedReportNewHref, guidedReportsHref,
  guidedScanHref, guidedScanResultHref, guidedWorkHref, hongKongMonthKey, isMonthKey, isOpaqueId, isUuid,
} from './links'

export type RawSearchParams = Record<string, string | string[] | undefined>

function single(raw: RawSearchParams, key: string): string | undefined {
  const value = raw[key]
  return typeof value === 'string' ? value : undefined
}

function toParams(raw: RawSearchParams): URLSearchParams {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string') params.append(key, value)
    else if (Array.isArray(value)) for (const item of value) params.append(key, item)
  }
  return params
}

/**
 * `?step=` aliases have one canonical destination. Unknown or repeated values
 * fail closed to the brand Home; meaningful scan and run context is preserved.
 */
export function guidedStepRedirect(lang: string, clientId: string, raw: RawSearchParams): string | null {
  if (!Object.hasOwn(raw, 'step')) return null
  const base = brandBase(lang, clientId)
  const rawStep = raw.step
  if (Array.isArray(rawStep) || typeof rawStep !== 'string') return base
  const step = rawStep || 'home'
  const run = single(raw, 'run'), scanId = single(raw, 'scanId')
  switch (step) {
    case 'home':
    case 'overview':
      return base
    case 'roi':
      return `${base}?view=roi`
    case 'monitor':
      return guidedMonitorHref(lang, clientId, run && isUuid(run) ? { run } : {})
    case 'scan':
      return guidedScanHref(lang, clientId, scanId && isOpaqueId(scanId) ? { scanId } : {})
    case 'results':
      return scanId && isOpaqueId(scanId)
        ? guidedScanResultHref(lang, clientId, scanId)
        : guidedActionsHref(lang, clientId, { view: 'opportunities' })
    case 'improve':
      return guidedActionsHref(lang, clientId, {
        view: 'opportunities',
        ...(scanId && isOpaqueId(scanId) ? { scanId } : {}),
      })
    default:
      return base
  }
}

export function guidedLegacyRedirect(
  lang: string,
  clientId: string,
  segment: string,
  rest: readonly string[] = [],
  raw: RawSearchParams = {},
): string | null {
  const params = toParams(raw)
  if (segment === 'observations') return guidedMonitorAnswersHref(lang, clientId, filterObservationQuery(params))
  if (segment === 'competitors') return guidedMonitorSubHref(lang, clientId, 'competitors')
  if (segment === 'prompts') {
    const starter = single(raw, 'starter')
    const allowed = ['ready', 'running', 'failed', 'changed', 'context', 'unavailable', 'status']
    return `${guidedMonitorSubHref(lang, clientId, 'questions')}${starter && allowed.includes(starter) ? `?starter=${starter}` : ''}`
  }
  if (segment === 'citations') {
    try {
      const query = parseCitationQuery(params)
      const kept = citationQueryParams(query).toString()
      return `${guidedMonitorSubHref(lang, clientId, 'citations')}${kept ? `?${kept}` : ''}`
    } catch {
      return guidedMonitorSubHref(lang, clientId, 'citations')
    }
  }
  if (segment === 'opportunities') {
    const draft = single(raw, 'draft')
    return draft && isUuid(draft)
      ? guidedWorkHref(lang, clientId, draft, 'draft')
      : guidedActionsHref(lang, clientId, { view: 'opportunities' })
  }
  if (segment === 'tasks') return guidedActionsHref(lang, clientId)
  if (segment === 'work-items' && rest[1] === 'versions') {
    const workId = decodeURIComponent(rest[0] ?? '')
    if (!isUuid(workId)) return guidedActionsHref(lang, clientId)
    const version = single(raw, 'version')
    return `${guidedWorkHref(lang, clientId, workId, 'review')}${version && isUuid(version) ? `&version=${version}` : ''}`
  }
  if (segment === 'result' && rest[0]) {
    const scanId = decodeURIComponent(rest[0])
    return isOpaqueId(scanId) ? guidedScanResultHref(lang, clientId, scanId) : guidedActionsHref(lang, clientId, { view: 'results' })
  }
  if (segment === 'visibility') return guidedActionsHref(lang, clientId, { view: 'results', layer: 'visibility' })
  if (segment === 'outcomes') return guidedActionsHref(lang, clientId, { view: 'results', layer: 'outcomes' })
  if (segment === 'reports') {
    if (rest[0] === 'new') {
      const scanId = single(raw, 'scanId')
      return guidedReportNewHref(lang, { brand: clientId, ...(scanId && isOpaqueId(scanId) ? { scanId } : {}) })
    }
    if (rest[0] && isUuid(rest[0])) return guidedReportHref(lang, rest[0])
    const scanId = single(raw, 'scanId')
    return guidedReportsHref(lang, {
      brand: clientId,
      ...(single(raw, 'kind') === 'monthly' ? { type: 'monthly' as const } : {}),
      ...(scanId && isOpaqueId(scanId) ? { scanId } : {}),
    })
  }
  if (segment === 'month') {
    const asked = single(raw, 'm')
    const month = asked && isMonthKey(asked) ? asked : hongKongMonthKey()
    return guidedMonthlyReportHref(lang, clientId, month, rest[0] === 'report' ? { view: 'report' } : {})
  }
  if (segment === 'enterprise') {
    const report = single(raw, 'report')
    return guidedExecutiveReportHref(lang, clientId, report && isUuid(report) ? report : undefined)
  }
  if (segment === 'studio') {
    const sub = rest[0]
    if (sub === 'improvements') return guidedActionsHref(lang, clientId, { view: 'opportunities' })
    if (sub === 'connections') {
      const drive = single(raw, 'drive')
      return guidedAssistantConnectionsHref(lang, clientId, drive === 'connected'
        ? { drive: 'connected' }
        : drive === 'error'
          ? { drive: 'error', ...(single(raw, 'reason') === 'scope_missing' ? { reason: 'scope_missing' as const } : {}) }
          : {})
    }
    const thread = single(raw, 'thread')
    const shared = thread && isUuid(thread) ? { thread } : {}
    if (sub === 'overview' || !sub) {
      const ask = readStudioAsk(single(raw, 'ask'))
      const task = readStudioTask(single(raw, 'task'))
      return guidedAssistantHref(lang, clientId, {
        ...shared,
        ...(ask ? { ask } : {}),
        ...(task ? { task } : {}),
      })
    }
    if (sub === 'threads') return guidedAssistantHref(lang, clientId, {
      panel: 'history', ...shared, ...(single(raw, 'archived') === '1' ? { archived: true } : {}),
    })
    if (sub === 'weekly') {
      const week = single(raw, 'week')
      return guidedAssistantHref(lang, clientId, {
        panel: 'weekly', ...(week && /^\d{4}-\d{2}-\d{2}$/.test(week) ? { week } : {}),
      })
    }
    if (sub === 'documents') return guidedAssistantHref(lang, clientId, { panel: 'documents' })
    if (sub === 'tools') return guidedAssistantHref(lang, clientId, { panel: 'tools' })
    return guidedAssistantHref(lang, clientId, shared)
  }
  return null
}

export function guidedLegacyWorkViewHref(lang: string, clientId: string, workId: string, view: GuidedWorkView, version?: string | string[]): string {
  const selected = typeof version === 'string' && isUuid(version) ? version : undefined
  const href = guidedWorkHref(lang, clientId, workId, view)
  return selected ? `${href}${href.includes('?') ? '&' : '?'}version=${selected}` : href
}
