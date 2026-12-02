/**
 * `clients.domain` is free text — it may be a bare host or a whole URL — so
 * it is normalised to one spelling before anything compares two of them.
 *
 * Address literals and dotless hostnames are refused: neither is a domain
 * anybody can own in the sense this proves, and accepting them would make
 * infrastructure a verifiable target.
 */
export function normalizeVerificationDomain(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || /\s/.test(trimmed)) return null

  let host: string
  try {
    const url = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    host = url.hostname
  } catch {
    return null
  }

  // URL keeps an ipv6 literal in brackets; ipv4 is four dotted numbers.
  if (host.startsWith('[')) return null
  const normalized = host.replace(/\.$/, '').toLowerCase()
  if (!normalized.includes('.')) return null
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(normalized)) return null
  return normalized
}
