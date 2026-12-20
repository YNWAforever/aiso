import type { GuidedWorkView } from './contracts'
import type { TaskRow, TaskStatus } from '@/lib/tasks/status'

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const OPAQUE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value)
}

export function isOpaqueId(value: unknown): value is string {
  return typeof value === 'string' && OPAQUE.test(value)
}

export function brandBase(lang: string, clientId: string): string {
  return `/${lang}/dashboard/${encodeURIComponent(clientId)}`
}

export function guidedHomeHref(lang: string, clientId: string): string {
  return brandBase(lang, clientId)
}

export function guidedMonitorHref(lang: string, clientId: string, options: { run?: string } = {}): string {
  const query = new URLSearchParams()
  if (options.run && isUuid(options.run)) query.set('run', options.run)
  const suffix = query.size ? `?${query}` : ''
  return `${brandBase(lang, clientId)}/monitor${suffix}`
}

export type MonitorSubView = 'answers' | 'competitors' | 'questions' | 'citations'

/** Same closed vocabulary the observations page and safe return-to already accept. */
export function filterObservationQuery(params: URLSearchParams): URLSearchParams {
  const kept = new URLSearchParams()
  const single = (key: string) => params.getAll(key).length === 1 ? params.get(key) : null
  const run = single('run'), week = single('week')
  if (run && isUuid(run)) kept.set('run', run)
  if (week && /^\d{4}-\d{2}-\d{2}$/.test(week) && Number.isFinite(Date.parse(week)) && new Date(`${week}T00:00:00Z`).toISOString().slice(0, 10) === week) kept.set('week', week)
  for (const key of ['promptId', 'observation', 'runCursor'] as const) {
    const value = single(key)
    if (value && isUuid(value)) kept.set(key, value)
  }
  const platform = single('platform'), question = single('question'), limit = single('limit'), cursor = single('cursor')
  if (platform && Array.from(platform).length <= 80) kept.set('platform', platform)
  if (question?.trim() && Array.from(question).length <= 500) kept.set('question', question)
  if (limit && /^(?:[1-9]\d?|100)$/.test(limit)) kept.set('limit', limit)
  if (cursor && /^[A-Za-z0-9_-]{1,512}$/.test(cursor) && (kept.has('week') || kept.has('run'))) kept.set('cursor', cursor)
  const result = single('result')
  if (result && ['all', 'success', 'incomplete', 'no_overview'].includes(result)) kept.set('result', result)
  const mention = single('mention')
  if (mention && ['all', 'mentioned', 'not-mentioned', 'absent', 'unknown'].includes(mention)) kept.set('mention', mention)
  const runStatus = single('runStatus')
  if (runStatus && ['all', 'failed', 'pending', 'unclassified'].includes(runStatus)) kept.set('runStatus', runStatus)
  return kept
}

export function guidedMonitorAnswersHref(lang: string, clientId: string, selection: URLSearchParams | string = ''): string {
  const params = typeof selection === 'string' ? new URLSearchParams(selection) : selection
  const query = filterObservationQuery(params)
  return `${brandBase(lang, clientId)}/monitor/answers${query.size ? `?${query}` : ''}`
}

export function guidedMonitorSubHref(lang: string, clientId: string, view: MonitorSubView, query = ''): string {
  const base = `${brandBase(lang, clientId)}/monitor/${view}`
  if (view === 'answers') {
    const params = new URLSearchParams(query)
    const filtered = filterObservationQuery(params)
    return `${base}${filtered.size ? `?${filtered}` : ''}`
  }
  return base
}

export interface GuidedActionsOptions {
  view?: 'opportunities' | 'results'
  layer?: 'visibility' | 'outcomes'
  status?: string
  scanId?: string
}

export function guidedActionsHref(lang: string, clientId: string, options: GuidedActionsOptions = {}): string {
  const query = new URLSearchParams()
  if (options.view === 'opportunities' || options.view === 'results') query.set('view', options.view)
  if (options.view === 'results' && (options.layer === 'visibility' || options.layer === 'outcomes')) query.set('layer', options.layer)
  if (options.status) query.set('status', options.status)
  if (options.scanId && isOpaqueId(options.scanId)) query.set('scanId', options.scanId)
  return `${brandBase(lang, clientId)}/actions${query.size ? `?${query}` : ''}`
}

export function guidedScanHref(lang: string, clientId: string, options: { scanId?: string } = {}): string {
  const query = options.scanId && isOpaqueId(options.scanId) ? `?scanId=${encodeURIComponent(options.scanId)}` : ''
  return `${brandBase(lang, clientId)}/actions/scan${query}`
}

export function guidedScanResultHref(lang: string, clientId: string, scanId: string): string {
  return `${brandBase(lang, clientId)}/actions/scans/${encodeURIComponent(scanId)}`
}

export function guidedWorkHref(lang: string, clientId: string, workId: string, view?: GuidedWorkView): string {
  const base = `${brandBase(lang, clientId)}/actions/${encodeURIComponent(workId)}`
  return view && view !== 'overview' ? `${base}?view=${view}` : base
}

export function workViewForTaskStatus(status: TaskStatus): GuidedWorkView {
  if (status === 'draft') return 'draft'
  if (status === 'in_review' || status === 'changes_requested' || status === 'approved') return 'review'
  return 'delivery'
}

export function guidedTaskHref(lang: string, clientId: string, task: Pick<TaskRow, 'id' | 'status'>): string {
  return guidedWorkHref(lang, clientId, task.id, workViewForTaskStatus(task.status))
}

/**
 * Rewrites an existing brand-scoped destination to its canonical guided URL.
 * Unknown paths and other accounts/reports stay exactly where they were.
 */
export function toGuidedHref(lang: string, clientId: string, href: string): string {
  if (!href.startsWith('/')) return href
  const base = brandBase(lang, clientId)
  let url: URL
  try {
    url = new URL(href, 'https://guided.invalid')
  } catch {
    return href
  }
  if (url.origin !== 'https://guided.invalid') return href
  const prefix = `/${lang}/dashboard/${encodeURIComponent(clientId)}`
  if (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) return href
  const rest = url.pathname.slice(prefix.length).replace(/\/+$/, '')
  const params = url.searchParams
  const single = (key: string) => params.getAll(key).length === 1 ? params.get(key) : null
  const step = single('step')
  if (!rest) {
    if (params.getAll('step').length > 0) {
      const run = single('run'), scanId = single('scanId')
      if (step === 'roi') return `${base}?view=roi`
      if (step === 'monitor') return guidedMonitorHref(lang, clientId, run && isUuid(run) ? { run } : {})
      if (step === 'scan') return guidedScanHref(lang, clientId, scanId && isOpaqueId(scanId) ? { scanId } : {})
      if (step === 'results' && scanId && isOpaqueId(scanId)) return guidedScanResultHref(lang, clientId, scanId)
      if (step === 'results' || step === 'improve') return guidedActionsHref(lang, clientId, { view: 'opportunities' })
      return base
    }
    if (single('view') === 'roi' && params.getAll('view').length === 1) return `${base}?view=roi`
    return href
  }
  if (rest === '/monitor' || rest.startsWith('/monitor/')) return href
  if (rest === '/actions' || rest.startsWith('/actions/')) return href
  if (rest === '/observations') return guidedMonitorAnswersHref(lang, clientId, params)
  if (rest === '/prompts') return guidedMonitorSubHref(lang, clientId, 'questions')
  if (rest === '/competitors') return guidedMonitorSubHref(lang, clientId, 'competitors')
  if (rest === '/citations') return guidedMonitorSubHref(lang, clientId, 'citations')
  if (rest === '/opportunities') {
    const draft = single('draft')
    return draft && isUuid(draft)
      ? guidedWorkHref(lang, clientId, draft, 'draft')
      : guidedActionsHref(lang, clientId, { view: 'opportunities' })
  }
  if (rest === '/tasks') return guidedActionsHref(lang, clientId)
  const versions = /^\/work-items\/([^/]+)\/versions$/.exec(rest)
  if (versions) return guidedWorkHref(lang, clientId, decodeURIComponent(versions[1]!), 'review')
  const result = /^\/result\/([^/]+)$/.exec(rest)
  if (result) return guidedScanResultHref(lang, clientId, decodeURIComponent(result[1]!))
  if (rest === '/visibility') return guidedActionsHref(lang, clientId, { view: 'results', layer: 'visibility' })
  if (rest === '/outcomes') return guidedActionsHref(lang, clientId, { view: 'results', layer: 'outcomes' })
  if (rest === '/studio/improvements') return guidedActionsHref(lang, clientId, { view: 'opportunities' })
  return href
}
