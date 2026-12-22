import { MAX_ALIASES, MAX_DOMAINS } from './limits'

export type CompetitorMergeView = { name: string; aliases: string[]; domains: string[] }

const key = (value: string) => value.normalize('NFKC').trim().toLowerCase()

/**
 * Client-side preview of the reviewed merge. The server recomputes the same
 * union from the saved rows and enforces the caps authoritatively.
 */
export function previewCompetitorMerge(target: CompetitorMergeView, source: CompetitorMergeView) {
  const ownKey = key(target.name)
  const aliases = [...target.aliases]
  const seenAliases = new Set([ownKey, ...target.aliases.map(key)])
  for (const value of [source.name, ...source.aliases]) {
    const normalized = key(value)
    if (!normalized || seenAliases.has(normalized)) continue
    seenAliases.add(normalized)
    aliases.push(value.trim())
  }
  const domains = [...target.domains]
  const seenDomains = new Set(target.domains.map(value => value.trim().toLowerCase()))
  for (const value of source.domains) {
    const normalized = value.trim().toLowerCase()
    if (!normalized || seenDomains.has(normalized)) continue
    seenDomains.add(normalized)
    domains.push(value.trim())
  }
  return {
    aliases,
    domains,
    addedAliases: aliases.slice(target.aliases.length),
    addedDomains: domains.slice(target.domains.length),
    overAliasLimit: aliases.length > MAX_ALIASES,
    overDomainLimit: domains.length > MAX_DOMAINS,
  }
}
