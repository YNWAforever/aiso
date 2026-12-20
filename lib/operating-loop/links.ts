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

export type GuidedReportType = 'scan' | 'monthly' | 'combined' | 'executive'

export function isMonthKey(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
}

export function hongKongMonthKey(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hong_Kong', year: 'numeric', month: '2-digit' }).formatToParts(date)
  const year = parts.find(part => part.type === 'year')?.value
  const month = parts.find(part => part.type === 'month')?.value
  return `${year}-${month}`
}

export interface GuidedReportsOptions {
  brand?: string
  type?: GuidedReportType
  period?: string
  view?: 'this-month'
  scanId?: string
}

export function guidedReportsHref(lang: string, options: GuidedReportsOptions = {}): string {
  const query = new URLSearchParams()
  if (options.brand && isUuid(options.brand)) query.set('brand', options.brand)
  if (options.type && ['scan', 'monthly', 'combined', 'executive'].includes(options.type)) query.set('type', options.type)
  if (options.period && isMonthKey(options.period)) query.set('period', options.period)
  if (options.view === 'this-month') query.set('view', 'this-month')
  if (options.scanId && isOpaqueId(options.scanId)) query.set('scanId', options.scanId)
  return `/${lang}/dashboard/reports${query.size ? `?${query}` : ''}`
}

export function guidedReportNewHref(lang: string, options: { brand?: string; scanId?: string; type?: GuidedReportType; period?: string } = {}): string {
  const query = new URLSearchParams()
  if (options.brand && isUuid(options.brand)) query.set('brand', options.brand)
  if (options.scanId && isOpaqueId(options.scanId)) query.set('scanId', options.scanId)
  if (options.type && ['scan', 'monthly', 'combined', 'executive'].includes(options.type)) query.set('type', options.type)
  if (options.period && isMonthKey(options.period)) query.set('period', options.period)
  return `/${lang}/dashboard/reports/new${query.size ? `?${query}` : ''}`
}

export function guidedReportHref(lang: string, reportId: string): string {
  return `/${lang}/dashboard/reports/${encodeURIComponent(reportId)}`
}

export function guidedCombinedReportHref(lang: string, clientId: string): string {
  return `/${lang}/dashboard/reports/combined/${encodeURIComponent(clientId)}`
}

export function guidedMonthlyReportHref(lang: string, clientId: string, month?: string, options: { view?: 'report' } = {}): string {
  const query = new URLSearchParams()
  if (month && isMonthKey(month)) query.set('m', month)
  if (options.view === 'report') query.set('view', 'report')
  return `/${lang}/dashboard/reports/monthly/${encodeURIComponent(clientId)}${query.size ? `?${query}` : ''}`
}

export function guidedExecutiveReportHref(lang: string, clientId: string, reportId?: string): string {
  const query = reportId && isUuid(reportId) ? `?report=${encodeURIComponent(reportId)}` : ''
  return `/${lang}/dashboard/reports/executive/${encodeURIComponent(clientId)}${query}`
}

export type AssistantPanel = 'history' | 'weekly' | 'documents' | 'tools'

export function guidedAssistantHref(
  lang: string,
  clientId: string,
  options: { panel?: AssistantPanel; thread?: string; turn?: string; ask?: string; task?: string; archived?: boolean; week?: string } = {},
): string {
  const query = new URLSearchParams()
  if (options.panel && ['history', 'weekly', 'documents', 'tools'].includes(options.panel)) query.set('panel', options.panel)
  if (options.thread && isUuid(options.thread)) {
    query.set('thread', options.thread)
    if (options.turn && isUuid(options.turn)) query.set('turn', options.turn)
  }
  if (options.ask) query.set('ask', options.ask)
  if (options.task && ['pulse', 'improve'].includes(options.task)) query.set('task', options.task)
  if (options.archived) query.set('archived', '1')
  if (options.week && /^\d{4}-\d{2}-\d{2}$/.test(options.week)) query.set('week', options.week)
  return `${brandBase(lang, clientId)}/assistant${query.size ? `?${query}` : ''}`
}

export function guidedAssistantConnectionsHref(
  lang: string,
  clientId: string,
  options: { drive?: 'connected' | 'error'; reason?: 'scope_missing' } = {},
): string {
  const query = new URLSearchParams()
  if (options.drive === 'connected' || options.drive === 'error') query.set('drive', options.drive)
  if (options.drive === 'error' && options.reason === 'scope_missing') query.set('reason', 'scope_missing')
  return `${brandBase(lang, clientId)}/assistant/connections${query.size ? `?${query}` : ''}`
}

export interface GuidedImprovementsOptions {
  id?: string
  reviewUpdated?: boolean
  from?: string
  observation?: string
  history?: string
  isNew?: boolean
}

/** Canonical page-improvement workspace inside Assistant. */
export function guidedAssistantImprovementsHref(
  lang: string,
  clientId: string,
  options: GuidedImprovementsOptions = {},
): string {
  const query = new URLSearchParams()
  const id = options.id && isUuid(options.id) ? options.id.toLowerCase() : undefined
  if (id) {
    query.set('id', id)
    if (options.reviewUpdated) query.set('reviewUpdated', '1')
  } else {
    if (options.from && /^[a-f0-9]{64}$/.test(options.from)) query.set('from', options.from)
    if (options.observation && isUuid(options.observation)) query.set('observation', options.observation.toLowerCase())
    if (options.history && /^\d{1,7}$/.test(options.history)) query.set('history', options.history)
    if (options.isNew) query.set('new', '1')
  }
  return `${brandBase(lang, clientId)}/assistant/improvements${query.size ? `?${query}` : ''}`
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
  if (url.pathname === `/${lang}/report/${encodeURIComponent(clientId)}/combined`) {
    return guidedCombinedReportHref(lang, clientId)
  }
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
  if (rest === '/reports') {
    const scanId = single('scanId')
    return guidedReportsHref(lang, {
      brand: clientId,
      ...(single('kind') === 'monthly' ? { type: 'monthly' as const } : {}),
      ...(scanId && isOpaqueId(scanId) ? { scanId } : {}),
    })
  }
  if (rest === '/reports/new') {
    const scanId = single('scanId')
    return guidedReportNewHref(lang, { brand: clientId, ...(scanId && isOpaqueId(scanId) ? { scanId } : {}) })
  }
  const reportDetail = /^\/reports\/([^/]+)$/.exec(rest)
  if (reportDetail) return guidedReportHref(lang, decodeURIComponent(reportDetail[1]!))
  if (rest === '/month') {
    const month = single('m')
    return guidedMonthlyReportHref(lang, clientId, month && isMonthKey(month) ? month : undefined)
  }
  if (rest === '/month/report') {
    const month = single('m')
    return guidedMonthlyReportHref(lang, clientId, month && isMonthKey(month) ? month : undefined, { view: 'report' })
  }
  if (rest === '/enterprise') {
    const report = single('report')
    return guidedExecutiveReportHref(lang, clientId, report && isUuid(report) ? report : undefined)
  }
  if (rest === '/studio' || rest.startsWith('/studio/')) {
    if (rest === '/studio/improvements') {
      return guidedAssistantImprovementsHref(lang, clientId, {
        ...(single('id') ? { id: single('id')! } : {}),
        ...(single('reviewUpdated') === '1' ? { reviewUpdated: true } : {}),
        ...(single('from') ? { from: single('from')! } : {}),
        ...(single('observation') ? { observation: single('observation')! } : {}),
        ...(single('history') ? { history: single('history')! } : {}),
        ...(single('new') === '1' ? { isNew: true } : {}),
      })
    }
    if (rest === '/studio/connections') return guidedAssistantConnectionsHref(lang, clientId)
    if (rest === '/studio/threads') return guidedAssistantHref(lang, clientId, { panel: 'history' })
    if (rest === '/studio/weekly') return guidedAssistantHref(lang, clientId, { panel: 'weekly' })
    if (rest === '/studio/documents') return guidedAssistantHref(lang, clientId, { panel: 'documents' })
    if (rest === '/studio/tools') return guidedAssistantHref(lang, clientId, { panel: 'tools' })
    const thread = single('thread'), turn = single('turn'), ask = single('ask'), task = single('task')
    return guidedAssistantHref(lang, clientId, {
      ...(thread && isUuid(thread) ? { thread } : {}),
      ...(thread && isUuid(thread) && turn && isUuid(turn) ? { turn } : {}),
      ...(ask ? { ask } : {}),
      ...(task === 'pulse' || task === 'improve' ? { task } : {}),
    })
  }
  return href
}
