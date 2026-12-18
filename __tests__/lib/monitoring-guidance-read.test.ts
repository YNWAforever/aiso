import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  pg: null as PGlite | null,
  readRun: vi.fn(),
  readEvidence: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => {
  const tag = (parts: TemplateStringsArray, ...values: unknown[]) => {
    const text = parts.reduce((sql, part, index) => sql + (index ? `$${index}` : '') + part, '')
    return mocks.pg!.query(text, values).then(result => result.rows)
  }
  return { db: () => tag }
})
vi.mock('@/lib/pulse/answer-evidence', () => ({ readAnswerEvidence: mocks.readEvidence }))
vi.mock('@/lib/pulse/runs/user-dispatch', async original => ({
  ...await original<typeof import('@/lib/pulse/runs/user-dispatch')>(),
  readUserPulseRun: mocks.readRun,
}))

import {
  isFirstWeekWindow, readMonitoringGuidanceFor, readMonitoringSetupContext,
} from '@/lib/pulse/runs/monitoring-guidance-read'
import type { UserPulseRun, readUserPulseOptions } from '@/lib/pulse/runs/user-dispatch'
import type { AnswerEvidence, AnswerRef } from '@/lib/pulse/answer-evidence'

type Options = Awaited<ReturnType<typeof readUserPulseOptions>>
const ACCOUNT = '10000000-0000-4000-8000-000000000001'
const CLIENT = '20000000-0000-4000-8000-000000000001'
const NOW = new Date('2026-10-05T12:00:00.000Z')
const ref: AnswerRef = { observationId: 'obs', week: '2026-10-05', runId: 'run-old', recordedAt: '2026-10-05T10:00:00.000Z' }
const evidence: AnswerEvidence = { first: ref, latest: ref, current: ref }
const canonicalRun: UserPulseRun = {
  id: 'run-old', week: '2026-10-05', purpose: 'canonical', sourceRunId: null,
  coverage: { expected: 2, succeeded: 2, failed: 0, pending: 0, blocked: 0, absent: 0, classified: 2, mentioned: 1, status: 'completed', coverage: 1, mentionRate: 0.5 },
  reasons: [], retryable: false, observedAt: null,
}
function options(overrides: Partial<Options> = {}): Options {
  return {
    prompts: 2, variants: 2, models: [], expected: 4, contextConfirmed: true, remaining: 20, cap: 20,
    week: '2026-10-05', enabled: true, currentCanonicalId: null, latest: null, legacyObservationIds: [],
    legacyCurrentWeek: false, legacyDispatchPending: false,
    availability: { canStart: true, reasons: [], action: 'start' },
    search: { requested: 'off', execution: 'unknown', nativeVariants: 0 },
    costEstimateUsd: null, nextDueAt: null, scheduleState: 'unknown', ...overrides,
  } as Options
}
const context = (brandCreatedAt = '2026-10-04T12:00:00.000Z') => ({
  brandCreatedAt,
  hasOnboardingProgress: true,
  setup: { active: 2, contextConfirmed: true, canEditPrompts: true, unfinishedOnboarding: false },
})

beforeAll(async () => {
  mocks.pg = await PGlite.create()
  await mocks.pg.exec(`
    create table accounts(id uuid primary key, plan text, status text, stripe_subscription_id text,
      trial_started_at timestamptz, trial_ends_at timestamptz, override_plan text, override_expires_at timestamptz);
    create table clients(id uuid primary key, account_id uuid references accounts(id), status text, created_at timestamptz);
    create table prompt_bank(id uuid primary key default gen_random_uuid(), client_id uuid references clients(id),
      language text, market text, is_active boolean default true, purpose text default 'monitor');
    create table onboarding_progress(client_id uuid primary key, account_id uuid, prompt_status text);
  `)
})
afterAll(async () => { await mocks.pg?.close() })
beforeEach(async () => {
  mocks.readRun.mockReset()
  mocks.readEvidence.mockReset()
  mocks.readEvidence.mockResolvedValue(evidence)
  await mocks.pg!.exec('truncate accounts cascade')
  await mocks.pg!.exec('truncate onboarding_progress')
  await mocks.pg!.query("insert into accounts(id,plan,status,stripe_subscription_id) values ($1,'pro','active','sub_fixture')", [ACCOUNT])
  await mocks.pg!.query("insert into clients(id,account_id,status,created_at) values ($1,$2,'active','2026-10-04T12:00:00Z')", [CLIENT, ACCOUNT])
  await mocks.pg!.query("insert into prompt_bank(client_id,language,market) values ($1,'en','HK'),($1,'en','HK')", [CLIENT])
  await mocks.pg!.query("insert into onboarding_progress(client_id,account_id,prompt_status) values ($1,$2,'ready')", [CLIENT, ACCOUNT])
})

describe('monitoring guidance reads', () => {
  it('reads one scoped setup context and entitlement', async () => {
    const result = await readMonitoringSetupContext({ accountId: ACCOUNT, clientId: CLIENT })
    expect(result.brandCreatedAt).toBe('2026-10-04T12:00:00.000Z')
    expect(result.setup).toMatchObject({ active: 2, contextConfirmed: true, canEditPrompts: true, unfinishedOnboarding: false })
    await expect(readMonitoringSetupContext({ accountId: ACCOUNT, clientId: '99999999-9999-4999-8999-999999999999' }))
      .rejects.toThrow('PULSE_RUN_NOT_FOUND')
  })

  it('requires onboarding progress for first-week priority even for a new brand', async () => {
    const scope = { accountId: ACCOUNT, clientId: CLIENT }
    await mocks.pg!.exec('truncate onboarding_progress')
    const setup = await readMonitoringSetupContext(scope)
    expect((await readMonitoringGuidanceFor(scope, options(), setup, NOW)).firstWeek).toBe(false)
  })

  it('reads the current canonical run when latest is a retest and evidence once for the requested week', async () => {
    const retest = { ...canonicalRun, id: 'run-retest', purpose: 'retest' as const }
    mocks.readRun.mockResolvedValue(canonicalRun)
    const result = await readMonitoringGuidanceFor(
      { accountId: ACCOUNT, clientId: CLIENT },
      options({ currentCanonicalId: 'run-old', latest: retest }),
      context(), NOW,
    )
    expect(mocks.readRun).toHaveBeenCalledExactlyOnceWith({ accountId: ACCOUNT, clientId: CLIENT }, 'run-old')
    expect(mocks.readEvidence).toHaveBeenCalledExactlyOnceWith({ accountId: ACCOUNT, clientId: CLIENT }, '2026-10-05')
    expect(result).toMatchObject({ status: 'ready', firstWeek: true })
    if (result.status === 'ready') expect(result.facts.run).toEqual(canonicalRun)
  })

  it('does not re-read the run when latest already matches the current canonical ID', async () => {
    const result = await readMonitoringGuidanceFor(
      { accountId: ACCOUNT, clientId: CLIENT },
      options({ currentCanonicalId: 'run-old', latest: canonicalRun }),
      context(), NOW,
    )
    expect(mocks.readRun).not.toHaveBeenCalled()
    expect(result.status).toBe('ready')
  })

  it('returns unavailable when evidence or current-run reads fail, never zeros', async () => {
    mocks.readEvidence.mockRejectedValueOnce(new Error('database unavailable'))
    expect(await readMonitoringGuidanceFor({ accountId: ACCOUNT, clientId: CLIENT }, options(), context(), NOW))
      .toEqual({ status: 'unavailable', firstWeek: true })

    mocks.readRun.mockRejectedValueOnce(new Error('database unavailable'))
    expect(await readMonitoringGuidanceFor(
      { accountId: ACCOUNT, clientId: CLIENT },
      options({ currentCanonicalId: 'run-old', latest: null }), context(), NOW,
    )).toEqual({ status: 'unavailable', firstWeek: true })
  })

  it.each([
    ['2026-10-05T12:00:00.000Z', true],
    ['2026-09-29T12:00:00.000Z', true],
    ['2026-09-28T12:00:00.001Z', true],
    ['2026-09-28T12:00:00.000Z', false],
    ['2026-09-27T12:00:00.000Z', false],
    ['2026-10-06T12:00:00.000Z', false],
  ])('isFirstWeekWindow(%s) is %s', (createdAt, expected) => {
    expect(isFirstWeekWindow(createdAt, NOW)).toBe(expected)
  })

  it('does not claim a first week for missing or future dates', () => {
    expect(isFirstWeekWindow('', NOW)).toBe(false)
    expect(isFirstWeekWindow('not-a-date', NOW)).toBe(false)
    expect(isFirstWeekWindow('2026-10-06T12:00:00.000Z', NOW)).toBe(false)
  })
})
