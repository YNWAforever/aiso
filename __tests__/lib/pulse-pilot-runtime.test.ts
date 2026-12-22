import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const persistence = vi.hoisted(() => ({ commit: vi.fn(async () => 'committed' as const) }))
vi.mock('@/lib/pulse/runs/store', async original => ({
  ...await original<typeof import('@/lib/pulse/runs/store')>(),
  commitAttempt: persistence.commit,
}))

import { PILOT_MODEL, PILOT_PLATFORM } from '@/lib/pulse/pilot/contract'
import { processLeasedItem } from '@/lib/pulse/runs/service'
import { consumeDuePulseWork, type PulseWorkerPorts } from '@/lib/pulse/runs/worker'
import type { LeasedItem, ProviderEvidence } from '@/lib/pulse/runs/schema'
import { coverageFromCounts } from '@/lib/pulse/runs/schema'

const BRAND_A = '20000000-0000-4000-8000-000000000001'
const BRAND_B = '20000000-0000-4000-8000-000000000002'
const OTHER = '20000000-0000-4000-8000-000000000003'
const ACCOUNT = '10000000-0000-4000-8000-000000000001'

function pilotEnv(now = Date.now(), overrides: Record<string, string | undefined> = {}) {
  const start = new Date(now - 60_000).toISOString()
  const env: Record<string, string | undefined> = {
    PULSE_PILOT_ENABLED: '1',
    PULSE_PILOT_CLIENT_IDS: `${BRAND_A},${BRAND_B}`,
    PULSE_PILOT_START_AT: start,
    PULSE_PILOT_OPENROUTER_API_KEY: 'pilot-key',
    OPENROUTER_API_KEY: 'prod-key',
    FEATURE_PULSE_ATTEMPTS: '1',
    ...overrides,
  }
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key]
    else vi.stubEnv(key, value)
  }
}

function leased(overrides: Partial<LeasedItem> = {}): LeasedItem {
  return {
    accountId: ACCOUNT, clientId: BRAND_A, id: 'item-1', runId: 'run-1', scanWeek: '2026-12-14',
    token: 'token', fence: 1, attempt: 1, attemptId: 'attempt-1',
    platform: PILOT_PLATFORM, model: PILOT_MODEL, runPurpose: 'canonical',
    snapshot: { question: 'Which service leads?', language: 'en', market: 'HK', category: null },
    brand: { name: 'Fixture Brand', competitors: [], industry: null },
    ...overrides,
  }
}

const evidence: ProviderEvidence = {
  answer: 'Synthetic answer', actualModel: PILOT_MODEL, requestId: null,
  promptTokens: 5, completionTokens: 5, costUsd: 0.001, httpStatus: 200,
}

function ports(): PulseWorkerPorts {
  return {
    now: () => 0,
    initialize: vi.fn(async () => ({ runs: [], exhausted: true, failures: 0 })),
    page: vi.fn(async () => ({ runs: [], cursor: null, exhausted: true })),
    unblock: vi.fn(async () => {}),
    claim: vi.fn(async () => []),
    process: vi.fn(async () => 'committed'),
    block: vi.fn(async () => 'committed'),
    coverage: vi.fn(async () => coverageFromCounts({ expected: 1, succeeded: 1, failed: 0, pending: 0, blocked: 0, classified: 1, mentioned: 0 })),
    summarize: vi.fn(async () => {}),
    due: vi.fn(async () => false),
  }
}

afterEach(() => {
  vi.unstubAllEnvs()
  persistence.commit.mockClear()
})

describe('pilot provider-item boundary', () => {
  it('paused blocks the item without calling the collector', async () => {
    vi.stubEnv('PULSE_COLLECTION_PAUSED', '1')
    const collector = vi.fn(async () => evidence)
    const item = leased()
    expect(await processLeasedItem(item, Date.now() + 45_000, collector)).toBe('committed')
    expect(collector).not.toHaveBeenCalled()
    expect(persistence.commit).toHaveBeenCalledWith(item, { kind: 'blocked', errorCode: 'PULSE_COLLECTION_PAUSED' })
  })

  it('rejects out-of-cohort, non-canonical and non-Gemini items before any collector call', async () => {
    pilotEnv()
    const collector = vi.fn(async () => evidence)
    const cases: Array<[Partial<LeasedItem>, string]> = [
      [{ clientId: OTHER }, 'PULSE_PILOT_SCOPE_DENIED'],
      [{ runPurpose: 'retest' }, 'PULSE_PILOT_SCOPE_DENIED'],
      [{ runPurpose: 'outreach' }, 'PULSE_PILOT_SCOPE_DENIED'],
      [{ platform: 'gpt-4o', model: 'openai/gpt-4o' }, 'PULSE_PILOT_SCOPE_DENIED'],
      [{ model: 'google/gemini-2.5-flash' }, 'PULSE_PILOT_SCOPE_DENIED'],
    ]
    for (const [override, errorCode] of cases) {
      persistence.commit.mockClear()
      const item = leased(override)
      expect(await processLeasedItem(item, Date.now() + 45_000, collector)).toBe('committed')
      expect(persistence.commit).toHaveBeenCalledWith(item, { kind: 'blocked', errorCode })
    }
    expect(collector).not.toHaveBeenCalled()
  })

  it('allows a canonical Gemini Flash item in the cohort and still commits its evidence', async () => {
    pilotEnv()
    const collector = vi.fn(async () => evidence)
    const item = leased({ clientId: BRAND_B })
    expect(await processLeasedItem(item, Date.now() + 45_000, collector)).toBe('committed')
    expect(collector).toHaveBeenCalledTimes(1)
    expect(persistence.commit).toHaveBeenCalledWith(item, { kind: 'succeeded', evidence })
  })
})

describe('pilot worker boundary', () => {
  it('short-circuits when paused and never initializes, pages or claims', async () => {
    vi.stubEnv('PULSE_COLLECTION_PAUSED', '1')
    const p = ports()
    const result = await consumeDuePulseWork({ mode: 'weekly', owner: 'worker', deadlineAt: 45_000 }, p)
    expect(result).toMatchObject({ outcome: 'blocked', processed: 0, hasDue: false, empty: true, runIds: [] })
    expect(p.initialize).not.toHaveBeenCalled()
    expect(p.page).not.toHaveBeenCalled()
    expect(p.claim).not.toHaveBeenCalled()
  })

  it('skips non-cohort and non-canonical runs without touching their leases or attempts', async () => {
    pilotEnv()
    const p = ports()
    const other = { id: 'run-other', accountId: ACCOUNT, clientId: OTHER, scanWeek: '2026-12-14', allowedPlatforms: [PILOT_PLATFORM], purpose: 'canonical' as const }
    const retest = { ...other, id: 'run-retest', clientId: BRAND_A, purpose: 'retest' as const }
    p.page = vi.fn(async () => ({ runs: [other, retest], cursor: null, exhausted: true }))
    const result = await consumeDuePulseWork({ mode: 'repair', owner: 'worker', deadlineAt: 45_000 }, p)
    expect(result.runIds).toEqual([])
    expect(p.unblock).not.toHaveBeenCalled()
    expect(p.claim).not.toHaveBeenCalled()
    expect(p.process).not.toHaveBeenCalled()
  })
})
