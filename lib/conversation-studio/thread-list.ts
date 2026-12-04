/**
 * Studio redesign R1: browser-safe helpers for the full thread list
 * (search, date groups, relative time). Pure, so the grouping rules are
 * testable without a DOM.
 */

import { studioSkill, type StudioSkillId } from './skills'

export const THREAD_SEARCH_LIMIT = 200
const PROMPT_EXCERPT_LIMIT = 160

/** Keep the literal match in view even when it occurs at the end of a long question. */
export function matchedPromptExcerpt(prompt: string, query: string): string {
  const original = prompt.trim()
  const characters = Array.from(original)
  if (characters.length <= PROMPT_EXCERPT_LIMIT) return original
  const needle = normalizeThreadSearch(query)
  const index = normalizeThreadSearch(original).indexOf(needle)
  // Map the normalized search offset back to the saved spelling. Compatibility
  // characters can expand and combining sequences can contract during search.
  let normalizedOffset = 0
  let at = 0
  for (const { segment } of new Intl.Segmenter().segment(original)) {
    normalizedOffset += segment.normalize('NFKC').toLowerCase().length
    if (normalizedOffset > index) break
    at += Array.from(segment).length
  }
  const width = PROMPT_EXCERPT_LIMIT - 2
  const before = Math.min(32, Math.max(0, width - Array.from(needle).length))
  const start = Math.max(0, Math.min(at - before, characters.length - width))
  return (start ? '…' : '') + characters.slice(start, start + width).join('') + (start + width < characters.length ? '…' : '')
}

export type ThreadGroupKey = 'pinned' | 'today' | 'week' | 'older' | 'unsaved'
export const THREAD_GROUP_ORDER: readonly ThreadGroupKey[] = ['unsaved', 'pinned', 'today', 'week', 'older']

type Listable = { title: string; goal: string; updatedAt?: string; mine?: boolean; pinned?: boolean }

const DAY = 24 * 60 * 60 * 1000

/** Midnight of `now` in the viewer's own clock, so "today" means their today. */
function startOfDay(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
}

export function threadGroup(updatedAt: string | undefined, now: Date): ThreadGroupKey {
  // A thread with no saved timestamp has not reached the server yet.
  const at = updatedAt ? Date.parse(updatedAt) : Number.NaN
  if (!Number.isFinite(at)) return 'unsaved'
  const today = startOfDay(now)
  if (at >= today) return 'today'
  if (at >= today - 6 * DAY) return 'week'
  return 'older'
}

/** Groups in display order, each keeping the incoming (most recent first) order; empty groups are dropped. */
export function groupThreads<T extends Listable>(threads: readonly T[], now: Date): { key: ThreadGroupKey; threads: T[] }[] {
  const groups = new Map<ThreadGroupKey, T[]>()
  for (const thread of threads) {
    const key = thread.pinned && thread.mine ? 'pinned' : threadGroup(thread.updatedAt, now)
    groups.set(key, [...(groups.get(key) ?? []), thread])
  }
  return THREAD_GROUP_ORDER.filter(key => groups.has(key)).map(key => ({ key, threads: groups.get(key)! }))
}

export function normalizeThreadSearch(query: string): string {
  return query.normalize('NFKC').trim().toLowerCase()
}

export function threadSkillLabelKey(id?: StudioSkillId | null) {
  if (!id) return null
  const task = studioSkill(id)?.task
  if (task) return `templates.${task}.label` as const
  if (id === 'scan_brand') return 'skills.scan_brand.label'
  if (id === 'what_ai_says' || id === 'explain_drop') return `threadSearch.${id}` as const
  return null
}

/** Case- and width-insensitive match on title, goal and the skill's label. */
export function matchesThread(thread: Listable, query: string, skillLabel?: string | null): boolean {
  const needle = normalizeThreadSearch(query)
  if (!needle) return true
  return [thread.title, thread.goal, skillLabel ?? ''].some(field => normalizeThreadSearch(field).includes(needle))
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [['day', DAY], ['hour', 60 * 60 * 1000], ['minute', 60 * 1000]]

/** "5 hours ago" / "5 小時前"; under a minute reads as "now" / "現在". Null when the time is unknown. */
export function relativeTime(updatedAt: string | undefined, now: Date, locale: string): string | null {
  const at = updatedAt ? Date.parse(updatedAt) : Number.NaN
  if (!Number.isFinite(at)) return null
  const elapsed = Math.max(0, now.getTime() - at)
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  for (const [unit, size] of UNITS) {
    if (elapsed >= size) return format.format(-Math.floor(elapsed / size), unit)
  }
  return format.format(0, 'second')
}
