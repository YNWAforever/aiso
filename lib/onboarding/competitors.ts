import { MAX_COMPETITORS, MAX_NAME_LENGTH } from '@/lib/competitors/limits'
import { registrableDomain } from '@/lib/citations/normalize'
import { normalizeVerificationDomain } from '@/lib/domain-verification/domain'
import { normalizeScanUrl } from '@/lib/scan-input'

/**
 * Why an attempt to add competitor names stopped short of adding all of them.
 * - `brand`: one of the names is the brand itself.
 * - `too_long`: one of the names exceeds MAX_NAME_LENGTH.
 * - `limit`: the list is already at MAX_COMPETITORS.
 */
export type CompetitorInputProblem = 'brand' | 'too_long' | 'limit'

/** "a, b，c" or one per line, as people actually paste a list. */
export function splitCompetitorInput(text: string): string[] {
  return text.split(/[,，\n]/).map(part => part.trim()).filter(Boolean)
}

/** Display form: NFC-normalised and trimmed; width and case are preserved. */
export function competitorName(value: string): string {
  return value.normalize('NFC').trim()
}

/**
 * Identity of a competitor for duplicate and own-brand comparison. NFKC folds
 * full-width and compatibility forms ("ＡＣＭＥ" → "acme"), then lower-case
 * matches the classifier's own de-duplication.
 */
export function competitorKey(value: string): string {
  return value.normalize('NFKC').toLowerCase().trim()
}

/**
 * Adds the names in `raw` to `existing`: splits pasted lists, trims, NFC
 * normalises, ignores case/width-insensitive duplicates and stops at the shared
 * cap. A name that is the brand itself, or longer than the shared limit, adds
 * nothing and reports the problem so the caller can tell the member.
 */
export function addCompetitorNames(
  existing: readonly string[],
  raw: string,
  brandName: string,
  brandAliases: readonly string[] = [],
): { competitors: string[]; problem: CompetitorInputProblem | null } {
  const brandNames = new Set([brandName, ...brandAliases].map(competitorKey).filter(Boolean))
  const incoming = splitCompetitorInput(raw).map(competitorName)
  for (const name of [...existing, ...incoming]) {
    if (name.length > MAX_NAME_LENGTH) return { competitors: [...existing], problem: 'too_long' }
    if (brandNames.has(competitorKey(name))) return { competitors: [...existing], problem: 'brand' }
  }
  const competitors = [...existing]
  const seen = new Set(competitors.map(competitorKey))
  let problem: CompetitorInputProblem | null = null
  for (const name of incoming) {
    const key = competitorKey(name)
    if (seen.has(key)) continue
    if (competitors.length >= MAX_COMPETITORS) { problem = 'limit'; continue }
    seen.add(key)
    competitors.push(name)
  }
  return { competitors, problem }
}

export type CompetitorEntryProblem = CompetitorInputProblem | 'websiteName' | 'websiteInvalid'

/** The input can be a pasted page URL. Only the competitor's host is saved. */
export function competitorWebsite(raw: string): string | null {
  if (!raw.trim() || raw.length > 2048) return null
  try {
    let host = normalizeVerificationDomain(normalizeScanUrl(raw))
    if (!host || host.length > 253) return null
    const site = registrableDomain(host)
    if (site.startsWith('invalid:')) return null
    while (host.startsWith('www.') && host !== site) host = host.slice(4)
    return host
  } catch { return null }
}

/** The Add button and submitting an unfinished entry use the same rules. */
export function prepareCompetitorEntry(existing: string[], names: string, website: string, brand: string, brandAliases: readonly string[] = []):
  | { problem: CompetitorEntryProblem; partial?: { competitors: string[]; remaining: string[] } }
  | { problem: null; competitors: string[]; website: { name: string; domain: string } | null } {
  const incoming = splitCompetitorInput(names)
  if (website.trim() && incoming.length !== 1) return { problem: 'websiteName' }
  const result = addCompetitorNames(existing, names, brand, brandAliases)
  if (result.problem === 'limit' && result.competitors.length > existing.length) {
    const accepted = new Set(result.competitors.map(competitorKey))
    return { problem: 'limit', partial: { competitors: result.competitors, remaining: incoming.filter(name => !accepted.has(competitorKey(name))) } }
  }
  if (result.problem) return { problem: result.problem }
  if (!website.trim()) return { problem: null, competitors: result.competitors, website: null }
  const name = result.competitors.find(listed => competitorKey(listed) === competitorKey(incoming[0]))
  const domain = competitorWebsite(website)
  return domain && name ? { problem: null, competitors: result.competitors, website: { name, domain } } : { problem: 'websiteInvalid' }
}

/**
 * Applies the member's confirmed AI proposals to the list they already have.
 * Same rules as a manual add — brand excluded, de-duplicated case/width
 * insensitively, the shared cap respected — plus two extras: a proposal that is
 * already listed attaches its domain instead of being dropped, and only a
 * domain that survives as a usable host is returned, so the caller can live-check
 * exactly what will be saved.
 */
export function mergeSuggestedCompetitors(
  existing: readonly string[],
  suggestions: readonly { name: string; domain?: string | null }[],
  brandName: string,
  brandAliases: readonly string[] = [],
): { competitors: string[]; domains: Record<string, string> } {
  const ownNames = new Set([brandName, ...brandAliases].map(competitorKey))
  const competitors = [...existing]
  const known = new Map(competitors.map(name => [competitorKey(name), name]))
  const domains: Record<string, string> = Object.create(null)
  for (const suggestion of suggestions) {
    const name = competitorName(suggestion.name)
    const key = competitorKey(name)
    if (!name || name.length > MAX_NAME_LENGTH || ownNames.has(key)) continue
    const listed = known.get(key) ?? (competitors.length < MAX_COMPETITORS ? name : null)
    if (!listed) continue
    if (!known.has(key)) { known.set(key, name); competitors.push(name) }
    const domain = suggestion.domain && competitorWebsite(suggestion.domain)
    if (domain) domains[listed] = domain
  }
  return { competitors, domains }
}
