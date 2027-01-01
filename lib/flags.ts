export type FeatureFlag = 'search_console' | 'pulse_attempts' | 'pulse_answer_recheck' | 'pulse_grounding' | 'outcome_integrations' | 'closed_loop_visibility' | 'enterprise_os' | 'weekly_review' | 'conversation_studio' | 'conversation_studio_live' | 'conversation_studio_mcp' | 'studio_streaming' | 'citation_outreach' | 'activation_continuity' | 'pulse_first_answer' | 'pulse_competitor_trust' | 'delivery_verification' | 'admin_activation_health' | 'admin_activation_cohorts'

export function isFeatureEnabled(flag: FeatureFlag): boolean {
  if (flag === 'pulse_answer_recheck' && !isFeatureEnabled('pulse_attempts')) return false
  if (flag === 'conversation_studio_live' && !isFeatureEnabled('conversation_studio')) return false
  // Streaming is an answer-transport change on top of LIVE answers: it can never
  // be served for a brand that cannot make LIVE answers in the first place.
  if (flag === 'studio_streaming' && !isFeatureEnabled('conversation_studio_live')) return false
  if (flag === 'admin_activation_cohorts' && !isFeatureEnabled('admin_activation_health')) return false
  return process.env[`FEATURE_${flag.toUpperCase()}`] === '1'
}

const STUDIO_CLIENT_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/

export function conversationStudioRolloutClients(): string[] {
  const clients = (process.env.STUDIO_ROLLOUT_CLIENT_IDS ?? '').split(',')
    .map(value => value.trim().toLowerCase())
    .filter(value => STUDIO_CLIENT_ID.test(value))
  return [...new Set(clients)].slice(0, 50)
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
