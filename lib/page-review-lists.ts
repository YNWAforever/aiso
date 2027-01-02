import { MAX_SITE_SAMPLE_INPUTS_PER_SOURCE } from '@/lib/site-audit-sample'

export const MAX_LIST_CHARS = 50_000

export function boundList(value: string) {
  if (value.length <= MAX_LIST_CHARS) return { text: value, clipped: false }
  const prefix = value.slice(0, MAX_LIST_CHARS)
  const end = Math.max(prefix.lastIndexOf('\n'), prefix.lastIndexOf('\r'))
  return { text: prefix.slice(0, end + 1), clipped: true }
}

export function updateBoundList(previous: { text: string; clipped: boolean }, value: string, replacedAll = false) {
  const next = boundList(value)
  if (next.clipped || !previous.clipped || next.text.length === 0 || previous.text.length === 0 || replacedAll) return next
  return { text: next.text, clipped: true }
}

export function splitList(text: string): string[] | undefined {
  const entries: string[] = []
  for (const entry of text.split(/\r\n?|\n/)) {
    if (!entry.trim()) continue
    entries.push(entry)
    if (entries.length > MAX_SITE_SAMPLE_INPUTS_PER_SOURCE) break
  }
  return entries.length ? entries : undefined
}
