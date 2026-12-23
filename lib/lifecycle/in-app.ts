import {
  isAllowedLifecycleHref,
  isLifecycleLocale,
  touchpointPreferenceEnabled,
  type LifecycleEnv,
  type LifecycleLocale,
  type LifecycleTouchpoint,
// @ts-expect-error -- plain-node consumers import this module directly
} from './contract.ts'

export const LIFECYCLE_IN_APP_FLAG = 'FEATURE_LIFECYCLE_INAPP'
export const LIFECYCLE_IN_APP_RULE_VERSION = '2026-12-23.v1'
export const LIFECYCLE_IN_APP_DELIVERY_IMPLEMENTED = false

export type LifecycleInAppPreferences = {
  inAppEnabled: boolean
  weeklyNextMove: boolean
  monthlyClose: boolean
  approvalNudge: boolean
  deliveryNudge: boolean
  locale: LifecycleLocale | null
}

export const DEFAULT_LIFECYCLE_IN_APP_PREFERENCES: Readonly<LifecycleInAppPreferences> = Object.freeze({
  inAppEnabled: false,
  weeklyNextMove: false,
  monthlyClose: false,
  approvalNudge: false,
  deliveryNudge: false,
  locale: null,
})

export type LifecycleInAppRecipient = {
  accountId: string
  recipientProfileId: string
  active: boolean | null | undefined
  suppressed: boolean | null | undefined
  preferences: LifecycleInAppPreferences | null | undefined
}

export type LifecycleInAppDecisionReason =
  | 'allowed'
  | 'recipient_inactive'
  | 'preference_missing'
  | 'inapp_disabled'
  | 'touchpoint_disabled'
  | 'locale_unsupported'
  | 'suppressed'

export type LifecycleInAppDecision = {
  allowed: boolean
  reason: LifecycleInAppDecisionReason
}

export function isLifecycleInAppMasterEnabled(env: LifecycleEnv = process.env): boolean {
  return env[LIFECYCLE_IN_APP_FLAG] === '1'
}

/** Pure eligibility gate; the future writer must also require the master flag before any write. */
export function lifecycleInAppDecision(input: {
  touchpoint: LifecycleTouchpoint
  recipient: LifecycleInAppRecipient
}): LifecycleInAppDecision {
  const { recipient } = input
  if (recipient.active !== true) return { allowed: false, reason: 'recipient_inactive' }
  const preferences = recipient.preferences
  if (!preferences || typeof preferences !== 'object') {
    return { allowed: false, reason: 'preference_missing' }
  }
  if (preferences.inAppEnabled !== true) return { allowed: false, reason: 'inapp_disabled' }
  if (!touchpointPreferenceEnabled(preferences, input.touchpoint)) {
    return { allowed: false, reason: 'touchpoint_disabled' }
  }
  if (!isLifecycleLocale(preferences.locale)) return { allowed: false, reason: 'locale_unsupported' }
  if (recipient.suppressed !== false) return { allowed: false, reason: 'suppressed' }
  return { allowed: true, reason: 'allowed' }
}

const IN_APP_ANCHOR_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/

/**
 * Existing Home actions may include a simple in-page anchor. The base route
 * must still pass the Phase 10 internal-action validator.
 */
export function isAllowedLifecycleInAppHref(href: string, locale: LifecycleLocale): boolean {
  if (typeof href !== 'string') return false
  const hashIndex = href.indexOf('#')
  if (hashIndex === -1) return isAllowedLifecycleHref(href, locale)
  const base = href.slice(0, hashIndex)
  const anchor = href.slice(hashIndex + 1)
  return IN_APP_ANCHOR_RE.test(anchor) && isAllowedLifecycleHref(base, locale)
}
