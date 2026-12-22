import {
  parsePilotConfig,
  pilotConfigVariablesPresent,
  PILOT_MODEL,
  PILOT_TOTAL_BUDGET_USD,
  type PilotEnv,
// @ts-expect-error -- the plain-node CLI imports this module; bundler resolution forbids the extension
} from './contract.ts'

export type PulseGateBlockCode =
  | 'PULSE_COLLECTION_PAUSED'
  | 'PULSE_PILOT_CONFIG_INVALID'
  | 'PULSE_PILOT_LEDGER_REQUIRED'
  | 'PULSE_PILOT_NOT_STARTED'
  | 'PULSE_PILOT_ENDED'

export type PulsePilotGate = {
  state: 'pilot'
  clientIds: readonly [string, string]
  startAt: string
  endAt: string
  startMs: number
  endMs: number
}

export type PulseExecutionGate =
  | { state: 'unrestricted' }
  | PulsePilotGate
  | { state: 'blocked'; code: PulseGateBlockCode }

/**
 * The single source of truth for whether Pulse collection and classification
 * may run. `PULSE_COLLECTION_PAUSED=1` wins over everything. Any partial or
 * malformed pilot configuration fails closed instead of reverting to normal
 * all-customer collection. With no pilot configuration and pause unset, the
 * existing behavior is unchanged.
 */
export function pulseExecutionGate(
  env: PilotEnv = process.env,
  now?: number,
): PulseExecutionGate {
  if (env.PULSE_COLLECTION_PAUSED === '1') return { state: 'blocked', code: 'PULSE_COLLECTION_PAUSED' }
  const enabled = env.PULSE_PILOT_ENABLED ?? ''
  const configPresent = pilotConfigVariablesPresent(env)
  if (enabled !== '1') {
    if (!configPresent && (enabled === '' || enabled === '0')) return { state: 'unrestricted' }
    return { state: 'blocked', code: 'PULSE_PILOT_CONFIG_INVALID' }
  }
  const parsed = parsePilotConfig(env)
  if (!parsed.ok) return { state: 'blocked', code: 'PULSE_PILOT_CONFIG_INVALID' }
  if (env.FEATURE_PULSE_ATTEMPTS !== '1') return { state: 'blocked', code: 'PULSE_PILOT_LEDGER_REQUIRED' }
  const at = now ?? Date.now()
  if (!Number.isFinite(at)) return { state: 'blocked', code: 'PULSE_PILOT_CONFIG_INVALID' }
  const config = parsed.config
  if (at < config.startMs) return { state: 'blocked', code: 'PULSE_PILOT_NOT_STARTED' }
  if (at >= config.endMs) return { state: 'blocked', code: 'PULSE_PILOT_ENDED' }
  return {
    state: 'pilot',
    clientIds: config.clientIds,
    startAt: config.startAt,
    endAt: new Date(config.endMs).toISOString(),
    startMs: config.startMs,
    endMs: config.endMs,
  }
}

export function pilotAllowsClient(gate: PulseExecutionGate, clientId: string): boolean {
  return gate.state === 'pilot' && gate.clientIds.includes(clientId.toLowerCase())
}

export function pulseGateCode(gate: PulseExecutionGate): string | null {
  return gate.state === 'blocked' ? gate.code : null
}

export type PulseProviderDecision =
  | { action: 'allow'; apiKey?: string }
  | { action: 'deny'; code: string }

const PULSE_PROVIDER_LABELS: ReadonlySet<string> = new Set(['pulse.platform', 'pulse.answer_analysis'])

/**
 * Last-line guard before an OpenRouter request. Only Pulse collection and
 * classification labels are constrained; Studio, scans and every other model
 * surface keep their existing behavior. During an active pilot these labels
 * may use only Gemini Flash with web search disabled and the dedicated key.
 */
export function pulseProviderDecision(
  label: string,
  model: string,
  webSearch: boolean,
  env: PilotEnv = process.env,
  now?: number,
): PulseProviderDecision {
  if (!PULSE_PROVIDER_LABELS.has(label)) return { action: 'allow' }
  const gate = pulseExecutionGate(env, now)
  if (gate.state === 'blocked') return { action: 'deny', code: gate.code }
  if (gate.state === 'unrestricted') return { action: 'allow' }
  if (model !== PILOT_MODEL) return { action: 'deny', code: 'PULSE_PILOT_MODEL_DENIED' }
  if (webSearch) return { action: 'deny', code: 'PULSE_PILOT_GROUNDING_DENIED' }
  const apiKey = env.PULSE_PILOT_OPENROUTER_API_KEY ?? ''
  if (!apiKey) return { action: 'deny', code: 'PULSE_PILOT_CONFIG_INVALID' }
  return { action: 'allow', apiKey }
}

/** The classifier model for this invocation: Gemini Flash during a pilot. */
export function pulseAnalysisModel(
  requestedModel: string,
  env: PilotEnv = process.env,
  now?: number,
): string {
  const gate = pulseExecutionGate(env, now)
  return gate.state === 'pilot' ? PILOT_MODEL : requestedModel
}

export { PILOT_TOTAL_BUDGET_USD }
