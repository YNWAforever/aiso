import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Purpose isolation against local PostgreSQL with the real ledger migrations.
const state = vi.hoisted(() => ({ pg: null as PGlite | null, provider: vi.fn(), afterClaim: null as (() => void) | null }))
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
vi.mock('@/lib/openrouter', async original => ({
  ...await original<typeof import('@/lib/openrouter')>(),
  callOpenRouterWithEvidence: state.provider,
}))
vi.mock('@/lib/pulse/analysis', () => ({
  analyseAnswer: async () => ({
    classificationStatus: 'classified', method: 'offline-fixture', version: '2026-12-05.v8',
    brandMentioned: false, sentiment: 'unknown', mentionPosition: null, competitorsMentioned: [], matchedText: [],
  }),
}))
vi.mock('@/lib/pulse/runs/store', async original => {
  const actual = await original<typeof import('@/lib/pulse/runs/store')>()
  return {
    ...actual,
    claimDueItems: async (...args: Parameters<typeof actual.claimDueItems>) => {
      const result = await actual.claimDueItems(...args)
      state.afterClaim?.()
      return result
    },
  }
})

import { ANALYSIS_VERSION } from '@/lib/pulse/analysis-fallback'
import { db } from '@/lib/db'
import { claimDueItems, commitAttempt, createOrResumeRun } from '@/lib/pulse/runs/store'
import { hasDueItems, listPendingRunPage, unblockConfiguredItems } from '@/lib/pulse/runs/queue'
import { consumeDuePulseWork } from '@/lib/pulse/runs/worker'
import { advanceAcceptedPulse } from '@/lib/pulse/runs/continuation'
import { processLeasedItem, runPulseChunk } from '@/lib/pulse/runs/service'
import { claimClassifications } from '@/lib/pulse/runs/classification'
import { readUserPulseOptions, readUserPulseRun } from '@/lib/pulse/runs/user-dispatch'
import { webSearchAllowance } from '@/lib/pulse/grounding'
import { pulseManifestFor } from '@/lib/pulse/manifest'
import { currentScanWeek } from '@/lib/pulse/schedule'

const ACCOUNT = '10000000-0000-4000-8000-000000000001'
const CLIENT = '20000000-0000-4000-8000-000000000001'
const PROMPT = '30000000-0000-4000-8000-000000000001'
const WEEK = currentScanWeek()
const BASELINE_WEEK = new Date(Date.parse(`${WEEK}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10)
const MODEL = 'google/gemini-3.8-flash'
const scope = { accountId: ACCOUNT, clientId: CLIENT }
const snapshot = { question: 'Which service leads?', language: 'en', market: 'HK', contextVersion: '2026-10-03.v1', category: null }
const brand = { name: 'Fixture Brand', competitors: [], competitorRefs: [], industry: null, domain: 'fixture.example' }
const noneProvenance = {
  collector: 'openrouter_api', collectorVersion: '2026-10-03.v1', classifierVersion: ANALYSIS_VERSION,
  grounding: 'none', searchEvidence: { requested: 'none', execution: 'unknown', basis: 'request-only' },
}
const webProvenance = {
  collector: 'openrouter_api', collectorVersion: '2026-10-03.v1', classifierVersion: ANALYSIS_VERSION,
  grounding: 'web', searchEvidence: { requested: 'web', execution: 'unknown', basis: 'request-only' },
}
const nativeProvenance = {
  collector: 'serpapi', collectorVersion: '2026-10-03.v1', classifierVersion: ANALYSIS_VERSION,
  grounding: 'native', searchEvidence: { requested: 'native', execution: 'confirmed', basis: 'provider-search-event' },
}

const q = (text: string, values: unknown[] = []) => state.pg!.query<Record<string, unknown>>(text, values).then(result => result.rows)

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
      category text,language text,market text,is_active boolean default true,created_at timestamptz default now());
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
  for (const file of ['057_pulse_run_ledger.sql', '058_pulse_classification_repair.sql', '060_provider_citations.sql',
    '061_competitors.sql', '062_pulse_grounding.sql', '063_search_execution_evidence.sql', '065_pulse_run_identity_and_repair.sql',
    '066_pulse_attempt_grounding_grant.sql', '067_user_pulse_intents.sql', '110_pulse_ai_overview_absent.sql',
    '111_pulse_collection_outcome.sql', '112_pulse_decline_run_scope.sql', '113_pulse_legacy_aio_dispatch.sql',
    '119_pulse_mention_conflicts.sql', '121_citation_outreach.sql', '126_answer_evidence_rechecks.sql',
    '132_grounded_search_reservations.sql']) {
    await state.pg.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'))
  }
})
afterAll(async () => { await state.pg?.close() })
afterEach(() => vi.unstubAllEnvs())

beforeEach(async () => {
  state.afterClaim = null
  vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
  vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
  vi.stubEnv('FEATURE_PULSE_GROUNDING', '0')
  vi.stubEnv('OPENROUTER_API_KEY', 'offline-provider-fixture')
  state.provider.mockReset().mockImplementation(async (options: { model: string }) => ({
    answer: 'An offline recheck answer.', actualModel: options.model, requestId: null,
    promptTokens: 1, completionTokens: 1, costUsd: null, httpStatus: 200,
  }))
  await state.pg!.exec('truncate accounts cascade')
  await q("insert into accounts(id,plan,status,stripe_subscription_id) values($1,'pro','active','sub_fixture')", [ACCOUNT])
  await q("insert into clients(id,account_id,brand_name,domain,industry,status,competitors) values($1,$2,'Fixture Brand','fixture.example',null,'active','{}')", [CLIENT, ACCOUNT])
  await q("insert into prompt_bank(id,client_id,question,language,market) values($1,$2,'Which service leads?','en','HK')", [PROMPT, CLIENT])
  await q("insert into client_entities(client_id,account_id,display_name,aliases,revision) values($1,$2,'Fixture Brand','[\"Fixture\"]',1)", [CLIENT, ACCOUNT])
})

async function seedRecheck(options: {
  provenance?: Record<string, unknown> | null
  platform?: string
  model?: string
  subject?: boolean
  reservationUnits?: number
  grounding?: 'none' | 'native' | 'web'
  identity?: unknown
  baselineBrand?: unknown
} = {}) {
  const platform = options.platform ?? 'gemini-flash'
  const model = options.model ?? MODEL
  const provenance = options.provenance === undefined
    ? options.grounding === 'web' ? webProvenance : options.grounding === 'native' ? nativeProvenance : noneProvenance
    : options.provenance
  const baselineRunId = randomUUID(), baselineItemId = randomUUID(), baselineAttemptId = randomUUID()
  const runId = randomUUID(), itemId = randomUUID(), recheckId = randomUUID()
  const workItemId = randomUUID(), versionId = randomUUID(), deliveryId = randomUUID(), liveCheckId = randomUUID()
  const contentHash = 'a'.repeat(64)
  const manifest = { version: 'answer-recheck.v1', brand, items: [{ promptId: PROMPT, ...snapshot, platform, model }] }
  await q(`insert into pulse_runs(id,account_id,client_id,scan_week,manifest,purpose,intent_key,status,created_at)
    values($1,$2,$3,$4::date,$5::jsonb,'retest',$6,'completed',now()-interval '30 days')`,
  [baselineRunId, ACCOUNT, CLIENT, BASELINE_WEEK, JSON.stringify({ version: '2026-10-26.v1', brand, items: [] }), `baseline-${baselineRunId}`])
  await q(`insert into pulse_run_items(id,run_id,account_id,client_id,prompt_snapshot_id,snapshot,platform,model_id,status,attempt_count,classification_status)
    values($1,$2,$3,$4,$5,$6::jsonb,$7,$8,'succeeded',1,'classified')`,
  [baselineItemId, baselineRunId, ACCOUNT, CLIENT, PROMPT, JSON.stringify(snapshot), platform, model])
  await q(`insert into pulse_item_attempts(id,item_id,account_id,client_id,attempt_number,lease_token,fence,requested_model,actual_model,
      collection_status,accepted,finished_at,raw_answer,classifier_method,classifier_version)
    values($1,$2,$3,$4,1,gen_random_uuid(),1,$5,$5,'succeeded',true,now()-interval '2 hours','Baseline answer','offline-fixture',$6)`,
  [baselineAttemptId, baselineItemId, ACCOUNT, CLIENT, model, ANALYSIS_VERSION])
  await q('update pulse_run_items set accepted_attempt_id=$1 where id=$2', [baselineAttemptId, baselineItemId])
  await q(`insert into pulse_runs(id,account_id,client_id,scan_week,manifest,purpose,status)
    values($1,$2,$3,$4::date,$5::jsonb,'recheck','queued')`, [runId, ACCOUNT, CLIENT, WEEK, JSON.stringify(manifest)])
  await q(`insert into pulse_run_items(id,run_id,account_id,client_id,prompt_snapshot_id,snapshot,platform,model_id)
    values($1,$2,$3,$4,$5,$6::jsonb,$7,$8)`, [itemId, runId, ACCOUNT, CLIENT, PROMPT, JSON.stringify(snapshot), platform, model])
  await q(`insert into pulse_run_reservations(run_id,account_id,client_id,scan_week,reserved_units)
    values($1,$2,$3,$4::date,$5)`, [runId, ACCOUNT, CLIENT, WEEK, options.reservationUnits ?? 1])
  await q(`insert into work_item_versions(account_id,client_id,work_item_id,id,content_hash) values($1,$2,$3,$4,$5)`,
    [ACCOUNT, CLIENT, workItemId, versionId, contentHash])
  await q(`insert into work_item_delivery_events(account_id,client_id,work_item_id,version_id,content_hash,id,kind)
    values($1,$2,$3,$4,$5,$6,'attest')`, [ACCOUNT, CLIENT, workItemId, versionId, contentHash, deliveryId])
  await q(`insert into site_edit_live_checks(id,account_id,version_id,content_hash) values($1,$2,$3,$4)`,
    [liveCheckId, ACCOUNT, versionId, contentHash])
  await q(`insert into work_item_answer_rechecks(id,account_id,client_id,work_item_id,version_id,content_hash,
      delivery_event_id,live_check_id,actor_id,run_id,request_id,plan_fingerprint,scan_week,reserved_units)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::date,$14)`,
  [recheckId, ACCOUNT, CLIENT, workItemId, versionId, contentHash, deliveryId, liveCheckId, randomUUID(), runId,
    randomUUID(), 'b'.repeat(64), WEEK, options.reservationUnits ?? 1])
  if (options.subject !== false) {
    await q(`insert into work_item_answer_recheck_subjects(recheck_id,run_id,account_id,client_id,ordinal,question,platform,
        baseline_observation_id,baseline_run_id,baseline_run_item_id,baseline_attempt_id,baseline_mentioned,
        baseline_recorded_at,baseline_scan_week,baseline_finished_at,baseline_snapshot,baseline_provenance,
        prompt_snapshot_id,model_id,baseline_actual_model,baseline_identity,baseline_brand,scheduled,run_item_id)
      values($1,$2,$3,$4,1,$5,$6,$7,$8,$9,$10,false,now()-interval '2 hours',$11::date,now()-interval '90 minutes',
        $12::jsonb,$13::jsonb,$14,$15,$16,$17::jsonb,$18::jsonb,true,$19)`,
    [recheckId, runId, ACCOUNT, CLIENT, snapshot.question, platform, randomUUID(), baselineRunId, baselineItemId,
      baselineAttemptId, BASELINE_WEEK, JSON.stringify(snapshot), JSON.stringify(provenance), PROMPT, model, model,
      JSON.stringify(options.identity ?? { name: 'Baseline Brand', aliases: ['Baseline'], revision: 1 }),
      JSON.stringify(options.baselineBrand ?? brand), itemId])
  }
  return { runId, itemId, recheckId, baselineRunId, baselineItemId, baselineAttemptId }
}

async function markSucceeded(itemId: string, model: string) {
  const attemptId = randomUUID()
  await q(`insert into pulse_item_attempts(id,item_id,account_id,client_id,attempt_number,lease_token,fence,requested_model,actual_model,
      collection_status,accepted,finished_at,raw_answer,grounding)
    values($1,$2,$3,$4,1,gen_random_uuid(),1,$5,$5,'succeeded',true,now(),'Recheck answer',$6)`,
  [attemptId, itemId, ACCOUNT, CLIENT, model, 'none'])
  await q(`update pulse_run_items set status='succeeded',attempt_count=1,accepted_attempt_id=$1,classification_status='unknown',
      classification_attempt_count=0,classification_next_at=now()-interval '1 minute',classification_lease_token=null,classification_lease_until=null
    where id=$2`, [attemptId, itemId])
}

const dueRun = (runId: string, allowedPlatforms: string[]) => ({
  accountId: ACCOUNT, clientId: CLIENT, id: runId, scanWeek: WEEK, allowedPlatforms, purpose: 'recheck' as const,
})

describe('recheck purpose isolation', () => {
  it('lists and processes a recheck run only with its live flag, with no mutation while off', async () => {
    const recheck = await seedRecheck()
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '0')
    expect((await listPendingRunPage(null)).runs.map(run => run.id)).not.toContain(recheck.runId)
    expect(await claimDueItems(scope, recheck.runId, { owner: 'fixture', leaseUntil: new Date(Date.now() + 60_000), limit: 1 })).toEqual([])
    const off = await consumeDuePulseWork({ mode: 'repair', owner: 'fixture', deadlineAt: Date.now() + 45_000 })
    expect(off.runIds).toEqual([])
    expect(state.provider).not.toHaveBeenCalled()
    expect(await q('select status,attempt_count,accepted_attempt_id from pulse_run_items where id=$1', [recheck.itemId]))
      .toEqual([{ status: 'queued', attempt_count: 0, accepted_attempt_id: null }])
    expect(await q('select count(*)::int as n from pulse_item_attempts where item_id=$1', [recheck.itemId])).toEqual([{ n: 0 }])

    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    expect((await listPendingRunPage(null)).runs.map(run => run.id)).toContain(recheck.runId)
    const repaired = await consumeDuePulseWork({ mode: 'repair', owner: 'fixture', deadlineAt: Date.now() + 45_000 })
    expect(repaired.runIds).toContain(recheck.runId)
    expect(state.provider).toHaveBeenCalledTimes(1)
    expect(await q('select status,classification_status from pulse_run_items where id=$1', [recheck.itemId]))
      .toEqual([{ status: 'succeeded', classification_status: 'classified' }])
    expect(await q('select count(*)::int as n from pulse_metrics')).toEqual([{ n: 0 }])
    expect(await q('select count(*)::int as n from pulse_weekly_summary')).toEqual([{ n: 0 }])
  })

  it('projects no recheck metric or declined row while canonical still projects', async () => {
    const recheck = await seedRecheck()
    const [lease] = await claimDueItems(scope, recheck.runId, { owner: 'fixture', leaseUntil: new Date(Date.now() + 60_000), limit: 1 })
    expect(lease).toMatchObject({ id: recheck.itemId, runPurpose: 'recheck', recheck: { baselineProvenance: expect.objectContaining({ grounding: 'none' }) } })
    expect(await commitAttempt(lease, { kind: 'succeeded', evidence: {
      answer: 'Recheck answer', actualModel: lease.model, requestId: null, promptTokens: 1, completionTokens: 1, costUsd: null, httpStatus: 200,
    } })).toBe('committed')
    expect(await q('select status from pulse_run_items where id=$1', [recheck.itemId])).toEqual([{ status: 'succeeded' }])
    expect(await q('select count(*)::int as n from pulse_metrics')).toEqual([{ n: 0 }])

    const absentRecheck = await seedRecheck()
    const [absentLease] = await claimDueItems(scope, absentRecheck.runId, { owner: 'fixture', leaseUntil: new Date(Date.now() + 60_000), limit: 1 })
    expect(await commitAttempt(absentLease, { kind: 'absent' })).toBe('committed')
    expect(await q('select count(*)::int as n from pulse_metrics')).toEqual([{ n: 0 }])

    const canonical = await createOrResumeRun(scope, { scanWeek: WEEK, manifest: pulseManifestFor(['gemini-flash']) })
    const [canonicalLease] = await claimDueItems(scope, canonical!.id, { owner: 'fixture', leaseUntil: new Date(Date.now() + 60_000), limit: 1 })
    expect(await commitAttempt(canonicalLease, { kind: 'succeeded', evidence: {
      answer: 'Canonical answer', actualModel: canonicalLease.model, requestId: null, promptTokens: 1, completionTokens: 1, costUsd: null, httpStatus: 200,
    } })).toBe('committed')
    expect(await q('select count(*)::int as n from pulse_metrics where run_item_id=$1', [canonicalLease.id])).toEqual([{ n: 1 }])

    const retest = await createOrResumeRun(scope, { scanWeek: WEEK, manifest: pulseManifestFor(['gemini-flash']),
      intent: { kind: 'retest', intentKey: 'ledger-retest-1', sourceRunId: canonical!.id } })
    const [retestLease] = await claimDueItems(scope, retest!.id, { owner: 'fixture', leaseUntil: new Date(Date.now() + 60_000), limit: 1 })
    expect(await commitAttempt(retestLease, { kind: 'succeeded', evidence: {
      answer: 'Retest answer', actualModel: retestLease.model, requestId: null, promptTokens: 1, completionTokens: 1, costUsd: null, httpStatus: 200,
    } })).toBe('committed')
    expect(await q('select count(*)::int as n from pulse_metrics where run_item_id=$1', [retestLease.id])).toEqual([{ n: 1 }])
  })

  it('excludes recheck reservations from monitoring allowance, latest run, run detail and manual quota', async () => {
    vi.stubEnv('PULSE_USER_ANSWERS_PER_WEEK', '10')
    const canonical = await createOrResumeRun(scope, { scanWeek: WEEK, manifest: pulseManifestFor(['gemini-flash']) })
    const before = await readUserPulseOptions(scope)
    expect(before.latest?.id).toBe(canonical!.id)
    const recheck = await seedRecheck({ reservationUnits: 10 })
    const after = await readUserPulseOptions(scope)
    expect(after.remaining).toBe(before.remaining)
    expect(after.latest?.id).toBe(canonical!.id)
    expect(await readUserPulseRun(scope, recheck.runId)).toBeNull()

    const retest = await createOrResumeRun(scope, {
      scanWeek: WEEK, manifest: pulseManifestFor(['gemini-flash']),
      intent: { kind: 'retest', intentKey: 'manual-retest-1', sourceRunId: canonical!.id },
      dispatch: { requestHash: 'manual-retest-hash', reservationCap: before.remaining - 4 },
    })
    expect(retest).toMatchObject({ purpose: 'retest' })
    expect((await readUserPulseOptions(scope)).remaining).toBe(before.remaining - 1)
  })

  it('continues an accepted recheck only with the flag on and never summarizes it', async () => {
    const recheck = await seedRecheck()
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '0')
    await advanceAcceptedPulse({ accountId: ACCOUNT, clientId: CLIENT, runId: recheck.runId }, 1)
    expect(state.provider).not.toHaveBeenCalled()
    expect(await q('select status,attempt_count from pulse_run_items where id=$1', [recheck.itemId]))
      .toEqual([{ status: 'queued', attempt_count: 0 }])
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    await advanceAcceptedPulse({ accountId: ACCOUNT, clientId: CLIENT, runId: recheck.runId }, 1)
    expect(state.provider).toHaveBeenCalledTimes(1)
    expect(state.provider.mock.calls[0][0]).toMatchObject({ model: MODEL, webSearch: false })
    expect(await q('select status,classification_status from pulse_run_items where id=$1', [recheck.itemId]))
      .toEqual([{ status: 'succeeded', classification_status: 'classified' }])
    expect(await q('select count(*)::int as n from pulse_metrics')).toEqual([{ n: 0 }])
    expect(await q('select count(*)::int as n from pulse_weekly_summary')).toEqual([{ n: 0 }])
    expect(await q('select status from pulse_runs where id=$1', [recheck.runId])).toEqual([{ status: 'completed' }])

    const next = await seedRecheck()
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '0')
    await expect(runPulseChunk(scope, { runId: next.runId, scanWeek: WEEK, platforms: ['gemini-flash'], limit: 5, deadlineAt: Date.now() + 45_000 }))
      .rejects.toThrow('Run scope unavailable')
    expect(await q('select status from pulse_run_items where id=$1', [next.itemId])).toEqual([{ status: 'queued' }])
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    const chunk = await runPulseChunk(scope, { runId: next.runId, scanWeek: WEEK, platforms: ['gemini-flash'], limit: 5, deadlineAt: Date.now() + 45_000 })
    expect(chunk.summary).toBeNull()
    expect(chunk.coverage.status).toBe('completed')
    expect(await q('select count(*)::int as n from pulse_weekly_summary')).toEqual([{ n: 0 }])
  })

  it('replays web grounding only with pulse_grounding and outside the generic web allowance', async () => {
    vi.stubEnv('PULSE_GROUNDED_ANSWERS_PER_WEEK', '1')
    vi.stubEnv('FEATURE_PULSE_GROUNDING', '1')
    const canonical = await createOrResumeRun(scope, { scanWeek: WEEK, manifest: pulseManifestFor(['gemini-flash']) })
    const [canonicalLease] = await claimDueItems(scope, canonical!.id, { owner: 'fixture', leaseUntil: new Date(Date.now() + 60_000), limit: 1 })
    await commitAttempt(canonicalLease, { kind: 'succeeded', evidence: {
      answer: 'Grounded monitoring answer', actualModel: canonicalLease.model, requestId: null, promptTokens: 1, completionTokens: 1,
      costUsd: null, httpStatus: 200, grounding: 'web', searchEvidence: { requested: 'web', execution: 'unknown', basis: 'request-only' },
    } })
    expect(await webSearchAllowance(db(), ACCOUNT, WEEK)).toMatchObject({ allowed: false, used: 1, cap: 1 })

    const webRecheck = await seedRecheck({ provenance: webProvenance })
    const [webLease] = await claimDueItems(scope, webRecheck.runId, { owner: 'fixture', leaseUntil: new Date(Date.now() + 60_000), limit: 1 })
    await processLeasedItem(webLease, Date.now() + 45_000)
    expect(state.provider).toHaveBeenCalledTimes(1)
    expect(state.provider.mock.calls[0][0]).toMatchObject({ webSearch: true })
    expect(await q('select grounding from pulse_item_attempts where item_id=$1', [webRecheck.itemId])).toEqual([{ grounding: 'web' }])
    expect(await webSearchAllowance(db(), ACCOUNT, WEEK)).toMatchObject({ allowed: false, used: 1, cap: 1 })

    vi.stubEnv('FEATURE_PULSE_GROUNDING', '0')
    state.provider.mockClear()
    const closed = await seedRecheck({ provenance: webProvenance })
    const [closedLease] = await claimDueItems(scope, closed.runId, { owner: 'fixture', leaseUntil: new Date(Date.now() + 60_000), limit: 1 })
    await processLeasedItem(closedLease, Date.now() + 45_000)
    expect(state.provider).not.toHaveBeenCalled()
    expect(await q('select i.status,a.error_code from pulse_run_items i join pulse_item_attempts a on a.item_id=i.id where i.id=$1', [closed.itemId]))
      .toEqual([{ status: 'blocked', error_code: 'PULSE_CONTEXT_UNCONFIRMED' }])
  })

  it('blocks missing lineage, legacy Google models and downgraded platforms without a provider call', async () => {
    state.provider.mockClear()
    const missing = await seedRecheck({ subject: false })
    const [missingLease] = await claimDueItems(scope, missing.runId, { owner: 'fixture', leaseUntil: new Date(Date.now() + 60_000), limit: 1 })
    await processLeasedItem(missingLease, Date.now() + 45_000)
    expect(state.provider).not.toHaveBeenCalled()
    expect(await q('select status from pulse_run_items where id=$1', [missing.itemId])).toEqual([{ status: 'blocked' }])

    const unsupported = await seedRecheck({ provenance: {
      ...noneProvenance, grounding: 'native', searchEvidence: { requested: 'native', execution: 'unknown', basis: 'request-only' },
    } })
    const [unsupportedLease] = await claimDueItems(scope, unsupported.runId, { owner: 'fixture', leaseUntil: new Date(Date.now() + 60_000), limit: 1 })
    await processLeasedItem(unsupportedLease, Date.now() + 45_000)
    expect(state.provider).not.toHaveBeenCalled()
    expect(await q('select status from pulse_run_items where id=$1', [unsupported.itemId])).toEqual([{ status: 'blocked' }])

    const legacy = await seedRecheck({ platform: 'google-aio', model: 'dataforseo-google-aio', provenance: nativeProvenance })
    const [legacyLease] = await claimDueItems(scope, legacy.runId, { owner: 'fixture', leaseUntil: new Date(Date.now() + 60_000), limit: 1 })
    await processLeasedItem(legacyLease, Date.now() + 45_000)
    expect(state.provider).not.toHaveBeenCalled()
    expect(await q('select status from pulse_run_items where id=$1', [legacy.itemId])).toEqual([{ status: 'blocked' }])

    const downgraded = await seedRecheck()
    await q("update accounts set status='cancelled' where id=$1", [ACCOUNT])
    const worker = await consumeDuePulseWork({ mode: 'repair', owner: 'fixture', deadlineAt: Date.now() + 45_000 })
    expect(worker.runIds).toContain(downgraded.runId)
    expect(state.provider).not.toHaveBeenCalled()
    expect(await q('select i.status,a.error_code from pulse_run_items i join pulse_item_attempts a on a.item_id=i.id where i.id=$1', [downgraded.itemId]))
      .toEqual([{ status: 'blocked', error_code: 'PLAN_HAS_NO_PLATFORMS' }])
  })
})

describe('recheck classifier due predicate', () => {
  it('reports a succeeded recheck item due only for an exact currently allowed pair under the live flag', async () => {
    const eligible = await seedRecheck()
    await markSucceeded(eligible.itemId, MODEL)
    expect(await hasDueItems(dueRun(eligible.runId, ['gemini-flash']))).toBe(true)
    expect(await hasDueItems(dueRun(eligible.runId, ['gpt-4o']))).toBe(false)
    expect(await hasDueItems(dueRun(eligible.runId, []))).toBe(false)

    const wrongModel = await seedRecheck({ model: 'google/gemini-2.0-legacy' })
    await markSucceeded(wrongModel.itemId, 'google/gemini-2.0-legacy')
    expect(await hasDueItems(dueRun(wrongModel.runId, ['gemini-flash']))).toBe(false)

    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '0')
    expect(await hasDueItems(dueRun(eligible.runId, ['gemini-flash']))).toBe(false)
  })

  it('excludes malformed lineage from recheck classifier work while preserving collection and ordinary runs', async () => {
    const missingLineage = await seedRecheck({ subject: false })
    await markSucceeded(missingLineage.itemId, MODEL)
    expect(await hasDueItems(dueRun(missingLineage.runId, ['gemini-flash']))).toBe(false)

    const malformed = await seedRecheck({
      identity: { name: 'Baseline Brand', aliases: ['ok', 42], revision: 1 },
      baselineBrand: { name: 'Fixture Brand', competitors: [], industry: null, competitorRefs: 'not-an-array' },
    })
    await markSucceeded(malformed.itemId, MODEL)
    expect(await hasDueItems(dueRun(malformed.runId, ['gemini-flash']))).toBe(false)

    const queued = await seedRecheck()
    expect(await hasDueItems(dueRun(queued.runId, ['gemini-flash']))).toBe(true)

    const canonical = await createOrResumeRun(scope, { scanWeek: WEEK, manifest: pulseManifestFor(['gemini-flash']) })
    await markSucceeded((await q('select id from pulse_run_items where run_id=$1', [canonical!.id]))[0]!.id as string, MODEL)
    await q("update pulse_run_items set platform='gpt-4o',model_id='openai/gpt-4o' where run_id=$1", [canonical!.id])
    expect(await hasDueItems({ ...scope, id: canonical!.id, scanWeek: WEEK, allowedPlatforms: ['gemini-flash'], purpose: 'canonical' })).toBe(true)
  })
})

describe('recheck header and reservation authorization', () => {
  it('keeps optional baseline industry aligned and admits an eligible persisted recheck attempt', async () => {
    const eligible = await seedRecheck({
      baselineBrand: { name: 'Fixture Brand', competitors: [], competitorRefs: [], domain: 'fixture.example' },
    })
    await markSucceeded(eligible.itemId, MODEL)
    expect(await hasDueItems(dueRun(eligible.runId, ['gemini-flash']))).toBe(true)
    expect((await listPendingRunPage(null)).runs.map(run => run.id)).toContain(eligible.runId)
    const leases = await claimClassifications(scope, eligible.runId, Date.now() + 45_000)
    expect(leases).toHaveLength(1)
    expect(leases[0]).toMatchObject({
      id: eligible.itemId, answer: 'Recheck answer', brandName: 'Baseline Brand',
      brandAliases: ['Baseline'], identityRevision: 1, competitors: [],
    })
    expect(await q('select classification_attempt_count, classification_status from pulse_run_items where id=$1', [eligible.itemId]))
      .toEqual([{ classification_attempt_count: 1, classification_status: 'unknown' }])
  })

  it('refuses missing, mismatched and over-committed reservations from inventory, claim, classification, continuation and chunk', async () => {
    const missingReservation = await seedRecheck()
    await q('delete from pulse_run_reservations where run_id=$1', [missingReservation.runId])
    const mismatchedUnits = await seedRecheck()
    await markSucceeded(mismatchedUnits.itemId, MODEL)
    await q('update pulse_run_reservations set reserved_units=reserved_units+1 where run_id=$1', [mismatchedUnits.runId])
    const mismatchedWeek = await seedRecheck()
    await markSucceeded(mismatchedWeek.itemId, MODEL)
    await q('update pulse_run_reservations set scan_week=scan_week+7 where run_id=$1', [mismatchedWeek.runId])
    const mismatchedHeaderWeek = await seedRecheck()
    await markSucceeded(mismatchedHeaderWeek.itemId, MODEL)
    await q('update work_item_answer_rechecks set scan_week=scan_week+7 where run_id=$1', [mismatchedHeaderWeek.runId])
    const overReserved = await seedRecheck()
    await q(`insert into pulse_run_items(id,run_id,account_id,client_id,prompt_snapshot_id,snapshot,platform,model_id)
      values($1,$2,$3,$4,$5,$6::jsonb,$7,$8)`,
    [randomUUID(), overReserved.runId, ACCOUNT, CLIENT, randomUUID(), JSON.stringify(snapshot), 'gemini-flash', MODEL])

    const invalid = [missingReservation, mismatchedUnits, mismatchedWeek, mismatchedHeaderWeek, overReserved]
    const listed = (await listPendingRunPage(null)).runs.map(run => run.id)
    for (const run of invalid) expect(listed).not.toContain(run.runId)

    expect(await claimDueItems(scope, missingReservation.runId, { owner: 'fixture', leaseUntil: new Date(Date.now() + 60_000), limit: 1 })).toEqual([])
    expect(await q('select status,attempt_count from pulse_run_items where id=$1', [missingReservation.itemId]))
      .toEqual([{ status: 'queued', attempt_count: 0 }])
    expect(await q('select count(*)::int as n from pulse_item_attempts where item_id=$1', [missingReservation.itemId])).toEqual([{ n: 0 }])

    for (const run of [mismatchedUnits, mismatchedWeek, mismatchedHeaderWeek, overReserved]) {
      expect(await hasDueItems(dueRun(run.runId, ['gemini-flash']))).toBe(false)
      expect(await claimClassifications(scope, run.runId, Date.now() + 45_000)).toEqual([])
      expect(await q('select classification_attempt_count,classification_status,classification_lease_token from pulse_run_items where id=$1', [run.itemId]))
        .toEqual([{ classification_attempt_count: 0, classification_status: 'unknown', classification_lease_token: null }])
      expect(await q('select count(*)::int as n from pulse_classification_attempts where item_id=$1', [run.itemId])).toEqual([{ n: 0 }])
      const direct = await processLeasedItem({
        ...scope, id: run.itemId, runId: run.runId, scanWeek: WEEK, token: randomUUID(), fence: 1, attempt: 1,
        attemptId: randomUUID(), platform: 'gemini-flash', model: MODEL, runPurpose: 'recheck',
        recheck: { baselineProvenance: noneProvenance }, snapshot, brand: { name: 'Fixture Brand', competitors: [], industry: null },
      }, Date.now() + 45_000, async () => { throw new Error('provider must not be called') })
      expect(direct).toBe('skipped')
    }

    state.provider.mockClear()
    await advanceAcceptedPulse({ accountId: ACCOUNT, clientId: CLIENT, runId: mismatchedUnits.runId }, 1)
    await advanceAcceptedPulse({ accountId: ACCOUNT, clientId: CLIENT, runId: missingReservation.runId }, 1)
    await expect(runPulseChunk(scope, { runId: mismatchedUnits.runId, scanWeek: WEEK, platforms: ['gemini-flash'], limit: 5, deadlineAt: Date.now() + 45_000 }))
      .rejects.toThrow('Run scope unavailable')
    expect(state.provider).not.toHaveBeenCalled()
    expect(await q('select classification_attempt_count,classification_status from pulse_run_items where id=$1', [mismatchedUnits.itemId]))
      .toEqual([{ classification_attempt_count: 0, classification_status: 'unknown' }])
  })

  it('keeps unreserved lease handling mutation-free while valid disabled leases settle recoverably', async () => {
    const blocked = await seedRecheck()
    await q("update pulse_run_items set status='blocked',attempt_count=1 where id=$1", [blocked.itemId])
    const blockedAttempt = randomUUID()
    await q(`insert into pulse_item_attempts(id,item_id,account_id,client_id,attempt_number,lease_token,fence,requested_model,
        collection_status,accepted,error_code)
      values($1,$2,$3,$4,1,gen_random_uuid(),1,$5,'blocked',false,'PLAN_HAS_NO_PLATFORMS')`,
    [blockedAttempt, blocked.itemId, ACCOUNT, CLIENT, MODEL])
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '0')
    await unblockConfiguredItems(dueRun(blocked.runId, ['gemini-flash']))
    expect(await q('select status,attempt_count from pulse_run_items where id=$1', [blocked.itemId])).toEqual([{ status: 'blocked', attempt_count: 1 }])
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    await q('delete from pulse_run_reservations where run_id=$1', [blocked.runId])
    await unblockConfiguredItems(dueRun(blocked.runId, ['gemini-flash']))
    expect(await q('select status,attempt_count from pulse_run_items where id=$1', [blocked.itemId])).toEqual([{ status: 'blocked', attempt_count: 1 }])

    const recover = await seedRecheck()
    await q("update pulse_run_items set status='blocked',attempt_count=1 where id=$1", [recover.itemId])
    await q(`insert into pulse_item_attempts(id,item_id,account_id,client_id,attempt_number,lease_token,fence,requested_model,
        collection_status,accepted,error_code)
      values($1,$2,$3,$4,1,gen_random_uuid(),1,$5,'blocked',false,'PLAN_HAS_NO_PLATFORMS')`,
    [randomUUID(), recover.itemId, ACCOUNT, CLIENT, MODEL])
    await unblockConfiguredItems(dueRun(recover.runId, ['gemini-flash']))
    expect(await q('select status from pulse_run_items where id=$1', [recover.itemId])).toEqual([{ status: 'queued' }])

    const invalidLease = await seedRecheck()
    const [unreservedLease] = await claimDueItems(scope, invalidLease.runId, { owner: 'fixture', leaseUntil: new Date(Date.now() + 60_000), limit: 1 })
    await q('delete from pulse_run_reservations where run_id=$1', [invalidLease.runId])
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '0')
    const collector = vi.fn(async () => { throw new Error('provider must not be called') })
    expect(await processLeasedItem(unreservedLease, Date.now() + 45_000, collector)).toBe('skipped')
    expect(collector).not.toHaveBeenCalled()
    expect(await q('select status,attempt_count,lease_token from pulse_run_items where id=$1', [invalidLease.itemId]))
      .toEqual([{ status: 'running', attempt_count: 1, lease_token: unreservedLease.token }])
    expect(await q('select collection_status,accepted from pulse_item_attempts where id=$1', [unreservedLease.attemptId]))
      .toEqual([{ collection_status: 'started', accepted: false }])

    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    const leased = await seedRecheck()
    const [lease] = await claimDueItems(scope, leased.runId, { owner: 'fixture', leaseUntil: new Date(Date.now() + 60_000), limit: 1 })
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '0')
    state.provider.mockClear()
    expect(await processLeasedItem(lease, Date.now() + 45_000, collector)).toBe('committed')
    expect(collector).not.toHaveBeenCalled()
    expect(await q('select status,attempt_count,lease_token from pulse_run_items where id=$1', [leased.itemId]))
      .toEqual([{ status: 'blocked', attempt_count: 1, lease_token: null }])
    expect(await q('select collection_status,accepted,error_code from pulse_item_attempts where id=$1', [lease.attemptId]))
      .toEqual([{ collection_status: 'blocked', accepted: true, error_code: 'PLAN_HAS_NO_PLATFORMS' }])
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    await advanceAcceptedPulse({ accountId: ACCOUNT, clientId: CLIENT, runId: leased.runId }, 1)
    expect(state.provider).toHaveBeenCalledTimes(1)
    expect(await q('select status,classification_status from pulse_run_items where id=$1', [leased.itemId]))
      .toEqual([{ status: 'succeeded', classification_status: 'classified' }])
  })

  it('skips disallowed classification-only recheck repair without partial coverage while authorized unblock resumes the run', async () => {
    const disallowed = await seedRecheck({ model: 'google/gemini-2.0-legacy' })
    await markSucceeded(disallowed.itemId, 'google/gemini-2.0-legacy')
    expect((await listPendingRunPage(null)).runs.map(run => run.id)).toContain(disallowed.runId)
    state.provider.mockClear()
    const skipped = await consumeDuePulseWork({ mode: 'repair', owner: 'fixture', deadlineAt: Date.now() + 45_000 })
    expect(state.provider).not.toHaveBeenCalled()
    expect(skipped).toMatchObject({ outcome: 'complete', unclassified: 0, remaining: 0, hasDue: false })
    expect(skipped.coverage[disallowed.runId]).toBeUndefined()
    expect(await q('select status from pulse_runs where id=$1', [disallowed.runId])).toEqual([{ status: 'queued' }])
    expect(await q('select classification_attempt_count,classification_status,classification_lease_token from pulse_run_items where id=$1', [disallowed.itemId]))
      .toEqual([{ classification_attempt_count: 0, classification_status: 'unknown', classification_lease_token: null }])
    expect(await q('select count(*)::int as n from pulse_classification_attempts where item_id=$1', [disallowed.itemId])).toEqual([{ n: 0 }])

    const recover = await seedRecheck()
    await q("update pulse_run_items set status='blocked',attempt_count=1 where id=$1", [recover.itemId])
    await q(`insert into pulse_item_attempts(id,item_id,account_id,client_id,attempt_number,lease_token,fence,requested_model,
        collection_status,accepted,error_code)
      values($1,$2,$3,$4,1,gen_random_uuid(),1,$5,'blocked',false,'PLAN_HAS_NO_PLATFORMS')`,
    [randomUUID(), recover.itemId, ACCOUNT, CLIENT, MODEL])
    state.provider.mockClear()
    const resumed = await consumeDuePulseWork({ mode: 'repair', owner: 'fixture', deadlineAt: Date.now() + 45_000 })
    expect(state.provider).toHaveBeenCalledTimes(1)
    expect(resumed.processed).toBeGreaterThanOrEqual(1)
    expect(await q('select status,classification_status from pulse_run_items where id=$1', [recover.itemId]))
      .toEqual([{ status: 'succeeded', classification_status: 'classified' }])
    expect(await q('select count(*)::int as n from pulse_metrics')).toEqual([{ n: 0 }])
    expect(await q('select count(*)::int as n from pulse_weekly_summary')).toEqual([{ n: 0 }])
    expect(await q('select classification_attempt_count from pulse_run_items where id=$1', [disallowed.itemId]))
      .toEqual([{ classification_attempt_count: 0 }])
  })

  it('settles a worker-claimed recheck lease on a post-claim flag flip and resumes after re-enable', async () => {
    const workerRun = await seedRecheck()
    state.afterClaim = () => vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '0')
    state.provider.mockClear()
    const first = await consumeDuePulseWork({ mode: 'repair', owner: 'fixture', deadlineAt: Date.now() + 45_000 })
    state.afterClaim = null
    expect(state.provider).not.toHaveBeenCalled()
    expect(first).toMatchObject({ outcome: 'complete' })
    expect(await q('select status,attempt_count,lease_token from pulse_run_items where id=$1', [workerRun.itemId]))
      .toEqual([{ status: 'blocked', attempt_count: 1, lease_token: null }])
    expect(await q('select attempt_number,collection_status,error_code from pulse_item_attempts where item_id=$1', [workerRun.itemId]))
      .toEqual([{ attempt_number: 1, collection_status: 'blocked', error_code: 'PLAN_HAS_NO_PLATFORMS' }])
    expect(await q('select count(*)::int as n from pulse_classification_attempts')).toEqual([{ n: 0 }])

    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    const resumed = await consumeDuePulseWork({ mode: 'repair', owner: 'fixture', deadlineAt: Date.now() + 45_000 })
    expect(state.provider).toHaveBeenCalledTimes(1)
    expect(resumed.processed).toBe(1)
    expect(await q('select status,classification_status from pulse_run_items where id=$1', [workerRun.itemId]))
      .toEqual([{ status: 'succeeded', classification_status: 'classified' }])
    expect(await q('select count(*)::int as n from pulse_metrics')).toEqual([{ n: 0 }])
    expect(await q('select count(*)::int as n from pulse_weekly_summary')).toEqual([{ n: 0 }])
  })

  it('settles a runPulseChunk-claimed recheck lease on a post-claim flag flip and resumes via continuation', async () => {
    const chunkRun = await seedRecheck()
    state.afterClaim = () => vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '0')
    state.provider.mockClear()
    const chunk = await runPulseChunk(scope, { runId: chunkRun.runId, scanWeek: WEEK, platforms: ['gemini-flash'], limit: 5, deadlineAt: Date.now() + 45_000 })
    state.afterClaim = null
    expect(state.provider).not.toHaveBeenCalled()
    expect(chunk.processed).toBe(1)
    expect(chunk.coverage.status).toBe('blocked')
    expect(await q('select status,attempt_count,lease_token from pulse_run_items where id=$1', [chunkRun.itemId]))
      .toEqual([{ status: 'blocked', attempt_count: 1, lease_token: null }])
    expect(await q('select attempt_number,collection_status,error_code from pulse_item_attempts where item_id=$1', [chunkRun.itemId]))
      .toEqual([{ attempt_number: 1, collection_status: 'blocked', error_code: 'PLAN_HAS_NO_PLATFORMS' }])

    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    await advanceAcceptedPulse({ accountId: ACCOUNT, clientId: CLIENT, runId: chunkRun.runId }, 1)
    expect(state.provider).toHaveBeenCalledTimes(1)
    expect(await q('select status,classification_status from pulse_run_items where id=$1', [chunkRun.itemId]))
      .toEqual([{ status: 'succeeded', classification_status: 'classified' }])
    expect(await q('select count(*)::int as n from pulse_metrics')).toEqual([{ n: 0 }])
    expect(await q('select count(*)::int as n from pulse_weekly_summary')).toEqual([{ n: 0 }])
  })
})

describe('recheck collection recovery', () => {
  it('reports an expired final running attempt as due and settles it blocked with outcome unknown without egress', async () => {
    const run = await seedRecheck()
    const token = randomUUID()
    await q("update pulse_run_items set status='running',attempt_count=3,lease_token=$1,lease_until=now()-interval '5 minutes',fence=3 where id=$2", [token, run.itemId])
    await q(`insert into pulse_item_attempts(id,item_id,account_id,client_id,attempt_number,lease_token,fence,requested_model,collection_status,accepted)
      values($1,$2,$3,$4,3,$5,3,$6,'started',false)`, [randomUUID(), run.itemId, ACCOUNT, CLIENT, token, MODEL])
    expect(await hasDueItems(dueRun(run.runId, ['gemini-flash']))).toBe(true)
    state.provider.mockClear()
    const result = await consumeDuePulseWork({ mode: 'repair', owner: 'fixture', deadlineAt: Date.now() + 45_000 })
    expect(state.provider).not.toHaveBeenCalled()
    expect(result).toMatchObject({ blocked: 1, outcome: 'blocked' })
    expect(await q('select status,attempt_count,lease_token from pulse_run_items where id=$1', [run.itemId]))
      .toEqual([{ status: 'blocked', attempt_count: 3, lease_token: null }])
    expect(await q('select attempt_number,collection_status,error_code from pulse_item_attempts where item_id=$1', [run.itemId]))
      .toEqual([{ attempt_number: 3, collection_status: 'interrupted', error_code: 'LEASE_EXPIRED_OUTCOME_UNKNOWN' }])
    expect(await q('select status from pulse_runs where id=$1', [run.runId])).toEqual([{ status: 'blocked' }])
  })
})
