import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PILOT_CLASSIFICATION_CEILING_USD,
  PILOT_CLIENT_COUNT,
  PILOT_COLLECTION_CEILING_USD,
  PILOT_DURATION_DAYS,
  PILOT_MODEL,
  PILOT_PLATFORM,
  PILOT_QUESTIONS_PER_BRAND,
  PILOT_TOTAL_BUDGET_USD,
  isPilotManifest,
  isPilotManifestItems,
  parsePilotConfig,
} from '@/lib/pulse/pilot/contract'
import {
  pilotAllowsClient,
  pulseAnalysisModel,
  pulseExecutionGate,
  pulseProviderDecision,
  type PulsePilotGate,
} from '@/lib/pulse/pilot/gate'
import { callOpenRouterWithEvidence } from '@/lib/openrouter'
import { analyseAnswer } from '@/lib/pulse/analysis'

const BRAND_A = '20000000-0000-4000-8000-000000000001'
const BRAND_B = '20000000-0000-4000-8000-000000000002'
const START = '2027-01-04T00:00:00Z'
const START_MS = Date.parse(START)
const PILOT_KEY = 'pilot-only-key'
const PROD_KEY = 'production-key'

function pilotEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    PULSE_PILOT_ENABLED: '1',
    PULSE_PILOT_CLIENT_IDS: `${BRAND_A}, ${BRAND_B}`,
    PULSE_PILOT_START_AT: START,
    PULSE_PILOT_OPENROUTER_API_KEY: PILOT_KEY,
    FEATURE_PULSE_ATTEMPTS: '1',
    OPENROUTER_API_KEY: PROD_KEY,
    ...overrides,
  }
}

function gate(overrides: Record<string, string | undefined> = {}, now = START_MS + 1): PulsePilotGate {
  const value = pulseExecutionGate(pilotEnv(overrides), now)
  if (value.state !== 'pilot') throw new Error(`expected pilot, got ${JSON.stringify(value)}`)
  return value
}

describe('approved pilot contract', () => {
  it('pins two brands, eight questions, Gemini Flash only, $25 and four weeks', () => {
    expect(PILOT_CLIENT_COUNT).toBe(2)
    expect(PILOT_QUESTIONS_PER_BRAND).toBe(8)
    expect(PILOT_PLATFORM).toBe('gemini-flash')
    expect(PILOT_MODEL).toBe('google/gemini-3.8-flash')
    expect(PILOT_DURATION_DAYS).toBe(28)
    expect(PILOT_TOTAL_BUDGET_USD).toBe(25)
    expect(PILOT_COLLECTION_CEILING_USD).toBe(0.3)
    expect(PILOT_CLASSIFICATION_CEILING_USD).toBe(0.05)
    // 64 planned units, every cost unknown, still below the total budget.
    const worstCase = 2 * PILOT_QUESTIONS_PER_BRAND * 4 * (PILOT_COLLECTION_CEILING_USD + PILOT_CLASSIFICATION_CEILING_USD)
    expect(worstCase).toBeCloseTo(22.4, 10)
    expect(worstCase).toBeLessThan(PILOT_TOTAL_BUDGET_USD)
  })
})

describe('pulseExecutionGate', () => {
  it('leaves pre-pilot behavior unrestricted when nothing is configured', () => {
    expect(pulseExecutionGate({}, 0)).toEqual({ state: 'unrestricted' })
    expect(pulseExecutionGate({ PULSE_COLLECTION_PAUSED: '0' }, 0)).toEqual({ state: 'unrestricted' })
    expect(pulseExecutionGate({ PULSE_COLLECTION_PAUSED: 'true' }, 0)).toEqual({ state: 'unrestricted' })
    expect(pulseExecutionGate({ PULSE_PILOT_ENABLED: '0' }, 0)).toEqual({ state: 'unrestricted' })
  })

  it('makes the existing pause setting a hard stop that wins over everything', () => {
    expect(pulseExecutionGate({ PULSE_COLLECTION_PAUSED: '1' }, START_MS + 1))
      .toEqual({ state: 'blocked', code: 'PULSE_COLLECTION_PAUSED' })
    expect(pulseExecutionGate(pilotEnv({ PULSE_COLLECTION_PAUSED: '1' }), START_MS + 1))
      .toEqual({ state: 'blocked', code: 'PULSE_COLLECTION_PAUSED' })
    expect(pulseExecutionGate({ PULSE_COLLECTION_PAUSED: '1 ', PULSE_PILOT_ENABLED: '1' }, 0))
      .toEqual({ state: 'blocked', code: 'PULSE_PILOT_CONFIG_INVALID' })
  })

  it('activates only for a complete valid configuration inside the 28-day window', () => {
    const value = gate()
    expect(value).toEqual({
      state: 'pilot',
      clientIds: [BRAND_A, BRAND_B],
      startAt: '2027-01-04T00:00:00.000Z',
      endAt: new Date(START_MS + 28 * 86_400_000).toISOString(),
      startMs: START_MS,
      endMs: START_MS + 28 * 86_400_000,
    })
    expect(pilotAllowsClient(value, BRAND_A.toUpperCase())).toBe(true)
    expect(pilotAllowsClient(value, BRAND_B)).toBe(true)
    expect(pilotAllowsClient(value, '20000000-0000-4000-8000-000000000003')).toBe(false)
  })

  it('normalizes ids, fractional start seconds and accepts the exact boundary instants', () => {
    const env = pilotEnv({
      PULSE_PILOT_CLIENT_IDS: ` ${BRAND_A.toUpperCase()} , ${BRAND_B} `,
      PULSE_PILOT_START_AT: '2027-01-04T00:00:00.250Z',
    })
    const start = Date.parse('2027-01-04T00:00:00.250Z')
    const active = pulseExecutionGate(env, start)
    expect(active).toMatchObject({ state: 'pilot', clientIds: [BRAND_A, BRAND_B], startMs: start })
    expect(pulseExecutionGate(env, start - 1)).toEqual({ state: 'blocked', code: 'PULSE_PILOT_NOT_STARTED' })
    expect(pulseExecutionGate(env, start + 28 * 86_400_000 - 1).state).toBe('pilot')
    expect(pulseExecutionGate(env, start + 28 * 86_400_000)).toEqual({ state: 'blocked', code: 'PULSE_PILOT_ENDED' })
  })

  it('fails closed for partial, malformed or unexpected pilot configuration', () => {
    const invalid: Record<string, string | undefined>[] = [
      { PULSE_PILOT_ENABLED: '1' },
      { PULSE_PILOT_CLIENT_IDS: BRAND_A },
      { PULSE_PILOT_CLIENT_IDS: BRAND_A, PULSE_PILOT_START_AT: START },
      { PULSE_PILOT_ENABLED: 'true', PULSE_PILOT_CLIENT_IDS: `${BRAND_A},${BRAND_B}`, PULSE_PILOT_START_AT: START, PULSE_PILOT_OPENROUTER_API_KEY: PILOT_KEY },
      { PULSE_PILOT_ENABLED: '1 ', PULSE_PILOT_CLIENT_IDS: `${BRAND_A},${BRAND_B}`, PULSE_PILOT_START_AT: START, PULSE_PILOT_OPENROUTER_API_KEY: PILOT_KEY },
      pilotEnv({ PULSE_PILOT_CLIENT_IDS: BRAND_A }),
      pilotEnv({ PULSE_PILOT_CLIENT_IDS: `${BRAND_A},not-a-uuid` }),
      pilotEnv({ PULSE_PILOT_CLIENT_IDS: `${BRAND_A},${BRAND_B},${BRAND_A}` }),
      pilotEnv({ PULSE_PILOT_CLIENT_IDS: `${BRAND_A},${BRAND_A.toUpperCase()}` }),
      pilotEnv({ PULSE_PILOT_START_AT: '2027-01-04T00:00:00+08:00' }),
      pilotEnv({ PULSE_PILOT_START_AT: '2027-01-04' }),
      pilotEnv({ PULSE_PILOT_START_AT: '2027-02-31T00:00:00Z' }),
      pilotEnv({ PULSE_PILOT_START_AT: '2027-13-01T00:00:00Z' }),
      pilotEnv({ PULSE_PILOT_START_AT: '' }),
      pilotEnv({ PULSE_PILOT_OPENROUTER_API_KEY: '' }),
      pilotEnv({ PULSE_PILOT_OPENROUTER_API_KEY: `${PILOT_KEY} ` }),
      pilotEnv({ PULSE_PILOT_OPENROUTER_API_KEY: PROD_KEY }),
    ]
    for (const env of invalid) {
      expect(pulseExecutionGate(env, START_MS + 1), JSON.stringify(env)).toEqual({ state: 'blocked', code: 'PULSE_PILOT_CONFIG_INVALID' })
    }
    expect(parsePilotConfig(pilotEnv({ PULSE_PILOT_CLIENT_IDS: `${BRAND_A},${BRAND_A.toUpperCase()}` })).ok).toBe(false)
    expect(parsePilotConfig(pilotEnv()).ok).toBe(true)
  })

  it('requires the ledger flag for an active pilot', () => {
    expect(pulseExecutionGate(pilotEnv({ FEATURE_PULSE_ATTEMPTS: '0' }), START_MS + 1))
      .toEqual({ state: 'blocked', code: 'PULSE_PILOT_LEDGER_REQUIRED' })
    expect(pulseExecutionGate(pilotEnv({ FEATURE_PULSE_ATTEMPTS: undefined }), START_MS + 1))
      .toEqual({ state: 'blocked', code: 'PULSE_PILOT_LEDGER_REQUIRED' })
  })

  it('turning the master switch off with pilot variables still present fails closed', () => {
    for (const value of ['0', '', undefined]) {
      expect(pulseExecutionGate(pilotEnv({ PULSE_PILOT_ENABLED: value }), START_MS + 1))
        .toEqual({ state: 'blocked', code: 'PULSE_PILOT_CONFIG_INVALID' })
    }
  })
})

describe('pilot manifest shape', () => {
  it('accepts only the single Gemini Flash variant', () => {
    expect(isPilotManifest([{ platform: PILOT_PLATFORM, model: PILOT_MODEL }])).toBe(true)
    expect(isPilotManifest([])).toBe(false)
    expect(isPilotManifest([{ platform: PILOT_PLATFORM, model: PILOT_MODEL }, { platform: 'gpt-4o', model: 'openai/gpt-4o' }])).toBe(false)
    expect(isPilotManifest([{ platform: 'gpt-4o', model: 'openai/gpt-4o' }])).toBe(false)
    expect(isPilotManifest([{ platform: PILOT_PLATFORM, model: 'google/gemini-3.8-flash-preview' }])).toBe(false)
  })

  it('accepts one to eight Gemini Flash questions and rejects a ninth or long question', () => {
    const item = (question = 'What is the best option?') => ({ platform: PILOT_PLATFORM, model: PILOT_MODEL, question })
    expect(isPilotManifestItems(Array.from({ length: 8 }, (_, i) => item(`Question ${i}`)))).toBe(true)
    expect(isPilotManifestItems(Array.from({ length: 9 }, (_, i) => item(`Question ${i}`)))).toBe(false)
    expect(isPilotManifestItems([])).toBe(false)
    expect(isPilotManifestItems([item('')])).toBe(false)
    expect(isPilotManifestItems([item('字'.repeat(4001))])).toBe(false)
    expect(isPilotManifestItems([item('字'.repeat(4000))])).toBe(true)
    expect(isPilotManifestItems([{ ...item(), platform: 'google-aio', model: 'serpapi-google-aio' }])).toBe(false)
    expect(isPilotManifestItems(null)).toBe(false)
  })
})

describe('provider decision', () => {
  it('does not constrain non-pulse labels', () => {
    expect(pulseProviderDecision('studio.answer', 'anthropic/claude-haiku-4-5', true, pilotEnv(), START_MS + 1))
      .toEqual({ action: 'allow' })
    expect(pulseProviderDecision('studio.answer', 'anthropic/claude-haiku-4-5', false, { PULSE_COLLECTION_PAUSED: '1' }, 0))
      .toEqual({ action: 'allow' })
  })

  it('denies pulse labels when paused or outside the window', () => {
    for (const label of ['pulse.platform', 'pulse.answer_analysis']) {
      expect(pulseProviderDecision(label, PILOT_MODEL, false, { PULSE_COLLECTION_PAUSED: '1' }, 0))
        .toEqual({ action: 'deny', code: 'PULSE_COLLECTION_PAUSED' })
      expect(pulseProviderDecision(label, PILOT_MODEL, false, pilotEnv(), START_MS - 1))
        .toEqual({ action: 'deny', code: 'PULSE_PILOT_NOT_STARTED' })
      expect(pulseProviderDecision(label, PILOT_MODEL, false, pilotEnv(), START_MS + 28 * 86_400_000))
        .toEqual({ action: 'deny', code: 'PULSE_PILOT_ENDED' })
    }
  })

  it('allows only Gemini Flash without web search and returns the dedicated key during a pilot', () => {
    expect(pulseProviderDecision('pulse.platform', PILOT_MODEL, false, pilotEnv(), START_MS + 1))
      .toEqual({ action: 'allow', apiKey: PILOT_KEY })
    expect(pulseProviderDecision('pulse.platform', 'openai/gpt-4o', false, pilotEnv(), START_MS + 1))
      .toEqual({ action: 'deny', code: 'PULSE_PILOT_MODEL_DENIED' })
    expect(pulseProviderDecision('pulse.answer_analysis', PILOT_MODEL, true, pilotEnv(), START_MS + 1))
      .toEqual({ action: 'deny', code: 'PULSE_PILOT_GROUNDING_DENIED' })
    expect(pulseAnalysisModel('openai/gpt-4o-mini', pilotEnv(), START_MS + 1)).toBe(PILOT_MODEL)
    expect(pulseAnalysisModel('openai/gpt-4o-mini', {}, 0)).toBe('openai/gpt-4o-mini')
  })
})

describe('openrouter provider boundary', () => {
  let fetchMock: ReturnType<typeof vi.fn>
  const completion = { id: 'gen-1', model: PILOT_MODEL, choices: [{ finish_reason: 'stop', message: { content: 'Answer.' } }], usage: { cost: 0.001 } }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(START_MS + 1000)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify(completion), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  function stubEnv(values: Record<string, string>) {
    for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value)
  }

  it('never calls fetch for pulse labels while paused', async () => {
    stubEnv({ OPENROUTER_API_KEY: PROD_KEY, PULSE_COLLECTION_PAUSED: '1' })
    await expect(callOpenRouterWithEvidence({ label: 'pulse.platform', model: PILOT_MODEL, messages: [{ role: 'user', content: 'Q' }] }))
      .rejects.toThrow('PULSE_COLLECTION_PAUSED')
    await expect(callOpenRouterWithEvidence({ label: 'pulse.answer_analysis', model: PILOT_MODEL, messages: [{ role: 'user', content: 'Q' }] }))
      .rejects.toThrow('PULSE_COLLECTION_PAUSED')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('uses only Gemini Flash and the pilot key during an active pilot', async () => {
    stubEnv(Object.fromEntries(Object.entries(pilotEnv()).filter((entry): entry is [string, string] => entry[1] !== undefined)))
    await callOpenRouterWithEvidence({ label: 'pulse.platform', model: PILOT_MODEL, messages: [{ role: 'user', content: 'Q' }] })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('openrouter.ai')
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${PILOT_KEY}`)
    expect(JSON.parse(String(init.body)).model).toBe(PILOT_MODEL)
    await expect(callOpenRouterWithEvidence({ label: 'pulse.platform', model: 'openai/gpt-4o', messages: [{ role: 'user', content: 'Q' }] }))
      .rejects.toThrow('PULSE_PILOT_MODEL_DENIED')
    await expect(callOpenRouterWithEvidence({ label: 'pulse.platform', model: PILOT_MODEL, webSearch: true, messages: [{ role: 'user', content: 'Q' }] }))
      .rejects.toThrow('PULSE_PILOT_GROUNDING_DENIED')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('keeps unrelated model surfaces on the production key while a pilot is active', async () => {
    stubEnv(Object.fromEntries(Object.entries(pilotEnv()).filter((entry): entry is [string, string] => entry[1] !== undefined)))
    await callOpenRouterWithEvidence({ label: 'studio.answer', model: 'anthropic/claude-haiku-4-5', messages: [{ role: 'user', content: 'Q' }] })
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${PROD_KEY}`)
  })
})

describe('pilot classifier model', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(START_MS + 1000)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify({
      id: 'gen-2', model: PILOT_MODEL,
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ brand_mentioned: true, sentiment: 'positive', competitors_mentioned: [] }) } }],
      usage: { prompt_tokens: 20, completion_tokens: 10, cost: 0.0002 },
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('classifies with Gemini Flash and the dedicated pilot key during a pilot', async () => {
    for (const [key, value] of Object.entries(pilotEnv())) {
      if (value !== undefined) vi.stubEnv(key, value)
    }
    const result = await analyseAnswer({ answer: 'Fixture Brand is a strong choice.', brandName: 'Fixture Brand' })
    expect(result.brandMentioned).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${PILOT_KEY}`)
    expect(JSON.parse(String(init.body)).model).toBe(PILOT_MODEL)
    expect(result.providerUsage?.costUsd).toBeCloseTo(0.0002, 10)
  })

  it('never calls the classifier provider while paused', async () => {
    vi.stubEnv('PULSE_COLLECTION_PAUSED', '1')
    vi.stubEnv('OPENROUTER_API_KEY', PROD_KEY)
    const result = await analyseAnswer({ answer: 'Fixture Brand is a strong choice.', brandName: 'Fixture Brand' })
    expect(result.diagnosticReason).toBe('provider_error')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
