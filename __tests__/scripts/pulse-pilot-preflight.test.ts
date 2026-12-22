import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { PILOT_MODEL } from '@/lib/pulse/pilot/contract'
import { pilotBudgetPosition } from '@/lib/pulse/pilot/math'
import { evaluatePilotReadiness, type PilotCohortTarget } from '@/lib/pulse/pilot/readiness'

const BRAND_A = '20000000-0000-4000-8000-000000000001'
const BRAND_B = '20000000-0000-4000-8000-000000000002'
const START = '2027-01-04T00:00:00Z'
const NOW = Date.parse(START) + 60_000
const env = {
  PULSE_PILOT_ENABLED: '1',
  PULSE_PILOT_CLIENT_IDS: `${BRAND_A},${BRAND_B}`,
  PULSE_PILOT_START_AT: START,
  PULSE_PILOT_OPENROUTER_API_KEY: 'pilot-key',
  OPENROUTER_API_KEY: 'production-key',
  FEATURE_PULSE_ATTEMPTS: '1',
}
const targets: PilotCohortTarget[] = [
  { clientId: BRAND_A, exists: true, active: true, geminiEntitled: true, activeMonitorQuestions: 8, invalidQuestions: 0 },
  { clientId: BRAND_B, exists: true, active: true, geminiEntitled: true, activeMonitorQuestions: 8, invalidQuestions: 0 },
]
const fullBudget = pilotBudgetPosition({
  collectionAttempts: 0, classificationAttempts: 0,
  collectionKnownMicros: 0, collectionHeldMicros: 0, classificationKnownMicros: 0, classificationHeldMicros: 0,
})

describe('evaluatePilotReadiness', () => {
  it('is READY only for a complete valid active pilot with the exact cohort and budget', () => {
    const result = evaluatePilotReadiness({ env, now: NOW, targets, budget: fullBudget })
    expect(result).toMatchObject({ state: 'ready', ready: true, gate: 'pilot', blockers: [], key: 'distinct' })
    expect(result.notes).toEqual(['provider_key_cap_unverified', 'provider_key_distinct'])
    expect(result.budget).toMatchObject({ budgetUsd: 25, committedUsd: 0, collectionSlots: 83, classificationSlots: 500 })
    expect(result.window).toMatchObject({ startAt: new Date(Date.parse(START)).toISOString(), endAt: new Date(Date.parse(START) + 28 * 86_400_000).toISOString() })
  })

  it('reports not configured without exposing config values or requiring cohort data', () => {
    const result = evaluatePilotReadiness({ env: {}, now: NOW })
    expect(result).toMatchObject({ state: 'not_ready', ready: false, gate: 'unrestricted', key: 'missing' })
    expect(result.blockers).toEqual(['pilot_not_configured'])
    expect(JSON.stringify(result)).not.toContain('pilot-key')
  })

  it('fails closed on invalid configuration, shared key, pause, ledger flag and window boundaries', () => {
    expect(evaluatePilotReadiness({ env: { ...env, PULSE_PILOT_CLIENT_IDS: BRAND_A }, now: NOW, targets, budget: fullBudget }).blockers)
      .toEqual(['config:client_ids_count', 'pilot_config_invalid'])
    expect(evaluatePilotReadiness({ env: { ...env, PULSE_PILOT_OPENROUTER_API_KEY: 'production-key' }, now: NOW, targets, budget: fullBudget }).blockers)
      .toEqual(['config:api_key_shared', 'pilot_config_invalid'])
    expect(evaluatePilotReadiness({ env: { ...env, PULSE_COLLECTION_PAUSED: '1' }, now: NOW, targets, budget: fullBudget }).blockers)
      .toEqual(['collection_paused'])
    expect(evaluatePilotReadiness({ env: { ...env, FEATURE_PULSE_ATTEMPTS: '0' }, now: NOW, targets, budget: fullBudget }).blockers)
      .toEqual(['ledger_flag_off'])
    expect(evaluatePilotReadiness({ env, now: Date.parse(START) - 1, targets, budget: fullBudget }).blockers)
      .toEqual(['pilot_not_started'])
    expect(evaluatePilotReadiness({ env, now: Date.parse(START) + 28 * 86_400_000, targets, budget: fullBudget }).blockers)
      .toEqual(['pilot_ended'])
    expect(evaluatePilotReadiness({ env: { ...env, PULSE_PILOT_ENABLED: '0' }, now: NOW, targets, budget: fullBudget }).blockers)
      .toEqual(['pilot_config_invalid'])
  })

  it('reports closed cohort and budget blockers', () => {
    const badTargets: PilotCohortTarget[] = [
      { ...targets[0]!, active: false, geminiEntitled: false, activeMonitorQuestions: 7, invalidQuestions: 1 },
      { ...targets[1]!, exists: false },
    ]
    const result = evaluatePilotReadiness({
      env, now: NOW, targets: badTargets,
      budget: pilotBudgetPosition({
        collectionAttempts: 83, classificationAttempts: 0,
        collectionKnownMicros: 0, collectionHeldMicros: 25_000_000, classificationKnownMicros: 0, classificationHeldMicros: 0,
      }),
    })
    expect(result.ready).toBe(false)
    expect(result.blockers).toEqual([
      `brand_inactive:${BRAND_A}`,
      `brand_invalid_question:${BRAND_A}`,
      `brand_missing:${BRAND_B}`,
      `brand_not_gemini:${BRAND_A}`,
      `brand_question_count:${BRAND_A}:7`,
      'no_classification_budget',
      'no_collection_budget',
    ])
    expect(result.cohort[1]).toMatchObject({ clientId: BRAND_B, exists: false, activeMonitorQuestions: null })
    expect(evaluatePilotReadiness({ env, now: NOW, dbError: true }).blockers)
      .toEqual(['budget_unavailable', 'cohort_unavailable'])
  })
})

describe('pilot preflight CLI', () => {
  function run(args: string[], overrides: Record<string, string | undefined> = {}) {
    const childEnv: Record<string, string | undefined> = { ...process.env }
    for (const key of Object.keys(childEnv)) {
      if (key.startsWith('PULSE_') || key.startsWith('FEATURE_PULSE_')) delete childEnv[key]
    }
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) delete childEnv[key]
      else childEnv[key] = value
    }
    return spawnSync(process.execPath, ['scripts/pulse/pilot-preflight.ts', ...args], {
      cwd: process.cwd(), env: childEnv as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 20_000,
    })
  }

  it('prints usage for --help and rejects unknown arguments with exit 1', () => {
    const help = run(['--help'])
    expect(help.status).toBe(0)
    expect(help.stdout).toContain('pilot-preflight.ts [--json]')
    expect(run(['--bogus']).status).toBe(1)
  })

  it('exits 2 NOT READY with closed JSON when the pilot is not configured', () => {
    const result = run(['--json'])
    expect(result.status).toBe(2)
    const body = JSON.parse(result.stdout)
    expect(body).toMatchObject({ state: 'not_ready', ready: false, blockers: ['pilot_not_configured'] })
    expect(result.stdout + result.stderr).not.toContain('DATABASE_URL')
  })

  it('never prints the pilot key when configuration is invalid', () => {
    const result = run(['--json'], {
      PULSE_PILOT_ENABLED: '1',
      PULSE_PILOT_CLIENT_IDS: `${BRAND_A},${BRAND_B}`,
      PULSE_PILOT_START_AT: START,
      PULSE_PILOT_OPENROUTER_API_KEY: 'SUPER-SECRET-PILOT-KEY',
      OPENROUTER_API_KEY: 'SUPER-SECRET-PILOT-KEY',
      FEATURE_PULSE_ATTEMPTS: '1',
      PULSE_PILOT_MODEL: PILOT_MODEL,
    })
    expect(result.status).toBe(2)
    expect(JSON.parse(result.stdout).blockers).toContain('config:api_key_shared')
    expect(result.stdout + result.stderr).not.toContain('SUPER-SECRET-PILOT-KEY')
  })
})
