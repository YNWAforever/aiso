import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ pg: null as PGlite | null }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => {
  type Query = { text: string; values: unknown[] }
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.reduce((result, part, index) => result + (index ? `$${index}` : '') + part, '')
    return { text, values, then: (resolve: (rows: unknown[]) => unknown, reject: (error: unknown) => unknown) =>
      state.pg!.query(text, values).then(result => result.rows).then(resolve, reject) }
  }
  sql.transaction = (queries: Query[]) => state.pg!.transaction(async tx => {
    const rows = []
    for (const query of queries) rows.push((await tx.query(query.text, query.values)).rows)
    return rows
  })
  return { db: () => sql }
})

import { db } from '@/lib/db'
import { PILOT_MODEL, PILOT_PLATFORM } from '@/lib/pulse/pilot/contract'
import { pulseExecutionGate } from '@/lib/pulse/pilot/gate'
import { readPilotBudget } from '@/lib/pulse/pilot/budget'
import { claimDueItems, commitAttempt, createOrResumeRun } from '@/lib/pulse/runs/store'
import { claimClassifications, commitClassification } from '@/lib/pulse/runs/classification'
import type { AnswerAnalysisV2 } from '@/lib/pulse/analysis-fallback'
import type { ProviderEvidence } from '@/lib/pulse/runs/schema'

const ACCOUNT = '10000000-0000-4000-8000-000000000001'
const CLIENT_A = '20000000-0000-4000-8000-00000000000a'
const CLIENT_B = '20000000-0000-4000-8000-00000000000b'
const CLIENT_C = '20000000-0000-4000-8000-00000000000c'
const WEEK = '2026-12-14'
const MANIFEST = [{ platform: PILOT_PLATFORM, model: PILOT_MODEL }]
const PILOT_KEY = 'pilot-provider-key'
const PROD_KEY = 'production-provider-key'

const q = (text: string, values: unknown[] = []) =>
  state.pg!.query<Record<string, unknown>>(text, values).then(result => result.rows)

function setPilot(startAt = new Date(Date.now() - 60_000).toISOString(), overrides: Record<string, string | undefined> = {}) {
  const env: Record<string, string | undefined> = {
    PULSE_PILOT_ENABLED: '1',
    PULSE_PILOT_CLIENT_IDS: `${CLIENT_A},${CLIENT_B}`,
    PULSE_PILOT_START_AT: startAt,
    PULSE_PILOT_OPENROUTER_API_KEY: PILOT_KEY,
    OPENROUTER_API_KEY: PROD_KEY,
    FEATURE_PULSE_ATTEMPTS: '1',
    FEATURE_PULSE_GROUNDING: '0',
    ...overrides,
  }
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key]
    else vi.stubEnv(key, value)
  }
  return startAt
}

async function seedBrand(clientId: string, count = 8, question = (index: number) => `Synthetic question ${index}`) {
  await q(`insert into clients(id,account_id,brand_name,domain,industry,status,competitors)
    values($1,$2,'Fixture Brand','fixture.example',null,'active','{}')`, [clientId, ACCOUNT])
  await q(`insert into client_entities(client_id,account_id,display_name,aliases,revision)
    values($1,$2,'Fixture Brand','["Fixture"]',1)`, [clientId, ACCOUNT])
  for (let index = 0; index < count; index += 1) {
    await q(`insert into prompt_bank(id,client_id,question,category,language,market,is_active,purpose,monitoring)
      values($1,$2,$3,'brand_query','en','HK',true,'monitor','{}'::jsonb)`, [randomUUID(), clientId, question(index)])
  }
}

async function addPrompt(clientId: string, question: string, active = true) {
  const id = randomUUID()
  await q(`insert into prompt_bank(id,client_id,question,category,language,market,is_active,purpose,monitoring)
    values($1,$2,$3,'brand_query','en','HK',$4,'monitor','{}'::jsonb)`, [id, clientId, question, active])
  return id
}

const scope = (clientId: string) => ({ accountId: ACCOUNT, clientId })

/** A succeeded attempt that never reported a cost holds the full ceiling. */
async function burnUnknownCollectionAttempts(clientId: string, count: number) {
  const runId = randomUUID()
  await q(`insert into pulse_runs(id,account_id,client_id,scan_week,manifest,purpose,intent_key,status)
    values($1,$2,$3,'2026-11-02'::date,'{"items":[]}'::jsonb,'retest',$4,'completed')`,
  [runId, ACCOUNT, clientId, `burn-${runId}`])
  for (let index = 0; index < count; index += 1) {
    const itemId = randomUUID()
    await q(`insert into pulse_run_items(id,run_id,account_id,client_id,prompt_snapshot_id,snapshot,platform,model_id,status,attempt_count,classification_status)
      values($1,$2,$3,$4,$5,'{"question":"Burn"}'::jsonb,$6,$7,'succeeded',1,'classified')`,
    [itemId, runId, ACCOUNT, clientId, randomUUID(), PILOT_PLATFORM, PILOT_MODEL])
    await q(`insert into pulse_item_attempts(id,item_id,account_id,client_id,attempt_number,lease_token,fence,
        collection_status,accepted,finished_at,requested_model,cost_usd)
      values($1,$2,$3,$4,1,$5,1,'succeeded',true,now(),$6,null)`,
    [randomUUID(), itemId, ACCOUNT, clientId, randomUUID(), PILOT_MODEL])
  }
}

function evidence(costUsd: number | null): ProviderEvidence {
  return { answer: 'Synthetic answer', actualModel: PILOT_MODEL, requestId: null, promptTokens: 10, completionTokens: 5, costUsd, httpStatus: 200 }
}

const pilot = (startAt: string) => ({ clientIds: [CLIENT_A, CLIENT_B] as const, startAt })
const budget = (startAt: string) => readPilotBudget(db(), pilot(startAt))

beforeAll(async () => {
  state.pg = await PGlite.create()
  await state.pg.exec(`
    create role aeo_app;
    create table accounts(id uuid primary key,plan text,status text,stripe_subscription_id text,
      trial_ends_at timestamptz,override_plan text,override_expires_at timestamptz);
    create table profiles(id uuid primary key,account_id uuid references accounts(id),display_name text,
      is_admin boolean default false,deactivated_at timestamptz,unique(id,account_id));
    create table onboarding_progress(client_id uuid,account_id uuid,prompt_status text);
    create table clients(id uuid primary key,account_id uuid references accounts(id),brand_name text,
      domain text,industry text,status text,competitors text[],created_at timestamptz default now(),unique(id,account_id));
    create table client_entities(client_id uuid primary key references clients(id),account_id uuid references accounts(id),
      display_name text,aliases jsonb not null default '[]'::jsonb,revision int not null default 1);
    create table prompt_bank(id uuid primary key,client_id uuid references clients(id),question text,
      category text,language text,market text,is_active boolean default true,purpose text default 'monitor',monitoring jsonb,
      created_at timestamptz default now());
    create table pulse_metrics(id uuid primary key default gen_random_uuid(),client_id uuid references clients(id),
      prompt_id uuid constraint pulse_metrics_prompt_id_fkey references prompt_bank(id),platform text,question text,
      raw_answer text,scan_week date,created_at timestamptz default now(),brand_mentioned boolean,
      sentiment text,mention_position integer,competitors_mentioned text[]);
    create table pulse_weekly_summary(id uuid primary key default gen_random_uuid(),client_id uuid references clients(id),
      scan_week date,platform text,total_queries integer,brand_mentions integer,sov_score numeric,
      avg_sentiment_score numeric,top_competitors jsonb,created_at timestamptz default now(),
      unique nulls not distinct(client_id,scan_week,platform));
    create table ai_citation_log(id uuid primary key default gen_random_uuid(),pulse_run_id uuid,client_id uuid references clients(id),
      cited_url text not null,cited_domain text not null,platform text not null,prompt_industry text,prompt_region text,
      prompt_topic text,prompt_text text,cited_at timestamptz default now());
    create table client_domain_verifications(account_id uuid,client_id uuid,domain text,verified_at timestamptz,revoked_at timestamptz);
    create table scans(id uuid primary key default gen_random_uuid(),account_id uuid,client_id uuid,domain text,score numeric,grade text,
      status text,results jsonb,created_at timestamptz default now());
    create table evidence_work_items(id uuid primary key default gen_random_uuid(),account_id uuid,client_id uuid,opportunity_key text,
      source_kind text,source_id uuid,status text,title text,operation_status text,revision integer,target_url text,
      created_at timestamptz default now(),updated_at timestamptz default now(),unique(id,client_id,account_id));
    create table work_item_sources(work_item_id uuid,account_id uuid,client_id uuid,source_kind text,source_id uuid);
    create table alert_configs(id uuid primary key default gen_random_uuid(),client_id uuid,enabled_sov boolean,sov_threshold numeric,
      enabled_wow boolean,wow_threshold numeric);
    create table notifications(id uuid primary key default gen_random_uuid(),client_id uuid,account_id uuid,type text,
      title text,body text,is_read boolean default false,scan_week date,created_at timestamptz default now());
    create table work_item_versions(account_id uuid not null,client_id uuid not null,work_item_id uuid not null,id uuid not null,
      content_hash text not null,unique(account_id,client_id,work_item_id,id,content_hash));
    create table work_item_delivery_events(account_id uuid not null,client_id uuid not null,work_item_id uuid not null,
      version_id uuid not null,content_hash text not null,id uuid not null,kind text not null,
      unique(account_id,client_id,work_item_id,version_id,content_hash,id,kind));
    create table site_edit_live_checks(id uuid primary key,account_id uuid not null,version_id uuid not null,content_hash text not null,
      unique(id,account_id,version_id,content_hash));
  `)
  for (const file of [
    '057_pulse_run_ledger.sql', '058_pulse_classification_repair.sql', '060_provider_citations.sql',
    '061_competitors.sql', '062_pulse_grounding.sql', '063_search_execution_evidence.sql',
    '065_pulse_run_identity_and_repair.sql', '066_pulse_attempt_grounding_grant.sql',
    '067_user_pulse_intents.sql', '110_pulse_ai_overview_absent.sql', '111_pulse_collection_outcome.sql',
    '112_pulse_decline_run_scope.sql', '113_pulse_legacy_aio_dispatch.sql',
  ]) {
    await state.pg.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'))
  }
})

afterAll(async () => { await state.pg?.close() })
afterEach(() => vi.unstubAllEnvs())

beforeEach(async () => {
  vi.unstubAllEnvs()
  await state.pg!.exec(`truncate table
    pulse_classification_attempts, pulse_legacy_classification_attempts, pulse_metrics,
    pulse_item_attempts, pulse_run_items, pulse_runs, pulse_user_intents, pulse_run_reservations,
    pulse_weekly_summary, clients, prompt_bank, accounts restart identity cascade`)
  await q(`insert into accounts(id,plan,status,stripe_subscription_id) values($1,'basic','active','sub_fixture')`, [ACCOUNT])
  await seedBrand(CLIENT_A)
  await seedBrand(CLIENT_B)
  await seedBrand(CLIENT_C)
})

describe('pilot run creation gate', () => {
  it('creates only canonical Gemini Flash runs for the exact two configured brands', async () => {
    setPilot()
    const run = await createOrResumeRun(scope(CLIENT_A), { scanWeek: WEEK, manifest: MANIFEST })
    expect(run).not.toBeNull()
    expect(run!.purpose).toBe('canonical')
    const [items] = await q('select count(*)::int as n from pulse_run_items where run_id=$1', [run!.id])
    expect(Number(items.n)).toBe(8)
    const [stored] = await q('select manifest from pulse_runs where id=$1', [run!.id])
    const manifestItems = (stored.manifest as { items: Array<Record<string, unknown>> }).items
    expect(manifestItems).toHaveLength(8)
    expect(manifestItems.every(item => item.platform === PILOT_PLATFORM && item.model === PILOT_MODEL)).toBe(true)

    const resumed = await createOrResumeRun(scope(CLIENT_A), { scanWeek: WEEK, manifest: MANIFEST })
    expect(resumed!.id).toBe(run!.id)

    await expect(createOrResumeRun(scope(CLIENT_C), { scanWeek: WEEK, manifest: MANIFEST })).rejects.toThrow('PULSE_PILOT_SCOPE_DENIED')
    await expect(createOrResumeRun(scope(CLIENT_A), { scanWeek: WEEK, manifest: [{ platform: 'gpt-4o', model: 'openai/gpt-4o' }] })).rejects.toThrow('PULSE_PILOT_SCOPE_DENIED')
    await expect(createOrResumeRun(scope(CLIENT_A), { scanWeek: WEEK, manifest: MANIFEST, purpose: 'outreach' })).rejects.toThrow('PULSE_PILOT_SCOPE_DENIED')
    await expect(createOrResumeRun(scope(CLIENT_A), { scanWeek: WEEK, manifest: MANIFEST, intent: { kind: 'retest', intentKey: 'pilot-retest-1', sourceRunId: run!.id } })).rejects.toThrow('PULSE_PILOT_SCOPE_DENIED')
    await expect(createOrResumeRun(scope(CLIENT_B), {
      scanWeek: WEEK, manifest: MANIFEST, intent: { kind: 'initial', intentKey: 'pilot-initial-1' },
      dispatch: { requestHash: 'a'.repeat(64), reservationCap: 8 },
    })).rejects.toThrow('PULSE_PILOT_SCOPE_DENIED')
  })

  it('requires one to eight bounded active monitor questions and rejects non-compliant historical candidates', async () => {
    setPilot()
    const ninth = await addPrompt(CLIENT_B, 'Ninth question')
    await expect(createOrResumeRun(scope(CLIENT_B), { scanWeek: WEEK, manifest: MANIFEST })).rejects.toThrow('PULSE_PILOT_SCOPE_DENIED')
    await q('update prompt_bank set is_active=false where id=$1', [ninth])
    expect(await createOrResumeRun(scope(CLIENT_B), { scanWeek: WEEK, manifest: MANIFEST })).not.toBeNull()

    await addPrompt(CLIENT_A, 'x'.repeat(4001))
    await q("update prompt_bank set is_active=false where client_id=$1 and char_length(question)=4001", [CLIENT_A])
    await addPrompt(CLIENT_A, 'y'.repeat(4001))
    await expect(createOrResumeRun(scope(CLIENT_A), { scanWeek: WEEK, manifest: MANIFEST })).rejects.toThrow('PULSE_PILOT_SCOPE_DENIED')
    await q("update prompt_bank set question='Reasonable question' where client_id=$1 and char_length(question)=4001", [CLIENT_A])

    const week = '2026-12-21'
    const legacyRun = randomUUID()
    await q(`insert into pulse_runs(id,account_id,client_id,scan_week,manifest,purpose,status)
      values($1,$2,$3,$4::date,$5::jsonb,'canonical','queued')`,
    [legacyRun, ACCOUNT, CLIENT_B, week, JSON.stringify({ brand: { name: 'Fixture Brand', competitors: [] }, items: [
      { promptId: randomUUID(), question: 'Q1', platform: PILOT_PLATFORM, model: PILOT_MODEL },
      { promptId: randomUUID(), question: 'Q2', platform: 'gpt-4o', model: 'openai/gpt-4o' },
    ] })])
    await expect(createOrResumeRun(scope(CLIENT_B), { scanWeek: week, manifest: MANIFEST })).rejects.toThrow('PULSE_PILOT_SCOPE_DENIED')

    const compliantWeek = '2026-12-28'
    const compliantRun = randomUUID()
    await q(`insert into pulse_runs(id,account_id,client_id,scan_week,manifest,purpose,status)
      values($1,$2,$3,$4::date,$5::jsonb,'canonical','queued')`,
    [compliantRun, ACCOUNT, CLIENT_B, compliantWeek, JSON.stringify({ brand: { name: 'Fixture Brand', competitors: [] }, items: Array.from({ length: 8 }, (_, i) => ({ promptId: randomUUID(), question: `Q${i}`, platform: PILOT_PLATFORM, model: PILOT_MODEL })) })])
    expect((await createOrResumeRun(scope(CLIENT_B), { scanWeek: compliantWeek, manifest: MANIFEST }))?.id).toBe(compliantRun)
  })

  it('keeps pre-pilot behavior unrestricted when no pilot or pause variable is configured', async () => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    expect(pulseExecutionGate()).toEqual({ state: 'unrestricted' })
    const run = await createOrResumeRun(scope(CLIENT_C), { scanWeek: WEEK, manifest: MANIFEST })
    expect(run).not.toBeNull()
  })
})

describe('pilot durable budget', () => {
  it('reserves collection ceilings at claim time, settles positive costs, and holds zero or missing costs', async () => {
    const startAt = setPilot()
    const run = (await createOrResumeRun(scope(CLIENT_A), { scanWeek: WEEK, manifest: MANIFEST }))!
    let position = await budget(startAt)
    expect(position).toMatchObject({ collectionAttempts: 0, committedMicros: 0, remainingMicros: 25_000_000 })
    expect(position.collectionSlots).toBe(83)
    expect(position.classificationSlots).toBe(500)

    const leases = await claimDueItems(scope(CLIENT_A), run.id, { owner: 'worker', leaseUntil: new Date(Date.now() + 60_000), limit: 15 })
    expect(leases).toHaveLength(8)
    expect(leases.every(lease => lease.platform === PILOT_PLATFORM && lease.model === PILOT_MODEL)).toBe(true)
    position = await budget(startAt)
    expect(position.collectionAttempts).toBe(8)
    expect(position.heldMicros).toBe(8 * 300_000)
    expect(position.knownMicros).toBe(0)
    expect(position.collectionSlots).toBe(75)

    expect(await commitAttempt(leases[0], { kind: 'succeeded', evidence: evidence(0.012345) })).toBe('committed')
    position = await budget(startAt)
    expect(position.knownMicros).toBe(12_345)
    expect(position.heldMicros).toBe(7 * 300_000)
    expect(position.collectionSlots).toBe(76)

    const beforeZero = position
    expect(await commitAttempt(leases[1], { kind: 'succeeded', evidence: evidence(0) })).toBe('committed')
    position = await budget(startAt)
    expect(position).toMatchObject({
      knownMicros: beforeZero.knownMicros, heldMicros: beforeZero.heldMicros, committedMicros: beforeZero.committedMicros,
    })
    expect(await commitAttempt(leases[2], { kind: 'succeeded', evidence: evidence(null) })).toBe('committed')
    expect((await budget(startAt)).committedMicros).toBe(beforeZero.committedMicros)
  })

  it('stops claims at the last full slot and blocks classification when no slot remains', async () => {
    const startAt = setPilot()
    const runA = (await createOrResumeRun(scope(CLIENT_A), { scanWeek: WEEK, manifest: MANIFEST }))!
    const runB = (await createOrResumeRun(scope(CLIENT_B), { scanWeek: WEEK, manifest: MANIFEST }))!
    const leasesA = await claimDueItems(scope(CLIENT_A), runA.id, { owner: 'worker', leaseUntil: new Date(Date.now() + 60_000), limit: 15 })
    for (const lease of leasesA) await commitAttempt(lease, { kind: 'succeeded', evidence: evidence(0.0001) })
    await burnUnknownCollectionAttempts(CLIENT_A, 41)
    await burnUnknownCollectionAttempts(CLIENT_B, 41)
    let position = await budget(startAt)
    // 8 known answers ($0.0008) + 82 held collection ceilings ($24.60).
    expect(position.committedMicros).toBe(800 + 82 * 300_000)
    expect(position.collectionSlots).toBe(1)
    expect(position.classificationSlots).toBe(7)

    const claimedB = await claimDueItems(scope(CLIENT_B), runB.id, { owner: 'worker', leaseUntil: new Date(Date.now() + 60_000), limit: 15 })
    expect(claimedB).toHaveLength(1)
    position = await budget(startAt)
    expect(position.committedMicros).toBe(800 + 83 * 300_000)
    expect(position.collectionSlots).toBe(0)
    expect(position.classificationSlots).toBe(1)
    expect(await claimDueItems(scope(CLIENT_B), runB.id, { owner: 'worker', leaseUntil: new Date(Date.now() + 60_000), limit: 15 })).toEqual([])

    const classifications = await claimClassifications(scope(CLIENT_A), runA.id, Date.now() + 45_000)
    expect(classifications).toHaveLength(1)
    position = await budget(startAt)
    expect(position.classificationAttempts).toBe(1)
    expect(position.collectionSlots).toBe(0)
    expect(position.classificationSlots).toBe(0)
    expect(await claimClassifications(scope(CLIENT_A), runA.id, Date.now() + 45_000)).toEqual([])
  })

  it('counts retries and interrupted unknown outcomes against the budget', async () => {
    const startAt = setPilot()
    const run = (await createOrResumeRun(scope(CLIENT_A), { scanWeek: WEEK, manifest: MANIFEST }))!
    const first = await claimDueItems(scope(CLIENT_A), run.id, { owner: 'worker', leaseUntil: new Date(Date.now() + 60_000), limit: 15 })
    expect(first).toHaveLength(8)
    expect(await commitAttempt(first[0], { kind: 'failed', errorCode: 'SYNTHETIC_PROVIDER_FAILURE' })).toBe('committed')
    await q(`update pulse_run_items set next_attempt_at = now() - interval '1 second' where id = $1`, [first[0].id])
    const second = await claimDueItems(scope(CLIENT_A), run.id, { owner: 'worker2', leaseUntil: new Date(Date.now() + 60_000), limit: 15 })
    expect(second).toHaveLength(1)
    expect(second[0].id).toBe(first[0].id)
    expect(second[0].attempt).toBe(2)
    const attempts = await q(`select collection_status, error_code, cost_usd from pulse_item_attempts where item_id=$1 order by attempt_number`, [first[0].id])
    expect(attempts.map(row => row.collection_status)).toEqual(['failed', 'started'])
    expect(attempts[0].error_code).toBe('SYNTHETIC_PROVIDER_FAILURE')
    expect(attempts[0].cost_usd).toBeNull()
    const position = await budget(startAt)
    expect(position.collectionAttempts).toBe(9)
    expect(position.heldMicros).toBe(9 * 300_000)
    expect(await commitAttempt(second[0], { kind: 'succeeded', evidence: evidence(0.045678) })).toBe('committed')
    const settled = await budget(startAt)
    expect(settled.collectionAttempts).toBe(9)
    expect(settled.knownMicros).toBe(45_678)
    expect(settled.heldMicros).toBe(8 * 300_000)
  })

  it('settles a positive classification usage into the same shared commitment', async () => {
    const startAt = setPilot()
    const run = (await createOrResumeRun(scope(CLIENT_A), { scanWeek: WEEK, manifest: MANIFEST }))!
    const leases = await claimDueItems(scope(CLIENT_A), run.id, { owner: 'worker', leaseUntil: new Date(Date.now() + 60_000), limit: 15 })
    for (const lease of leases) await commitAttempt(lease, { kind: 'succeeded', evidence: evidence(0.0001) })
    const classifications = await claimClassifications(scope(CLIENT_A), run.id, Date.now() + 45_000)
    expect(classifications).toHaveLength(5)
    const before = await budget(startAt)
    expect(before.classificationAttempts).toBe(5)
    expect(before.classificationHeldMicros).toBe(5 * 50_000)
    expect(before.classificationKnownMicros).toBe(0)
    const result = {
      classificationStatus: 'classified', method: 'offline-fixture', version: '2026-12-05.v8',
      brandMentioned: true, sentiment: 'positive', mentionPosition: 0, competitorsMentioned: [], matchedText: [],
      providerUsage: { requestId: null, model: PILOT_MODEL, promptTokens: 10, completionTokens: 5, costUsd: 0.0042 },
    } as AnswerAnalysisV2
    expect(await commitClassification(classifications[0], result)).toBe(true)
    const after = await budget(startAt)
    expect(after.classificationKnownMicros).toBe(4_200)
    expect(after.classificationHeldMicros).toBe(4 * 50_000)
    expect(after.committedMicros).toBe(before.committedMicros - 50_000 + 4_200)
  })

  it('blocks creation, claims and classification while paused or after the 28-day window', async () => {
    setPilot()
    const run = (await createOrResumeRun(scope(CLIENT_A), { scanWeek: WEEK, manifest: MANIFEST }))!
    const leases = await claimDueItems(scope(CLIENT_A), run.id, { owner: 'worker', leaseUntil: new Date(Date.now() + 60_000), limit: 8 })
    for (const lease of leases) await commitAttempt(lease, { kind: 'succeeded', evidence: evidence(0.0001) })
    vi.stubEnv('PULSE_COLLECTION_PAUSED', '1')
    expect(pulseExecutionGate()).toEqual({ state: 'blocked', code: 'PULSE_COLLECTION_PAUSED' })
    expect(await claimDueItems(scope(CLIENT_A), run.id, { owner: 'worker', leaseUntil: new Date(Date.now() + 60_000), limit: 5 })).toEqual([])
    expect(await claimClassifications(scope(CLIENT_A), run.id, Date.now() + 45_000)).toEqual([])
    await expect(createOrResumeRun(scope(CLIENT_B), { scanWeek: WEEK, manifest: MANIFEST })).rejects.toThrow('PULSE_COLLECTION_PAUSED')

    vi.stubEnv('PULSE_COLLECTION_PAUSED', '0')
    const endedStart = setPilot(new Date(Date.now() - 29 * 24 * 60 * 60 * 1000).toISOString())
    expect(pulseExecutionGate()).toEqual({ state: 'blocked', code: 'PULSE_PILOT_ENDED' })
    expect(await claimDueItems(scope(CLIENT_B), (await q(`select id from pulse_runs where client_id=$1 limit 1`, [CLIENT_B]))[0]?.id as string ?? randomUUID(), { owner: 'worker', leaseUntil: new Date(Date.now() + 60_000), limit: 5 })).toEqual([])
    expect(endedStart).toBeTruthy()
  })
})
