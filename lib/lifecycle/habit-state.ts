import {
  DEFAULT_LIFECYCLE_IN_APP_PREFERENCES,
  type LifecycleInAppPreferences,
} from '@/lib/lifecycle/in-app'
import { isLifecycleLocale, type LifecycleLocale } from '@/lib/lifecycle/contract'

export type LifecyclePreferencesView = LifecycleInAppPreferences & {
  suppressed: boolean
  revision: number
  updatedAt: string | null
}

export type LifecyclePreferenceUpdate = {
  weeklyNextMove: boolean
  monthlyClose?: boolean
  approvalNudge?: boolean
  deliveryNudge?: boolean
  locale: LifecycleLocale
}

export function defaultLifecyclePreferencesView(): LifecyclePreferencesView {
  return {
    ...DEFAULT_LIFECYCLE_IN_APP_PREFERENCES,
    suppressed: false,
    revision: 0,
    updatedAt: null,
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

/** Exact API body: no unknown fields, no account/profile identifiers. */
export function parseLifecyclePreferenceUpdate(value: unknown): LifecyclePreferenceUpdate | null {
  const input = record(value)
  if (!input) return null
  const keys = Object.keys(input)
  const full = ['weeklyNextMove', 'monthlyClose', 'approvalNudge', 'deliveryNudge', 'locale'] as const
  if (keys.length === full.length && full.every(key => Object.hasOwn(input, key))
    && typeof input.weeklyNextMove === 'boolean' && typeof input.monthlyClose === 'boolean'
    && typeof input.approvalNudge === 'boolean' && typeof input.deliveryNudge === 'boolean'
    && isLifecycleLocale(input.locale)) {
    return {
      weeklyNextMove: input.weeklyNextMove,
      monthlyClose: input.monthlyClose,
      approvalNudge: input.approvalNudge,
      deliveryNudge: input.deliveryNudge,
      locale: input.locale,
    }
  }
  if (keys.length === 2 && Object.hasOwn(input, 'weeklyNextMove') && Object.hasOwn(input, 'locale')
    && typeof input.weeklyNextMove === 'boolean' && isLifecycleLocale(input.locale)) {
    return { weeklyNextMove: input.weeklyNextMove, locale: input.locale }
  }
  return null
}

export function parseLifecyclePreferencesView(value: unknown): LifecyclePreferencesView | null {
  const input = record(value)
  if (!input) return null
  const locales = input.locale === null || isLifecycleLocale(input.locale)
  const timestamp = input.updatedAt
  if (
    typeof input.inAppEnabled !== 'boolean'
    || typeof input.weeklyNextMove !== 'boolean'
    || typeof input.monthlyClose !== 'boolean'
    || typeof input.approvalNudge !== 'boolean'
    || typeof input.deliveryNudge !== 'boolean'
    || typeof input.suppressed !== 'boolean'
    || !locales
    || typeof input.revision !== 'number' || !Number.isSafeInteger(input.revision) || input.revision < 0
    || (timestamp !== null && (typeof timestamp !== 'string' || !Number.isFinite(Date.parse(timestamp))))
  ) return null
  return {
    inAppEnabled: input.inAppEnabled,
    weeklyNextMove: input.weeklyNextMove,
    monthlyClose: input.monthlyClose,
    approvalNudge: input.approvalNudge,
    deliveryNudge: input.deliveryNudge,
    locale: input.locale as LifecycleLocale | null,
    suppressed: input.suppressed,
    revision: input.revision,
    updatedAt: timestamp as string | null,
  }
}

export function parseLifecyclePreferencesResponse(value: unknown): { preferences: LifecyclePreferencesView } | null {
  const body = record(value)
  if (!body || Object.keys(body).length !== 1 || !Object.hasOwn(body, 'preferences')) return null
  const preferences = parseLifecyclePreferencesView(body.preferences)
  return preferences ? { preferences } : null
}
