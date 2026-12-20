import { createHash } from 'node:crypto'
import {
  CORE_FUNNEL_EVENTS,
  FUNNEL_EVENTS,
  FUNNEL_LOCALES,
  GUIDED_EVENTS,
  ONBOARDING_EVENTS,
  isGuidedEventName,
  readGuidedEventFields,
  type FunnelEventInput,
  type FunnelEventName,
  type GuidedEventName,
  type GuidedFunnelEventInput,
} from '@/lib/funnel-schema'

export { FUNNEL_EVENTS, GUIDED_EVENTS, ONBOARDING_EVENTS }
export type { FunnelEventInput, FunnelEventName, GuidedEventName }

const SENSITIVE_KEYS = new Set(['email', 'url', 'results', 'competitors'])
const PROVIDERS = new Set<FunnelEventInput['provider']>(['google', 'magic_link'])
const ERROR_CODES = new Set<NonNullable<FunnelEventInput['errorCode']>>([
  'not_found', 'conflict', 'unauthorized', 'rate_limited', 'temporary',
])
const UUID_COMPATIBLE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const LOCALE_SET: ReadonlySet<string> = new Set(FUNNEL_LOCALES)

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function containsSensitiveKey(value: unknown, visited = new WeakSet<object>()): boolean {
  if (!value || typeof value !== 'object') return false
  if (visited.has(value)) return false
  visited.add(value)

  let keys: string[]
  try {
    keys = Object.keys(value)
  } catch {
    return true
  }

  for (const key of keys) {
    if (SENSITIVE_KEYS.has(key)) return true

    try {
      if (containsSensitiveKey((value as Record<string, unknown>)[key], visited)) return true
    } catch {
      return true
    }
  }

  return false
}

/**
 * Server redaction boundary for `/api/funnel-events`.
 *
 * Core events keep their historical behaviour (unknown non-sensitive extras are
 * dropped). Guided events are strict: only sealed enum fields for that event
 * name (plus an optional coarse duration bucket) survive, and any missing
 * required field, unknown enum value, unknown key or extra property fails the
 * whole event. Only the attempt UUID, locale and closed values are logged.
 */
export function redactFunnelEvent(input: unknown): Record<string, string> | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const candidate = input as Record<string, unknown>
  if (ONBOARDING_EVENTS.includes(candidate.name as typeof ONBOARDING_EVENTS[number]) && Object.keys(candidate).some(key => !['name', 'attemptId', 'locale'].includes(key))) return null
  if (containsSensitiveKey(candidate)) return null
  if (
    !isNonEmptyString(candidate.attemptId)
    || !UUID_COMPATIBLE.test(candidate.attemptId)
    || !isNonEmptyString(candidate.locale)
    || !LOCALE_SET.has(candidate.locale)
  ) return null

  if (isGuidedEventName(candidate.name)) {
    const fields = readGuidedEventFields(candidate.name, candidate)
    if (!fields) return null
    return { name: candidate.name, attemptId: candidate.attemptId, locale: candidate.locale, ...fields }
  }

  if (!(CORE_FUNNEL_EVENTS as readonly string[]).includes(candidate.name as string)) return null
  if (candidate.provider !== undefined && (!isNonEmptyString(candidate.provider) || !PROVIDERS.has(candidate.provider as FunnelEventInput['provider']))) return null
  if (candidate.errorCode !== undefined && (!isNonEmptyString(candidate.errorCode) || !ERROR_CODES.has(candidate.errorCode as NonNullable<FunnelEventInput['errorCode']>))) return null
  if (candidate.scanId !== undefined && !isNonEmptyString(candidate.scanId)) return null

  const redacted: Record<string, string> = {
    name: candidate.name as string,
    attemptId: candidate.attemptId,
    locale: candidate.locale,
  }
  if (candidate.scanId) redacted.scanHash = createHash('sha256').update(candidate.scanId as string).digest('hex').slice(0, 16)
  if (candidate.provider) redacted.provider = candidate.provider as string
  if (candidate.errorCode) redacted.errorCode = candidate.errorCode as string
  return redacted
}

export function logRedactedFunnelEvent(redacted: Record<string, string>): void {
  console.info('[funnel]', JSON.stringify(redacted))
}

export function logFunnelEvent(input: FunnelEventInput | (GuidedFunnelEventInput & { attemptId: string })): void {
  const redacted = redactFunnelEvent(input)
  if (redacted) logRedactedFunnelEvent(redacted)
}
