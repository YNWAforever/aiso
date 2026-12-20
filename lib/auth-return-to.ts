import { readStudioAsk, readStudioTask } from './conversation-studio/task-handoff'
import { readOperatingPickerDestination } from './operating-nav'
import { citationQueryParams, parseCitationQuery } from './citations/query'
import { GUIDED_WORK_VIEWS } from './operating-loop/contracts'

export const AUTH_RETURN_TO_HEADER = 'x-aiso-return-to'
const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'
const uuid = new RegExp(`^${UUID}$`, 'i')
const OPAQUE = '[A-Za-z0-9][A-Za-z0-9_-]{0,127}'
export function authLocale(lang: string): 'en' | 'zh-HK' { return lang === 'zh-HK' ? 'zh-HK' : 'en' }

/** Only routes this app serves and explicitly named business context survive sign-in. */
export function safeReturnTo(raw: unknown, requestedLang: string): string {
  const lang = authLocale(requestedLang), dashboard = `/${lang}/dashboard`
  if (typeof raw !== 'string' || raw.length > 8192 || !raw.startsWith('/') || raw.startsWith('//') || /[\\\u0000-\u0020\u007f]/.test(raw)) return dashboard
  const rawPath = raw.split(/[?#]/, 1)[0]
  // Known route segments are ASCII identifiers. Encoded separators/dots must never be reinterpreted later.
  if (rawPath.includes('%') || /(?:^|\/)\.{1,2}(?:\/|$)/.test(rawPath)) return dashboard
  try {
    const url = new URL(raw, 'https://auth.invalid')
    if (url.origin !== 'https://auth.invalid') return dashboard
    const path = url.pathname
    const studio = new RegExp(`^${dashboard}/${UUID}/studio(?:/(improvements|threads|documents|overview|tools|connections|weekly))?$`).exec(path)
    const assistant = new RegExp(`^${dashboard}/${UUID}/assistant(?:/(connections|improvements))?$`, 'i').exec(path)
    const reportsRoot = new RegExp(`^${dashboard}/reports(?:/(?:new|${UUID}|combined/${UUID}|monthly/${UUID}|executive/${UUID}))?$`, 'i')
    if (raw.length > 2048 && !path.endsWith('/observations') && !path.endsWith('/monitor/answers') && !(studio && !studio[1]) && !(assistant && !assistant[1])) return dashboard
    const clientRoot = new RegExp(`^${dashboard}/${UUID}$`, 'i')
    const tools = new RegExp(`^${dashboard}/${UUID}/(?:entities|sources|observations|opportunities|prompts|reports|tasks)$`, 'i')
    const nested = new RegExp(`^${dashboard}/${UUID}/(?:reports/(?:new|${UUID})|result/${OPAQUE}|work-items/${UUID}/versions)$`, 'i')
    const monitor = new RegExp(`^${dashboard}/${UUID}/monitor(?:/(?:answers|competitors|questions|citations))?$`, 'i')
    const actions = new RegExp(`^${dashboard}/${UUID}/actions(?:/(?:scan|scans/${OPAQUE}|${UUID}))?$`, 'i')
    // Existing public scan claim is a separate, already-used login continuation.
    const scanClaim = new RegExp(`^/${lang}/result/${OPAQUE}$`)
    const onboarding = path === `/${lang}/onboarding`
    const accountPage = [`${dashboard}/settings`, `${dashboard}/billing`, `${dashboard}/this-month`].includes(path)
    if (path !== dashboard && !accountPage && !onboarding && !clientRoot.test(path) && !tools.test(path) && !nested.test(path) && !monitor.test(path) && !actions.test(path) && !assistant && !reportsRoot.test(path) && !studio && !scanClaim.test(path)) return dashboard
    const kept = new URLSearchParams()
    const single = (key: string) => url.searchParams.getAll(key).length === 1 ? url.searchParams.get(key) : null
    const destination = readOperatingPickerDestination(single('destination'))
    if (path === dashboard && single('view') === 'brands' && destination) {
      kept.set('view', 'brands')
      kept.set('destination', destination)
    }
    const accountView = single('view')
    if (path === `${dashboard}/settings` && accountView && ['overview', 'team', 'integrations'].includes(accountView)) kept.set('view', accountView)
    const brandContext = single('brand')
    if (accountPage && brandContext && uuid.test(brandContext)) kept.set('brand', brandContext)
    if (reportsRoot.test(path)) {
      if (brandContext && uuid.test(brandContext)) kept.set('brand', brandContext)
      const reportType = single('type')
      if (reportType && ['scan', 'monthly', 'combined', 'executive'].includes(reportType)) kept.set('type', reportType)
      const period = single('period')
      if (period && /^\d{4}-(0[1-9]|1[0-2])$/.test(period)) kept.set('period', period)
      const reportView = single('view')
      if (reportView === 'this-month' || reportView === 'report') kept.set('view', reportView)
      const month = single('m')
      if (month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) kept.set('m', month)
      const report = single('report')
      if (report && uuid.test(report)) kept.set('report', report)
      const reportHasScanContext = path.toLowerCase() === `${dashboard.toLowerCase()}/reports`
        || path.toLowerCase() === `${dashboard.toLowerCase()}/reports/new`
      if (reportHasScanContext) {
        const scanId = single('scanId')
        if (scanId && new RegExp(`^${OPAQUE}$`).test(scanId)) kept.set('scanId', scanId)
      }
    }
    if (assistant) {
      const panel = single('panel')
      if (panel && ['history', 'weekly', 'documents', 'tools'].includes(panel)) kept.set('panel', panel)
      const assistantThread = single('thread')
      if (assistantThread && uuid.test(assistantThread)) {
        kept.set('thread', assistantThread)
        const assistantTurn = single('turn')
        if (!assistant[1] && assistantTurn && uuid.test(assistantTurn)) kept.set('turn', assistantTurn)
      }
      if (!assistant[1]) {
        const ask = readStudioAsk(single('ask')), task = readStudioTask(single('task'))
        if (ask) kept.set('ask', ask)
        if (task) kept.set('task', task)
      }
      if (single('archived') === '1') kept.set('archived', '1')
      const week = single('week')
      if (week && /^\d{4}-\d{2}-\d{2}$/.test(week)) kept.set('week', week)
      if (assistant[1] === 'connections') {
        const drive = single('drive')
        if (drive === 'connected' || drive === 'error') kept.set('drive', drive)
        if (drive === 'error' && single('reason') === 'scope_missing') kept.set('reason', 'scope_missing')
      }
      if (assistant[1] === 'improvements') {
        const id = single('id'), from = single('from'), history = single('history'), observation = single('observation')
        if (id && uuid.test(id)) {
          kept.set('id', id)
          if (single('reviewUpdated') === '1') kept.set('reviewUpdated', '1')
        } else {
          if (from && /^[a-f0-9]{64}$/.test(from)) kept.set('from', from)
          if (history && /^\d{1,7}$/.test(history)) kept.set('history', history)
          if (observation && uuid.test(observation)) kept.set('observation', observation)
          if (single('new') === '1') kept.set('new', '1')
        }
      }
    }
    if (studio && !studio[1]) {
      const ask = readStudioAsk(single('ask')), task = readStudioTask(single('task')), thread = single('thread'), turn = single('turn')
      if (ask) kept.set('ask', ask)
      if (task) kept.set('task', task)
      if (thread && uuid.test(thread)) {
        kept.set('thread', thread)
        if (turn && uuid.test(turn)) kept.set('turn', turn)
      }
    }
    if (studio?.[1] === 'improvements') {
      const id = single('id'), from = single('from'), history = single('history'), observation = single('observation')
      if (id && uuid.test(id)) {
        kept.set('id', id)
        if (single('reviewUpdated') === '1') kept.set('reviewUpdated', '1')
      } else {
        if (from && /^[a-f0-9]{64}$/.test(from)) kept.set('from', from)
        if (history && /^\d{1,7}$/.test(history)) kept.set('history', history)
        if (observation && uuid.test(observation)) kept.set('observation', observation)
        if (single('new') === '1') kept.set('new', '1')
      }
    }
    if (studio?.[1] === 'connections') {
      const drive = single('drive')
      if (drive === 'connected' || drive === 'error') kept.set('drive', drive)
      if (drive === 'error' && single('reason') === 'scope_missing') kept.set('reason', 'scope_missing')
    }
    const scan = single('scan')
    if(onboarding && scan && uuid.test(scan)) kept.set('scan',scan)
    const step = single('step')
    if ((path === dashboard || clientRoot.test(path)) && step && ['home', 'overview', 'scan', 'results', 'improve', 'monitor', 'roi'].includes(step)) kept.set('step', step)
    const monitorRun = single('run')
    if (clientRoot.test(path) && step === 'monitor' && monitorRun && uuid.test(monitorRun)) kept.set('run', monitorRun)
    const scanId = single('scanId')
    if ((clientRoot.test(path) || new RegExp(`^${dashboard}/${UUID}/reports(?:/(?:new|${UUID}))?$`, 'i').test(path))
      && scanId && new RegExp(`^${OPAQUE}$`).test(scanId)) kept.set('scanId', scanId)
    const recoveryUrl = single('url')
    if ((clientRoot.test(path) && step === 'scan' || path.endsWith('/actions/scan')) && recoveryUrl) kept.set('url', recoveryUrl)
    const draft = single('draft')
    if (path.endsWith('/opportunities') && draft && uuid.test(draft)) kept.set('draft', draft)
    if(path.endsWith('/sources')){
      const source=single('source'),version=single('version')
      if(source&&version&&uuid.test(source)&&uuid.test(version)){kept.set('source',source);kept.set('version',version)}
    }
    if (scanClaim.test(path) && single('claim') === '1') kept.set('claim', '1')
    if (path.endsWith('/observations') || path.endsWith('/monitor/answers')) {
      const run=single('run'),cursor=single('runCursor'),status=single('runStatus')
      if(run&&uuid.test(run)){kept.set('run',run);if(cursor&&uuid.test(cursor))kept.set('runCursor',cursor);if(status&&['all','failed','pending','unclassified'].includes(status))kept.set('runStatus',status)}
      const week = single('week')
      if (week && /^\d{4}-\d{2}-\d{2}$/.test(week) && Number.isFinite(Date.parse(week))) kept.set('week', week)
      for (const key of ['promptId', 'observation'] as const) {
        const value = single(key)
        if (value && uuid.test(value)) kept.set(key, value)
      }
      const platform = single('platform'), question = single('question'), limit = single('limit'), answerCursor = single('cursor')
      if (platform && Array.from(platform).length <= 80) kept.set('platform', platform)
      if (question?.trim() && Array.from(question).length <= 500) kept.set('question', question)
      if (limit && /^(?:[1-9]\d?|100)$/.test(limit)) kept.set('limit', limit)
      if (answerCursor && /^[A-Za-z0-9_-]{1,512}$/.test(answerCursor) && (kept.has('week') || kept.has('run'))) kept.set('cursor', answerCursor)
      for (const [key, allowed] of [['result', ['all', 'success', 'incomplete', 'no_overview']], ['mention', ['all', 'mentioned', 'not-mentioned', 'absent', 'unknown']]] as const) {
        const value = single(key)
        if (value && (allowed as readonly string[]).includes(value)) kept.set(key, value)
      }
    }
    if (monitor.test(path) && path.toLowerCase().endsWith('/monitor')) {
      const run = single('run')
      if (run && uuid.test(run)) kept.set('run', run)
    }
    if (monitor.test(path) && path.toLowerCase().endsWith('/monitor/questions')) {
      const starter = single('starter')
      if (starter && ['ready', 'running', 'failed', 'changed', 'context', 'unavailable', 'status'].includes(starter)) kept.set('starter', starter)
    }
    if (monitor.test(path) && path.toLowerCase().endsWith('/monitor/citations')) {
      try {
        const citation = citationQueryParams(parseCitationQuery(url.searchParams))
        for (const [key, value] of citation) kept.set(key, value)
      } catch { /* invalid citation filters fail closed to the parent page */ }
    }
    if (actions.test(path)) {
      const actionView = single('view')
      if (path.toLowerCase().endsWith('/actions')) {
        if (actionView === 'opportunities' || actionView === 'results') kept.set('view', actionView)
        const layer = single('layer')
        if (actionView === 'results' && (layer === 'visibility' || layer === 'outcomes')) kept.set('layer', layer)
        const status = single('status')
        if (status && ['attention', 'progress', 'review', 'approved', 'delivered', 'results', 'all'].includes(status)) kept.set('status', status)
        const actionScan = single('scanId')
        if (actionScan && new RegExp(`^${OPAQUE}$`).test(actionScan)) kept.set('scanId', actionScan)
      }
      if (path.toLowerCase().endsWith('/actions/scan')) {
        const scanId = single('scanId')
        if (scanId && new RegExp(`^${OPAQUE}$`).test(scanId)) kept.set('scanId', scanId)
      }
      if (actionView && (GUIDED_WORK_VIEWS as readonly string[]).includes(actionView) && !path.toLowerCase().endsWith('/actions')) {
        kept.set('view', actionView)
        const version = single('version')
        if (actionView === 'review' && version && uuid.test(version)) kept.set('version', version)
      }
    }
    const query = kept.size ? `?${kept}` : ''
    // Plain fragment identifiers may name a section; OAuth key/value fragments cannot survive.
    const hash = /^#[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(url.hash) ? url.hash : ''
    return `${path}${query}${hash}`
  } catch { return dashboard }
}
