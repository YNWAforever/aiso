import { citationQueryParams, parseCitationQuery } from '@/lib/citations/query'
import { readStudioAsk, readStudioTask } from '@/lib/conversation-studio/task-handoff'
import type { GuidedWorkView } from './contracts'
import {
  brandBase, filterObservationQuery, guidedActionsHref, guidedAssistantConnectionsHref, guidedAssistantHref,
  guidedAssistantImprovementsHref,
  guidedCombinedReportHref,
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

/** Malformed percent-encoding fails closed instead of throwing a 500. */
function safeDecode(value: string | undefined): string | null {
  if (typeof value !== 'string' || value.length === 0) return null
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

function isIsoWeek(value: unknown): value is string {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d\d-\d\d$/.test(value)) return false
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}

function driveContext(raw: RawSearchParams): { drive?: 'connected' | 'error'; reason?: 'scope_missing' } {
  const drive = single(raw, 'drive')
  if (drive === 'connected') return { drive: 'connected' }
  if (drive === 'error') {
    return single(raw, 'reason') === 'scope_missing'
      ? { drive: 'error', reason: 'scope_missing' }
      : { drive: 'error' }
  }
  return {}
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
      return scanId && isOpaqueId(scanId) ? `${base}?${new URLSearchParams({ scanId })}` : base
    case 'roi':
      return `${base}?view=roi`
    case 'monitor':
      return guidedMonitorHref(lang, clientId, run && isUuid(run) ? { run: run.toLowerCase() } : {})
    case 'scan': {
      const href = guidedScanHref(lang, clientId, scanId && isOpaqueId(scanId) ? { scanId } : {})
      const recovery = single(raw, 'url')
      let allowed: string | undefined
      if (recovery && recovery.length <= 2048) {
        try {
          const parsed = new URL(recovery)
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') allowed = recovery
        } catch { /* Invalid recovery URL fails closed to the plain scan route. */ }
      }
      if (!allowed) return href
      return `${href}${href.includes('?') ? '&' : '?'}url=${encodeURIComponent(allowed)}`
    }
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
      ? guidedWorkHref(lang, clientId, draft.toLowerCase(), 'draft')
      : guidedActionsHref(lang, clientId, { view: 'opportunities' })
  }
  if (segment === 'tasks') return guidedActionsHref(lang, clientId)
  if (segment === 'work-items') {
    if (rest[1] !== 'versions') return guidedActionsHref(lang, clientId)
    const decoded = safeDecode(rest[0])
    if (!decoded || !isUuid(decoded)) return guidedActionsHref(lang, clientId)
    const version = single(raw, 'version')
    const href = guidedWorkHref(lang, clientId, decoded.toLowerCase(), 'review')
    return version && isUuid(version) ? `${href}&version=${version.toLowerCase()}` : href
  }
  if (segment === 'result') {
    const decoded = safeDecode(rest[0])
    return decoded && isOpaqueId(decoded)
      ? guidedScanResultHref(lang, clientId, decoded)
      : guidedActionsHref(lang, clientId, { view: 'results' })
  }
  if (segment === 'visibility') return guidedActionsHref(lang, clientId, { view: 'results', layer: 'visibility' })
  if (segment === 'outcomes') return guidedActionsHref(lang, clientId, { view: 'results', layer: 'outcomes' })
  if (segment === 'reports') {
    const scanId = single(raw, 'scanId')
    if (rest.length === 0) {
      return guidedReportsHref(lang, {
        brand: clientId,
        ...(single(raw, 'kind') === 'monthly' ? { type: 'monthly' as const } : {}),
        ...(scanId && isOpaqueId(scanId) ? { scanId } : {}),
      })
    }
    if (rest.length === 1 && rest[0] === 'new') {
      return guidedReportNewHref(lang, { brand: clientId, ...(scanId && isOpaqueId(scanId) ? { scanId } : {}) })
    }
    if (rest.length === 1) {
      const reportId = safeDecode(rest[0])
      if (reportId && isUuid(reportId)) return guidedReportHref(lang, reportId.toLowerCase())
    }
    return guidedReportsHref(lang, { brand: clientId })
  }
  if (segment === 'month') {
    const asked = single(raw, 'm')
    const month = asked && isMonthKey(asked) ? asked : hongKongMonthKey()
    return guidedMonthlyReportHref(lang, clientId, month, rest[0] === 'report' ? { view: 'report' } : {})
  }
  if (segment === 'enterprise') {
    const report = single(raw, 'report')
    return guidedExecutiveReportHref(lang, clientId, report && isUuid(report) ? report.toLowerCase() : undefined)
  }
  if (segment === 'studio') {
    const sub = rest[0]
    if (sub === 'improvements') {
      const id = single(raw, 'id'), from = single(raw, 'from'), observation = single(raw, 'observation'), history = single(raw, 'history')
      return guidedAssistantImprovementsHref(lang, clientId, {
        ...(id ? { id } : {}),
        ...(single(raw, 'reviewUpdated') === '1' ? { reviewUpdated: true } : {}),
        ...(from ? { from } : {}),
        ...(observation ? { observation } : {}),
        ...(history ? { history } : {}),
        ...(single(raw, 'new') === '1' ? { isNew: true } : {}),
      })
    }
    if (sub === 'connections') return guidedAssistantConnectionsHref(lang, clientId, driveContext(raw))
    const thread = single(raw, 'thread')
    const shared = thread && isUuid(thread) ? { thread: thread.toLowerCase() } : {}
    if (sub === 'overview' || !sub) {
      const panel = single(raw, 'panel')
      if (panel === 'history') {
        return guidedAssistantHref(lang, clientId, {
          panel: 'history', ...shared, ...(single(raw, 'archived') === '1' ? { archived: true } : {}),
        })
      }
      if (panel === 'weekly') {
        const week = single(raw, 'week')
        return guidedAssistantHref(lang, clientId, { panel: 'weekly', ...shared, ...(isIsoWeek(week) ? { week } : {}) })
      }
      if (panel === 'documents' || panel === 'tools') return guidedAssistantHref(lang, clientId, { panel, ...shared })
      if (panel === 'connections') return guidedAssistantConnectionsHref(lang, clientId, driveContext(raw))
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
      return guidedAssistantHref(lang, clientId, { panel: 'weekly', ...shared, ...(isIsoWeek(week) ? { week } : {}) })
    }
    if (sub === 'documents') return guidedAssistantHref(lang, clientId, { panel: 'documents', ...shared })
    if (sub === 'tools') return guidedAssistantHref(lang, clientId, { panel: 'tools', ...shared })
    return guidedAssistantHref(lang, clientId, shared)
  }
  return null
}

/** Account-level legacy aliases that do not carry a brand segment. */
export function guidedLegacyThisMonthRedirect(lang: string): string {
  return guidedReportsHref(lang, { view: 'this-month' })
}

export function guidedLegacyCombinedRedirect(lang: string, clientId: string): string {
  return guidedCombinedReportHref(lang, clientId)
}

export function guidedLegacyPulseRedirect(lang: string, clientId: string): string {
  return guidedMonitorHref(lang, clientId)
}

export function guidedLegacyWorkViewHref(lang: string, clientId: string, workId: string, view: GuidedWorkView, version?: string | string[]): string {
  const selected = typeof version === 'string' && isUuid(version) ? version : undefined
  const href = guidedWorkHref(lang, clientId, workId, view)
  return selected ? `${href}${href.includes('?') ? '&' : '?'}version=${selected}` : href
}
