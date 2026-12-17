import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  pg: null as PGlite | null,
  afterClaim: null as (() => Promise<void>) | null,
  queries: [] as string[],
}))

vi.mock('server-only', () => ({}))

vi.mock('@/lib/db', () => {
  type Query = { text: string; values: unknown[] }
  const sql = (parts: TemplateStringsArray, ...values: unknown[]) => {
    const text = parts.reduce((acc, part, index) => acc + (index ? `$${index}` : '') + part, '')
    const query: Query = { text, values }
    return {
      ...query,
      then: (onFulfilled: (rows: unknown[]) => unknown, onRejected: (error: unknown) => unknown) => {
        state.queries.push(query.text)
        return state.pg!.query<Record<string, unknown>>(query.text, query.values)
          .then(result => result.rows).then(onFulfilled, onRejected)
      },
    }
  }
  sql.transaction = async (queries: Query[]) => {
    const results = await state.pg!.transaction(async tx => {
      const rows: unknown[][] = []
      for (const query of queries) {
        state.queries.push(query.text)
        rows.push((await tx.query<Record<string, unknown>>(query.text, query.values)).rows)
      }
      return rows
    })
    const afterClaim = state.afterClaim
    state.afterClaim = null
    if (afterClaim) await afterClaim()
    return results
  }
  return { db: () => sql }
})

import { ANALYSIS_VERSION, coerceAnalysis } from '@/lib/pulse/analysis-fallback'
import type { analyseAnswer } from '@/lib/pulse/analysis'
import { claimClassifications, classifySavedAnswers, commitClassification } from '@/lib/pulse/runs/classification'

const accountId = '10000000-0000-4000-8000-000000000001'
const otherAccountId = '10000000-0000-4000-8000-000000000002'
const clientId = '20000000-0000-4000-8000-000000000001'
const otherClientId = '20000000-0000-4000-8000-000000000002'
const week = '2026-12-14'
const baselineWeek = '2026-12-07'
const secondBaselineWeek = '2026-11-30'
const platform = 'gemini-flash'
const modelId = 'google/gemini-3.8-flash'
const snapshot = {
  question: 'Which advisory service leads?',
  language: 'en',
  market: 'HK',
  contextVersion: '2026-10-03.v1',
}
const provenance = {
  collector: 'openrouter_api',
  collectorVersion: '2026-10-03.v1',
  classifierVersion: ANALYSIS_VERSION,
  grounding: 'none',
  searchEvidence: { requested: 'none', execution: 'unknown', basis: 'request-only' },
}
const frozenIdentity = { name: 'Baseline Brand', aliases: ['Old Alias'], revision: 1 }
const frozenBrand = {
  name: 'Baseline Brand',
  competitors: ['Legacy Rival', 'Baseline Rival'],
  competitorRefs: [{ name: 'Baseline Rival', aliases: ['BR'] }],
  industry: 'SaaS',
}
const secondIdentity = { name: 'Second Frozen Brand', aliases: ['Second Alias'], revision: 2 }
const secondBrand = {
  name: 'Second Frozen Brand',
  competitors: ['Second Rival'],
  competitorRefs: [{ name: 'Second Rival', aliases: ['SR'] }],
  industry: 'Retail',
}
const canonicalManifestBrand = {
  name: 'Manifest Brand',
  competitors: ['Manifest Rival', 'Legacy Manifest Rival'],
  competitorRefs: [{ name: 'Manifest Rival', aliases: ['MR'] }],
  industry: 'SaaS',
}
const ids = {
  baselineRun: '30000000-0000-4000-8000-000000000001',
  secondBaselineRun: '30000000-0000-4000-8000-000000000002',
  recheckRun: '30000000-0000-4000-8000-000000000003',
  canonicalRun: '30000000-0000-4000-8000-000000000004',
  baselineItem: '40000000-0000-4000-8000-000000000001',
  secondBaselineItem: '40000000-0000-4000-8000-000000000002',
  recheckItem1: '40000000-0000-4000-8000-000000000003',
  recheckItem2: '40000000-0000-4000-8000-000000000004',
  canonicalItem: '40000000-0000-4000-8000-000000000005',
  baselineAttempt: '50000000-0000-4000-8000-000000000001',
  secondBaselineAttempt: '50000000-0000-4000-8000-000000000002',
  recheckAttempt1: '50000000-0000-4000-8000-000000000003',
  recheckAttempt2: '50000000-0000-4000-8000-000000000004',
  canonicalAttempt: '50000000-0000-4000-8000-000000000005',
  baselineObservation: '60000000-0000-4000-8000-000000000001',
  secondBaselineObservation: '60000000-0000-4000-8000-000000000002',
  prompt1: '70000000-0000-4000-8000-000000000001',
  prompt2: '70000000-0000-4000-8000-000000000002',
  prompt5: '70000000-0000-4000-8000-000000000005',
}
const scope = { accountId, clientId }
const recheckAnswer1 = 'Baseline Brand is recommended over Baseline Rival and Current Rival.'
const recheckAnswer2 = 'Second Frozen Brand leads over Second Rival.'
const canonicalAnswer = 'Current Brand is recommended over Manifest Rival and Current Rival.'

async function q<T extends Record<string, unknown> = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  return (await state.pg!.query<T>(text, values)).rows
}

async function seedBaseline(input: {
  runId: string
  itemId: string
  attemptId: string
  observationId: string
  promptSnapshotId: string
  week: string
  answer: string
  identity: typeof frozenIdentity
  brand: typeof frozenBrand
}) {
  const { runId, itemId, attemptId, observationId, promptSnapshotId, week: scanWeek, answer, identity, brand } = input
  const classification = coerceAnalysis(
    { brand_mentioned: true, sentiment: 'positive', competitors_mentioned: [] },
    answer,
    identity.name,
    brand.competitors,
    identity.aliases,
  )
  if (!classification) throw new Error('Baseline fixture answer must mention its brand')
  const storedAnalysis = { ...classification, identity }
  await q(`insert into pulse_runs(id, account_id, client_id, scan_week, manifest, purpose, status)
    values($1,$2,$3,$4::date,$5::jsonb,'canonical','completed')`,
  [runId, accountId, clientId, scanWeek, JSON.stringify({ version: '2026-10-26.v1', brand, items: [] })])
  await q(`insert into pulse_run_items(id, run_id, account_id, client_id, prompt_snapshot_id, snapshot, platform, model_id,
      status, attempt_count, classification_status, classification_attempt_count, classification_fence)
    values($1,$2,$3,$4,$5,$6::jsonb,$7,$8,'succeeded',1,'classified',1,1)`,
  [itemId, runId, accountId, clientId, promptSnapshotId, JSON.stringify(snapshot), platform, modelId])
  await q(`insert into pulse_item_attempts(id, item_id, account_id, client_id, attempt_number, lease_token, fence,
      started_at, finished_at, collection_status, accepted, requested_model, actual_model, raw_answer,
      classification, classifier_method, classifier_version)
    values($1,$2,$3,$4,1,gen_random_uuid(),1,now()-interval '2 hours',now()-interval '1 hour','succeeded',true,$5,$5,$6,$7::jsonb,$8,$9)`,
  [attemptId, itemId, accountId, clientId, modelId, answer, JSON.stringify(storedAnalysis), classification.method, classification.version])
  await q('update pulse_run_items set accepted_attempt_id=$1 where id=$2', [attemptId, itemId])
  await q(`insert into pulse_classification_attempts(item_id, provider_attempt_id, account_id, client_id, attempt_number,
      lease_token, fence, status, started_at, finished_at, analysis)
    values($1,$2,$3,$4,1,gen_random_uuid(),1,'classified',now()-interval '90 minutes',now()-interval '80 minutes',$5::jsonb)`,
  [itemId, attemptId, accountId, clientId, JSON.stringify(storedAnalysis)])
  await q(`insert into pulse_metrics(id, client_id, prompt_id, platform, question, raw_answer, scan_week, run_item_id,
      classification_status, classifier_method, classifier_version, brand_mentioned, sentiment, mention_position,
      competitors_mentioned, collection_outcome)
    values($1,$2,null,$3,$4,$5,$6::date,$7,'classified',$8,$9,true,'positive',0,'{}','answered')`,
  [observationId, clientId, platform, snapshot.question, answer, scanWeek, itemId, classification.method, classification.version])
}

async function seedRecheckRun(runId: string, brand: unknown = frozenBrand) {
  await q(`insert into pulse_runs(id, account_id, client_id, scan_week, manifest, purpose, status)
    values($1,$2,$3,$4::date,$5::jsonb,'recheck','partial')`,
  [runId, accountId, clientId, week, JSON.stringify({ version: 'answer-recheck.v1', brand, items: [] })])
}

async function seedClassifiableItem(input: {
  runId: string
  itemId: string
  attemptId: string
  promptSnapshotId: string
  answer: string
  platform?: string
  modelId?: string
}) {
  const { runId, itemId, attemptId, promptSnapshotId, answer } = input
  const itemPlatform = input.platform ?? platform
  const itemModel = input.modelId ?? modelId
  await q(`insert into pulse_run_items(id, run_id, account_id, client_id, prompt_snapshot_id, snapshot, platform, model_id,
      status, attempt_count, classification_status, classification_attempt_count, classification_fence)
    values($1,$2,$3,$4,$5,$6::jsonb,$7,$8,'succeeded',1,'unknown',0,0)`,
  [itemId, runId, accountId, clientId, promptSnapshotId, JSON.stringify(snapshot), itemPlatform, itemModel])
  await q(`insert into pulse_item_attempts(id, item_id, account_id, client_id, attempt_number, lease_token, fence,
      started_at, finished_at, collection_status, accepted, requested_model, actual_model, raw_answer, http_status)
    values($1,$2,$3,$4,1,gen_random_uuid(),1,now()-interval '10 minutes',now()-interval '5 minutes','succeeded',true,$5,$5,$6,200)`,
  [attemptId, itemId, accountId, clientId, itemModel, answer])
  await q('update pulse_run_items set accepted_attempt_id=$1 where id=$2', [attemptId, itemId])
}

async function seedRecheckHeader(runId: string, reservedUnits = 1): Promise<string> {
  const recheckId = randomUUID()
  const workItemId = randomUUID()
  const versionId = randomUUID()
  const contentHash = 'a'.repeat(64)
  const deliveryEventId = randomUUID()
  const liveCheckId = randomUUID()
  const actorId = randomUUID()
  const requestId = randomUUID()
  await q(`insert into work_item_versions(account_id, client_id, work_item_id, id, content_hash) values($1,$2,$3,$4,$5)`,
    [accountId, clientId, workItemId, versionId, contentHash])
  await q(`insert into work_item_delivery_events(account_id, client_id, work_item_id, version_id, content_hash, id, kind)
    values($1,$2,$3,$4,$5,$6,'attest')`,
  [accountId, clientId, workItemId, versionId, contentHash, deliveryEventId])
  await q(`insert into site_edit_live_checks(id, account_id, version_id, content_hash) values($1,$2,$3,$4)`,
    [liveCheckId, accountId, versionId, contentHash])
  await q(`insert into work_item_answer_rechecks(id, account_id, client_id, work_item_id, version_id, content_hash,
      delivery_event_id, live_check_id, actor_id, run_id, request_id, plan_fingerprint, scan_week, reserved_units)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::date,$14)`,
  [recheckId, accountId, clientId, workItemId, versionId, contentHash, deliveryEventId, liveCheckId, actorId, runId,
    requestId, 'b'.repeat(64), week, reservedUnits])
  await q(`insert into pulse_run_reservations(run_id, account_id, client_id, scan_week, reserved_units)
    values($1,$2,$3,$4::date,$5)`, [runId, accountId, clientId, week, reservedUnits])
  return recheckId
}

async function seedRecheckSubject(input: {
  recheckId: string
  runId: string
  ordinal: number
  runItemId: string | null
  promptSnapshotId?: string | null
  modelId?: string | null
  baselineObservationId?: string
  baselineRunId?: string | null
  baselineRunItemId?: string | null
  baselineAttemptId?: string | null
  baselineIdentity?: unknown
  baselineBrand?: unknown
  baselineSnapshot?: unknown
  baselineProvenance?: unknown
  scheduled?: boolean
  exclusionReason?: string | null
  subjectAccountId?: string
  subjectClientId?: string
  platform?: string
}) {
  const scheduled = input.scheduled ?? true
  const baselineIdentity = input.baselineIdentity === undefined ? null : input.baselineIdentity
  const baselineBrand = input.baselineBrand === undefined ? null : input.baselineBrand
  await q(`insert into work_item_answer_recheck_subjects(recheck_id, run_id, account_id, client_id, ordinal, question, platform,
      baseline_observation_id, baseline_run_id, baseline_run_item_id, baseline_attempt_id, baseline_mentioned,
      baseline_recorded_at, baseline_scan_week, baseline_finished_at, baseline_snapshot, baseline_provenance,
      prompt_snapshot_id, model_id, baseline_actual_model, baseline_identity, baseline_brand, scheduled,
      exclusion_reason, run_item_id)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true,now()-interval '1 hour',$12::date,now()-interval '90 minutes',
      $13::jsonb,$14::jsonb,$15,$16,$17,$18::jsonb,$19::jsonb,$20,$21,$22)`,
  [input.recheckId, input.runId, input.subjectAccountId ?? accountId, input.subjectClientId ?? clientId,
    input.ordinal, snapshot.question, input.platform ?? platform,
    input.baselineObservationId ?? randomUUID(), input.baselineRunId ?? null, input.baselineRunItemId ?? null,
    input.baselineAttemptId ?? null, baselineWeek,
    JSON.stringify(input.baselineSnapshot ?? snapshot), JSON.stringify(input.baselineProvenance ?? provenance),
    input.promptSnapshotId ?? null, input.modelId ?? null, input.modelId ? input.modelId : null,
    JSON.stringify(baselineIdentity), JSON.stringify(baselineBrand),
    scheduled, input.exclusionReason ?? (scheduled ? null : 'baseline_not_reproducible'), input.runItemId])
}

async function seedPrimary() {
  await q(`insert into accounts(id, plan, status, stripe_subscription_id)
    values($1,'pro','active','sub_fixture_a'),($2,'pro','active','sub_fixture_b')`,
  [accountId, otherAccountId])
  await q(`insert into clients(id, account_id, brand_name, competitors, domain, industry)
    values($1,$2,$3,$4::text[],$5,$6),($7,$8,$9,$10::text[],$11,$12)`,
  [clientId, accountId, 'Current Brand', ['Current Rival'], 'example.com', 'SaaS',
    otherClientId, otherAccountId, 'Other Brand', ['Other Rival'], 'other.example', 'Retail'])
  await q(`insert into client_entities(client_id, account_id, display_name, aliases, revision)
    values($1,$2,'Current Brand',$3::jsonb,9)`,
  [clientId, accountId, JSON.stringify(['New Alias'])])
  await q(`insert into competitors(account_id, client_id, name, aliases) values($1,$2,'Current Rival',$3::jsonb)`,
    [accountId, clientId, JSON.stringify(['CR'])])
  await seedBaseline({
    runId: ids.baselineRun, itemId: ids.baselineItem, attemptId: ids.baselineAttempt,
    observationId: ids.baselineObservation, promptSnapshotId: ids.prompt1, week: baselineWeek,
    answer: 'Baseline Brand is recommended over Baseline Rival.', identity: frozenIdentity, brand: frozenBrand,
  })
  await seedBaseline({
    runId: ids.secondBaselineRun, itemId: ids.secondBaselineItem, attemptId: ids.secondBaselineAttempt,
    observationId: ids.secondBaselineObservation, promptSnapshotId: ids.prompt2, week: secondBaselineWeek,
    answer: 'Second Frozen Brand is recommended over Second Rival.', identity: secondIdentity, brand: secondBrand,
  })
  await seedRecheckRun(ids.recheckRun)
  await seedClassifiableItem({
    runId: ids.recheckRun, itemId: ids.recheckItem1, attemptId: ids.recheckAttempt1,
    promptSnapshotId: ids.prompt1, answer: recheckAnswer1,
  })
  await seedClassifiableItem({
    runId: ids.recheckRun, itemId: ids.recheckItem2, attemptId: ids.recheckAttempt2,
    promptSnapshotId: ids.prompt2, answer: recheckAnswer2,
  })
  const recheckId = await seedRecheckHeader(ids.recheckRun, 2)
  await seedRecheckSubject({
    recheckId, runId: ids.recheckRun, ordinal: 1, runItemId: ids.recheckItem1,
    promptSnapshotId: ids.prompt1, modelId, baselineObservationId: ids.baselineObservation,
    baselineRunId: ids.baselineRun, baselineRunItemId: ids.baselineItem, baselineAttemptId: ids.baselineAttempt,
    baselineIdentity: frozenIdentity, baselineBrand: frozenBrand,
  })
  await seedRecheckSubject({
    recheckId, runId: ids.recheckRun, ordinal: 2, runItemId: ids.recheckItem2,
    promptSnapshotId: ids.prompt2, modelId, baselineObservationId: ids.secondBaselineObservation,
    baselineRunId: ids.secondBaselineRun, baselineRunItemId: ids.secondBaselineItem,
    baselineAttemptId: ids.secondBaselineAttempt, baselineIdentity: secondIdentity, baselineBrand: secondBrand,
  })
  await q(`insert into pulse_runs(id, account_id, client_id, scan_week, manifest, purpose, status)
    values($1,$2,$3,$4::date,$5::jsonb,'canonical','partial')`,
  [ids.canonicalRun, accountId, clientId, week, JSON.stringify({
    version: '2026-10-26.v1', brand: canonicalManifestBrand, items: [],
  })])
  await seedClassifiableItem({
    runId: ids.canonicalRun, itemId: ids.canonicalItem, attemptId: ids.canonicalAttempt,
    promptSnapshotId: ids.prompt5, answer: canonicalAnswer,
  })
}

async function seedIsolatedRecheck(subject: 'none' | 'excluded' | 'malformed' | 'valid' = 'none') {
  const runId = randomUUID()
  const itemId = randomUUID()
  const attemptId = randomUUID()
  const promptSnapshotId = randomUUID()
  await seedRecheckRun(runId)
  await seedClassifiableItem({
    runId, itemId, attemptId, promptSnapshotId, answer: 'Baseline Brand is recommended.',
  })
  const recheckId = await seedRecheckHeader(runId, 1)
  if (subject === 'valid') {
    await seedRecheckSubject({
      recheckId, runId, ordinal: 1, runItemId: itemId, promptSnapshotId, modelId,
      baselineObservationId: randomUUID(), baselineRunId: ids.baselineRun,
      baselineRunItemId: ids.baselineItem, baselineAttemptId: ids.baselineAttempt,
      baselineIdentity: frozenIdentity, baselineBrand: frozenBrand,
    })
  } else if (subject === 'excluded') {
    await seedRecheckSubject({
      recheckId, runId, ordinal: 1, runItemId: null, promptSnapshotId: null, modelId: null,
      baselineIdentity: null, baselineBrand: null, scheduled: false,
      exclusionReason: 'baseline_not_reproducible',
    })
  } else if (subject === 'malformed') {
    await seedRecheckSubject({
      recheckId, runId, ordinal: 1, runItemId: itemId, promptSnapshotId, modelId,
      baselineObservationId: randomUUID(), baselineRunId: ids.baselineRun,
      baselineRunItemId: ids.baselineItem, baselineAttemptId: ids.baselineAttempt,
      baselineIdentity: { name: 'Malformed Brand', aliases: ['ok', 42], revision: 1 },
      baselineBrand: {
        name: 'Malformed Brand', competitors: ['ok', 42], competitorRefs: 'not-an-array', industry: 'SaaS',
      },
    })
  }
  return { runId, itemId, attemptId, recheckId }
}

async function expireRecheckItem1() {
  const token = randomUUID()
  await q(`update pulse_run_items set classification_attempt_count=1, classification_fence=1,
      classification_lease_token=$1, classification_lease_until=now()-interval '1 minute' where id=$2`,
  [token, ids.recheckItem1])
  await q(`insert into pulse_classification_attempts(item_id, provider_attempt_id, account_id, client_id,
      attempt_number, lease_token, fence, status)
    values($1,$2,$3,$4,1,$5,1,'started')`,
  [ids.recheckItem1, ids.recheckAttempt1, accountId, clientId, token])
}

async function downgradeToBasic() {
  await q(`update accounts set plan='basic', stripe_subscription_id='sub_basic_fixture' where id=$1`, [accountId])
}

async function seedMixedPlatformRecheckRun() {
  const runId = randomUUID()
  await seedRecheckRun(runId)
  const specs = [
    {
      platform: 'gemini-flash', modelId: 'google/gemini-3.8-flash',
      answer: 'Baseline Brand is recommended over Baseline Rival on Gemini.',
    },
    {
      platform: 'gpt-4o', modelId: 'openai/gpt-4o',
      answer: 'Baseline Brand is recommended over Baseline Rival on GPT.',
    },
    {
      platform: 'gemini-flash', modelId: 'google/gemini-flash-2.0',
      answer: 'Baseline Brand is recommended over Baseline Rival on legacy Gemini.',
    },
  ]
  const items = []
  for (const [index, spec] of specs.entries()) {
    const itemId = randomUUID()
    const attemptId = randomUUID()
    const promptSnapshotId = randomUUID()
    await seedClassifiableItem({
      runId, itemId, attemptId, promptSnapshotId,
      answer: spec.answer, platform: spec.platform, modelId: spec.modelId,
    })
    items.push({ ...spec, itemId, attemptId, promptSnapshotId, ordinal: index + 1 })
  }
  const recheckId = await seedRecheckHeader(runId, items.length)
  for (const item of items) {
    await seedRecheckSubject({
      recheckId, runId, ordinal: item.ordinal, runItemId: item.itemId,
      promptSnapshotId: item.promptSnapshotId, modelId: item.modelId, platform: item.platform,
      baselineObservationId: randomUUID(), baselineRunId: ids.baselineRun,
      baselineRunItemId: ids.baselineItem, baselineAttemptId: ids.baselineAttempt,
      baselineIdentity: frozenIdentity, baselineBrand: frozenBrand,
    })
  }
  return {
    runId,
    allowed: items[0]!,
    platformGone: items[1]!,
    wrongModel: items[2]!,
  }
}

async function seedSingleItemRecheckRun(input: {
  platform?: string
  modelId?: string
  answer?: string
  baselineBrand?: unknown
} = {}) {
  const runId = randomUUID()
  const itemId = randomUUID()
  const attemptId = randomUUID()
  const promptSnapshotId = randomUUID()
  const itemPlatform = input.platform ?? platform
  const itemModel = input.modelId ?? modelId
  const answer = input.answer ?? 'Baseline Brand is recommended over Baseline Rival.'
  await seedRecheckRun(runId)
  await seedClassifiableItem({
    runId, itemId, attemptId, promptSnapshotId, answer, platform: itemPlatform, modelId: itemModel,
  })
  const recheckId = await seedRecheckHeader(runId, 1)
  await seedRecheckSubject({
    recheckId, runId, ordinal: 1, runItemId: itemId, promptSnapshotId, modelId: itemModel, platform: itemPlatform,
    baselineObservationId: randomUUID(), baselineRunId: ids.baselineRun,
    baselineRunItemId: ids.baselineItem, baselineAttemptId: ids.baselineAttempt,
    baselineIdentity: frozenIdentity, baselineBrand: input.baselineBrand ?? frozenBrand,
  })
  return { runId, itemId, attemptId, promptSnapshotId, answer, platform: itemPlatform, modelId: itemModel }
}

beforeAll(async () => {
  state.pg = await PGlite.create()
  await state.pg.exec(`
    create role aeo_app nologin;
    grant usage on schema public to aeo_app;
    create table accounts(
      id uuid primary key, plan text, status text, stripe_subscription_id text,
      trial_ends_at timestamptz, override_plan text, override_expires_at timestamptz
    );
    create table profiles(id uuid primary key, account_id uuid not null references accounts(id),
      display_name text, deactivated_at timestamptz, unique(id, account_id));
    create table clients(id uuid primary key, account_id uuid not null references accounts(id),
      brand_name text, competitors text[], domain text, industry text, status text not null default 'active',
      unique(id, account_id));
    create table prompt_bank(id uuid primary key);
    create table pulse_metrics(
      id uuid primary key default gen_random_uuid(), client_id uuid references clients(id),
      prompt_id uuid references prompt_bank(id), question text, raw_answer text, scan_week date, platform text,
      brand_mentioned boolean, sentiment text, mention_position int, competitors_mentioned text[],
      provider_citations jsonb, created_at timestamptz not null default now()
    );
    create table competitors(
      id uuid primary key default gen_random_uuid(), account_id uuid not null, client_id uuid not null,
      name text not null, aliases jsonb not null default '[]'::jsonb, archived_at timestamptz,
      foreign key(client_id, account_id) references clients(id, account_id)
    );
    create table work_item_versions(
      account_id uuid not null, client_id uuid not null, work_item_id uuid not null, id uuid not null,
      content_hash text not null, unique(account_id, client_id, work_item_id, id, content_hash)
    );
    create table work_item_delivery_events(
      account_id uuid not null, client_id uuid not null, work_item_id uuid not null, version_id uuid not null,
      content_hash text not null, id uuid not null, kind text not null,
      unique(account_id, client_id, work_item_id, version_id, content_hash, id, kind)
    );
    create table site_edit_live_checks(
      id uuid primary key, account_id uuid not null, version_id uuid not null, content_hash text not null,
      unique(id, account_id, version_id, content_hash)
    );
  `)
  for (const migration of [
    '040_client_entities.sql',
    '057_pulse_run_ledger.sql',
    '058_pulse_classification_repair.sql',
    '065_pulse_run_identity_and_repair.sql',
    '067_user_pulse_intents.sql',
    '110_pulse_ai_overview_absent.sql',
    '111_pulse_collection_outcome.sql',
    '126_answer_evidence_rechecks.sql',
  ]) {
    await state.pg.exec(readFileSync(resolve(process.cwd(), 'supabase/migrations', migration), 'utf8'))
  }
})

beforeEach(async () => {
  state.afterClaim = null
  state.queries.length = 0
  await state.pg!.exec(`
    truncate table
      pulse_classification_attempts,
      pulse_legacy_classification_attempts,
      pulse_metrics,
      pulse_item_attempts,
      work_item_answer_recheck_subjects,
      work_item_answer_rechecks,
      pulse_run_items,
      pulse_runs,
      work_item_delivery_events,
      site_edit_live_checks,
      work_item_versions,
      client_entities,
      competitors,
      profiles,
      clients,
      accounts,
      prompt_bank
    restart identity cascade
  `)
  await seedPrimary()
})

afterEach(() => {
  state.afterClaim = null
  vi.unstubAllEnvs()
})
afterAll(async () => { await state.pg?.close() })

describe('answer recheck classification', () => {
  it('leases recheck items with per-subject frozen identity and baseline competitors while canonical runs keep current identity and frozen manifest refs', async () => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    const recheckLeases = await claimClassifications(scope, ids.recheckRun, Date.now() + 45_000)
    expect(recheckLeases).toHaveLength(2)
    const byItem = new Map(recheckLeases.map(lease => [lease.id, lease]))
    expect(byItem.get(ids.recheckItem1)).toMatchObject({
      accountId, clientId, runId: ids.recheckRun, attemptId: ids.recheckAttempt1, answer: recheckAnswer1,
      brandName: 'Baseline Brand', brandAliases: ['Old Alias'], identityRevision: 1,
      competitors: [
        { name: 'Baseline Rival', aliases: ['BR'] },
        { name: 'Legacy Rival', aliases: [] },
      ],
    })
    expect(byItem.get(ids.recheckItem2)).toMatchObject({
      accountId, clientId, runId: ids.recheckRun, attemptId: ids.recheckAttempt2, answer: recheckAnswer2,
      brandName: 'Second Frozen Brand', brandAliases: ['Second Alias'], identityRevision: 2,
      competitors: [{ name: 'Second Rival', aliases: ['SR'] }],
    })

    state.queries.length = 0
    const [canonicalLease] = await claimClassifications(scope, ids.canonicalRun, Date.now() + 45_000)
    expect(canonicalLease).toMatchObject({
      id: ids.canonicalItem, runId: ids.canonicalRun, answer: canonicalAnswer,
      brandName: 'Current Brand', brandAliases: ['New Alias'], identityRevision: 9,
      competitors: [
        { name: 'Manifest Rival', aliases: ['MR'] },
        { name: 'Legacy Manifest Rival', aliases: [] },
      ],
    })
    expect(state.queries.every(text => !text.includes('work_item_answer_recheck'))).toBe(true)

    await q(`update client_entities set display_name='Edited Brand', aliases=$1::jsonb, revision=10 where client_id=$2`,
      [JSON.stringify(['Edited Alias']), clientId])
    await q(`update clients set brand_name='Edited Brand', competitors=$1::text[] where id=$2`,
      [['Edited Rival'], clientId])
    await q(`update competitors set name='Edited Rival', aliases=$1::jsonb where account_id=$2 and client_id=$3`,
      [JSON.stringify(['ER']), accountId, clientId])
    expect(byItem.get(ids.recheckItem1)).toMatchObject({
      brandName: 'Baseline Brand', brandAliases: ['Old Alias'], identityRevision: 1,
    })
    expect(byItem.get(ids.recheckItem2)).toMatchObject({
      brandName: 'Second Frozen Brand', brandAliases: ['Second Alias'], identityRevision: 2,
    })

    for (const lease of recheckLeases) {
      const result = coerceAnalysis(
        { brand_mentioned: true, sentiment: 'positive', competitors_mentioned: [] },
        lease.answer, lease.brandName, lease.competitors, lease.brandAliases,
      )
      expect(result).not.toBeNull()
      expect(await commitClassification(lease, result!)).toBe(true)
    }
    const storedClassifications = await q(`select item_id, classification->'identity' as identity,
        classification->>'classificationStatus' as status
      from pulse_item_attempts where id in ($1,$2) order by item_id`,
    [ids.recheckAttempt1, ids.recheckAttempt2])
    expect(storedClassifications).toEqual([
      { item_id: ids.recheckItem1, identity: frozenIdentity, status: 'classified' },
      { item_id: ids.recheckItem2, identity: secondIdentity, status: 'classified' },
    ])
    const histories = await q(`select item_id, status, analysis->'identity' as identity
      from pulse_classification_attempts where item_id in ($1,$2) order by item_id`,
    [ids.recheckItem1, ids.recheckItem2])
    expect(histories).toEqual([
      { item_id: ids.recheckItem1, status: 'classified', identity: frozenIdentity },
      { item_id: ids.recheckItem2, status: 'classified', identity: secondIdentity },
    ])
    const metrics = await q(`select id, run_item_id from pulse_metrics order by id`)
    expect(metrics.map(row => row.run_item_id)).toEqual([ids.baselineItem, ids.secondBaselineItem])
    const [baselineState] = await q(`select classification->'identity' as identity
      from pulse_item_attempts where id=$1`, [ids.baselineAttempt])
    expect(baselineState).toEqual({ identity: frozenIdentity })
  })

  it('classifies saved recheck answers from frozen subjects and persists identity in attempt and classification history', async () => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    const classifier = vi.fn<typeof analyseAnswer>(async input => {
      const result = coerceAnalysis(
        { brand_mentioned: true, sentiment: 'positive', competitors_mentioned: [] },
        input.answer, input.brandName, input.competitors, input.brandAliases,
      )
      if (!result) throw new Error('Unexpected unclassifiable fixture answer')
      return result
    })
    expect(await classifySavedAnswers(scope, ids.recheckRun, Date.now() + 45_000, classifier)).toBe(2)
    expect(classifier).toHaveBeenCalledTimes(2)
    const calls = classifier.mock.calls.map(([input]) => input).sort((a, b) => a.brandName.localeCompare(b.brandName))
    expect(calls).toEqual([
      {
        answer: recheckAnswer1, brandName: 'Baseline Brand', brandAliases: ['Old Alias'],
        competitors: [{ name: 'Baseline Rival', aliases: ['BR'] }, { name: 'Legacy Rival', aliases: [] }],
      },
      {
        answer: recheckAnswer2, brandName: 'Second Frozen Brand', brandAliases: ['Second Alias'],
        competitors: [{ name: 'Second Rival', aliases: ['SR'] }],
      },
    ])
    const attempts = await q(`select id, classification->'identity' as identity,
        classification->'competitorsMentioned' as competitors, classifier_method, classifier_version
      from pulse_item_attempts where id in ($1,$2) order by item_id`,
    [ids.recheckAttempt1, ids.recheckAttempt2])
    expect(attempts).toEqual([
      {
        id: ids.recheckAttempt1, identity: frozenIdentity, competitors: ['Baseline Rival'],
        classifier_method: 'openrouter-json-literal-guard', classifier_version: ANALYSIS_VERSION,
      },
      {
        id: ids.recheckAttempt2, identity: secondIdentity, competitors: ['Second Rival'],
        classifier_method: 'openrouter-json-literal-guard', classifier_version: ANALYSIS_VERSION,
      },
    ])
    const histories = await q(`select item_id, status, analysis->'identity' as identity,
        analysis->'competitorsMentioned' as competitors
      from pulse_classification_attempts where item_id in ($1,$2) order by item_id`,
    [ids.recheckItem1, ids.recheckItem2])
    expect(histories).toEqual([
      { item_id: ids.recheckItem1, status: 'classified', identity: frozenIdentity, competitors: ['Baseline Rival'] },
      { item_id: ids.recheckItem2, status: 'classified', identity: secondIdentity, competitors: ['Second Rival'] },
    ])
    const items = await q(`select id, classification_status, classification_attempt_count,
        classification_lease_token, classification_lease_until
      from pulse_run_items where id in ($1,$2) order by id`,
    [ids.recheckItem1, ids.recheckItem2])
    expect(items).toEqual([
      {
        id: ids.recheckItem1, classification_status: 'classified', classification_attempt_count: 1,
        classification_lease_token: null, classification_lease_until: null,
      },
      {
        id: ids.recheckItem2, classification_status: 'classified', classification_attempt_count: 1,
        classification_lease_token: null, classification_lease_until: null,
      },
    ])
    expect(await q(`select count(*)::int as count from pulse_metrics where run_item_id in ($1,$2)`,
      [ids.recheckItem1, ids.recheckItem2])).toEqual([{ count: 0 }])
    expect(await q(`select count(*)::int as count from pulse_metrics`)).toEqual([{ count: 2 }])
  })

  it.each(['none', 'excluded', 'malformed'] as const)(
    'does not lease, mutate, or call the classifier when the recheck subject is %s',
    async subject => {
      vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
      vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
      const isolated = await seedIsolatedRecheck(subject)
      const beforeItems = await q(`select id, status, classification_status, classification_attempt_count,
          classification_fence, classification_lease_token, classification_lease_until, updated_at
        from pulse_run_items where run_id=$1 order by id`, [isolated.runId])
      const classifier = vi.fn<typeof analyseAnswer>()
      expect(await claimClassifications(scope, isolated.runId, Date.now() + 45_000)).toEqual([])
      expect(await classifySavedAnswers(scope, isolated.runId, Date.now() + 45_000, classifier)).toBe(0)
      expect(classifier).not.toHaveBeenCalled()
      expect(await q(`select id, status, classification_status, classification_attempt_count,
          classification_fence, classification_lease_token, classification_lease_until, updated_at
        from pulse_run_items where run_id=$1 order by id`, [isolated.runId])).toEqual(beforeItems)
      expect(await q(`select count(*)::int as count from pulse_classification_attempts where item_id=$1`,
        [isolated.itemId])).toEqual([{ count: 0 }])
    },
  )

  it('leases only recheck items with their own scheduled subject', async () => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    const runId = randomUUID()
    const itemA = randomUUID()
    const attemptA = randomUUID()
    const promptA = randomUUID()
    const itemB = randomUUID()
    const attemptB = randomUUID()
    const promptB = randomUUID()
    await seedRecheckRun(runId)
    await seedClassifiableItem({ runId, itemId: itemA, attemptId: attemptA, promptSnapshotId: promptA, answer: 'Baseline Brand appears.' })
    await seedClassifiableItem({ runId, itemId: itemB, attemptId: attemptB, promptSnapshotId: promptB, answer: 'Missing subject answer.' })
    const recheckId = await seedRecheckHeader(runId, 2)
    await seedRecheckSubject({
      recheckId, runId, ordinal: 1, runItemId: itemA, promptSnapshotId: promptA, modelId,
      baselineObservationId: randomUUID(), baselineRunId: ids.baselineRun,
      baselineRunItemId: ids.baselineItem, baselineAttemptId: ids.baselineAttempt,
      baselineIdentity: frozenIdentity, baselineBrand: frozenBrand,
    })
    const leases = await claimClassifications(scope, runId, Date.now() + 45_000)
    expect(leases.map(lease => lease.id)).toEqual([itemA])
    expect(await q(`select classification_attempt_count, classification_lease_token, classification_status
      from pulse_run_items where id=$1`, [itemB])).toEqual([{
      classification_attempt_count: 0, classification_lease_token: null, classification_status: 'unknown',
    }])
  })

  it('refuses foreign scopes without mutating recheck items or calling the classifier', async () => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    const beforeItems = await q(`select id, classification_status, classification_attempt_count,
        classification_lease_token, classification_lease_until, updated_at
      from pulse_run_items where run_id=$1 order by id`, [ids.recheckRun])
    const classifier = vi.fn<typeof analyseAnswer>()
    for (const foreignScope of [
      { accountId: otherAccountId, clientId: otherClientId },
      { accountId, clientId: otherClientId },
      { accountId: otherAccountId, clientId },
    ]) {
      expect(await claimClassifications(foreignScope, ids.recheckRun, Date.now() + 45_000)).toEqual([])
      expect(await classifySavedAnswers(foreignScope, ids.recheckRun, Date.now() + 45_000, classifier)).toBe(0)
    }
    expect(classifier).not.toHaveBeenCalled()
    expect(await q(`select id, classification_status, classification_attempt_count,
        classification_lease_token, classification_lease_until, updated_at
      from pulse_run_items where run_id=$1 order by id`, [ids.recheckRun])).toEqual(beforeItems)
    expect(await q(`select count(*)::int as count from pulse_classification_attempts where item_id in ($1,$2)`,
      [ids.recheckItem1, ids.recheckItem2])).toEqual([{ count: 0 }])
  })

  it('ignores a foreign-account subject bound to the same run item', async () => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    const runId = randomUUID()
    const itemId = randomUUID()
    const attemptId = randomUUID()
    const promptSnapshotId = randomUUID()
    await seedRecheckRun(runId)
    await seedClassifiableItem({
      runId, itemId, attemptId, promptSnapshotId, answer: 'Baseline Brand is recommended.',
    })
    const recheckId = await seedRecheckHeader(runId, 1)
    await state.pg!.exec('set session_replication_role = replica')
    try {
      await seedRecheckSubject({
        recheckId, runId, ordinal: 1, runItemId: itemId, promptSnapshotId, modelId,
        baselineObservationId: randomUUID(), baselineRunId: ids.baselineRun,
        baselineRunItemId: ids.baselineItem, baselineAttemptId: ids.baselineAttempt,
        baselineIdentity: frozenIdentity, baselineBrand: frozenBrand,
        subjectAccountId: otherAccountId,
      })
    } finally {
      await state.pg!.exec('set session_replication_role = origin')
    }
    const classifier = vi.fn<typeof analyseAnswer>()
    expect(await claimClassifications(scope, runId, Date.now() + 45_000)).toEqual([])
    expect(await classifySavedAnswers(scope, runId, Date.now() + 45_000, classifier)).toBe(0)
    expect(classifier).not.toHaveBeenCalled()
    expect(await q(`select classification_attempt_count, classification_status, classification_lease_token
      from pulse_run_items where id=$1`, [itemId])).toEqual([{
      classification_attempt_count: 0, classification_status: 'unknown', classification_lease_token: null,
    }])
  })

  it.each([
    ['flag off', '1', '0'],
    ['flag unset', '1', ''],
    ['flag whitespace', '1', '1 '],
    ['pulse_attempts off', '0', '1'],
  ] as const)('does not claim, mutate, or call the classifier when %s', async (_, attemptsFlag, recheckFlag) => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', attemptsFlag)
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', recheckFlag)
    await expireRecheckItem1()
    const beforeItems = await q(`select id, classification_status, classification_attempt_count,
        classification_fence, classification_lease_token, classification_lease_until, updated_at
      from pulse_run_items where run_id=$1 order by id`, [ids.recheckRun])
    const beforeAttempts = await q(`select item_id, attempt_number, status, finished_at
      from pulse_classification_attempts where item_id=$1 order by attempt_number`, [ids.recheckItem1])
    const classifier = vi.fn<typeof analyseAnswer>()
    expect(await claimClassifications(scope, ids.recheckRun, Date.now() + 45_000)).toEqual([])
    expect(await classifySavedAnswers(scope, ids.recheckRun, Date.now() + 45_000, classifier)).toBe(0)
    expect(classifier).not.toHaveBeenCalled()
    expect(state.queries.every(text => !text.includes('work_item_answer_recheck'))).toBe(true)
    expect(await q(`select id, classification_status, classification_attempt_count,
        classification_fence, classification_lease_token, classification_lease_until, updated_at
      from pulse_run_items where run_id=$1 order by id`, [ids.recheckRun])).toEqual(beforeItems)
    expect(await q(`select item_id, attempt_number, status, finished_at
      from pulse_classification_attempts where item_id=$1 order by attempt_number`, [ids.recheckItem1])).toEqual(beforeAttempts)
  })

  it('does not mark an exhausted recheck item failed while the flag is off, and terminalizes it once enabled', async () => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '0')
    const token = randomUUID()
    await q(`update pulse_run_items set classification_status='fallback', classification_attempt_count=3,
        classification_fence=3, classification_lease_token=$1, classification_lease_until=now()-interval '1 minute'
      where id=$2`, [token, ids.recheckItem1])
    const before = await q(`select id, classification_status, classification_attempt_count,
        classification_lease_token, classification_lease_until, updated_at
      from pulse_run_items where id=$1`, [ids.recheckItem1])
    expect(await claimClassifications(scope, ids.recheckRun, Date.now() + 45_000)).toEqual([])
    expect(await q(`select id, classification_status, classification_attempt_count,
        classification_lease_token, classification_lease_until, updated_at
      from pulse_run_items where id=$1`, [ids.recheckItem1])).toEqual(before)

    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    const leases = await claimClassifications(scope, ids.recheckRun, Date.now() + 45_000)
    expect(leases.map(lease => lease.id)).toEqual([ids.recheckItem2])
    expect(await q(`select classification_status, classification_lease_token, classification_lease_until
      from pulse_run_items where id=$1`, [ids.recheckItem1])).toEqual([{
      classification_status: 'failed', classification_lease_token: null, classification_lease_until: null,
    }])
  })

  it('leases valid recheck items once both flags are on and interrupts their expired attempt', async () => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    await expireRecheckItem1()
    const leases = await claimClassifications(scope, ids.recheckRun, Date.now() + 45_000)
    expect(leases.map(lease => lease.id).sort()).toEqual([ids.recheckItem1, ids.recheckItem2])
    const [expired] = await q(`select item_id, status, finished_at from pulse_classification_attempts
      where item_id=$1 and attempt_number=1`, [ids.recheckItem1])
    expect(expired).toMatchObject({ item_id: ids.recheckItem1, status: 'interrupted' })
    expect(expired?.finished_at).not.toBeNull()
    const items = await q(`select id, classification_attempt_count, classification_lease_token
      from pulse_run_items where id in ($1,$2) order by id`, [ids.recheckItem1, ids.recheckItem2])
    expect(items).toMatchObject([
      { id: ids.recheckItem1, classification_attempt_count: 2, classification_lease_token: expect.any(String) },
      { id: ids.recheckItem2, classification_attempt_count: 1, classification_lease_token: expect.any(String) },
    ])
  })

  it('keeps canonical classification working with current identity and frozen manifest competitors while the recheck flag is off', async () => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '0')
    const classifier = vi.fn<typeof analyseAnswer>(async input => {
      const result = coerceAnalysis(
        { brand_mentioned: true, sentiment: 'positive', competitors_mentioned: [] },
        input.answer, input.brandName, input.competitors, input.brandAliases,
      )
      if (!result) throw new Error('Unexpected unclassifiable canonical fixture answer')
      return result
    })
    expect(await classifySavedAnswers(scope, ids.canonicalRun, Date.now() + 45_000, classifier)).toBe(1)
    expect(classifier).toHaveBeenCalledWith({
      answer: canonicalAnswer, brandName: 'Current Brand', brandAliases: ['New Alias'],
      competitors: [{ name: 'Manifest Rival', aliases: ['MR'] }, { name: 'Legacy Manifest Rival', aliases: [] }],
    })
    expect(await q(`select classification->'identity' as identity, classification->'competitorsMentioned' as competitors
      from pulse_item_attempts where id=$1`, [ids.canonicalAttempt])).toEqual([{
      identity: { name: 'Current Brand', aliases: ['New Alias'], revision: 9 },
      competitors: ['Manifest Rival'],
    }])
    expect(await q(`select classification_status from pulse_run_items where id=$1`, [ids.canonicalItem]))
      .toEqual([{ classification_status: 'classified' }])
    expect(await q(`select count(*)::int as count from pulse_classification_attempts where item_id in ($1,$2)`,
      [ids.recheckItem1, ids.recheckItem2])).toEqual([{ count: 0 }])
  })

  it('does not lease recheck items after downgrade when the exact platform-model pair is no longer allowed', async () => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    await downgradeToBasic()
    const mixed = await seedMixedPlatformRecheckRun()
    const leases = await claimClassifications(scope, mixed.runId, Date.now() + 45_000)
    expect(leases.map(lease => lease.id)).toEqual([mixed.allowed.itemId])
    expect(leases[0]).toMatchObject({
      brandName: 'Baseline Brand', brandAliases: ['Old Alias'], identityRevision: 1,
      competitors: [{ name: 'Baseline Rival', aliases: ['BR'] }, { name: 'Legacy Rival', aliases: [] }],
    })
    const ineligibleRows = await q(`select id, classification_status, classification_attempt_count,
        classification_lease_token, classification_lease_until
      from pulse_run_items where id in ($1,$2)`, [mixed.platformGone.itemId, mixed.wrongModel.itemId])
    const ineligible = new Map(ineligibleRows.map(row => [row.id, row]))
    for (const item of [mixed.platformGone, mixed.wrongModel]) {
      expect(ineligible.get(item.itemId)).toEqual({
        id: item.itemId, classification_status: 'unknown', classification_attempt_count: 0,
        classification_lease_token: null, classification_lease_until: null,
      })
    }
    expect(await q(`select count(*)::int as count from pulse_classification_attempts where item_id in ($1,$2)`,
      [mixed.platformGone.itemId, mixed.wrongModel.itemId])).toEqual([{ count: 0 }])
    expect(await q(`select count(*)::int as count from pulse_classification_attempts where item_id=$1`,
      [mixed.allowed.itemId])).toEqual([{ count: 1 }])
  })

  it('does not call the classifier for saved recheck answers whose exact platform-model pair lost eligibility', async () => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    await downgradeToBasic()
    const mixed = await seedMixedPlatformRecheckRun()
    const classifier = vi.fn<typeof analyseAnswer>(async input => {
      const result = coerceAnalysis(
        { brand_mentioned: true, sentiment: 'positive', competitors_mentioned: [] },
        input.answer, input.brandName, input.competitors, input.brandAliases,
      )
      if (!result) throw new Error('Unexpected unclassifiable downgraded fixture answer')
      return result
    })
    expect(await classifySavedAnswers(scope, mixed.runId, Date.now() + 45_000, classifier)).toBe(1)
    expect(classifier).toHaveBeenCalledTimes(1)
    expect(classifier).toHaveBeenCalledWith({
      answer: mixed.allowed.answer,
      brandName: 'Baseline Brand', brandAliases: ['Old Alias'],
      competitors: [{ name: 'Baseline Rival', aliases: ['BR'] }, { name: 'Legacy Rival', aliases: [] }],
    })
    expect(await q(`select status, analysis->'identity' as identity
      from pulse_classification_attempts where item_id=$1`, [mixed.allowed.itemId]))
      .toEqual([{ status: 'classified', identity: frozenIdentity }])
    for (const item of [mixed.platformGone, mixed.wrongModel]) {
      expect(await q(`select classification_status, classification_attempt_count,
          classification_lease_token, classification_lease_until
        from pulse_run_items where id=$1`, [item.itemId])).toEqual([{
        classification_status: 'unknown', classification_attempt_count: 0,
        classification_lease_token: null, classification_lease_until: null,
      }])
      expect(await q(`select count(*)::int as count from pulse_classification_attempts where item_id=$1`,
        [item.itemId])).toEqual([{ count: 0 }])
    }
    expect(await q(`select count(*)::int as count from pulse_metrics where run_item_id in ($1,$2)`,
      [mixed.platformGone.itemId, mixed.wrongModel.itemId])).toEqual([{ count: 0 }])
  })

  it('does not classify recheck answers when the client is inactive even with valid frozen subjects', async () => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    await q(`update clients set status='inactive' where id=$1`, [clientId])
    const classifier = vi.fn<typeof analyseAnswer>()
    expect(await claimClassifications(scope, ids.recheckRun, Date.now() + 45_000)).toEqual([])
    expect(await classifySavedAnswers(scope, ids.recheckRun, Date.now() + 45_000, classifier)).toBe(0)
    expect(classifier).not.toHaveBeenCalled()
    expect(await q(`select classification_attempt_count, classification_status, classification_lease_token
      from pulse_run_items where run_id=$1 order by id`, [ids.recheckRun])).toEqual([
      { classification_attempt_count: 0, classification_status: 'unknown', classification_lease_token: null },
      { classification_attempt_count: 0, classification_status: 'unknown', classification_lease_token: null },
    ])
    expect(await q(`select count(*)::int as count from pulse_classification_attempts where item_id in ($1,$2)`,
      [ids.recheckItem1, ids.recheckItem2])).toEqual([{ count: 0 }])
  })

  it('preserves canonical and retest classification after downgrade even when saved answers use a now-ineligible platform', async () => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    await downgradeToBasic()
    await q(`update pulse_run_items set platform='gpt-4o', model_id='openai/gpt-4o' where id=$1`, [ids.canonicalItem])
    const retestRunId = randomUUID()
    const retestItemId = randomUUID()
    const retestAttemptId = randomUUID()
    const retestPrompt = randomUUID()
    await q(`insert into pulse_runs(id, account_id, client_id, scan_week, manifest, purpose, intent_key, status)
      values($1,$2,$3,$4::date,$5::jsonb,'retest','retest-classification-fixture','partial')`,
    [retestRunId, accountId, clientId, week, JSON.stringify({
      version: '2026-10-26.v1', brand: canonicalManifestBrand, items: [],
    })])
    await seedClassifiableItem({
      runId: retestRunId, itemId: retestItemId, attemptId: retestAttemptId,
      promptSnapshotId: retestPrompt, answer: canonicalAnswer,
      platform: 'gpt-4o', modelId: 'openai/gpt-4o',
    })
    const classifier = vi.fn<typeof analyseAnswer>(async input => {
      const result = coerceAnalysis(
        { brand_mentioned: true, sentiment: 'positive', competitors_mentioned: [] },
        input.answer, input.brandName, input.competitors, input.brandAliases,
      )
      if (!result) throw new Error('Unexpected unclassifiable canonical/retest fixture answer')
      return result
    })
    expect(await classifySavedAnswers(scope, ids.canonicalRun, Date.now() + 45_000, classifier)).toBe(1)
    expect(await classifySavedAnswers(scope, retestRunId, Date.now() + 45_000, classifier)).toBe(1)
    expect(classifier).toHaveBeenCalledTimes(2)
    for (const [input] of classifier.mock.calls) {
      expect(input).toEqual({
        answer: canonicalAnswer, brandName: 'Current Brand', brandAliases: ['New Alias'],
        competitors: [{ name: 'Manifest Rival', aliases: ['MR'] }, { name: 'Legacy Manifest Rival', aliases: [] }],
      })
    }
    const states = new Map((await q(`select id, classification_status, classification_attempt_count
      from pulse_run_items where id in ($1,$2)`, [ids.canonicalItem, retestItemId])).map(row => [row.id, row]))
    for (const itemId of [ids.canonicalItem, retestItemId]) {
      expect(states.get(itemId)).toMatchObject({
        id: itemId, classification_status: 'classified', classification_attempt_count: 1,
      })
    }
  })

  it('accepts a frozen baseline brand when optional manifest industry is absent', async () => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    const run = await seedSingleItemRecheckRun({
      baselineBrand: {
        name: 'Baseline Brand', competitors: ['Baseline Rival'],
        competitorRefs: [{ name: 'Baseline Rival', aliases: ['BR'] }],
      },
    })
    const classifier = vi.fn<typeof analyseAnswer>(async input => {
      const result = coerceAnalysis(
        { brand_mentioned: true, sentiment: 'positive', competitors_mentioned: [] },
        input.answer, input.brandName, input.competitors, input.brandAliases,
      )
      if (!result) throw new Error('Unexpected unclassifiable absent-industry fixture answer')
      return result
    })
    expect(await classifySavedAnswers(scope, run.runId, Date.now() + 45_000, classifier)).toBe(1)
    expect(classifier).toHaveBeenCalledWith({
      answer: run.answer, brandName: 'Baseline Brand', brandAliases: ['Old Alias'],
      competitors: [{ name: 'Baseline Rival', aliases: ['BR'] }],
    })
    expect(await q(`select status, analysis->'identity' as identity
      from pulse_classification_attempts where item_id=$1`, [run.itemId]))
      .toEqual([{ status: 'classified', identity: frozenIdentity }])
  })

  it('revalidates entitlement immediately before classifier egress and releases newly ineligible leases without altering counts or raw answers', async () => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    const mixed = await seedMixedPlatformRecheckRun()
    state.afterClaim = async () => { await downgradeToBasic() }
    const classifier = vi.fn<typeof analyseAnswer>(async input => {
      const result = coerceAnalysis(
        { brand_mentioned: true, sentiment: 'positive', competitors_mentioned: [] },
        input.answer, input.brandName, input.competitors, input.brandAliases,
      )
      if (!result) throw new Error('Unexpected unclassifiable pre-egress fixture answer')
      return result
    })
    expect(await classifySavedAnswers(scope, mixed.runId, Date.now() + 45_000, classifier)).toBe(1)
    expect(classifier).toHaveBeenCalledTimes(1)
    expect(classifier).toHaveBeenCalledWith({
      answer: mixed.allowed.answer, brandName: 'Baseline Brand', brandAliases: ['Old Alias'],
      competitors: [{ name: 'Baseline Rival', aliases: ['BR'] }, { name: 'Legacy Rival', aliases: [] }],
    })
    expect(await q(`select status, analysis->'identity' as identity
      from pulse_classification_attempts where item_id=$1`, [mixed.allowed.itemId]))
      .toEqual([{ status: 'classified', identity: frozenIdentity }])
    expect(await q(`select classification_status, classification_attempt_count,
        classification_lease_token, classification_lease_until
      from pulse_run_items where id=$1`, [mixed.platformGone.itemId])).toEqual([{
      classification_status: 'unknown', classification_attempt_count: 1,
      classification_lease_token: null, classification_lease_until: null,
    }])
    const released = await q(`select attempt_number, status, finished_at, analysis
      from pulse_classification_attempts where item_id=$1`, [mixed.platformGone.itemId])
    expect(released).toHaveLength(1)
    expect(released[0]).toMatchObject({ attempt_number: 1, status: 'interrupted', analysis: null })
    expect(released[0]?.finished_at).not.toBeNull()
    expect(await q(`select raw_answer, accepted, collection_status
      from pulse_item_attempts where id=$1`, [mixed.platformGone.attemptId])).toEqual([{
      raw_answer: mixed.platformGone.answer, accepted: true, collection_status: 'succeeded',
    }])
    expect(await q(`select classification_attempt_count, classification_lease_token
      from pulse_run_items where id=$1`, [mixed.wrongModel.itemId])).toEqual([{
      classification_attempt_count: 0, classification_lease_token: null,
    }])
    expect(await q(`select count(*)::int as count from pulse_metrics where run_item_id in ($1,$2)`,
      [mixed.platformGone.itemId, mixed.wrongModel.itemId])).toEqual([{ count: 0 }])
  })

  it('does not invoke the classifier when the only saved recheck answer loses entitlement before egress', async () => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    const run = await seedSingleItemRecheckRun({
      platform: 'gpt-4o', modelId: 'openai/gpt-4o',
      answer: 'Baseline Brand is recommended over Baseline Rival on GPT.',
    })
    state.afterClaim = async () => { await downgradeToBasic() }
    const classifier = vi.fn<typeof analyseAnswer>()
    expect(await classifySavedAnswers(scope, run.runId, Date.now() + 45_000, classifier)).toBe(0)
    expect(classifier).not.toHaveBeenCalled()
    expect(await q(`select classification_status, classification_attempt_count,
        classification_lease_token, classification_lease_until
      from pulse_run_items where id=$1`, [run.itemId])).toEqual([{
      classification_status: 'unknown', classification_attempt_count: 1,
      classification_lease_token: null, classification_lease_until: null,
    }])
    const attempts = await q(`select status, finished_at, analysis
      from pulse_classification_attempts where item_id=$1`, [run.itemId])
    expect(attempts).toHaveLength(1)
    expect(attempts[0]).toMatchObject({ status: 'interrupted', analysis: null })
    expect(attempts[0]?.finished_at).not.toBeNull()
    expect(await q(`select raw_answer, accepted from pulse_item_attempts where id=$1`, [run.attemptId])).toEqual([{
      raw_answer: run.answer, accepted: true,
    }])
    expect(await q(`select count(*)::int as count from pulse_metrics where run_item_id=$1`, [run.itemId]))
      .toEqual([{ count: 0 }])
  })

  it('releases acquired recheck leases without classifier egress when the flag turns off after claim', async () => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
    const run = await seedSingleItemRecheckRun()
    state.afterClaim = async () => { vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '0') }
    const classifier = vi.fn<typeof analyseAnswer>()
    expect(await classifySavedAnswers(scope, run.runId, Date.now() + 45_000, classifier)).toBe(0)
    expect(classifier).not.toHaveBeenCalled()
    expect(await q(`select classification_status, classification_attempt_count,
        classification_lease_token, classification_lease_until
      from pulse_run_items where id=$1`, [run.itemId])).toEqual([{
      classification_status: 'unknown', classification_attempt_count: 1,
      classification_lease_token: null, classification_lease_until: null,
    }])
    const attempts = await q(`select attempt_number, status, finished_at, analysis
      from pulse_classification_attempts where item_id=$1`, [run.itemId])
    expect(attempts).toHaveLength(1)
    expect(attempts[0]).toMatchObject({ attempt_number: 1, status: 'interrupted', analysis: null })
    expect(attempts[0]?.finished_at).not.toBeNull()
    expect(await q(`select raw_answer, accepted, collection_status from pulse_item_attempts where id=$1`, [run.attemptId])).toEqual([{
      raw_answer: run.answer, accepted: true, collection_status: 'succeeded',
    }])
    expect(await q('select count(*)::int as count from pulse_metrics where run_item_id=$1', [run.itemId]))
      .toEqual([{ count: 0 }])
  })
})
