'use client'

import {
  FUNNEL_EVENTS,
  FUNNEL_LOCALES,
  GUIDED_EVENTS,
  ONBOARDING_EVENTS,
  isCoreFunnelEventName,
  isGuidedEventName,
  sanitizeGuidedClientEvent,
  type FunnelEventInput,
  type FunnelEventName,
  type GuidedFunnelEventInput,
} from '@/lib/funnel-schema'

export { FUNNEL_EVENTS, GUIDED_EVENTS, ONBOARDING_EVENTS }
export { guidedDurationBucket } from '@/lib/funnel-schema'
export type { FunnelEventInput, FunnelEventName, GuidedFunnelEventInput }

const ATTEMPT_ID_KEY = 'fimmick_funnel_attempt_id'

export function consumeOneTimeFunnelEvent(guard: { current: boolean }): boolean {
  if (guard.current) return false
  guard.current = true
  return true
}

function fallbackAttemptId() {
  const bytes = new Uint8Array(16)
  globalThis.crypto?.getRandomValues?.(bytes)
  if (!globalThis.crypto?.getRandomValues) {
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256)
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function getAttemptId() {
  const existing = window.sessionStorage.getItem(ATTEMPT_ID_KEY)
  if (existing) return existing
  const attemptId = globalThis.crypto?.randomUUID?.() ?? fallbackAttemptId()
  window.sessionStorage.setItem(ATTEMPT_ID_KEY, attemptId)
  return attemptId
}

export function trackFunnelEvent(input: Omit<FunnelEventInput, 'attemptId'>): void {
  if (typeof window === 'undefined' || isGuidedEventName(input.name) || !isCoreFunnelEventName(input.name) || !(FUNNEL_LOCALES as readonly string[]).includes(input.locale)) return
  try {
    void fetch('/api/funnel-events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ONBOARDING_EVENTS.includes(input.name as typeof ONBOARDING_EVENTS[number])?{name:input.name,locale:input.locale,attemptId:getAttemptId()}:{name:input.name,locale:input.locale,attemptId:getAttemptId(),...(input.scanId?{scanId:input.scanId}:{}),...(input.provider?{provider:input.provider}:{}),...(input.errorCode?{errorCode:input.errorCode}:{})}),
      keepalive: true,
    }).catch(() => undefined)
  } catch {
    // Analytics must never interrupt the user journey.
  }
}

/**
 * Guided journey beacon. The sealed payload is validated again on the client
 * boundary before the request is built: unknown names, missing/out-of-range
 * enum values and extra properties are dropped without sending anything.
 */
export function trackGuidedEvent(input: GuidedFunnelEventInput): void {
  if (typeof window === 'undefined') return
  try {
    const sanitized = sanitizeGuidedClientEvent(input)
    if (!sanitized) return
    void fetch('/api/funnel-events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...sanitized, attemptId: getAttemptId() }),
      keepalive: true,
    }).catch(() => undefined)
  } catch {
    // Analytics must never interrupt the user journey.
  }
}
