import { GUIDED_TARGET_ROUTE_IDS, LEGACY_ROUTE_IDS } from '@/lib/operating-loop/redirect-telemetry'

/**
 * Shared sealed schema for the redacted funnel log. Pure module: imported by
 * the browser beacon (`lib/funnel-client.ts`) and the server redaction
 * boundary (`lib/observability/funnel.ts`) so both reject the same unknown
 * names, missing enums and extra fields.
 *
 * Only closed enum values and coarse duration buckets exist here. Prompts,
 * answers, emails, URLs, ids, free text and report contents are never fields.
 */

export const FUNNEL_LOCALES = ['en', 'zh-HK'] as const
export type FunnelLocale = (typeof FUNNEL_LOCALES)[number]
export const FUNNEL_PROVIDERS = ['google', 'magic_link'] as const
export type FunnelProvider = (typeof FUNNEL_PROVIDERS)[number]
export const FUNNEL_ERROR_CODES = ['not_found', 'conflict', 'unauthorized', 'rate_limited', 'temporary'] as const
export type FunnelErrorCode = (typeof FUNNEL_ERROR_CODES)[number]

export const ONBOARDING_EVENTS = ['onboarding_started','brand_draft_requested','brand_draft_reviewed','onboarding_manual_selected','onboarding_completed'] as const

/** Pre-existing funnel events (backwards compatible shapes). */
export const CORE_FUNNEL_EVENTS = [
  ...ONBOARDING_EVENTS,
  'scan_completed', 'scan_result_viewed', 'signup_cta_viewed',
  'signup_started', 'signup_succeeded', 'scan_claim_succeeded',
  'scan_claim_failed', 'scan_retry_clicked',
  // Phase 7: what happens after the result. Same redacted fields, no new ones.
  'fix_opened', 'report_published', 'report_link_copied', 'report_pdf_downloaded',
  // Slice 4 skills. Names only; nothing brand-specific is sent.
  'skill_action_confirmed', 'skill_action_completed', 'skill_action_failed',
  'upgrade_prompt_viewed', 'upgrade_prompt_clicked',
] as const

export type CoreFunnelEventName = (typeof CORE_FUNNEL_EVENTS)[number]

/** Coarse client-derived dwell buckets. Raw timings and timestamps are never sent. */
export const GUIDED_DURATION_BUCKETS = ['under_10s', '10_60s', '1_5m', '5_30m', 'over_30m'] as const
export type GuidedDurationBucket = (typeof GUIDED_DURATION_BUCKETS)[number]

export function guidedDurationBucket(elapsedMs: number): GuidedDurationBucket {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 10_000) return 'under_10s'
  if (elapsedMs < 60_000) return '10_60s'
  if (elapsedMs < 5 * 60_000) return '1_5m'
  if (elapsedMs < 30 * 60_000) return '5_30m'
  return 'over_30m'
}

/**
 * Phase 4.0 guided journey events. Every listed field is required and must be
 * one of its closed values; `durationBucket` is the only optional extra (not
 * on the server-emitted redirect event). Any other key is rejected.
 */
export const GUIDED_EVENT_SPECS = {
  guided_home_viewed: { surface: ['home'] },
  guided_next_move_opened: {
    actionKind: ['work', 'fix', 'next_step', 'start_scan', 'suggestion'],
    evidenceState: ['measured', 'partial', 'not_measured', 'unavailable'],
  },
  guided_work_viewed: { view: ['overview', 'evidence', 'draft', 'review', 'delivery', 'outcome'] },
  guided_review_started: {},
  guided_decision_recorded: { decision: ['approved', 'changes_requested'] },
  guided_delivery_viewed: {},
  guided_outcome_viewed: {},
  guided_report_library_viewed: { filterType: ['all', 'scan', 'monthly', 'combined', 'executive'] },
  guided_report_wizard_step: {
    step: ['type', 'brand', 'sections', 'preview'],
    reportType: ['scan', 'monthly', 'combined', 'executive'],
  },
  guided_report_wizard_completed: { reportType: ['scan', 'monthly', 'combined', 'executive'] },
  guided_report_document_viewed: {
    reportType: ['scan', 'monthly', 'combined', 'executive'],
    mode: ['preview', 'edit', 'public', 'print'],
  },
  guided_assistant_dock_opened: { surface: ['home', 'monitor', 'actions', 'reports', 'work'] },
  guided_assistant_panel_opened: { panel: ['chat', 'history', 'weekly', 'documents', 'tools', 'connections'] },
  guided_legacy_redirect: { legacyRoute: LEGACY_ROUTE_IDS, targetRoute: GUIDED_TARGET_ROUTE_IDS },
} as const satisfies Record<string, Record<string, readonly string[]>>

export type GuidedEventName = keyof typeof GUIDED_EVENT_SPECS

export const GUIDED_EVENTS = Object.keys(GUIDED_EVENT_SPECS) as GuidedEventName[]

export const FUNNEL_EVENTS = [...CORE_FUNNEL_EVENTS, ...GUIDED_EVENTS] as const
export type FunnelEventName = (typeof FUNNEL_EVENTS)[number]

export type FunnelEventInput = {
  name: FunnelEventName
  attemptId: string
  locale: FunnelLocale
  scanId?: string
  provider?: FunnelProvider
  errorCode?: FunnelErrorCode
}

type GuidedSpec = typeof GUIDED_EVENT_SPECS
type GuidedFieldInput<K extends GuidedEventName> = {
  [F in keyof GuidedSpec[K]]: GuidedSpec[K][F] extends readonly (infer V)[] ? V : never
}

/** Compile-time sealed shape accepted by `trackGuidedEvent`. */
export type GuidedFunnelEventInput = {
  [K in GuidedEventName]: {
    name: K
    locale: FunnelLocale
    durationBucket?: GuidedDurationBucket
  } & GuidedFieldInput<K>
}[GuidedEventName]

const GUIDED_EVENT_NAMES: ReadonlySet<string> = new Set(Object.keys(GUIDED_EVENT_SPECS))
const DURATION_BUCKET_SET: ReadonlySet<string> = new Set(GUIDED_DURATION_BUCKETS)

export function isGuidedEventName(name: unknown): name is GuidedEventName {
  return typeof name === 'string' && GUIDED_EVENT_NAMES.has(name)
}

/**
 * Validates and copies only the closed enum fields for a guided event.
 * Returns null when a required field is missing/invalid, an unknown key is
 * present, or an optional duration bucket is not one of the sealed values.
 * `name`, `attemptId` and `locale` are handled by the caller.
 */
export function readGuidedEventFields(
  name: GuidedEventName,
  candidate: Record<string, unknown>,
): Record<string, string> | null {
  const spec = GUIDED_EVENT_SPECS[name] as Record<string, readonly string[]>
  const required = Object.keys(spec)
  const durationAllowed = name !== 'guided_legacy_redirect'
  const allowed = new Set(required)
  if (durationAllowed) allowed.add('durationBucket')
  for (const key of Object.keys(candidate)) {
    if (key === 'name' || key === 'attemptId' || key === 'locale') continue
    if (!allowed.has(key)) return null
  }
  const fields: Record<string, string> = {}
  for (const key of required) {
    const value = candidate[key]
    if (typeof value !== 'string' || !spec[key]!.includes(value)) return null
    fields[key] = value
  }
  if (candidate.durationBucket !== undefined) {
    if (!durationAllowed || typeof candidate.durationBucket !== 'string' || !DURATION_BUCKET_SET.has(candidate.durationBucket)) return null
    fields.durationBucket = candidate.durationBucket
  }
  return fields
}

/**
 * Browser-side boundary for guided beacons: rejects unknown names, missing or
 * out-of-range enums and any extra property before a request can be built.
 * Returns the exact payload prefix (without `attemptId`), or null.
 */
export function sanitizeGuidedClientEvent(input: unknown): Record<string, string> | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const candidate = input as Record<string, unknown>
  if (!isGuidedEventName(candidate.name)) return null
  if (candidate.locale !== 'en' && candidate.locale !== 'zh-HK') return null
  const fields = readGuidedEventFields(candidate.name, candidate)
  if (!fields) return null
  return { name: candidate.name, locale: candidate.locale, ...fields }
}

export function isCoreFunnelEventName(name: unknown): name is CoreFunnelEventName {
  return typeof name === 'string' && (CORE_FUNNEL_EVENTS as readonly string[]).includes(name)
}
