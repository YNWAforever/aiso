/**
 * Phase 8 bounded monitoring pilot contract.
 *
 * The approved terms are constants in code, not deployer-tunable settings:
 * two internal brands, eight monitoring questions each, Gemini Flash only,
 * and at most $25 over a fixed 28-day window. Only the cohort, window start
 * and dedicated provider key come from the environment. The parser is strict
 * and fails closed: a partial or malformed configuration never falls back to
 * an unrestricted or all-customer collection run.
 */

export const PILOT_CLIENT_COUNT = 2
export const PILOT_QUESTIONS_PER_BRAND = 8
export const PILOT_DURATION_DAYS = 28
export const PILOT_DURATION_MS = PILOT_DURATION_DAYS * 24 * 60 * 60 * 1000
export const PILOT_PLATFORM = 'gemini-flash'
export const PILOT_MODEL = 'google/gemini-3.8-flash'
export const PILOT_TOTAL_BUDGET_USD = 25
export const PILOT_TOTAL_BUDGET_MICROS = 25_000_000
/**
 * Conservative per-call ceilings. They are not estimates of expected cost:
 * they are the amount held before dispatch until a positive provider-reported
 * cost replaces it, and remain held when the outcome or its cost is unknown.
 * Even if every one of the 64 planned collection units and 64 classification
 * units reports no cost, 64 × $0.30 + 64 × $0.05 = $22.40 leaves $2.60 of the
 * $25 for retries.
 */
export const PILOT_COLLECTION_CEILING_USD = 0.3
export const PILOT_CLASSIFICATION_CEILING_USD = 0.05
export const PILOT_COLLECTION_CEILING_MICROS = 300_000
export const PILOT_CLASSIFICATION_CEILING_MICROS = 50_000
/** Upper bound on a pinned question snapshot admitted to the pilot. */
export const PILOT_QUESTION_MAX_CHARS = 4000

export const PILOT_ENV_KEYS = [
  'PULSE_PILOT_ENABLED',
  'PULSE_PILOT_CLIENT_IDS',
  'PULSE_PILOT_START_AT',
  'PULSE_PILOT_OPENROUTER_API_KEY',
] as const

const PILOT_CONFIG_KEYS = [
  'PULSE_PILOT_CLIENT_IDS',
  'PULSE_PILOT_START_AT',
  'PULSE_PILOT_OPENROUTER_API_KEY',
] as const

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const START_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/

export type PilotEnv = Record<string, string | undefined>

export type PilotWindow = {
  clientIds: readonly [string, string]
  startAt: string
  startMs: number
  endMs: number
}

export type PilotConfig = PilotWindow & {
  apiKey: string
}

export type PilotWindowParse =
  | { ok: true; window: PilotWindow }
  | { ok: false; reasons: readonly string[] }

export type PilotConfigParse =
  | { ok: true; config: PilotConfig }
  | { ok: false; reasons: readonly string[] }

function filled(value: string | undefined): string {
  return (value ?? '').trim()
}

/** True when any pilot-related variable carries a non-empty value. */
export function pilotVariablesPresent(env: PilotEnv = process.env): boolean {
  return PILOT_ENV_KEYS.some(key => filled(env[key]) !== '')
}

/** True when any pilot variable other than the master switch is non-empty. */
export function pilotConfigVariablesPresent(env: PilotEnv = process.env): boolean {
  return PILOT_CONFIG_KEYS.some(key => filled(env[key]) !== '')
}

/**
 * The non-secret definition of the approved pilot window (two brands and a
 * 28-day start instant). It deliberately does not require the provider key or
 * the enable/pause flags, so read-only operator tooling can evaluate the
 * evidence window without receiving any provider secret or activating anything.
 */
export function parsePilotWindow(env: PilotEnv = process.env): PilotWindowParse {
  const reasons: string[] = []

  const idTokens = filled(env.PULSE_PILOT_CLIENT_IDS)
  const parts = idTokens ? idTokens.split(',').map(part => part.trim().toLowerCase()) : []
  if (parts.length !== PILOT_CLIENT_COUNT) reasons.push('client_ids_count')
  else if (parts.some(part => !UUID_RE.test(part))) reasons.push('client_ids_format')
  else if (new Set(parts).size !== PILOT_CLIENT_COUNT) reasons.push('client_ids_duplicate')

  const startRaw = filled(env.PULSE_PILOT_START_AT)
  let startMs = Number.NaN
  let startAt = ''
  const match = START_RE.exec(startRaw)
  if (!match) reasons.push('start_at_format')
  else {
    const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number)
    const millis = match[7] ? Number(match[7].padEnd(3, '0')) : 0
    const utc = Date.UTC(year, month - 1, day, hour, minute, second, millis)
    const date = new Date(utc)
    if (
      !Number.isFinite(utc)
      || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day
      || date.getUTCHours() !== hour || date.getUTCMinutes() !== minute || date.getUTCSeconds() !== second
      || date.getUTCMilliseconds() !== millis
    ) reasons.push('start_at_invalid')
    else if (!Number.isFinite(utc + PILOT_DURATION_MS)) reasons.push('start_at_range')
    else {
      startMs = utc
      startAt = date.toISOString()
    }
  }

  if (reasons.length || !Number.isFinite(startMs)) return { ok: false, reasons }
  return {
    ok: true,
    window: {
      clientIds: [parts[0], parts[1]] as const,
      startAt,
      startMs,
      endMs: startMs + PILOT_DURATION_MS,
    },
  }
}

export function parsePilotConfig(env: PilotEnv = process.env): PilotConfigParse {
  const window = parsePilotWindow(env)
  const reasons: string[] = window.ok ? [] : [...window.reasons]
  const apiKey = env.PULSE_PILOT_OPENROUTER_API_KEY ?? ''
  if (!apiKey) reasons.push('api_key_missing')
  else if (apiKey !== apiKey.trim()) reasons.push('api_key_format')
  else if (apiKey === filled(env.OPENROUTER_API_KEY)) reasons.push('api_key_shared')
  if (!window.ok || reasons.length) return { ok: false, reasons }
  return { ok: true, config: { ...window.window, apiKey } }
}

/** The exact variant a pilot run must request: Gemini Flash and nothing else. */
export function isPilotManifest(
  manifest: readonly { platform?: unknown; model?: unknown }[] | null | undefined,
): boolean {
  return Array.isArray(manifest) && manifest.length === 1
    && manifest[0]?.platform === PILOT_PLATFORM && manifest[0]?.model === PILOT_MODEL
}

/**
 * Validates a frozen run manifest's items array: one to eight question-model
 * pairs, all Gemini Flash, with bounded non-empty questions.
 */
export function isPilotManifestItems(items: unknown): boolean {
  if (!Array.isArray(items) || items.length < 1 || items.length > PILOT_QUESTIONS_PER_BRAND) return false
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false
    const entry = item as Record<string, unknown>
    if (entry.platform !== PILOT_PLATFORM || entry.model !== PILOT_MODEL) return false
    if (typeof entry.question !== 'string') return false
    const question = entry.question.trim()
    if (!question || Array.from(question).length > PILOT_QUESTION_MAX_CHARS) return false
  }
  return true
}

/** Positive reported costs only; anything else holds the ceiling. */
export function isPositiveCost(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}
