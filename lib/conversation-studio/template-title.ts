/**
 * A template prompt with its `[placeholder]` filled in is still the template,
 * not the member's own question: the discussion should be named after the task
 * and what was filled in ("Improve an existing page · example.com"), not after
 * the whole 170-character prompt.
 *
 * Returns the filled-in value, shortened to a host name when it is a URL, or
 * null when the prompt was changed anywhere outside the placeholders.
 */
export function filledTemplateValue(template: string, prompt: string): string | null {
  const parts = template.trim().split(/\[[^\]\n]{1,80}\]/)
  if (parts.length < 2) return null
  const pattern = new RegExp(`^${parts.map(escapeRegExp).join('([\\s\\S]+?)')}$`)
  const match = prompt.trim().match(pattern)
  if (!match) return null
  const values = match.slice(1).map(value => value.trim()).filter(Boolean)
  if (!values.length || values.some(value => /^\[[^\]]*\]$/.test(value))) return null
  return values.map(shortValue).join(' · ')
}

function shortValue(value: string): string {
  const url = value.match(/https?:\/\/[^\s<>"']+/i)?.[0] ?? (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(value) ? `https://${value}` : null)
  if (url) {
    try {
      const parsed = new URL(url)
      const host = parsed.hostname.replace(/^www\./, '')
      const path = parsed.pathname.replace(/\/+$/, '')
      return path ? `${host}${path.length > 40 ? `${path.slice(0, 40)}…` : path}` : host
    } catch { /* not a URL after all */ }
  }
  const characters = Array.from(value)
  return characters.length > 60 ? `${characters.slice(0, 60).join('')}…` : value
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
