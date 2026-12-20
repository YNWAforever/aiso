/**
 * Redacted legacy-redirect counters.
 *
 * Only closed-vocabulary route ids and the locale are logged — never client,
 * work, report or scan ids, slugs, query values, referrers or raw paths. The
 * line is emitted in the same `[funnel]` stream as client beacons so the
 * rollout runbook can compare legacy-redirect hits with guided page views.
 */

export const LEGACY_ROUTE_IDS = [
  'step', 'this-month', 'pulse', 'combined',
  'observations', 'competitors', 'prompts', 'citations',
  'opportunities', 'tasks', 'work-items', 'result', 'visibility', 'outcomes',
  'reports', 'reports-new', 'reports-detail', 'month', 'month-report', 'enterprise',
  'studio', 'studio-overview', 'studio-threads', 'studio-weekly', 'studio-documents',
  'studio-tools', 'studio-connections', 'studio-improvements',
] as const

export type LegacyRouteId = (typeof LEGACY_ROUTE_IDS)[number]

export const GUIDED_TARGET_ROUTE_IDS = [
  'home',
  'monitor', 'monitor-answers', 'monitor-competitors', 'monitor-questions', 'monitor-citations',
  'actions', 'actions-opportunities', 'actions-results', 'actions-scan', 'actions-scan-result',
  'work', 'work-review', 'work-draft',
  'reports-library', 'reports-new', 'reports-detail', 'reports-monthly', 'reports-combined',
  'reports-executive', 'reports-this-month',
  'assistant', 'assistant-connections', 'assistant-improvements', 'assistant-panel',
] as const

export type GuidedTargetRouteId = (typeof GUIDED_TARGET_ROUTE_IDS)[number]

const LEGACY_SET = new Set<string>(LEGACY_ROUTE_IDS)
const TARGET_SET = new Set<string>(GUIDED_TARGET_ROUTE_IDS)
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const LOCALES = new Set(['en', 'zh-HK'])

const SIMPLE_LEGACY: ReadonlySet<string> = new Set<LegacyRouteId>([
  'step', 'this-month', 'pulse', 'combined',
  'observations', 'competitors', 'prompts', 'citations',
  'opportunities', 'tasks', 'result', 'visibility', 'outcomes', 'enterprise',
])

const STUDIO_SUBS: Readonly<Record<string, LegacyRouteId>> = {
  overview: 'studio-overview',
  threads: 'studio-threads',
  weekly: 'studio-weekly',
  documents: 'studio-documents',
  tools: 'studio-tools',
  connections: 'studio-connections',
  improvements: 'studio-improvements',
}

/** Maps the legacy file-route segment (plus optional sub-segments) to a sealed id. */
export function legacyRouteId(segment: string, rest: readonly string[] = []): LegacyRouteId | null {
  if (SIMPLE_LEGACY.has(segment)) return segment as LegacyRouteId
  if (segment === 'work-items') {
    return rest.length === 2 && rest[0] && rest[1] === 'versions' ? 'work-items' : null
  }
  if (segment === 'reports') {
    if (rest.length === 0) return 'reports'
    if (rest.length === 1 && rest[0] === 'new') return 'reports-new'
    if (rest.length === 1 && rest[0]) return 'reports-detail'
    return null
  }
  if (segment === 'month') {
    if (rest.length === 0) return 'month'
    if (rest.length === 1 && rest[0] === 'report') return 'month-report'
    return null
  }
  if (segment === 'studio') {
    if (rest.length === 0) return 'studio'
    const sub = rest[0]!
    return Object.hasOwn(STUDIO_SUBS, sub) ? STUDIO_SUBS[sub]! : 'studio'
  }
  return null
}

/** Maps a canonical guided redirect target to a sealed id, or null when unrecognised. */
export function guidedTargetRouteId(target: string): GuidedTargetRouteId | null {
  let url: URL
  try {
    url = new URL(target, 'https://guided.invalid')
  } catch {
    return null
  }
  if (url.origin !== 'https://guided.invalid') return null
  const parts = url.pathname.split('/').filter(Boolean)
  if (!LOCALES.has(parts[0] ?? '') || parts[1] !== 'dashboard') return null
  const rest = parts.slice(2)
  if (rest[0] === 'this-month') return rest.length === 1 ? 'reports-this-month' : null
  if (rest[0] === 'reports') return reportsTargetRouteId(url, rest.slice(1))
  const brandId = rest[0]
  if (!brandId || !UUID.test(brandId)) return null
  const brandRest = rest.slice(1)
  if (brandRest.length === 0) return 'home'
  if (brandRest[0] === 'monitor') {
    if (brandRest.length === 1) return 'monitor'
    if (brandRest.length !== 2) return null
    switch (brandRest[1]) {
      case 'answers': return 'monitor-answers'
      case 'competitors': return 'monitor-competitors'
      case 'questions': return 'monitor-questions'
      case 'citations': return 'monitor-citations'
      default: return null
    }
  }
  if (brandRest[0] === 'actions') return actionsTargetRouteId(url, brandRest.slice(1))
  if (brandRest[0] === 'assistant') {
    if (brandRest.length === 2 && brandRest[1] === 'connections') return 'assistant-connections'
    if (brandRest.length === 2 && brandRest[1] === 'improvements') return 'assistant-improvements'
    if (brandRest.length !== 1) return null
    return url.searchParams.has('panel') ? 'assistant-panel' : 'assistant'
  }
  return null
}

function reportsTargetRouteId(url: URL, rest: readonly string[]): GuidedTargetRouteId | null {
  if (rest.length === 0) return url.searchParams.get('view') === 'this-month' ? 'reports-this-month' : 'reports-library'
  if (rest.length === 1 && rest[0] === 'new') return 'reports-new'
  if (rest.length === 1 && UUID.test(rest[0]!)) return 'reports-detail'
  if (rest.length === 2 && UUID.test(rest[1]!)) {
    if (rest[0] === 'monthly') return 'reports-monthly'
    if (rest[0] === 'combined') return 'reports-combined'
    if (rest[0] === 'executive') return 'reports-executive'
  }
  return null
}

function actionsTargetRouteId(url: URL, rest: readonly string[]): GuidedTargetRouteId | null {
  if (rest.length === 0) {
    const view = url.searchParams.get('view')
    if (view === 'opportunities') return 'actions-opportunities'
    if (view === 'results') return 'actions-results'
    return 'actions'
  }
  if (rest.length === 1) {
    if (rest[0] === 'scan') return 'actions-scan'
    if (!UUID.test(rest[0]!)) return null
    const view = url.searchParams.get('view')
    if (view === 'review') return 'work-review'
    if (view === 'draft') return 'work-draft'
    return 'work'
  }
  if (rest.length === 2 && rest[0] === 'scans' && UUID.test(rest[1]!)) return 'actions-scan-result'
  return null
}

export interface LegacyRedirectDescriptor {
  legacyRoute: LegacyRouteId
  targetRoute: GuidedTargetRouteId
}

export function describeLegacyRedirect(
  legacySegment: string,
  rest: readonly string[],
  target: string,
): LegacyRedirectDescriptor | null {
  const legacy = legacyRouteId(legacySegment, rest)
  if (!legacy) return null
  const targetRoute = guidedTargetRouteId(target)
  if (!targetRoute) return null
  return { legacyRoute: legacy, targetRoute }
}

export interface LegacyRedirectLogInput {
  locale: string
  /** Legacy top-level segment: `step` for `?step=` aliases, otherwise the route folder. */
  legacySegment: string
  rest?: readonly string[]
  target: string
}

/**
 * Emits one redacted structured line for an actual legacy-to-guided redirect.
 * Unknown route ids are dropped rather than logged raw.
 */
export function logLegacyRedirect(input: LegacyRedirectLogInput): void {
  const described = describeLegacyRedirect(input.legacySegment, input.rest ?? [], input.target)
  if (!described) return
  const locale = input.locale === 'zh-HK' ? 'zh-HK' : 'en'
  if (!LEGACY_SET.has(described.legacyRoute) || !TARGET_SET.has(described.targetRoute)) return
  console.info('[funnel]', JSON.stringify({ name: 'guided_legacy_redirect', locale, ...described }))
}
