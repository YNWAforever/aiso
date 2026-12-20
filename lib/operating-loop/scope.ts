import { normalizeRolloutId, type GuidedOperatingLoopAccess } from '@/lib/guided-rollout'

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

/**
 * Brand id from a dashboard pathname (`/en/dashboard/{uuid}/...`).
 * Pathname only: query strings never participate in scope resolution.
 */
export function dashboardBrandIdFromPath(pathname: string): string | undefined {
  if (typeof pathname !== 'string') return undefined
  const clean = pathname.split(/[?#]/, 1)[0] ?? ''
  const parts = clean.split('/').filter(Boolean)
  if (parts[1] !== 'dashboard') return undefined
  const brand = parts[2]
  return brand && UUID.test(brand) ? brand.toLowerCase() : undefined
}

/**
 * Serializable scope passed from the dashboard layout to the client shell so
 * mixed-brand accounts resolve the same mode on soft navigation as on a fresh
 * request. `unrestricted` keeps the plain flag behaviour (no allow-list set).
 */
export interface GuidedShellScope {
  unrestricted: boolean
  accountListed: boolean
  guidedBrandIds: readonly string[]
  smeCopilotLegacy: boolean
}

export function buildGuidedShellScope(input: {
  access: GuidedOperatingLoopAccess
  accountId: string | null | undefined
  ownedClientIds: readonly (string | null | undefined)[] | null | undefined
  smeCopilotLegacy: boolean
}): GuidedShellScope {
  const { access } = input
  if (access.mode !== 'restricted') {
    return { unrestricted: true, accountListed: false, guidedBrandIds: [], smeCopilotLegacy: input.smeCopilotLegacy }
  }
  const account = normalizeRolloutId(input.accountId)
  const accountListed = account !== null && access.accounts.includes(account)
  const guidedBrandIds: string[] = []
  for (const raw of input.ownedClientIds ?? []) {
    const id = normalizeRolloutId(raw)
    if (!id) continue
    if (accountListed || access.clients.includes(id)) guidedBrandIds.push(id)
  }
  return { unrestricted: false, accountListed, guidedBrandIds, smeCopilotLegacy: input.smeCopilotLegacy }
}

/**
 * Client-shell resolution for the current pathname. With an unrestricted scope
 * (or none) the server-resolved props are returned unchanged. Under a
 * configured allow-list a brand path depends only on that brand (or the
 * account), while account-level paths are guided when the account is listed or
 * at least one owned brand is listed.
 */
export function resolveGuidedShellMode(
  scope: GuidedShellScope | null | undefined,
  pathname: string,
  fallback: { guided: boolean; smeCopilot: boolean },
): { guided: boolean; smeCopilot: boolean } {
  if (!scope || scope.unrestricted) return fallback
  const brandId = dashboardBrandIdFromPath(pathname)
  const guided = brandId
    ? scope.accountListed || scope.guidedBrandIds.includes(brandId)
    : scope.accountListed || scope.guidedBrandIds.length > 0
  return { guided, smeCopilot: scope.smeCopilotLegacy || guided }
}
