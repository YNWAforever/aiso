import { isWeeklyDigestActionKind, type LifecycleLocale, type LifecycleWeeklyDigestAction } from './contract'
import { normalizeLifecycleCopyValue } from './copy'
import { isAllowedLifecycleInAppHref } from './in-app'
import { isUuid } from '@/lib/operating-loop/links'

type WeeklyItem = {
  id: string
  brandName: string
  actionKind: LifecycleWeeklyDigestAction
  periodKey: string
}

export type WeeklyFocus = WeeklyItem & { brandId: string; href: string }
export type WeeklyHistoryItem = WeeklyItem & {
  state: 'delivered' | 'actioned' | 'dismissed' | 'cancelled'
  deliveredAt: string
  actionable: boolean
}
export type WeeklyIntent = { id: string; intent: 'open' | 'dismiss'; locale: LifecycleLocale }

export function isWeeklyHref(href: unknown, locale: LifecycleLocale, brandId?: string): href is string {
  if (typeof href !== 'string' || href.length > 2048 || !isAllowedLifecycleInAppHref(href, locale)
    || !/^\/[a-zA-Z0-9._~/?&=#-]+$/.test(href) || href.includes('..') || href.includes('//')) return false
  const [, , section, brand, destination] = new URL(href, 'https://aiso.invalid').pathname.split('/')
  return section === 'dashboard' && isUuid(brand) && (!brandId || brandId === brand)
    && (destination === 'actions' || destination === 'monitor' || destination === 'sources')
}

function record(value: unknown, keys: number): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys
}

function isWeeklyItem(value: Record<string, unknown>): value is WeeklyItem & Record<string, unknown> {
  if (!isUuid(value.id) || !isWeeklyDigestActionKind(value.actionKind)
    || typeof value.periodKey !== 'string' || !/^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/.test(value.periodKey)) return false
  try {
    return normalizeLifecycleCopyValue('brandName', value.brandName) === value.brandName
  } catch {
    return false
  }
}

export function parseWeeklyVisit(value: unknown, locale: LifecycleLocale): { focus: WeeklyFocus | null } | null {
  if (!record(value, 1)) return null
  const focus = value.focus
  if (focus === null) return { focus: null }
  if (!record(focus, 6) || !isWeeklyItem(focus) || !isUuid(focus.brandId)
    || !isWeeklyHref(focus.href, locale, focus.brandId)) return null
  return { focus: { ...focus, brandId: focus.brandId, href: focus.href } }
}

function isHistoryItem(item: unknown): item is WeeklyHistoryItem {
  return record(item, 7) && isWeeklyItem(item)
    && typeof item.deliveredAt === 'string' && Number.isFinite(Date.parse(item.deliveredAt))
    && (item.state === 'delivered' || item.state === 'actioned' || item.state === 'dismissed' || item.state === 'cancelled')
    && typeof item.actionable === 'boolean' && (!item.actionable || item.state === 'delivered')
}

export function parseWeeklyHistory(value: unknown): { history: WeeklyHistoryItem[] } | null {
  if (!record(value, 1) || !Array.isArray(value.history) || value.history.length > 8
    || !value.history.every(isHistoryItem)) return null
  return { history: value.history }
}

export function parseWeeklySettlement(
  value: unknown, locale: LifecycleLocale, intent: WeeklyIntent['intent'],
): { href: string | null } | null {
  if (!record(value, 1)) return null
  if (intent === 'dismiss') return value.href === null ? { href: null } : null
  return isWeeklyHref(value.href, locale) ? { href: value.href } : null
}
