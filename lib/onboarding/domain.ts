import { normalizeCitationUrl } from '@/lib/citations/normalize'
import { normalizeVerificationDomain } from '@/lib/domain-verification/domain'
import { normalizeScanUrl } from '@/lib/scan-input'

/** Manual website entry and the completion API must agree on the saved host. */
export function onboardingDomain(value: string): string | null {
  if (!value.trim()) return null
  const host = normalizeVerificationDomain(normalizeScanUrl(value))
  const url = host && normalizeCitationUrl(`https://${host}`)
  if (!url || new URL(url).hostname.length > 253) throw new Error('Invalid domain')
  return new URL(url).hostname
}
