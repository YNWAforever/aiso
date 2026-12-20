import {
  guidedOperatingLoopAccess,
  guidedScopeAllowed,
  parseRolloutList,
  type GuidedOperatingLoopScope,
} from './guided-rollout'

/**
 * Server-side feature flags. Every flag defaults off; a flag turns on only
 * when its FEATURE_<NAME> environment variable is exactly '1'. Never read
 * from client components ??flags gate server-rendered behavior only, per
 * ADR-011's dark-launch requirement.
 */
export type FeatureFlag = 'donor_ui_shell' | 'search_console' | 'pulse_attempts' | 'pulse_answer_recheck' | 'pulse_grounding' | 'outcome_integrations' | 'closed_loop_visibility' | 'enterprise_os' | 'conversation_studio' | 'conversation_studio_live' | 'conversation_studio_mcp' | 'studio_streaming' | 'sme_copilot_ui' | 'guided_operating_loop' | 'citation_outreach' | 'activation_continuity' | 'pulse_first_answer' | 'pulse_competitor_trust' | 'delivery_verification' | 'admin_activation_health' | 'admin_activation_cohorts'

export function isFeatureEnabled(flag: FeatureFlag): boolean {
  if (flag === 'pulse_answer_recheck' && !isFeatureEnabled('pulse_attempts')) return false
  if (flag === 'conversation_studio_live' && !isFeatureEnabled('conversation_studio')) return false
  // Streaming is an answer-transport change on top of LIVE answers: it can never
  // be served for a brand that cannot make LIVE answers in the first place.
  if (flag === 'studio_streaming' && !isFeatureEnabled('conversation_studio_live')) return false
  if (flag === 'admin_activation_cohorts' && !isFeatureEnabled('admin_activation_health')) return false
  return process.env[`FEATURE_${flag.toUpperCase()}`] === '1'
}

export type { GuidedOperatingLoopScope } from './guided-rollout'

function guidedAccess() {
  return guidedOperatingLoopAccess({
    flag: process.env.FEATURE_GUIDED_OPERATING_LOOP,
    accounts: process.env.GUIDED_ROLLOUT_ACCOUNT_IDS,
    clients: process.env.GUIDED_ROLLOUT_CLIENT_IDS,
  })
}

/**
 * Optional guided-rollout allow-lists (`GUIDED_ROLLOUT_ACCOUNT_IDS` /
 * `GUIDED_ROLLOUT_CLIENT_IDS`, comma-separated UUIDs). Unset means the feature
 * flag alone decides (preview/global behaviour). Once either variable is
 * configured, only listed accounts or listed brands see the guided shell;
 * unlisted brands keep the legacy shell and legacy URLs never redirect.
 * Invalid-only configuration fails closed.
 */
export function guidedRolloutAccounts(): string[] {
  return [...parseRolloutList(process.env.GUIDED_ROLLOUT_ACCOUNT_IDS).ids]
}

export function guidedRolloutClients(): string[] {
  return [...parseRolloutList(process.env.GUIDED_ROLLOUT_CLIENT_IDS).ids]
}

/** True when an allow-list variable carries at least one entry (valid or not). */
export function guidedRolloutConfigured(): boolean {
  return parseRolloutList(process.env.GUIDED_ROLLOUT_ACCOUNT_IDS).configured
    || parseRolloutList(process.env.GUIDED_ROLLOUT_CLIENT_IDS).configured
}

/** True when a valid allow-list entry is configured. */
export function hasGuidedRolloutAllowlist(): boolean {
  return guidedRolloutAccounts().length > 0 || guidedRolloutClients().length > 0
}

/**
 * Scoped guided-shell entitlement for one request or page.
 *
 * - flag off: false;
 * - no allow-list configured: the flag alone decides (preview/global);
 * - allow-list configured: an allow-listed account, or the brand's own listed
 *   client id enables a brand scope. Account-level scopes (no `clientId`) are
 *   guided when the account is listed or any owned brand is listed. A listed
 *   sibling brand never enables an unlisted brand.
 */
export function isGuidedOperatingLoopEnabled(scope: GuidedOperatingLoopScope = {}): boolean {
  return guidedScopeAllowed(guidedAccess(), scope)
}

/**
 * Flag on with no allow-list configured. The only mode anonymous public pages
 * (marketing, public report shares) can use, because they have no account scope.
 */
export function isGuidedOperatingLoopGloballyEnabled(): boolean {
  return guidedAccess().mode === 'global'
}

/**
 * True only when the flag is on AND at least one allow-list variable is
 * configured. Only then do canonical guided URLs fall back to legacy
 * equivalents for unlisted scopes; flag-off (and flag-only global) output is
 * unchanged from before the allow-lists existed.
 */
export function isGuidedRolloutRestricted(): boolean {
  return guidedAccess().mode === 'restricted'
}

/**
 * Optional per-brand allowlist for the Conversation Studio preview
 * (`STUDIO_ROLLOUT_CLIENT_IDS`, comma separated client UUIDs). Empty means the
 * feature flag alone decides, which is the previous behaviour. When set, only
 * the listed brands get Studio as their default home and may call the Studio
 * pages/APIs; every other brand keeps WorkspaceHome exactly as before. The
 * allowlist exists because the Phase A design required a pilot brand rather than
 * a global default-home switch.
 */
export function conversationStudioRolloutClients(): string[] {
  return [...parseRolloutList(process.env.STUDIO_ROLLOUT_CLIENT_IDS, 50).ids]
}

/** Feature flag AND, when an allowlist is configured, this brand being on it. */
export function isConversationStudioEnabled(clientId: string | null | undefined): boolean {
  if (!isFeatureEnabled('conversation_studio')) return false
  const rollout = conversationStudioRolloutClients()
  if (rollout.length === 0) return true
  return typeof clientId === 'string' && rollout.includes(clientId.toLowerCase())
}

/**
 * Phase M2's internal-only MCP surface: its own flag *and* the same Studio
 * rollout, so it can never be served for a brand the Studio itself is not on.
 */
export function isStudioMcpEnabled(clientId: string | null | undefined): boolean {
  return isFeatureEnabled('conversation_studio_mcp') && isConversationStudioEnabled(clientId)
}

/**
 * Whether the sidebar should advertise Studio to everyone. While an allowlist is
 * active it does not: the pilot brand reaches Studio through its own default-home
 * redirect, and other brands must not be shown a door that redirects back.
 */
export function conversationStudioNavEnabled(): boolean {
  return isFeatureEnabled('conversation_studio') && conversationStudioRolloutClients().length === 0
}

/**
 * The approved SME copilot IA (2026-11-12): five sidebar destinations, a brand
 * Today home and the account menu. Server-only like every flag; pages pass the
 * result down, client components never read FEATURE_* env vars themselves.
 */
export function isSmeCopilotUiEnabled(scope: GuidedOperatingLoopScope = {}): boolean {
  return isGuidedOperatingLoopEnabled(scope) || isFeatureEnabled('sme_copilot_ui')
}
