/**
 * Pure guided-rollout allow-list parsing and scope resolution.
 *
 * Kept free of server-only imports so route adapters, server pages and unit
 * tests share one definition — including tests that stub `@/lib/flags` for a
 * single page and therefore cannot rely on new flag exports.
 *
 * Semantics (Phase 4.0):
 * - flag off: nobody is guided;
 * - flag on and neither allow-list configured: the flag alone decides;
 * - an allow-list variable is configured (non-blank entries): only listed
 *   accounts or listed brands are guided, and invalid-only configuration fails
 *   closed instead of silently widening to everyone;
 * - a brand scope is never enabled by a *different* owned brand being listed.
 */

const ROLLOUT_UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const ROLLOUT_LIST_LIMIT = 100

export interface ParsedRolloutList {
  /** At least one non-blank entry was configured, even if every entry was invalid. */
  configured: boolean
  /** Valid UUIDs, trimmed, lowercased, deduplicated and capped. */
  ids: readonly string[]
}

export function parseRolloutList(raw: string | undefined, limit = ROLLOUT_LIST_LIMIT): ParsedRolloutList {
  if (typeof raw !== 'string') return { configured: false, ids: [] }
  const entries = raw.split(',').map(value => value.trim()).filter(Boolean)
  if (entries.length === 0) return { configured: false, ids: [] }
  const ids = [...new Set(
    entries.map(value => value.toLowerCase()).filter(value => ROLLOUT_UUID.test(value)),
  )].slice(0, limit)
  return { configured: true, ids }
}

export function normalizeRolloutId(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  return ROLLOUT_UUID.test(normalized) ? normalized : null
}

export interface GuidedOperatingLoopScope {
  clientId?: string | null
  accountId?: string | null
  /** Owned brand ids; consulted only for account-level scopes (no clientId). */
  ownedClientIds?: readonly (string | null | undefined)[] | null
}

export interface GuidedRolloutEnv {
  flag: string | undefined
  accounts: string | undefined
  clients: string | undefined
}

export type GuidedOperatingLoopAccess =
  | { mode: 'off' }
  | { mode: 'global' }
  | { mode: 'restricted'; accounts: readonly string[]; clients: readonly string[] }

export function guidedOperatingLoopAccess(env: GuidedRolloutEnv): GuidedOperatingLoopAccess {
  if (env.flag !== '1') return { mode: 'off' }
  const accounts = parseRolloutList(env.accounts)
  const clients = parseRolloutList(env.clients)
  if (!accounts.configured && !clients.configured) return { mode: 'global' }
  return { mode: 'restricted', accounts: accounts.ids, clients: clients.ids }
}

export function guidedScopeAllowed(access: GuidedOperatingLoopAccess, scope: GuidedOperatingLoopScope = {}): boolean {
  if (access.mode === 'off') return false
  if (access.mode === 'global') return true
  // A configured allow-list fails closed: invalid or unknown entries never match.
  const accountId = normalizeRolloutId(scope.accountId)
  if (accountId && access.accounts.includes(accountId)) return true
  const brandScoped = scope.clientId !== undefined && scope.clientId !== null
  if (brandScoped) {
    const clientId = normalizeRolloutId(scope.clientId)
    return clientId !== null && access.clients.includes(clientId)
  }
  // Account-level scope: account listed above, or at least one owned brand listed.
  if (access.clients.length === 0) return false
  return (scope.ownedClientIds ?? []).some(id => {
    const owned = normalizeRolloutId(id)
    return owned !== null && access.clients.includes(owned)
  })
}
