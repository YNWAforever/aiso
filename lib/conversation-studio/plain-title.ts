import { getCheckActionCopy } from '@/lib/checkExplanations'

const CHECK_KEY = /\bc\d{1,2}_[a-z0-9_]+\b/g

/**
 * Saved work titles can carry a raw scan check key ("Review website check: c10_headings").
 * Show the check's plain name instead; a title naming only one check becomes that name.
 */
export function plainWorkTitle(title: string, locale: string): string {
  const keys = title.match(CHECK_KEY)
  if (!keys) return title
  const only = title.match(/^[^:：]*[:：]\s*(c\d{1,2}_[a-z0-9_]+)\s*$/)
  if (only) {
    const copy = getCheckActionCopy(only[1], locale)
    if (copy) return copy.title
  }
  return title.replace(CHECK_KEY, key => getCheckActionCopy(key, locale)?.title ?? key)
}
