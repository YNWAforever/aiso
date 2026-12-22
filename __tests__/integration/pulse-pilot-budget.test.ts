import { randomUUID } from 'node:crypto'
import { neon } from '@neondatabase/serverless'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { db } from '@/lib/db'
import { PILOT_MODEL, PILOT_PLATFORM } from '@/lib/pulse/pilot/contract'
import { pulseExecutionGate, type PulsePilotGate } from '@/lib/pulse/pilot/gate'
import { readPilotBudget } from '@/lib/pulse/pilot/budget'
import { claimDueItems, commitAttempt, createOrResumeRun } from '@/lib/pulse/runs/store'
import { claimClassifications } from '@/lib/pulse/runs/classification'
import type { ProviderEvidence } from '@/lib/pulse/runs/schema'

/**
 * Phase 8.0: disposable-Neon proof that the durable pilot admission lock
 * serializes concurrent claims across both pilot brands and both call kinds.
 * Real Postgres transactions replace PGlite here; no provider call is made.
 */
const owner = neon(process.env.TEST_DATABASE_URL!)
const saved = new Map<string, string | undefined>()
const ENV_KEYS = ['DATABASE_URL', 'EXPECTED_NEON_PROJECT_ID', 'EXPECTED_NEON_BRANCH_ID', 'EXPECTED_DB_ROLE', 'EXPECTED_DB_NAME',
  'PULSE_PILOT_ENABLED', 'PULSE_PILOT_CLIENT_IDS', 'PULSE_PILOT_START_AT', 'PULSE_PILOT_OPENROUTER_API_KEY',
  'OPENROUTER_API_KEY', 'FEATURE_PULSE_ATTEMPTS', 'PULSE_COLLECTION_PAUSED']
const WEEK = '2026-12-14'
const MANIFEST = [{ platform: PILOT_PLATFORM, model: PILOT_MODEL }]
const CREATED_ACCOUNTS: string[] = []

function evidence(costUsd: number): ProviderEvidence {
  return { answer: 'Concurrency fixture answer', actualModel: PILOT_MODEL, requestId: null, promptTokens: 2, completionTokens: 2, costUsd, httpStatus: 200 }
}

async function seedFixture(): Promise<{ accountId: string; clients: [string, string] }> {
  const accountId = randomUUID()
  const clients: [string, string] = [randomUUID(), randomUUID()]
  CREATED_ACCOUNTS.push(accountId)
  await owner`insert into accounts(id,plan,status,stripe_subscription_id)
    values(${accountId},'pro','active',${`sub_pilot_${accountId}`})`
  for (const clientId of clients) {
    await owner`insert into clients(id,account_id,brand_name,domain,industry,status,competitors)
      values(${clientId},${accountId},'Pilot Concurrency Fixture','fixture.example',null,'active','{}')`
    await owner`insert into client_entities(client_id,account_id,display_name,aliases,revision)
      values(${clientId},${accountId},'Pilot Concurrency Fixture','["Fixture"]',1)`
    await owner`insert into prompt_bank(client_id,question,language,market)
      select ${clientId},'Concurrency question ' || n,'en','HK' from generate_series(1,8) n`
  }
  return { accountId, clients }
}

async function burnUnknownAttempts(clientId: string, accountId: string, count: number) {
  const runId = randomUUID()
  await owner`insert into pulse_runs(id,account_id,client_id,scan_week,manifest,purpose,intent_key,status)
    values(${runId},${accountId},${clientId},'2026-11-02'::date,'{"items":[]}'::jsonb,'retest',${`burn-${runId}`},'completed')`
  await owner`insert into pulse_run_items(id,run_id,account_id,client_id,prompt_snapshot_id,snapshot,platform,model_id,status,attempt_count,classification_status)
    select gen_random_uuid(),${runId},${accountId},${clientId},gen_random_uuid(),'{"question":"Burn"}'::jsonb,${PILOT_PLATFORM},${PILOT_MODEL},'succeeded',1,'classified'
    from generate_series(1,${count})`
  await owner`insert into pulse_item_attempts(id,item_id,account_id,client_id,attempt_number,lease_token,fence,
      collection_status,accepted,finished_at,requested_model,cost_usd)
    select gen_random_uuid(),i.id,${accountId},${clientId},1,gen_random_uuid(),1,'succeeded',true,now(),${PILOT_MODEL},null
    from pulse_run_items i where i.run_id=${runId}`
}

async function cleanupAccount(accountId: string) {
  await owner`update pulse_run_items set accepted_attempt_id=null where account_id=${accountId}`
  await owner`delete from pulse_classification_attempts where account_id=${accountId}`
  await owner`delete from pulse_legacy_classification_attempts where account_id=${accountId}`
  await owner`delete from pulse_metrics where client_id in (select id from clients where account_id=${accountId})`
  await owner`delete from pulse_item_attempts where account_id=${accountId}`
  await owner`delete from pulse_user_intents where account_id=${accountId}`
  await owner`delete from pulse_run_reservations where account_id=${accountId}`
  await owner`delete from pulse_run_items where account_id=${accountId}`
  await owner`delete from pulse_runs where account_id=${accountId}`
  await owner`delete from competitors where account_id=${accountId}`
  await owner`delete from client_entities where account_id=${accountId}`
  await owner`delete from prompt_bank where client_id in (select id from clients where account_id=${accountId})`
  await owner`delete from pulse_weekly_summary where client_id in (select id from clients where account_id=${accountId})`
  await owner`delete from clients where account_id=${accountId}`
  await owner`delete from accounts where id=${accountId}`
}

beforeAll(async () => {
  if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is not set — globalSetup did not provision a branch')
  for (const key of ENV_KEYS) saved.set(key, process.env[key])
  const [identity] = await owner`select
    current_setting('neon.project_id', true) as project,
    current_setting('neon.branch_id', true) as branch,
    current_user as role,
    current_database() as database`
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL
  process.env.EXPECTED_NEON_PROJECT_ID = identity.project as string
  process.env.EXPECTED_NEON_BRANCH_ID = identity.branch as string
  process.env.EXPECTED_DB_ROLE = identity.role as string
  process.env.EXPECTED_DB_NAME = identity.database as string
})

afterAll(async () => {
  for (const accountId of CREATED_ACCOUNTS) {
    try { await cleanupAccount(accountId) } catch { /* best effort on a disposable branch */ }
  }
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

beforeEach(() => {
  vi.stubEnv('OPENROUTER_API_KEY', 'branch-production-key')
  vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
  vi.stubEnv('PULSE_COLLECTION_PAUSED', '0')
})

async function pilotFixture(startAt: string) {
  vi.stubEnv('PULSE_PILOT_OPENROUTER_API_KEY', 'branch-pilot-key')
  const fixture = await seedFixture()
  vi.stubEnv('PULSE_PILOT_ENABLED', '1')
  vi.stubEnv('PULSE_PILOT_CLIENT_IDS', fixture.clients.join(','))
  vi.stubEnv('PULSE_PILOT_START_AT', startAt)
  const gate = pulseExecutionGate()
  if (gate.state !== 'pilot') throw new Error(`expected active pilot, got ${gate.state}:${'code' in gate ? gate.code : ''}`)
  const [a, b] = fixture.clients
  const runA = (await createOrResumeRun({ accountId: fixture.accountId, clientId: a }, { scanWeek: WEEK, manifest: MANIFEST }))!
  const runB = (await createOrResumeRun({ accountId: fixture.accountId, clientId: b }, { scanWeek: WEEK, manifest: MANIFEST }))!
  return { ...fixture, gate, runA, runB, scopeA: { accountId: fixture.accountId, clientId: a }, scopeB: { accountId: fixture.accountId, clientId: b } }
}

const startAt = () => new Date(Date.now() - 60_000).toISOString()

describe('pilot budget on a disposable Neon branch', () => {
  it('serializes concurrent collection claims from both brands at the last budget slot', async () => {
    const fixture = await pilotFixture(startAt())
    // 82 unknown-cost attempts hold 82 × $0.30 = $24.60, leaving one $0.30 slot.
    await burnUnknownAttempts(fixture.clients[0], fixture.accountId, 82)
    const [claimedA, claimedB] = await Promise.all([
      claimDueItems(fixture.scopeA, fixture.runA.id, { owner: 'neon-worker-a', leaseUntil: new Date(Date.now() + 60_000), limit: 15 }),
      claimDueItems(fixture.scopeB, fixture.runB.id, { owner: 'neon-worker-b', leaseUntil: new Date(Date.now() + 60_000), limit: 15 }),
    ])
    expect(claimedA.length + claimedB.length).toBe(1)
    const position = await readPilotBudget(db(), fixture.gate as PulsePilotGate)
    expect(position.committedMicros).toBe(82 * 300_000 + 300_000)
    expect(position.collectionSlots).toBe(0)
    expect(position.committedMicros).toBeLessThanOrEqual(25_000_000)
  }, 60_000)

  it('serializes concurrent classification claims from both brands when one shared slot remains', async () => {
    const fixture = await pilotFixture(startAt())
    for (const [scope, run] of [[fixture.scopeA, fixture.runA], [fixture.scopeB, fixture.runB]] as const) {
      const leases = await claimDueItems(scope, run.id, { owner: 'neon-worker', leaseUntil: new Date(Date.now() + 60_000), limit: 15 })
      expect(leases).toHaveLength(8)
      for (const lease of leases) await commitAttempt(lease, { kind: 'succeeded', evidence: evidence(0.0001) })
    }
    // 16 × $0.0001 known + 83 × $0.30 held = $24.9016, leaving $0.0984:
    // one classification slot and no collection slot.
    await burnUnknownAttempts(fixture.clients[0], fixture.accountId, 83)
    const before = await readPilotBudget(db(), fixture.gate as PulsePilotGate)
    expect(before.committedMicros).toBe(1_600 + 83 * 300_000)
    expect(before.collectionSlots).toBe(0)
    expect(before.classificationSlots).toBe(1)

    const [classifiedA, classifiedB] = await Promise.all([
      claimClassifications(fixture.scopeA, fixture.runA.id, Date.now() + 45_000),
      claimClassifications(fixture.scopeB, fixture.runB.id, Date.now() + 45_000),
    ])
    expect(classifiedA.length + classifiedB.length).toBe(1)
    const after = await readPilotBudget(db(), fixture.gate as PulsePilotGate)
    expect(after.committedMicros).toBe(1_600 + 83 * 300_000 + 50_000)
    expect(after.collectionSlots).toBe(0)
    expect(after.classificationSlots).toBe(0)
    expect(after.committedMicros).toBeLessThanOrEqual(25_000_000)
  }, 60_000)
})
