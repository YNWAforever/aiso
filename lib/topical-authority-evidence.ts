export type TopicalEvidenceState = 'inferred' | 'observed' | 'unavailable' | 'legacy'

/** Read-only projection: placeholder scores and model estimates are not measured facts. */
export function topicalAuthorityState(value: unknown): TopicalEvidenceState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'legacy'
  const check = value as { message?: unknown; diagnostic?: { collection?: unknown; reason?: unknown } }
  if (['topical_authority_no_sitemap', 'topical_authority_unstructured', 'topical_authority_unavailable'].includes(String(check.message))) return 'unavailable'
  if (!check.diagnostic) return 'legacy'
  if (!['topical_authority_pass', 'topical_authority_warn', 'topical_authority_fail'].includes(String(check.message))) return 'unavailable'
  const { collection, reason } = check.diagnostic
  if ((collection !== 'complete' && collection !== 'partial')
    || ['provider-fallback', 'no-input', 'fetch-failed', 'parse-failed'].includes(String(reason))) return 'unavailable'
  if (reason === 'inferred-only' || collection === 'partial') return 'inferred'
  return 'observed'
}
