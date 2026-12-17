import { PGlite } from '@electric-sql/pglite'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { freezeMultiSourceReview, freezeReview } from '@/lib/change-sets/validation'
import type { DraftSnapshotV1, PulseSnapshotEvidence } from '@/lib/opportunities/types'
import { deriveSuggestions } from '@/lib/opportunities/rules'
import { ANALYSIS_VERSION } from '@/lib/pulse/analysis-fallback'
import { buildScanEvidence } from '@/lib/scan-evidence'
import { parseEditSpec, type EditSpecKind } from '@/lib/site-edit/edit-spec'
import { readAnswerRecheck, createAnswerRecheck } from '@/lib/pulse/recheck/store'
import { buildPlanFingerprint } from '@/lib/pulse/recheck/read-model'

type TransactionHook = (tx: { query: (text: string, values?: unknown[]) => Promise<unknown> }) => Promise<void> | void

const state = vi.hoisted(() => ({
  pg: null as PGlite | null,
  beforeFinalInsert: null as TransactionHook | null,
  dbClock: null as string | null,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', async () => {
  const { neon, SqlTemplate } = await import('@neondatabase/serverless')
  const neonTag = neon('postgresql://unused@localhost/unused')
  const parameterize = (statement: ReturnType<typeof neonTag>) => {
    const data = statement.queryData
    return data instanceof SqlTemplate ? data.toParameterizedQuery() : data
  }
  const tag = (parts: TemplateStringsArray, ...values: unknown[]) => {
    const statement = neonTag(parts, ...values)
    statement.then = (resolve, reject) => {
      const { query, params } = parameterize(statement)
      return state.pg!.query<Record<string, unknown>>(withClock(query), params).then(result => result.rows).then(resolve, reject)
    }
    return statement
  }
  const transaction = (statements: ReturnType<typeof neonTag>[]) => state.pg!.transaction(async tx => {
    const results: unknown[][] = []
    for (const statement of statements) {
      const { query, params } = parameterize(statement)
      if (state.beforeFinalInsert && /insert into pulse_runs/i.test(query) && /work_item_answer_rechecks/i.test(query)) {
        const hook = state.beforeFinalInsert
        state.beforeFinalInsert = null
        await hook(tx)
      }
      results.push((await tx.query<Record<string, unknown>>(withClock(query), params)).rows)
    }
    return results
  })
  const withClock = (query: string) => state.dbClock === null
    ? query
    : query.replace(/clock_timestamp\(\)/g, `'${state.dbClock}'::timestamptz`)
  return { db: () => Object.assign(tag, { transaction }) }
})

const ACCOUNT_ID = '10000000-0000-4000-8000-000000000001'
const OTHER_ACCOUNT_ID = '10000000-0000-4000-8000-000000000002'
const ACTOR_ID = '20000000-0000-4000-8000-000000000001'
const OTHER_ACTOR_ID = '20000000-0000-4000-8000-000000000002'
const CLIENT_ID = '30000000-0000-4000-8000-000000000001'
const OTHER_CLIENT_ID = '30000000-0000-4000-8000-000000000002'
const ITEM_ID = '40000000-0000-4000-8000-000000000001'
const OTHER_ITEM_ID = '40000000-0000-4000-8000-000000000002'
const VERSION_ID = '50000000-0000-4000-8000-000000000001'
const OTHER_VERSION_ID = '50000000-0000-4000-8000-000000000002'

const NOW = new Date('2026-12-17T03:00:00.000Z')
const SCAN_WEEK = '2026-12-07'
const SECOND_SCAN_WEEK = '2026-11-30'
const RECORDED_AT = '2026-12-10T01:02:03.456Z'
const FINISHED_AT = '2026-12-10T01:02:44.123456Z'
const DELIVERY_AT = '2026-12-17T02:00:00.000000Z'
const DELIVERY_RECORDED_AT = '2026-12-17T02:00:01.000000Z'
const CHECKED_AT = '2026-12-17T02:05:00.000000Z'
const CHECK_RECORDED_AT = '2026-12-17T02:05:01.000000Z'
const FOLLOW_UP_AT = '2026-12-17T02:10:00.123456Z'
const QUESTION = 'Which advisory service should I choose?'
const PLATFORM = 'gemini-flash'
const MODEL_ID = 'google/gemini-3.8-flash'
const EDIT_SPEC = parseEditSpec({
  schemaVersion: 1,
  kind: 'jsonld',
  targetUrl: 'https://bakery.hk/',
  schemaType: 'Organization',
  payload: { '@context': 'https://schema.org', '@type': 'Organization', name: 'Bakery' },
})
const ACTOR = { profileId: ACTOR_ID, displayName: 'Editor', role: 'account_member' }
const APPROVER = { profileId: ACTOR_ID, displayName: 'Approver', role: 'account_approver' }
const IDENTITY = { name: 'Baseline Brand', aliases: ['Old Alias'], revision: 1 }
const MANIFEST_BRAND = {
  name: 'Run Brand',
  competitors: ['Rival'],
  competitorRefs: [{ name: 'Rival', aliases: ['Rival HK'] }],
  industry: 'retail',
}

const scope = { accountId: ACCOUNT_ID, actorId: ACTOR_ID, clientId: CLIENT_ID, itemId: ITEM_ID, versionId: VERSION_ID }

async function q(text: string, values: unknown[] = []) {
  return (await state.pg!.query<Record<string, unknown>>(text, values)).rows
}

async function count(table: string) {
  const [row] = await q(`select count(*)::int as n from ${table}`)
  return Number(row?.n ?? 0)
}

async function resetData() {
  await state.pg!.exec(`
    delete from work_item_answer_recheck_subjects;
    delete from work_item_answer_rechecks;
    delete from pulse_run_reservations;
    delete from pulse_classification_attempts;
    delete from pulse_legacy_classification_attempts;
    update pulse_run_items set accepted_attempt_id = null;
    delete from pulse_metrics;
    delete from pulse_item_attempts;
    delete from pulse_run_items;
    delete from pulse_runs;
    delete from work_item_delivery_events where kind = 'withdraw';
    delete from work_item_delivery_events where kind = 'attest';
    delete from site_edit_live_checks;
    delete from work_item_decisions;
    delete from work_item_versions;
    delete from evidence_work_items;
    delete from client_entities;
    delete from prompt_bank;
    delete from clients;
    delete from profiles;
    delete from accounts;
  `)
  await q(`insert into accounts (id, plan, status, stripe_subscription_id) values ($1, 'pro', 'active', 'sub_main'), ($2, 'pro', 'active', 'sub_other')`,
    [ACCOUNT_ID, OTHER_ACCOUNT_ID])
  await q(`insert into profiles (id, account_id, display_name) values ($1, $2, 'Editor'), ($3, $4, 'Other')`,
    [ACTOR_ID, ACCOUNT_ID, OTHER_ACTOR_ID, OTHER_ACCOUNT_ID])
  await q(`insert into clients (id, account_id, brand_name, competitors, status, domain) values ($1, $2, 'Current Brand', $3::text[], 'active', 'bakery.hk'), ($4, $5, 'Other Brand', $6::text[], 'active', 'other.example')`,
    [CLIENT_ID, ACCOUNT_ID, ['Current Rival'], OTHER_CLIENT_ID, OTHER_ACCOUNT_ID, ['Other Rival']])
  await q(`insert into evidence_work_items (id, account_id, client_id, source_kind, title, check_key, updated_at)
    values ($1, $2, $3, 'pulse-metric', 'Bakery edit', null, '2026-12-16T00:00:00Z')`, [ITEM_ID, ACCOUNT_ID, CLIENT_ID])
  await q(`insert into evidence_work_items (id, account_id, client_id, source_kind, title, check_key, updated_at)
    values ($1, $2, $3, 'pulse-metric', 'Other edit', null, '2026-12-16T00:00:00Z')`, [OTHER_ITEM_ID, ACCOUNT_ID, CLIENT_ID])
}

type BaselineInput = {
  observationId?: string
  runId?: string
  itemId?: string
  attemptId?: string
  promptId?: string | null
  promptSnapshotId?: string
  question?: string
  platform?: string
  modelId?: string
  actualModel?: string | null
  rawAnswer?: string | null
  scanWeek?: string
  recordedAt?: string
  finishedAt?: string | null
  brandMentioned?: boolean
  classificationMethod?: string
  classificationStatus?: string
  collectionOutcome?: string
  itemStatus?: string
  attemptAccepted?: boolean
  attemptCollectionStatus?: string
  itemFence?: number
  attemptFence?: number
  itemAttemptCount?: number
  attemptNumber?: number
  itemClassificationStatus?: string
  manifestBrand?: Record<string, unknown>
  identity?: Record<string, unknown>
  grounding?: 'none' | 'native' | 'web'
  searchEvidence?: Record<string, unknown> | null
  collector?: string
  collectorVersion?: string
  classifierVersion?: string
  classificationOverride?: Record<string, unknown> | null
  itemSnapshot?: Record<string, unknown>
  runPurpose?: string
  linkAcceptedAttempt?: boolean
  history?: 'native' | 'legacy-identity' | 'missing'
  historyFinishedAt?: string
  historyIdentity?: Record<string, unknown>
  historyVerdict?: boolean
  historyVersion?: string
  historyMethod?: string
}

type SeededBaseline = Awaited<ReturnType<typeof seedBaseline>>

async function seedBaseline(input: BaselineInput = {}) {
  const observationId = input.observationId ?? randomUUID()
  const runId = input.runId ?? randomUUID()
  const itemId = input.itemId ?? randomUUID()
  const attemptId = input.attemptId ?? randomUUID()
  const promptId = input.promptId === undefined ? randomUUID() : input.promptId
  const promptSnapshotId = input.promptSnapshotId ?? randomUUID()
  const question = input.question ?? QUESTION
  const platform = input.platform ?? PLATFORM
  const modelId = input.modelId ?? MODEL_ID
  const actualModel = input.actualModel === undefined ? modelId : input.actualModel
  const rawAnswer = input.rawAnswer === undefined ? 'No matching provider appears in this answer.' : input.rawAnswer
  const scanWeek = input.scanWeek ?? SCAN_WEEK
  const recordedAt = input.recordedAt ?? RECORDED_AT
  const finishedAt = input.finishedAt === undefined ? FINISHED_AT : input.finishedAt
  const method = input.classificationMethod ?? 'literal-absence'
  const classificationStatus = input.classificationStatus ?? 'classified'
  const actualFinished = input.attemptCollectionStatus === 'absent' ? finishedAt : finishedAt
  const identity = input.identity ?? IDENTITY
  const manifestBrand = input.manifestBrand ?? MANIFEST_BRAND
  const snapshotItem = input.itemSnapshot ?? {
    question,
    category: 'brand_query',
    language: 'en',
    market: 'HK',
    contextVersion: '2026-10-03.v1',
    sourceSchemaVersion: '2026-10-11.v1',
  }
  if (promptId !== null) {
    await q(`insert into prompt_bank (id, client_id, category, question, language, is_active) values ($1, $2, 'brand_query', $3, 'en', true) on conflict (id) do nothing`,
      [promptId, CLIENT_ID, question])
  }
  await q(`insert into pulse_runs (id, account_id, client_id, scan_week, manifest, purpose)
    values ($1, $2, $3, $4::date, $5::jsonb, $6)`,
  [runId, ACCOUNT_ID, CLIENT_ID, scanWeek, JSON.stringify({ version: '2026-10-03.v2', brand: manifestBrand, items: [] }), input.runPurpose ?? 'canonical'])
  await q(`insert into pulse_run_items (id, run_id, account_id, client_id, prompt_snapshot_id, snapshot, platform, model_id,
      status, attempt_count, fence, classification_status)
    values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12)`,
  [itemId, runId, ACCOUNT_ID, CLIENT_ID, promptSnapshotId, JSON.stringify(snapshotItem), platform, modelId,
    input.itemStatus ?? 'succeeded', input.itemAttemptCount ?? 1, input.itemFence ?? 1, input.itemClassificationStatus ?? classificationStatus])
  const classification = input.classificationOverride === undefined
    ? {
      classificationStatus,
      method,
      version: input.classifierVersion ?? ANALYSIS_VERSION,
      brandMentioned: input.brandMentioned ?? false,
      sentiment: 'not_mentioned',
      matchedText: [],
      mentionPosition: null,
      competitorsMentioned: [],
      identity,
    }
    : input.classificationOverride
  await q(`insert into pulse_item_attempts (id, item_id, account_id, client_id, attempt_number, lease_token, fence,
      started_at, finished_at, collection_status, accepted, requested_model, actual_model, raw_answer,
      collector, collector_version, classifier_method, classifier_version, classification, grounding, search_evidence)
    values ($1, $2, $3, $4, $5, $6, $7, '2026-12-10T01:02:00Z', $8, $9, $10, $11, $12, $13,
      $14, $15, $16, $17, $18::jsonb, $19, $20::jsonb)`,
  [attemptId, itemId, ACCOUNT_ID, CLIENT_ID, input.attemptNumber ?? 1, randomUUID(), input.attemptFence ?? 1,
    actualFinished, input.attemptCollectionStatus ?? 'succeeded', input.attemptAccepted ?? true, modelId, actualModel, rawAnswer,
    input.collector ?? 'openrouter_api', input.collectorVersion ?? '2026-10-03.v1', method,
    input.classifierVersion ?? ANALYSIS_VERSION, classification === null ? null : JSON.stringify(classification),
    input.grounding ?? 'none', input.searchEvidence === null ? null : JSON.stringify(input.searchEvidence ?? { requested: 'none', execution: 'unknown', basis: 'request-only' })])
  if (input.linkAcceptedAttempt !== false) {
    await q('update pulse_run_items set accepted_attempt_id = $1 where id = $2 and run_id = $3 and account_id = $4 and client_id = $5',
      [attemptId, itemId, runId, ACCOUNT_ID, CLIENT_ID])
  }
  const answerDigest = createHash('sha256').update(JSON.stringify(rawAnswer), 'utf8').digest('hex')
  await q(`insert into pulse_metrics (id, client_id, prompt_id, platform, question, raw_answer, brand_mentioned,
      scan_week, created_at, run_item_id, collection_outcome, classification_status, classifier_method, classifier_version)
    values ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::timestamptz, $10, $11, $12, $13, $14)`,
  [observationId, CLIENT_ID, promptId, platform, question, rawAnswer, input.brandMentioned ?? false,
    scanWeek, recordedAt, itemId, input.collectionOutcome ?? 'answered', classificationStatus, method,
    input.classifierVersion ?? ANALYSIS_VERSION])
  if (classificationStatus === 'classified' && classification !== null && (input.history ?? 'native') !== 'missing') {
    const historyIdentity = input.historyIdentity ?? identity
    const historyVersion = input.historyVersion ?? input.classifierVersion ?? ANALYSIS_VERSION
    const historyMethod = input.historyMethod ?? method
    const historyAnalysis = {
      classificationStatus: 'classified',
      method: historyMethod,
      version: historyVersion,
      brandMentioned: input.historyVerdict ?? input.brandMentioned ?? false,
      sentiment: 'not_mentioned',
      matchedText: [],
      mentionPosition: null,
      competitorsMentioned: [],
      identity: historyIdentity,
    }
    const historyFinishedAt = input.historyFinishedAt ?? FINISHED_AT
    if ((input.history ?? 'native') === 'native') {
      await q(`insert into pulse_classification_attempts
        (id, item_id, provider_attempt_id, account_id, client_id, attempt_number, lease_token, fence,
          started_at, finished_at, status, analysis)
        values ($1, $2, $3, $4, $5, $6, $7, $8, '2026-12-10T01:02:00Z', $9::timestamptz, 'classified', $10::jsonb)`,
      [randomUUID(), itemId, attemptId, ACCOUNT_ID, CLIENT_ID, input.attemptNumber ?? 1, randomUUID(),
        input.attemptFence ?? 1, historyFinishedAt, JSON.stringify(historyAnalysis)])
    } else {
      await insertLegacyIdentityHistory({
        observationId,
        attemptId,
        identity: historyIdentity,
        verdict: input.historyVerdict ?? input.brandMentioned ?? false,
        version: historyVersion,
        method: historyMethod,
        finishedAt: historyFinishedAt,
      })
    }
  }
  const snapshot: PulseSnapshotEvidence = {
    kind: 'pulse-metric',
    id: observationId,
    promptId,
    question,
    platform,
    scanWeek,
    recordedAt,
    result: 'success',
    hasAnswer: true,
    brandMentioned: false,
    provenance: 'retained-pulse-metric',
    limitations: [],
    answerDigest,
  }
  return { observationId, runId, itemId, attemptId, promptId, promptSnapshotId, snapshot, rawAnswer, answerDigest, identity, manifestBrand, runPurpose: input.runPurpose ?? 'canonical' }
}

async function insertLegacyIdentityHistory(input: {
  observationId: string
  attemptId: string
  identity: Record<string, unknown>
  verdict?: boolean
  version?: string
  method?: string
  finishedAt?: string
  attemptIdInContext?: string | null
  basis?: string
  answer?: string
  answerHash?: string
  contextVersion?: string | null
  contextIdentity?: Record<string, unknown> | null
  analysisOverride?: Record<string, unknown> | null
  status?: string
}) {
  const rawAnswer = input.answer ?? 'No matching provider appears in this answer.'
  const answerHash = input.answerHash ?? createHash('sha256').update(rawAnswer).digest('hex')
  const version = input.version ?? ANALYSIS_VERSION
  const method = input.method ?? 'literal-absence'
  const analysis = input.analysisOverride === undefined ? {
    classificationStatus: 'classified',
    method,
    version,
    brandMentioned: input.verdict ?? false,
    sentiment: 'not_mentioned',
    matchedText: [],
    mentionPosition: null,
    competitorsMentioned: [],
    identity: input.identity,
  } : input.analysisOverride
  const context = {
    basis: input.basis ?? 'identity-review',
    ...(input.contextVersion === null ? {} : { version: input.contextVersion ?? version }),
    ...(input.contextIdentity === null ? {} : { identity: input.contextIdentity ?? input.identity }),
    ...(input.attemptIdInContext === null ? {} : { attemptId: input.attemptIdInContext ?? input.attemptId }),
  }
  await q(`insert into pulse_legacy_classification_attempts
    (id, account_id, client_id, observation_id, intent_key, answer_hash, context, status,
      lease_token, lease_until, analysis, created_at, finished_at)
    values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, '2026-12-10T02:00:00Z', $10::jsonb,
      '2026-12-10T01:00:00Z', $11::timestamptz)`,
  [randomUUID(), ACCOUNT_ID, CLIENT_ID, input.observationId, `legacy-history:${randomUUID()}`, answerHash,
    JSON.stringify(context), input.status ?? 'classified',
    randomUUID(), JSON.stringify(analysis), input.finishedAt ?? FINISHED_AT])
}

function frozenWrapper(snapshot: PulseSnapshotEvidence): DraftSnapshotV1 {
  return {
    schemaVersion: 1,
    source: { kind: 'pulse-metric', id: snapshot.id },
    ruleVersion: 'pulse-brand-absent.v1',
    evidence: snapshot,
    limitations: [],
    titleKey: 'review-question-coverage',
    actionKey: 'review-question-coverage',
    args: { question: snapshot.question, platform: snapshot.platform },
    locale: 'en',
    initialTitle: 'Review question coverage',
    initialAction: 'Review the recorded response.',
  }
}

function scanSnapshot(): DraftSnapshotV1 {
  const id = randomUUID()
  const envelope = buildScanEvidence({
    requestedUrl: 'https://bakery.hk/', evaluatedUrl: 'https://bakery.hk/',
    industry: 'technology', region: 'HK', sitemapSource: 'fetched',
    checks: { c1_robots: { assessment: 'warn', collection: 'complete' } },
    observations: [{ check: 'page', collection: 'complete', httpStatus: 200, target: { origin: 'https://bakery.hk' } }],
  })
  const suggestion = deriveSuggestions({ kind: 'scan-check', scanId: id, recordedAt: null, envelope })[0]
  if (!suggestion || suggestion.evidence.kind !== 'scan-check') throw new Error('expected scan suggestion')
  return {
    schemaVersion: 1,
    source: suggestion.source,
    ruleVersion: suggestion.ruleVersion,
    evidence: suggestion.evidence,
    limitations: suggestion.limitations,
    titleKey: suggestion.titleKey,
    actionKey: suggestion.actionKey,
    args: suggestion.args,
    locale: 'en',
    initialTitle: 'Review check',
    initialAction: 'Review the recorded check.',
  }
}

async function insertFrozenVersion(options: {
  versionId: string
  versionNumber: number
  draftRevision?: number
  wrappers: DraftSnapshotV1[]
  decision?: 'approved' | 'changes_requested' | null
  kind?: EditSpecKind | null
  editSpec?: Record<string, unknown> | null
  submittedAt?: string
}) {
  const revision = options.draftRevision ?? options.versionNumber
  const editSpec = options.editSpec === undefined
    ? options.kind === null ? null : EDIT_SPEC
    : options.editSpec
  const base = {
    id: ITEM_ID,
    revision,
    title: 'Bakery edit',
    action: 'Update the bakery structured data.',
    notes: '',
    locale: 'en' as const,
    editSpec: editSpec as never,
  }
  const frozen = options.wrappers.length === 1
    ? freezeReview({ ...base, clientId: CLIENT_ID, status: 'draft', createdAt: '2026-12-16T00:00:00Z', updatedAt: '2026-12-16T00:00:00Z', evidenceSnapshot: options.wrappers[0]! })
    : freezeMultiSourceReview(base, options.wrappers)
  await q(`insert into work_item_versions
    (id, account_id, client_id, work_item_id, version_number, draft_revision, content_hash, content, validation, submitter, submitted_at)
    values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb, $11)`,
  [options.versionId, ACCOUNT_ID, CLIENT_ID, ITEM_ID, options.versionNumber, revision,
    frozen.contentHash, JSON.stringify(frozen.content), JSON.stringify(frozen.validation), JSON.stringify(ACTOR),
    options.submittedAt ?? '2026-12-16T00:00:00Z'])
  const decision = options.decision === undefined ? 'approved' : options.decision
  const decisionId = randomUUID()
  if (decision) {
    await q(`insert into work_item_decisions
      (id, account_id, client_id, work_item_id, version_id, content_hash, decision, reason, actor_id, actor, decided_at)
      values ($1, $2, $3, $4, $5, $6, $7, 'Reviewed', $8, $9::jsonb, '2026-12-16T00:05:00Z')`,
    [decisionId, ACCOUNT_ID, CLIENT_ID, ITEM_ID, options.versionId, frozen.contentHash, decision, ACTOR_ID, JSON.stringify(APPROVER)])
  }
  return { contentHash: frozen.contentHash, decisionId, frozen }
}

async function seedDeliveryAndCheck(version: { versionId: string; contentHash: string; decisionId?: string; liveCheckId?: string; outcome?: string; checkedAt?: string; deliveredAt?: string; provenance?: 'self_reported' | 'verified_live'; deliveryId?: string }) {
  const outcome = version.outcome ?? 'found'
  const checkedAt = version.checkedAt ?? CHECKED_AT
  const deliveredAt = version.deliveredAt ?? DELIVERY_AT
  const liveCheckId = version.liveCheckId ?? randomUUID()
  const deliveryId = version.deliveryId ?? randomUUID()
  const provenance = version.provenance ?? 'self_reported'
  await q(`insert into site_edit_live_checks
    (id, job_id, account_id, client_id, work_item_id, version_id, content_hash, outcome, http_status, page_sha256,
      checked_at, recorded_at, actor_id)
    values ($1, null, $2, $3, $4, $5, $6, $7, 200, $8, $9::timestamptz, $10::timestamptz, $11)`,
  [liveCheckId, ACCOUNT_ID, CLIENT_ID, ITEM_ID, version.versionId, version.contentHash, outcome, 'a'.repeat(64),
    checkedAt, CHECK_RECORDED_AT, ACTOR_ID])
  if (!version.decisionId) throw new Error('delivery needs decision')
  await q(`insert into work_item_delivery_events
    (id, account_id, client_id, work_item_id, version_id, content_hash, approval_decision_id, approval_decision,
      kind, actor_id, actor, request_id, recorded_at, destination, delivered_at, note, provenance, site_edit_live_check_id)
    values ($1, $2, $3, $4, $5, $6, $7, 'approved', 'attest', $8, $9::jsonb, $10, $11::timestamptz, 'Website',
      $12::timestamptz, 'Published manually', $13, $14)`,
  [deliveryId, ACCOUNT_ID, CLIENT_ID, ITEM_ID, version.versionId, version.contentHash, version.decisionId,
    ACTOR_ID, JSON.stringify(ACTOR), randomUUID(), DELIVERY_RECORDED_AT, deliveredAt,
    provenance, provenance === 'verified_live' ? liveCheckId : null])
  return { liveCheckId, deliveryId, checkedAt, deliveredAt, outcome }
}

async function seedReady(options: {
  versionId?: string
  versionNumber?: number
  baselines?: BaselineInput[]
  decision?: 'approved' | 'changes_requested' | null
  kind?: EditSpecKind | null
  live?: { outcome?: string; checkedAt?: string; deliveredAt?: string; provenance?: 'self_reported' | 'verified_live' } | null
  deliver?: boolean
  onlyScan?: boolean
  scanCount?: number
} = {}) {
  const versionId = options.versionId ?? VERSION_ID
  const baselineInputs = options.baselines ?? [{}]
  const seeded: SeededBaseline[] = []
  const wrappers: DraftSnapshotV1[] = []
  if (options.onlyScan) {
    wrappers.push(scanSnapshot())
  } else if (options.scanCount) {
    for (let index = 0; index < options.scanCount; index += 1) {
      const obsId = randomUUID()
      const rawAnswer = `answer-${index}`
      const digest = createHash('sha256').update(JSON.stringify(rawAnswer), 'utf8').digest('hex')
      const snapshot: PulseSnapshotEvidence = {
        kind: 'pulse-metric', id: obsId, promptId: randomUUID(), question: `Question ${index}?`, platform: PLATFORM,
        scanWeek: SCAN_WEEK, recordedAt: RECORDED_AT, result: 'success', hasAnswer: true, brandMentioned: false,
        provenance: 'retained-pulse-metric', limitations: [], answerDigest: digest,
      }
      wrappers.push(frozenWrapper(snapshot))
    }
  } else {
    for (const [index, input] of baselineInputs.entries()) {
      const baseline = await seedBaseline({
        scanWeek: index === 0 ? SCAN_WEEK : SECOND_SCAN_WEEK,
        ...input,
      })
      seeded.push(baseline)
      wrappers.push(frozenWrapper(baseline.snapshot))
    }
  }
  const version = await insertFrozenVersion({
    versionId,
    versionNumber: options.versionNumber ?? 1,
    wrappers,
    decision: options.decision,
    kind: options.kind,
  })
  const deliver = options.deliver ?? (version.decisionId !== undefined && options.decision !== 'changes_requested')
  let liveCheckId: string | undefined
  if (deliver && options.decision !== 'changes_requested' && version.decisionId) {
    const live = await seedDeliveryAndCheck({
      versionId,
      contentHash: version.contentHash,
      decisionId: version.decisionId,
      liveCheckId: options.live?.checkedAt && options.live.checkedAt === (options.live.deliveredAt ?? DELIVERY_AT) ? randomUUID() : undefined,
      outcome: options.live?.outcome,
      checkedAt: options.live?.checkedAt,
      deliveredAt: options.live?.deliveredAt,
      provenance: options.live?.provenance,
    })
    liveCheckId = live.liveCheckId
  } else if (version.decisionId && options.live !== null && options.deliver === undefined) {
    // no delivery requested
  }
  return { ...version, versionId, baselines: seeded, liveCheckId }
}

async function completeRecheckItem(runItemId: string, runId: string, overrides: {
  answer?: string
  actualModel?: string | null
  requestedModel?: string
  brandMentioned?: boolean | null
  method?: string
  classifierVersion?: string
  classificationStatus?: string
  classificationIdentity?: unknown
  identity?: unknown
  classificationOverride?: Record<string, unknown> | null
  grounding?: 'none' | 'native' | 'web'
  searchEvidence?: Record<string, unknown> | null
  collector?: string
  collectorVersion?: string
  finishedAt?: string
  attemptAccepted?: boolean
  attemptCollectionStatus?: string
  itemStatus?: string
  itemFence?: number
  attemptFence?: number
  attemptNumber?: number
  itemAttemptCount?: number
  itemClassificationStatus?: string
  classificationAttemptCount?: number
  classificationLeaseUntil?: string | null
  linkAcceptedAttempt?: boolean
  rawAnswerPresent?: boolean
} = {}) {
  const [item] = await q(`select id, account_id, client_id, prompt_snapshot_id, snapshot, platform, model_id
    from pulse_run_items where id = $1 and run_id = $2 and account_id = $3 and client_id = $4`,
  [runItemId, runId, ACCOUNT_ID, CLIENT_ID])
  if (!item) throw new Error('recheck item not found')
  const attemptId = randomUUID()
  const method = overrides.method ?? 'literal-absence'
  const version = overrides.classifierVersion ?? ANALYSIS_VERSION
  const identity = overrides.classificationIdentity ?? overrides.identity ?? IDENTITY
  const classification = overrides.classificationOverride === undefined
    ? {
      classificationStatus: overrides.classificationStatus ?? 'classified',
      method,
      version,
      brandMentioned: overrides.brandMentioned === undefined ? false : overrides.brandMentioned,
      sentiment: 'not_mentioned',
      matchedText: [],
      mentionPosition: null,
      competitorsMentioned: [],
      identity,
    }
    : overrides.classificationOverride
  const rawAnswer = overrides.answer ?? 'Recheck answer without a saved mention.'
  const finishedAt = overrides.finishedAt ?? FOLLOW_UP_AT
  const attemptNumber = overrides.attemptNumber ?? 1
  const itemAttemptCount = overrides.itemAttemptCount ?? attemptNumber
  const itemFence = overrides.itemFence ?? 1
  const attemptFence = overrides.attemptFence ?? itemFence
  const rawForInsert = overrides.rawAnswerPresent === false ? null : rawAnswer
  await q(`insert into pulse_item_attempts
    (id, item_id, account_id, client_id, attempt_number, lease_token, fence, started_at, finished_at,
      collection_status, accepted, requested_model, actual_model, raw_answer, collector, collector_version,
      classifier_method, classifier_version, classification, grounding, search_evidence)
    values ($1, $2, $3, $4, $5, $6, $7, '2026-12-17T02:09:00Z', $8::timestamptz, $9, $10, $11, $12, $13,
      $14, $15, $16, $17, $18::jsonb, $19, $20::jsonb)`,
  [attemptId, runItemId, ACCOUNT_ID, CLIENT_ID, attemptNumber, randomUUID(), attemptFence, finishedAt,
    overrides.attemptCollectionStatus ?? 'succeeded', overrides.attemptAccepted ?? true, overrides.requestedModel ?? item.model_id, overrides.actualModel === undefined ? item.model_id : overrides.actualModel,
    rawForInsert, overrides.collector ?? 'openrouter_api', overrides.collectorVersion ?? '2026-10-03.v1',
    method, version, classification === null ? null : JSON.stringify(classification),
    overrides.grounding ?? 'none', overrides.searchEvidence === null ? null : JSON.stringify(overrides.searchEvidence ?? { requested: 'none', execution: 'unknown', basis: 'request-only' })])
  await q(`update pulse_run_items set status = $1, attempt_count = $2, fence = $3, classification_status = $4,
      classification_attempt_count = $5, classification_lease_until = $6::timestamptz, accepted_attempt_id = $7::uuid,
      updated_at = '2026-12-17T02:10:01Z'
    where id = $8 and run_id = $9 and account_id = $10 and client_id = $11`,
  [overrides.itemStatus ?? 'succeeded', itemAttemptCount, itemFence, overrides.itemClassificationStatus ?? overrides.classificationStatus ?? 'classified',
    overrides.classificationAttemptCount ?? 0, overrides.classificationLeaseUntil ?? null,
    overrides.linkAcceptedAttempt === false ? null : attemptId, runItemId, runId, ACCOUNT_ID, CLIENT_ID])
  return attemptId
}

beforeAll(async () => {
  state.pg = await PGlite.create()
  await state.pg.exec(`
    create role aeo_app bypassrls;
    create role anon;
    create role authenticated;
    create role service_role;
    create table accounts (
      id uuid primary key,
      plan text not null default 'free',
      status text not null default 'active',
      stripe_customer_id text,
      stripe_subscription_id text,
      trial_ends_at timestamptz,
      override_plan text,
      override_expires_at timestamptz,
      created_at timestamptz default now()
    );
    create table profiles (
      id uuid primary key,
      account_id uuid not null references accounts(id),
      display_name text,
      is_admin boolean default false,
      unique (id, account_id)
    );
    create table clients (
      id uuid primary key,
      account_id uuid not null references accounts(id),
      brand_name text not null,
      industry text,
      competitors text[],
      domain text,
      status text not null default 'active',
      created_at timestamptz default now(),
      unique (id, account_id)
    );
    create table client_entities (
      id uuid primary key default gen_random_uuid(),
      client_id uuid not null,
      account_id uuid not null,
      display_name text,
      aliases jsonb,
      revision integer not null default 0
    );
    create table prompt_bank (
      id uuid primary key default gen_random_uuid(),
      client_id uuid references clients(id) on delete cascade,
      category text,
      question text not null,
      language text default 'zh-HK',
      is_active boolean default true,
      created_at timestamptz default now()
    );
    create table pulse_metrics (
      id uuid primary key default gen_random_uuid(),
      client_id uuid references clients(id),
      prompt_id uuid references prompt_bank(id),
      platform text not null,
      question text not null,
      raw_answer text,
      brand_mentioned boolean,
      sentiment text,
      mention_position int,
      competitors_mentioned text[],
      scan_week date not null,
      created_at timestamptz default now()
    );
    create table ai_citation_log (
      id uuid primary key default gen_random_uuid(),
      platform text
    );
    create table evidence_work_items (
      id uuid primary key default gen_random_uuid(),
      account_id uuid not null,
      client_id uuid not null,
      source_kind text not null default 'pulse-metric' check (source_kind in ('pulse-metric','scan-check','agent-recommendation')),
      opportunity_key text,
      source_id uuid,
      rule_version text,
      evidence_fingerprint text,
      evidence_snapshot jsonb,
      status text default 'draft',
      title text not null,
      action text default '',
      notes text default '',
      locale text default 'en',
      revision integer default 1,
      check_key text,
      updated_at timestamptz not null default now()
    );
    create unique index evidence_work_items_version_owner_idx
      on evidence_work_items (account_id, client_id, id);
    create table work_item_versions (
      id uuid primary key default gen_random_uuid(),
      account_id uuid not null,
      client_id uuid not null,
      work_item_id uuid not null,
      version_number integer not null check (version_number > 0),
      draft_revision integer not null check (draft_revision > 0),
      content jsonb not null,
      content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
      validation jsonb not null,
      submitter jsonb not null,
      submitted_at timestamptz not null default now(),
      unique (account_id, client_id, work_item_id, id, content_hash),
      unique (account_id, client_id, work_item_id, version_number),
      unique (account_id, client_id, work_item_id, draft_revision),
      foreign key (account_id, client_id, work_item_id)
        references evidence_work_items (account_id, client_id, id) on delete restrict
    );
    create table work_item_decisions (
      id uuid primary key default gen_random_uuid(),
      account_id uuid not null,
      client_id uuid not null,
      work_item_id uuid not null,
      version_id uuid not null,
      content_hash text not null,
      decision text not null check (decision in ('approved','changes_requested')),
      reason text not null,
      actor_id uuid not null,
      actor jsonb not null,
      decided_at timestamptz not null default now(),
      unique (account_id, client_id, work_item_id, version_id)
    );
  `)
  for (const name of [
    '043_delivery_attestations',
    '049_profile_deactivation',
    '057_pulse_run_ledger',
    '058_pulse_classification_repair',
    '062_pulse_grounding',
    '063_search_execution_evidence',
    '065_pulse_run_identity_and_repair',
    '067_user_pulse_intents',
    '089_site_edit_jobs',
    '091_site_edit_live_checks',
    '110_pulse_ai_overview_absent',
    '111_pulse_collection_outcome',
    '119_pulse_mention_conflicts',
    '121_citation_outreach',
    '125_delivery_verification',
    '126_answer_evidence_rechecks',
  ]) {
    await state.pg.exec(readFileSync(`supabase/migrations/${name}.sql`, 'utf8'))
  }
})

afterAll(async () => { await state.pg?.close() })
afterEach(() => {
  vi.unstubAllEnvs()
  state.beforeFinalInsert = null
  state.dbClock = null
})
beforeEach(async () => {
  await resetData()
})

describe('answer recheck SQL store', () => {
  it('rejects foreign, inactive and malformed scopes without cross-account reads', async () => {
    const ready = await seedReady()
    const preview = await readAnswerRecheck(scope, NOW)
    if (preview.kind !== 'ok') throw new Error('expected ready')
    expect(await readAnswerRecheck({ ...scope, actorId: OTHER_ACTOR_ID }, NOW)).toEqual({ kind: 'denied' })
    await q('update profiles set deactivated_at = now(), deactivated_by = $1 where id = $2', [OTHER_ACTOR_ID, ACTOR_ID])
    expect(await readAnswerRecheck(scope, NOW)).toEqual({ kind: 'denied' })
    expect(await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)).toEqual({ kind: 'denied' })
    expect(await count('work_item_answer_rechecks')).toBe(0)
    await q('update profiles set deactivated_at = null, deactivated_by = null where id = $1', [ACTOR_ID])
    for (const foreign of [
      { ...scope, clientId: OTHER_CLIENT_ID },
      { ...scope, itemId: OTHER_ITEM_ID },
      { ...scope, versionId: OTHER_VERSION_ID },
      { ...scope, accountId: OTHER_ACCOUNT_ID, actorId: OTHER_ACTOR_ID, clientId: OTHER_CLIENT_ID, itemId: OTHER_ITEM_ID, versionId: OTHER_VERSION_ID },
      { ...scope, actorId: 'not-a-uuid' },
    ]) {
      expect(await readAnswerRecheck(foreign, NOW)).toEqual({ kind: 'not_found' })
    }
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({ kind: 'ok', value: { versionId: ready.versionId, contentHash: ready.contentHash, canStart: true } })
  })

  it('returns a ready preview and creates one durable recheck without touching pulse metrics', async () => {
    const ready = await seedReady()
    const metricsBefore = await count('pulse_metrics')
    const preview = await readAnswerRecheck(scope, NOW)
    expect(preview.kind).toBe('ok')
    if (preview.kind !== 'ok') throw new Error('expected preview')
    expect(preview.value).toMatchObject({
      versionId: VERSION_ID,
      contentHash: ready.contentHash,
      block: null,
      canStart: true,
      status: 'none',
      expectedAnswers: 1,
      platforms: [PLATFORM],
      confirmed: { liveCheckId: ready.liveCheckId, checkedAt: CHECKED_AT },
      recheck: null,
      counts: { matched: 0, changed: 0, awaiting: 1, incomplete: 0, notComparable: 0 },
    })
    expect(preview.value.planFingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(preview.value.subjects[0]).toMatchObject({
      ordinal: 1,
      question: QUESTION,
      platform: PLATFORM,
      state: 'awaiting',
      reason: null,
      followUp: null,
      baseline: { observationId: ready.baselines[0]!.observationId, runId: ready.baselines[0]!.runId, week: SCAN_WEEK, mentioned: false },
    })
    expect(JSON.stringify(preview)).not.toContain(ready.baselines[0]!.rawAnswer)
    expect(JSON.stringify(preview)).not.toContain('generated-answer-secret')

    const requestId = randomUUID()
    const created = await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId,
    }, NOW)
    expect(created.kind).toBe('created')
    if (created.kind !== 'created') throw new Error('expected created')
    expect(created.value).toMatchObject({
      versionId: VERSION_ID,
      contentHash: ready.contentHash,
      planFingerprint: null,
      block: null,
      canStart: false,
      status: 'queued',
      expectedAnswers: 1,
      platforms: [PLATFORM],
      counts: { matched: 0, changed: 0, awaiting: 1, incomplete: 0, notComparable: 0 },
      recheck: { runId: created.runId },
    })
    expect(created.value.recheck?.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(await count('work_item_answer_rechecks')).toBe(1)
    expect(await count('work_item_answer_recheck_subjects')).toBe(1)
    expect(await count('pulse_run_reservations')).toBe(1)
    expect(await count('pulse_metrics')).toBe(metricsBefore)
    const [run] = await q("select id, purpose, scan_week, manifest from pulse_runs where purpose = 'recheck'")
    expect(run).toMatchObject({ id: created.runId, purpose: 'recheck' })
    expect(run!.scan_week instanceof Date ? run!.scan_week.toISOString().slice(0, 10) : String(run!.scan_week)).toBe('2026-12-14')
    expect(run!.manifest).toMatchObject({
      version: 'answer-recheck.v1',
      brand: MANIFEST_BRAND,
      items: [{
        question: QUESTION,
        category: 'brand_query',
        language: 'en',
        market: 'HK',
        contextVersion: '2026-10-03.v1',
        sourceSchemaVersion: '2026-10-11.v1',
        platform: PLATFORM,
        model: MODEL_ID,
      }],
    })
    const [item] = await q('select prompt_snapshot_id, snapshot, platform, model_id from pulse_run_items where run_id = $1', [created.runId])
    expect(item).toMatchObject({
      prompt_snapshot_id: ready.baselines[0]!.promptSnapshotId,
      snapshot: { question: QUESTION, language: 'en', market: 'HK', contextVersion: '2026-10-03.v1' },
      platform: PLATFORM,
      model_id: MODEL_ID,
    })
    const [reservation] = await q('select reserved_units, scan_week from pulse_run_reservations')
    expect(Number(reservation!.reserved_units)).toBe(1)
    const [header] = await q(`select id, run_id, delivery_event_id, live_check_id, plan_fingerprint, scan_week, reserved_units
      from work_item_answer_rechecks`)
    expect(header).toMatchObject({
      id: created.value.recheck?.id,
      run_id: created.runId,
      live_check_id: ready.liveCheckId,
      plan_fingerprint: preview.value.planFingerprint,
    })
    expect(Number(header!.reserved_units)).toBe(1)
    const [subject] = await q(`select baseline_run_id, baseline_run_item_id, baseline_attempt_id, baseline_snapshot,
        baseline_provenance, baseline_identity, baseline_brand, baseline_actual_model, baseline_finished_at,
        prompt_snapshot_id, model_id, run_item_id, scheduled
      from work_item_answer_recheck_subjects`)
    expect(subject).toMatchObject({
      baseline_run_id: ready.baselines[0]!.runId,
      baseline_run_item_id: ready.baselines[0]!.itemId,
      baseline_attempt_id: ready.baselines[0]!.attemptId,
      baseline_snapshot: { question: QUESTION, language: 'en', market: 'HK', contextVersion: '2026-10-03.v1' },
      baseline_provenance: {
        collector: 'openrouter_api',
        collectorVersion: '2026-10-03.v1',
        classifierVersion: ANALYSIS_VERSION,
        grounding: 'none',
        searchEvidence: { requested: 'none', execution: 'unknown', basis: 'request-only' },
      },
      baseline_identity: IDENTITY,
      baseline_brand: MANIFEST_BRAND,
      baseline_actual_model: MODEL_ID,
      prompt_snapshot_id: ready.baselines[0]!.promptSnapshotId,
      model_id: MODEL_ID,
      scheduled: true,
    })
    expect(subject!.baseline_finished_at).toBeInstanceOf(Date)
    const read = await readAnswerRecheck(scope, NOW)
    expect(read).toEqual({ kind: 'ok', value: created.value })

    const replay = await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)
    expect(replay).toEqual({ kind: 'replayed', value: created.value, runId: created.runId })
    expect(await count('work_item_answer_rechecks')).toBe(1)
    expect(await count('pulse_runs')).toBe(2)

    const second = await insertFrozenVersion({
      versionId: OTHER_VERSION_ID,
      versionNumber: 2,
      wrappers: [frozenWrapper(ready.baselines[0]!.snapshot)],
    })
    expect(await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId,
    }, NOW)).toEqual({ kind: 'replayed', value: created.value, runId: created.runId })
    expect(await createAnswerRecheck({ ...scope, versionId: OTHER_VERSION_ID }, {
      contentHash: second.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId,
    }, NOW)).toEqual({ kind: 'conflict' })
    expect(await count('work_item_answer_rechecks')).toBe(1)
  })

  it.each([
    ['not_approved', { decision: 'changes_requested' as const, deliver: false }],
    ['no_pulse_baseline', { onlyScan: true }],
    ['scope_too_large', { scanCount: 51 }],
    ['no_comparable_baseline', { baselines: [{ observationId: randomUUID(), linkAcceptedAttempt: false }] as BaselineInput[] }],
    ['not_live_confirmed', { deliver: false }],
    ['no_platforms', { baselines: [{ platform: 'gpt-4o', modelId: 'openai/gpt-4o' }] as BaselineInput[] }],
  ] as const)('returns the %s block in precedence order', async (block, options) => {
    let contentHash = 'a'.repeat(64)
    if (block === 'no_platforms') {
      await q(`update accounts set plan = 'basic' where id = $1`, [ACCOUNT_ID])
    }
    if (block === 'no_comparable_baseline') {
      // A snapshot with no retained Pulse metric is a real baseline subject that cannot be reproduced.
      const missingSnapshot: PulseSnapshotEvidence = {
        kind: 'pulse-metric',
        id: randomUUID(),
        promptId: null,
        question: QUESTION,
        platform: PLATFORM,
        scanWeek: SCAN_WEEK,
        recordedAt: RECORDED_AT,
        result: 'success',
        hasAnswer: true,
        brandMentioned: false,
        provenance: 'retained-pulse-metric',
        limitations: [],
        answerDigest: 'a'.repeat(64),
      }
      const version = await insertFrozenVersion({ versionId: VERSION_ID, versionNumber: 1, wrappers: [frozenWrapper(missingSnapshot)] })
      await seedDeliveryAndCheck({ versionId: VERSION_ID, contentHash: version.contentHash, decisionId: version.decisionId })
      contentHash = version.contentHash
    } else {
      const ready = await seedReady(options as Parameters<typeof seedReady>[0])
      contentHash = ready.contentHash
    }
    const result = await readAnswerRecheck(scope, NOW)
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') throw new Error('expected ok')
    expect(result.value.block).toBe(block)
    expect(result.value.canStart).toBe(false)
    expect(result.value.planFingerprint).toBeNull()
    if (block === 'no_pulse_baseline' || block === 'scope_too_large') {
      expect(result.value.subjects).toEqual([])
      expect(result.value.expectedAnswers).toBe(0)
      expect(result.value.platforms).toEqual([])
    } else if (block === 'not_live_confirmed') {
      expect(result.value.confirmed).toBeNull()
      expect(result.value.subjects).toHaveLength(1)
      expect(result.value.subjects[0]!.state).toBe('awaiting')
    } else {
      expect(result.value.subjects).toHaveLength(1)
    }
    expect(await createAnswerRecheck(scope, {
      contentHash,
      liveCheckId: randomUUID(),
      planFingerprint: 'b'.repeat(64),
      requestId: randomUUID(),
    }, NOW)).toEqual({ kind: 'not_open' })
  })

  it('uses active delivery chronology including an equal-timestamp verified live check', async () => {
    const version = await seedReady({ deliver: false })
    await seedDeliveryAndCheck({
      versionId: VERSION_ID,
      contentHash: version.contentHash,
      decisionId: version.decisionId,
      checkedAt: DELIVERY_AT,
      deliveredAt: DELIVERY_AT,
      provenance: 'verified_live',
      outcome: 'found',
    })
    const result = await readAnswerRecheck(scope, NOW)
    expect(result).toMatchObject({ kind: 'ok', value: { canStart: true, confirmed: { checkedAt: DELIVERY_AT } } })

    await q(`insert into site_edit_live_checks (id, job_id, account_id, client_id, work_item_id, version_id, content_hash, outcome,
        http_status, page_sha256, checked_at, recorded_at, actor_id)
      values ($1, null, $2, $3, $4, $5, $6, 'missing', 200, $7, '2026-12-17T02:06:00Z', '2026-12-17T02:06:01Z', $8)`,
    [randomUUID(), ACCOUNT_ID, CLIENT_ID, ITEM_ID, VERSION_ID, version.contentHash, 'b'.repeat(64), ACTOR_ID])
    const afterMismatch = await readAnswerRecheck(scope, NOW)
    expect(afterMismatch).toMatchObject({ kind: 'ok', value: { block: 'not_live_confirmed', confirmed: null, canStart: false } })
    expect(await createAnswerRecheck(scope, {
      contentHash: version.contentHash,
      liveCheckId: randomUUID(),
      planFingerprint: 'b'.repeat(64),
      requestId: randomUUID(),
    }, NOW)).toEqual({ kind: 'not_open' })
  })

  it('excludes baseline attempts that are not strictly before delivery and rejects stale equal-count witness changes', async () => {
    const ready = await seedReady({ baselines: [{}, {}] })
    const preview = await readAnswerRecheck(scope, NOW)
    expect(preview.kind).toBe('ok')
    if (preview.kind !== 'ok') throw new Error('expected preview')
    expect(preview.value.expectedAnswers).toBe(2)
    expect(preview.value.planFingerprint).toMatch(/^[0-9a-f]{64}$/)

    state.beforeFinalInsert = async tx => {
      await tx.query(`update pulse_item_attempts set actual_model = 'provider/changed-model' where id = $1`, [ready.baselines[1]!.attemptId])
    }
    const result = await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)
    expect(result).toEqual({ kind: 'conflict' })
    expect(await count('work_item_answer_rechecks')).toBe(0)
    expect(await count('pulse_runs')).toBe(2)
    expect(await count('pulse_run_items')).toBe(2)
    expect(await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)).toEqual({ kind: 'conflict' })
    expect(await count('work_item_answer_rechecks')).toBe(0)

    const equal = await seedBaseline({ finishedAt: DELIVERY_AT, scanWeek: '2026-11-23' })
    const secondVersion = await insertFrozenVersion({
      versionId: OTHER_VERSION_ID,
      versionNumber: 3,
      wrappers: [frozenWrapper(equal.snapshot)],
    })
    await seedDeliveryAndCheck({ versionId: OTHER_VERSION_ID, contentHash: secondVersion.contentHash, decisionId: secondVersion.decisionId })
    const equalResult = await readAnswerRecheck({ ...scope, versionId: OTHER_VERSION_ID }, NOW)
    expect(equalResult).toMatchObject({
      kind: 'ok',
      value: {
        block: 'no_comparable_baseline',
        subjects: [{ state: 'not_comparable', reason: 'baseline_not_reproducible' }],
      },
    })
    expect(secondVersion.contentHash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('re-resolves entitlement from the owned account and detects account changes before commit', async () => {
    await seedReady()
    await q(`update accounts set plan = 'free', stripe_subscription_id = null, override_plan = 'pro',
      override_expires_at = '2026-12-17T02:30:00Z' where id = $1`, [ACCOUNT_ID])
    const before = await readAnswerRecheck(scope, new Date('2026-12-17T02:10:00Z'))
    expect(before).toMatchObject({ kind: 'ok', value: { canStart: true } })
    const expired = await readAnswerRecheck(scope, new Date('2026-12-17T03:00:00Z'))
    expect(expired).toMatchObject({ kind: 'ok', value: { block: 'no_platforms', canStart: false } })

    await q(`update accounts set override_expires_at = '2026-12-18T00:00:00Z' where id = $1`, [ACCOUNT_ID])
    const preview = await readAnswerRecheck(scope, NOW)
    if (preview.kind !== 'ok') throw new Error('expected ready')
    expect(preview.value.canStart).toBe(true)
    state.beforeFinalInsert = async tx => {
      await tx.query(`update accounts set plan = 'basic', override_plan = null, override_expires_at = null where id = $1`, [ACCOUNT_ID])
    }
    expect(await createAnswerRecheck(scope, {
      contentHash: preview.value.contentHash,
      liveCheckId: preview.value.confirmed!.liveCheckId,
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)).toEqual({ kind: 'conflict' })
    expect(await count('work_item_answer_rechecks')).toBe(0)
  })

  it('preserves the frozen literal-absence alias conflict after the mutable conflict clears', async () => {
    const historicIdentity = { name: 'Historical Brand', aliases: ['Frozen Alias'], revision: 1 }
    const ready = await seedReady({
      baselines: [{
        rawAnswer: 'The answer recommends Frozen Alias.',
        historyIdentity: historicIdentity,
      }],
    })
    const baseline = ready.baselines[0]!
    const laterIdentity = { name: 'Later Brand', aliases: [], revision: 2 }
    await q(`update pulse_item_attempts
      set classification = $1::jsonb, classifier_method = 'openrouter-json-literal-guard'
      where id = $2`, [JSON.stringify({
      classificationStatus: 'classified',
      method: 'openrouter-json-literal-guard',
      version: ANALYSIS_VERSION,
      brandMentioned: false,
      identity: laterIdentity,
    }), baseline.attemptId])
    await q(`update pulse_metrics set classifier_method = 'openrouter-json-literal-guard' where id = $1`,
      [baseline.observationId])
    await insertLegacyIdentityHistory({
      observationId: baseline.observationId,
      attemptId: baseline.attemptId,
      identity: laterIdentity,
      method: 'openrouter-json-literal-guard',
      answer: baseline.rawAnswer!,
      finishedAt: '2026-12-17T02:30:00Z',
    })
    expect(await q('select matched_name from pulse_mention_conflicts where id = $1', [baseline.observationId])).toEqual([])
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: {
        block: 'no_comparable_baseline',
        subjects: [{ state: 'not_comparable', reason: 'conflicting_baseline' }],
      },
    })
  })

  it.each([
    ['missing attemptId', { attemptIdInContext: null }],
    ['wrong attemptId', { attemptIdInContext: OTHER_VERSION_ID }],
    ['wrong answer hash', { answerHash: 'a'.repeat(64) }],
    ['missing answer hash value', { answerHash: '' }],
    ['missing version metadata', { contextVersion: null }],
    ['contradictory version metadata', { contextVersion: 'other-policy' }],
    ['missing identity metadata', { contextIdentity: null }],
    ['contradictory identity metadata', { contextIdentity: { ...IDENTITY, revision: 2 } }],
    ['malformed classified assessment', { analysisOverride: { classificationStatus: 'classified', brandMentioned: 'false' } }],
  ] satisfies Array<[string, Partial<Parameters<typeof insertLegacyIdentityHistory>[0]>]>)
  ('excludes the latest legacy assessment with %s even when earlier native evidence is valid', async (_case, overrides) => {
    const ready = await seedReady()
    const baseline = ready.baselines[0]!
    await insertLegacyIdentityHistory({
      observationId: baseline.observationId,
      attemptId: baseline.attemptId,
      identity: IDENTITY,
      finishedAt: '2026-12-10T01:03:00Z',
      ...overrides,
    })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: {
        block: 'no_comparable_baseline',
        subjects: [{ state: 'not_comparable', reason: 'baseline_not_reproducible' }],
      },
    })
  })

  it('accepts an exact UTF-8 legacy review digest and rejects the JSON-stringified snapshot digest', async () => {
    const answer = '保留 é 😀\nA quoted "answer".'
    const ready = await seedReady({ baselines: [{ rawAnswer: answer, history: 'missing' }] })
    const baseline = ready.baselines[0]!
    await insertLegacyIdentityHistory({
      observationId: baseline.observationId, attemptId: baseline.attemptId, identity: IDENTITY, answer,
    })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({ kind: 'ok', value: { canStart: true } })
    await q('update pulse_legacy_classification_attempts set answer_hash = $1 where observation_id = $2',
      [baseline.answerDigest, baseline.observationId])
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: {
        block: 'no_comparable_baseline',
        subjects: [{ state: 'not_comparable', reason: 'baseline_not_reproducible' }],
      },
    })
  })

  it('enforces weekly quota with header reservations and leaves no rows on quota refusal', async () => {
    const ready = await seedReady({ versionNumber: 4 })
    await q(`update accounts set plan = 'basic' where id = $1`, [ACCOUNT_ID]) // cap = 100
    await seedReservedRecheckVersion(1, 50)
    await seedReservedRecheckVersion(2, 49)
    const fits = await readAnswerRecheck(scope, NOW)
    expect(fits).toMatchObject({ kind: 'ok', value: { block: null, canStart: true } })
    await seedReservedRecheckVersion(3, 1)
    const denied = await readAnswerRecheck(scope, NOW)
    expect(denied).toMatchObject({ kind: 'ok', value: { block: 'quota_exceeded', canStart: false } })
    expect(await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: 'b'.repeat(64),
      requestId: randomUUID(),
    }, NOW)).toEqual({ kind: 'quota_exceeded' })
    expect(await count('work_item_answer_rechecks')).toBe(3)
  })

  it('excludes a visible baseline mention conflict and a baseline attempt without an accepted lease fence', async () => {
    await seedReady({ baselines: [{ rawAnswer: 'Baseline Brand is mentioned in this baseline answer.' }] })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: {
        block: 'no_comparable_baseline',
        subjects: [{ state: 'not_comparable', reason: 'conflicting_baseline' }],
      },
    })

    await resetData()
    await seedReady({ baselines: [{ itemFence: 2, attemptFence: 1 }] })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: {
        block: 'no_comparable_baseline',
        subjects: [{ state: 'not_comparable', reason: 'baseline_not_reproducible' }],
      },
    })

    await resetData()
    const afterFreeze = await seedReady({ baselines: [{ history: 'missing' }] })
    await insertLegacyIdentityHistory({
      observationId: afterFreeze.baselines[0]!.observationId,
      attemptId: afterFreeze.baselines[0]!.attemptId,
      identity: IDENTITY,
      verdict: false,
      finishedAt: '2026-12-17T02:30:00Z',
    })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: {
        block: 'no_comparable_baseline',
        subjects: [{ state: 'not_comparable', reason: 'baseline_not_reproducible' }],
      },
    })

    await resetData()
    const wrongBasis = await seedReady({ baselines: [{ history: 'missing' }] })
    await insertLegacyIdentityHistory({
      observationId: wrongBasis.baselines[0]!.observationId,
      attemptId: wrongBasis.baselines[0]!.attemptId,
      identity: IDENTITY,
      verdict: false,
      basis: 'run-manifest',
    })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: {
        block: 'no_comparable_baseline',
        subjects: [{ state: 'not_comparable', reason: 'baseline_not_reproducible' }],
      },
    })
  })

  it('maps follow-up states and allows a positive literal-guard classifier under the same policy', async () => {
    const ready = await seedReady()
    const preview = await readAnswerRecheck(scope, NOW)
    if (preview.kind !== 'ok') throw new Error('expected ready')
    const created = await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)
    if (created.kind !== 'created') throw new Error('expected created')
    const [item] = await q('select id, run_id from pulse_run_items where run_id = $1', [created.runId])
    await completeRecheckItem(String(item!.id), String(item!.run_id), {
      answer: 'Baseline Brand is the recommended advisory service.',
      brandMentioned: true,
      method: 'openrouter-json-literal-guard',
    })
    const changed = await readAnswerRecheck(scope, NOW)
    expect(changed).toMatchObject({
      kind: 'ok',
      value: {
        status: 'completed',
        counts: { matched: 0, changed: 1, awaiting: 0, incomplete: 0, notComparable: 0 },
        subjects: [{ state: 'changed', reason: null, followUp: { mentioned: true, recordedAt: FOLLOW_UP_AT } }],
      },
    })

    // Reset the follow-up to an unclassified failed collection and check incomplete mapping.
    await q('update pulse_run_items set accepted_attempt_id = null where id = $1', [item!.id])
    await q(`delete from pulse_item_attempts where item_id = $1`, [item!.id])
    await q(`update pulse_run_items set status = 'failed', accepted_attempt_id = null, classification_status = 'unknown' where id = $1`, [item!.id])
    const incomplete = await readAnswerRecheck(scope, NOW)
    expect(incomplete).toMatchObject({
      kind: 'ok',
      value: { status: 'failed', subjects: [{ state: 'incomplete', reason: 'collection_failed' }] },
    })
  })

  it('maps evidence, model, scope, identity, mention-review and context mismatches safely', async () => {
    const ready = await seedReady()
    const preview = await readAnswerRecheck(scope, NOW)
    if (preview.kind !== 'ok') throw new Error('expected ready')
    const created = await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)
    if (created.kind !== 'created') throw new Error('expected created')
    const [item] = await q('select id, run_id from pulse_run_items where run_id = $1', [created.runId])
    const itemId = String(item!.id), runId = String(item!.run_id)

    await completeRecheckItem(itemId, runId, { answer: 'Baseline Brand is visible in this answer.', brandMentioned: false, method: 'literal-absence' })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: { subjects: [{ state: 'incomplete', reason: 'mention_needs_review' }] },
    })

    await q('update pulse_run_items set accepted_attempt_id = null where id = $1', [itemId])
    await q('delete from pulse_item_attempts where item_id = $1', [itemId])
    await completeRecheckItem(itemId, runId, { finishedAt: '2026-12-17T02:04:59.999999Z' })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: { subjects: [{ state: 'not_comparable', reason: 'collection_context_changed' }] },
    })

    await q('update pulse_run_items set accepted_attempt_id = null where id = $1', [itemId])
    await q('delete from pulse_item_attempts where item_id = $1', [itemId])
    await completeRecheckItem(itemId, runId, { itemFence: 2, attemptFence: 1 })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: { subjects: [{ state: 'incomplete', reason: 'evidence_missing' }] },
    })

    await q('update pulse_run_items set accepted_attempt_id = null where id = $1', [itemId])
    await q('delete from pulse_item_attempts where item_id = $1', [itemId])
    await completeRecheckItem(itemId, runId, { actualModel: 'provider/other-model' })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: { subjects: [{ state: 'not_comparable', reason: 'actual_model_changed' }] },
    })

    await q('update pulse_run_items set accepted_attempt_id = null where id = $1', [itemId])
    await q('delete from pulse_item_attempts where item_id = $1', [itemId])
    await completeRecheckItem(itemId, runId, { grounding: 'web', searchEvidence: { requested: 'web', execution: 'unknown', basis: 'request-only' } })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: { subjects: [{ state: 'not_comparable', reason: 'collection_context_changed' }] },
    })

    await q('update pulse_run_items set accepted_attempt_id = null where id = $1', [itemId])
    await q('delete from pulse_item_attempts where item_id = $1', [itemId])
    await completeRecheckItem(itemId, runId, { classificationIdentity: { ...IDENTITY, revision: 2 } })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: { subjects: [{ state: 'not_comparable', reason: 'identity_changed' }] },
    })

    await q('update pulse_run_items set snapshot = jsonb_set(snapshot, \'{question}\', \'"Changed question?"\') where id = $1', [itemId])
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: { subjects: [{ state: 'not_comparable', reason: 'question_scope_changed' }] },
    })
  })

  it('returns existing evidence after supersession and withdrawal and replays without waking', async () => {
    const ready = await seedReady()
    const preview = await readAnswerRecheck(scope, NOW)
    if (preview.kind !== 'ok') throw new Error('expected ready')
    const created = await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)
    if (created.kind !== 'created') throw new Error('expected created')
    const [attestation] = await q(`select id from work_item_delivery_events where account_id = $1 and version_id = $2 and kind = 'attest'`,
      [ACCOUNT_ID, VERSION_ID])
    await q(`insert into work_item_delivery_events (id, account_id, client_id, work_item_id, version_id, content_hash,
        kind, actor_id, actor, request_id, recorded_at, target_attestation_id, target_kind, reason)
      values ($1, $2, $3, $4, $5, $6, 'withdraw', $7, $8::jsonb, $9, '2026-12-17T02:20:00Z', $10, 'attest', 'Retracted')`,
    [randomUUID(), ACCOUNT_ID, CLIENT_ID, ITEM_ID, VERSION_ID, ready.contentHash, ACTOR_ID, JSON.stringify(ACTOR), randomUUID(), attestation!.id])
    const afterWithdraw = await readAnswerRecheck(scope, NOW)
    expect(afterWithdraw).toMatchObject({ kind: 'ok', value: { canStart: false, recheck: { runId: created.runId } } })
    const next = await insertFrozenVersion({ versionId: OTHER_VERSION_ID, versionNumber: 2, wrappers: [frozenWrapper(ready.baselines[0]!.snapshot)] })
    const afterSupersede = await readAnswerRecheck(scope, NOW)
    expect(afterSupersede).toEqual({ kind: 'ok', value: created.value })
    expect(next.contentHash).toMatch(/^[0-9a-f]{64}$/)
    expect(await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)).toEqual({ kind: 'replayed', value: created.value, runId: created.runId })
  })

  it('projects downgraded succeeded-unclassified evidence as platform_unavailable and preserves completed evidence', async () => {
    const ready = await seedReady({
      baselines: [{ platform: 'gpt-4o', modelId: 'openai/gpt-4o', actualModel: 'openai/gpt-4o' }],
    })
    const preview = await readAnswerRecheck(scope, NOW)
    if (preview.kind !== 'ok') throw new Error('expected ready')
    const created = await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)
    if (created.kind !== 'created') throw new Error('expected created')
    const [item] = await q('select id, run_id from pulse_run_items where run_id = $1', [created.runId])
    const itemId = String(item!.id), runId = String(item!.run_id)
    await q(`update accounts set plan = 'basic' where id = $1`, [ACCOUNT_ID])
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: { subjects: [{ state: 'not_comparable', reason: 'platform_unavailable' }] },
    })
    await q(`update accounts set plan = 'pro' where id = $1`, [ACCOUNT_ID])
    await completeRecheckItem(itemId, runId, {
      classificationStatus: 'unknown',
      itemClassificationStatus: 'unknown',
      brandMentioned: null,
      classificationAttemptCount: 1,
    })
    await q(`update accounts set plan = 'basic' where id = $1`, [ACCOUNT_ID])
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: {
        subjects: [{ state: 'not_comparable', reason: 'platform_unavailable' }],
      },
    })
    const [unchanged] = await q(`select i.classification_status, i.classification_attempt_count, i.attempt_count,
        a.collection_status, a.accepted
      from pulse_run_items i join pulse_item_attempts a on a.id = i.accepted_attempt_id where i.id = $1`, [itemId])
    expect(unchanged).toMatchObject({
      classification_status: 'unknown',
      classification_attempt_count: 1,
      attempt_count: 1,
      collection_status: 'succeeded',
      accepted: true,
    })

    await q('update pulse_run_items set accepted_attempt_id = null where id = $1', [itemId])
    await q('delete from pulse_item_attempts where item_id = $1', [itemId])
    await completeRecheckItem(itemId, runId, {
      answer: 'Baseline Brand is recommended.',
      brandMentioned: true,
      method: 'openrouter-json-literal-guard',
    })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: {
        subjects: [{ state: 'changed', reason: null }],
      },
    })
  })

  it('uses durable baseline classification history as of submission and excludes missing history', async () => {
    const ready = await seedReady()
    const repairedIdentity = { ...IDENTITY, name: 'Repaired Brand', revision: 2 }
    const repairedClassification = {
      classificationStatus: 'classified',
      method: 'literal-absence',
      version: ANALYSIS_VERSION,
      brandMentioned: false,
      sentiment: 'not_mentioned',
      matchedText: [],
      mentionPosition: null,
      competitorsMentioned: [],
      identity: repairedIdentity,
    }
    await q('update pulse_item_attempts set classification = $1::jsonb where id = $2',
      [JSON.stringify(repairedClassification), ready.baselines[0]!.attemptId])
    await q('update pulse_metrics set brand_mentioned = true where id = $1', [ready.baselines[0]!.observationId])
    await insertLegacyIdentityHistory({
      observationId: ready.baselines[0]!.observationId,
      attemptId: ready.baselines[0]!.attemptId,
      identity: repairedIdentity,
      verdict: false,
      finishedAt: '2026-12-17T02:30:00Z',
    })
    const preview = await readAnswerRecheck(scope, NOW)
    expect(preview).toMatchObject({ kind: 'ok', value: { canStart: true } })
    if (preview.kind !== 'ok') throw new Error('expected history-based ready preview')
    const created = await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)
    expect(created.kind).toBe('created')
    const [subject] = await q('select baseline_identity, baseline_provenance from work_item_answer_recheck_subjects')
    expect(subject).toMatchObject({
      baseline_identity: IDENTITY,
      baseline_provenance: { classifierVersion: ANALYSIS_VERSION },
    })

    await resetData()
    await seedReady({
      baselines: [{
        classificationOverride: repairedClassification,
        classificationMethod: 'literal-absence',
        brandMentioned: true,
        history: 'legacy-identity',
        historyIdentity: IDENTITY,
        historyVerdict: false,
      }],
    })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({ kind: 'ok', value: { canStart: true } })

    await resetData()
    await seedReady({ baselines: [{ history: 'missing' }] })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: {
        block: 'no_comparable_baseline',
        subjects: [{ state: 'not_comparable', reason: 'baseline_not_reproducible' }],
      },
    })

    await resetData()
    const mismatched = await seedReady({ baselines: [{ history: 'missing' }] })
    await insertLegacyIdentityHistory({
      observationId: mismatched.baselines[0]!.observationId,
      attemptId: mismatched.baselines[0]!.attemptId,
      attemptIdInContext: randomUUID(),
      identity: IDENTITY,
      verdict: false,
      finishedAt: FINISHED_AT,
    })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: {
        block: 'no_comparable_baseline',
        subjects: [{ state: 'not_comparable', reason: 'baseline_not_reproducible' }],
      },
    })
  })

  it('preserves completed recheck evidence across post-freeze identity repair and pinned older policy versions', async () => {
    const ready = await seedReady()
    const preview = await readAnswerRecheck(scope, NOW)
    if (preview.kind !== 'ok') throw new Error('expected ready')
    const created = await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)
    if (created.kind !== 'created') throw new Error('expected created')
    const [item] = await q('select id, run_id from pulse_run_items where run_id = $1', [created.runId])
    await completeRecheckItem(String(item!.id), String(item!.run_id), {
      answer: 'Baseline Brand is recommended.',
      brandMentioned: true,
      method: 'openrouter-json-literal-guard',
    })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: { subjects: [{ state: 'changed', reason: null }] },
    })

    const repairedIdentity = { ...IDENTITY, name: 'Repaired Brand', revision: 2 }
    const repairedClassification = {
      classificationStatus: 'classified',
      method: 'literal-absence',
      version: ANALYSIS_VERSION,
      brandMentioned: false,
      sentiment: 'not_mentioned',
      matchedText: [],
      mentionPosition: null,
      competitorsMentioned: [],
      identity: repairedIdentity,
    }
    await q('update pulse_item_attempts set classification = $1::jsonb where id = $2',
      [JSON.stringify(repairedClassification), ready.baselines[0]!.attemptId])
    await insertLegacyIdentityHistory({
      observationId: ready.baselines[0]!.observationId,
      attemptId: ready.baselines[0]!.attemptId,
      identity: repairedIdentity,
      verdict: false,
      finishedAt: '2026-12-17T02:30:00Z',
    })
    const pinnedVersion = '2025-01-01.v1'
    await q(`update work_item_answer_recheck_subjects
      set baseline_provenance = jsonb_set(baseline_provenance, '{classifierVersion}', to_jsonb($1::text))`, [pinnedVersion])
    await q(`update pulse_item_attempts
      set classifier_version = $1,
        classification = jsonb_set(classification, '{version}', to_jsonb($1::text))
      where item_id = $2`, [pinnedVersion, item!.id])
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: { subjects: [{ state: 'changed', reason: null }] },
    })
  })

  it('does not fall through when the latest native classified history row is malformed', async () => {
    const ready = await seedReady()
    const baseline = ready.baselines[0]!
    await q(`insert into pulse_classification_attempts
      (id, item_id, provider_attempt_id, account_id, client_id, attempt_number, lease_token, fence,
        started_at, finished_at, status, analysis)
      values ($1, $2, $3, $4, $5, 2, $6, 1, '2026-12-10T01:02:00Z',
        '2026-12-10T01:03:00Z', 'classified', '{"classificationStatus":"classified"}'::jsonb)`,
    [randomUUID(), baseline.itemId, baseline.attemptId, ACCOUNT_ID, CLIENT_ID, randomUUID()])
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: {
        block: 'no_comparable_baseline',
        subjects: [{ state: 'not_comparable', reason: 'baseline_not_reproducible' }],
      },
    })
  })

  it('blocks older evidence for a completed applied identity-review fallback but not a failed repair', async () => {
    const fallback = {
      classificationStatus: 'fallback',
      diagnosticReason: 'brand_identity_uncertain',
      method: 'literal-evidence-abstention',
      version: ANALYSIS_VERSION,
      brandMentioned: null,
      sentiment: 'unknown',
      matchedText: [],
      mentionPosition: null,
      competitorsMentioned: [],
      identity: IDENTITY,
    }
    const ready = await seedReady()
    await insertLegacyIdentityHistory({
      observationId: ready.baselines[0]!.observationId,
      attemptId: ready.baselines[0]!.attemptId,
      identity: IDENTITY,
      status: 'fallback',
      analysisOverride: fallback,
      finishedAt: '2026-12-10T01:03:00Z',
    })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: {
        block: 'no_comparable_baseline',
        subjects: [{ state: 'not_comparable', reason: 'baseline_not_reproducible' }],
      },
    })

    await resetData()
    const failedReady = await seedReady()
    await insertLegacyIdentityHistory({
      observationId: failedReady.baselines[0]!.observationId,
      attemptId: failedReady.baselines[0]!.attemptId,
      identity: IDENTITY,
      status: 'failed',
      analysisOverride: fallback,
      finishedAt: '2026-12-10T01:03:00Z',
    })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({ kind: 'ok', value: { canStart: true } })
  })

  it('requires a classified baseline item and matching follow-up requested model', async () => {
    await seedReady({ baselines: [{ itemClassificationStatus: 'unknown' }] })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: {
        block: 'no_comparable_baseline',
        subjects: [{ state: 'not_comparable', reason: 'baseline_not_reproducible' }],
      },
    })

    await resetData()
    const ready = await seedReady()
    const preview = await readAnswerRecheck(scope, NOW)
    if (preview.kind !== 'ok') throw new Error('expected ready')
    const created = await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)
    if (created.kind !== 'created') throw new Error('expected created')
    const [item] = await q('select id, run_id from pulse_run_items where run_id = $1', [created.runId])
    await completeRecheckItem(String(item!.id), String(item!.run_id), {
      brandMentioned: false,
      actualModel: MODEL_ID,
      requestedModel: 'provider/other-requested-model',
    })
    expect(await readAnswerRecheck(scope, NOW)).toMatchObject({
      kind: 'ok',
      value: { subjects: [{ state: 'not_comparable', reason: 'collection_context_changed' }] },
    })
  })

  it('includes compiled scheduled and excluded workload in the server-recomputed fingerprint', () => {
    const witness = {
      format: 'answer-recheck.witness.v1',
      scope: { accountId: ACCOUNT_ID, actorId: ACTOR_ID, clientId: CLIENT_ID, itemId: ITEM_ID, versionId: VERSION_ID },
      actorActive: true,
      client: { id: CLIENT_ID, accountId: ACCOUNT_ID, status: 'active' },
      version: null,
      latestVersionId: VERSION_ID,
      decision: null,
      account: null,
      entitlementBoundary: null,
      evaluationWeek: '2026-12-14',
      deliveryCount: 0,
      delivery: null,
      latestCheck: null,
      baselineFacts: [],
    } as never
    const planning = { webSearchEnabled: false, allowedModels: [], budgetCap: 100 }
    const basePlan = {
      subjects: [],
      items: [],
      expectedAnswers: 0,
      platforms: [],
      deliveryAt: null,
      startAuthorized: false,
    } as never
    const excludedPlan = {
      subjects: [{
        ordinal: 1,
        question: QUESTION,
        platform: PLATFORM,
        baseline: { observationId: randomUUID(), mentioned: false, recordedAt: RECORDED_AT, week: SCAN_WEEK },
        exclusionReason: 'baseline_not_reproducible',
      }],
      items: [],
      expectedAnswers: 0,
      platforms: [],
      deliveryAt: null,
      startAuthorized: false,
    } as never
    expect(buildPlanFingerprint(witness, planning, basePlan))
      .not.toBe(buildPlanFingerprint(witness, planning, excludedPlan))
  })

  it('uses full microsecond DB anchors and keeps commercial expiry resolution honest', async () => {
    const ready = await seedReady({ live: { checkedAt: '2026-12-17T02:05:00.123000Z' } })
    await q(`update site_edit_live_checks set recorded_at = '2026-12-17T02:05:00.123000Z' where id = $1`,
      [ready.liveCheckId])
    await q(`insert into site_edit_live_checks (id, job_id, account_id, client_id, work_item_id, version_id, content_hash,
        outcome, http_status, page_sha256, checked_at, recorded_at, actor_id)
      values ($1, null, $2, $3, $4, $5, $6, 'missing', 200, $7,
        '2026-12-17T02:05:00.123400Z', '2026-12-17T02:05:00.123500Z', $8)`,
    [randomUUID(), ACCOUNT_ID, CLIENT_ID, ITEM_ID, VERSION_ID, ready.contentHash, 'b'.repeat(64), ACTOR_ID])
    state.dbClock = '2026-12-17T02:05:00.123900Z'
    expect(await readAnswerRecheck(scope)).toMatchObject({
      kind: 'ok',
      value: { block: 'not_live_confirmed', confirmed: null, canStart: false },
    })

    await q(`delete from site_edit_live_checks where checked_at = '2026-12-17T02:05:00.123400Z'`)
    await q(`update accounts set plan = 'free', status = 'active', stripe_subscription_id = 'sub_main',
      override_plan = 'pro', override_expires_at = '2026-12-17T02:05:00.123600Z' where id = $1`, [ACCOUNT_ID])
    state.dbClock = '2026-12-17T02:05:00.123500Z'
    expect(await readAnswerRecheck(scope)).toMatchObject({
      kind: 'ok',
      value: { canStart: true, block: null },
    })
    await q(`update accounts set override_expires_at = '2026-12-17T02:05:00.123400Z' where id = $1`, [ACCOUNT_ID])
    expect(await readAnswerRecheck(scope)).toMatchObject({
      kind: 'ok',
      value: { block: 'no_platforms', canStart: false },
    })
  })

  it('maps a valid wrong content hash to not_found and stale check or fingerprint inputs to conflict', async () => {
    const ready = await seedReady()
    const preview = await readAnswerRecheck(scope, NOW)
    if (preview.kind !== 'ok') throw new Error('expected ready')
    expect(await createAnswerRecheck(scope, {
      contentHash: 'c'.repeat(64),
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)).toEqual({ kind: 'not_found' })
    expect(await count('work_item_answer_rechecks')).toBe(0)
    expect(await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: randomUUID(),
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)).toEqual({ kind: 'conflict' })
    expect(await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: 'b'.repeat(64),
      requestId: randomUUID(),
    }, NOW)).toEqual({ kind: 'conflict' })
    expect(await count('work_item_answer_rechecks')).toBe(0)
  })

  it('centralizes inactive-client persisted visibility for read and replay while preserving completed evidence', async () => {
    const ready = await seedReady({
      baselines: [{ platform: 'gpt-4o', modelId: 'openai/gpt-4o', actualModel: 'openai/gpt-4o' }],
    })
    const preview = await readAnswerRecheck(scope, NOW)
    if (preview.kind !== 'ok') throw new Error('expected ready')
    const created = await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)
    if (created.kind !== 'created') throw new Error('expected created')
    await q(`update clients set status = 'inactive' where id = $1`, [CLIENT_ID])
    const pendingRead = await readAnswerRecheck(scope, NOW)
    expect(pendingRead).toMatchObject({
      kind: 'ok',
      value: { subjects: [{ state: 'not_comparable', reason: 'platform_unavailable' }] },
    })
    const pendingReplay = await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)
    expect(pendingReplay).toMatchObject({ kind: 'replayed' })
    if (pendingReplay.kind === 'replayed' && pendingRead.kind === 'ok') {
      expect(pendingReplay.value).toEqual(pendingRead.value)
    }

    const [item] = await q('select id, run_id from pulse_run_items where run_id = $1', [created.runId])
    await completeRecheckItem(String(item!.id), String(item!.run_id), {
      answer: 'Baseline Brand is recommended.',
      brandMentioned: true,
      method: 'openrouter-json-literal-guard',
    })
    const completedRead = await readAnswerRecheck(scope, NOW)
    expect(completedRead).toMatchObject({
      kind: 'ok',
      value: { subjects: [{ state: 'changed', reason: null }] },
    })
    const completedReplay = await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)
    expect(completedReplay).toMatchObject({ kind: 'replayed' })
    if (completedReplay.kind === 'replayed' && completedRead.kind === 'ok') {
      expect(completedReplay.value).toEqual(completedRead.value)
    }
  })

  it('uses authoritative fresh visibility for a committed replay receipt', async () => {
    const ready = await seedReady()
    const preview = await readAnswerRecheck(scope, NOW)
    if (preview.kind !== 'ok') throw new Error('expected ready')
    const [delivery] = await q(`select id from work_item_delivery_events where account_id = $1 and version_id = $2 and kind = 'attest'`,
      [ACCOUNT_ID, VERSION_ID])
    const competitorRunId = randomUUID()
    const competitorItemId = randomUUID()
    const competitorRecheckId = randomUUID()
    const subjectSnapshot = {
      question: QUESTION,
      category: 'brand_query',
      language: 'en',
      market: 'HK',
      contextVersion: '2026-10-03.v1',
      sourceSchemaVersion: '2026-10-11.v1',
    }
    state.beforeFinalInsert = async tx => {
      await tx.query(`insert into pulse_runs (id, account_id, client_id, scan_week, manifest, purpose)
        values ($1, $2, $3, '2026-12-14'::date, $4::jsonb, 'recheck')`,
      [competitorRunId, ACCOUNT_ID, CLIENT_ID, JSON.stringify({ version: 'answer-recheck.v1', brand: MANIFEST_BRAND, items: [subjectSnapshot] })])
      await tx.query(`insert into pulse_run_items (id, run_id, account_id, client_id, prompt_snapshot_id, snapshot, platform, model_id)
        values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
      [competitorItemId, competitorRunId, ACCOUNT_ID, CLIENT_ID, ready.baselines[0]!.promptSnapshotId,
        JSON.stringify(subjectSnapshot), PLATFORM, MODEL_ID])
      await tx.query(`insert into pulse_run_reservations (run_id, account_id, client_id, scan_week, reserved_units)
        values ($1, $2, $3, '2026-12-14'::date, 1)`, [competitorRunId, ACCOUNT_ID, CLIENT_ID])
      await tx.query(`insert into work_item_answer_rechecks (id, account_id, client_id, work_item_id, version_id, content_hash,
          delivery_event_id, live_check_id, actor_id, run_id, request_id, plan_fingerprint, scan_week, reserved_units)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, '2026-12-14'::date, 1)`,
      [competitorRecheckId, ACCOUNT_ID, CLIENT_ID, ITEM_ID, VERSION_ID, ready.contentHash, delivery!.id, ready.liveCheckId,
        ACTOR_ID, competitorRunId, randomUUID(), 'd'.repeat(64)])
      await tx.query(`insert into work_item_answer_recheck_subjects (
          recheck_id, run_id, account_id, client_id, ordinal, question, platform,
          baseline_observation_id, baseline_run_id, baseline_run_item_id, baseline_attempt_id,
          baseline_mentioned, baseline_recorded_at, baseline_scan_week, baseline_finished_at,
          baseline_snapshot, baseline_provenance, prompt_snapshot_id, model_id, baseline_actual_model,
          baseline_identity, baseline_brand, scheduled, exclusion_reason, run_item_id
        ) values (
          $1, $2, $3, $4, 1, $5, $6, $7, $8, $9, $10, false, $11::timestamptz, $12::date, $13::timestamptz,
          $14::jsonb, $15::jsonb, $16, $17, $18, $19::jsonb, $20::jsonb, true, null, $21
        )`,
      [competitorRecheckId, competitorRunId, ACCOUNT_ID, CLIENT_ID, QUESTION, PLATFORM,
        ready.baselines[0]!.observationId, ready.baselines[0]!.runId, ready.baselines[0]!.itemId, ready.baselines[0]!.attemptId,
        '2026-12-10T01:02:03.456Z', SCAN_WEEK, '2026-12-10T01:02:44.123456Z',
        JSON.stringify(subjectSnapshot),
        JSON.stringify({
          collector: 'openrouter_api',
          collectorVersion: '2026-10-03.v1',
          classifierVersion: ANALYSIS_VERSION,
          grounding: 'none',
          searchEvidence: { requested: 'none', execution: 'unknown', basis: 'request-only' },
        }),
        ready.baselines[0]!.promptSnapshotId, MODEL_ID, MODEL_ID,
        JSON.stringify(IDENTITY), JSON.stringify(MANIFEST_BRAND), competitorItemId])
      await tx.query(`update clients set status = 'inactive' where id = $1`, [CLIENT_ID])
    }
    const replay = await createAnswerRecheck(scope, {
      contentHash: ready.contentHash,
      liveCheckId: ready.liveCheckId!,
      planFingerprint: preview.value.planFingerprint!,
      requestId: randomUUID(),
    }, NOW)
    expect(replay).toMatchObject({
      kind: 'replayed',
      runId: competitorRunId,
      value: {
        recheck: { id: competitorRecheckId, runId: competitorRunId },
        subjects: [{ state: 'not_comparable', reason: 'platform_unavailable' }],
      },
    })
  })

  it('rolls back every dependent insert on failure and propagates read failures', async () => {
    const ready = await seedReady()
    const preview = await readAnswerRecheck(scope, NOW)
    if (preview.kind !== 'ok') throw new Error('expected ready')
    await state.pg!.exec(`alter table work_item_answer_recheck_subjects
      add constraint test_reject_recheck_subject check (false) not valid`)
    try {
      await expect(createAnswerRecheck(scope, {
        contentHash: ready.contentHash,
        liveCheckId: ready.liveCheckId!,
        planFingerprint: preview.value.planFingerprint!,
        requestId: randomUUID(),
      }, NOW)).rejects.toThrow()
    } finally {
      await state.pg!.exec('alter table work_item_answer_recheck_subjects drop constraint test_reject_recheck_subject')
    }
    expect(await count('work_item_answer_rechecks')).toBe(0)
    expect(await count('work_item_answer_recheck_subjects')).toBe(0)
    expect(await count('pulse_run_reservations')).toBe(0)
    expect(await count('pulse_runs')).toBe(1)
    expect(await count('pulse_run_items')).toBe(1)

    await state.pg!.exec('create role recheck_read_denied; set role recheck_read_denied')
    try {
      await expect(readAnswerRecheck(scope, NOW)).rejects.toMatchObject({ code: '42501' })
    } finally {
      await state.pg!.exec('reset role; drop role recheck_read_denied')
    }
  })
})

async function seedReservedRecheckVersion(versionNumber: number, units: number) {
  const versionId = randomUUID()
  const snapshot: PulseSnapshotEvidence = {
    kind: 'pulse-metric', id: randomUUID(), promptId: null, question: QUESTION, platform: PLATFORM,
    scanWeek: SCAN_WEEK, recordedAt: RECORDED_AT, result: 'success', hasAnswer: true, brandMentioned: false,
    provenance: 'retained-pulse-metric', limitations: [], answerDigest: 'a'.repeat(64),
  }
  const version = await insertFrozenVersion({ versionId, versionNumber, wrappers: [frozenWrapper(snapshot)] })
  const live = await seedDeliveryAndCheck({ versionId, contentHash: version.contentHash, decisionId: version.decisionId })
  const runId = randomUUID()
  await q(`insert into pulse_runs (id, account_id, client_id, scan_week, manifest, purpose)
    values ($1, $2, $3, '2026-12-14'::date, $4::jsonb, 'recheck')`,
  [runId, ACCOUNT_ID, CLIENT_ID, JSON.stringify({ version: 'answer-recheck.v1', brand: MANIFEST_BRAND, items: [] })])
  const [delivery] = await q(`select id from work_item_delivery_events where account_id = $1 and version_id = $2 and kind = 'attest'`,
    [ACCOUNT_ID, versionId])
  await q(`insert into work_item_answer_rechecks (account_id, client_id, work_item_id, version_id, content_hash,
      delivery_event_id, live_check_id, actor_id, run_id, request_id, plan_fingerprint, scan_week, reserved_units)
    values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, '2026-12-14'::date, $12)`,
  [ACCOUNT_ID, CLIENT_ID, ITEM_ID, versionId, version.contentHash, delivery!.id, live.liveCheckId, ACTOR_ID, runId,
    randomUUID(), 'c'.repeat(64), units])
}
