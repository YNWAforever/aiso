import { deliveryTime } from '@/lib/delivery/input'
import { fingerprintEvidence } from '@/lib/opportunities/fingerprint'
import { ANALYSIS_VERSION } from '@/lib/pulse/analysis-fallback'
import { isSupportedAioContext, type AioContext } from '@/lib/pulse/aio-keys'
import { type Grounding, type SearchEvidence } from '@/lib/pulse/grounding'
import { coverageFromCounts, type ModelVariant } from '@/lib/pulse/runs/schema'
import type { VersionDetail } from '@/lib/change-sets/types'
import {
  ANSWER_RECHECK_SUBJECT_LIMIT,
  recheckSubjectState,
  summarizeRecheckSubjects,
  type AnswerRecheckView,
  type RecheckBlock,
  type RecheckFollowUpInput,
  type RecheckReason,
  type RecheckRunStatus,
  type RecheckSubjectInput,
  type RecheckSubjectView,
} from './contract'
import type { RecheckBaselineFact, RecheckPlan } from './plan'

const CLASSIFIER_METHODS = new Set(['literal-absence', 'openrouter-json-literal-guard'])
const ITEM_STATUSES = new Set(['queued', 'running', 'retry_wait', 'succeeded', 'failed', 'blocked', 'absent'])
const CLASSIFICATION_STATUSES = new Set(['classified', 'unknown', 'failed', 'fallback', 'legacy_unknown'])

export type WitnessFact = RecheckBaselineFact & {
  itemClassificationStatus: string | null
  itemAttemptCount: number | null
  itemFence: number | null
  attemptNumber: number | null
  attemptFence: number | null
  attemptLeaseToken: string | null
}

export type Witness = {
  format: string
  scope: {
    accountId: string
    actorId: string
    clientId: string
    itemId: string
    versionId: string
  }
  actorActive: boolean
  client: { id: string; accountId: string; status: string } | null
  version: {
    id: string
    accountId: string
    clientId: string
    workItemId: string
    versionNumber: number
    draftRevision: number
    content: Record<string, unknown>
    contentHash: string
    submittedAt: string
  } | null
  latestVersionId: string | null
  decision: {
    id: string
    decision: string
    versionId: string
    contentHash: string
    decidedAt: string
  } | null
  account: {
    id: string
    plan: string
    status: string
    stripeSubscriptionId: string | null
    trialEndsAt: string | null
    overridePlan: string | null
    overrideExpiresAt: string | null
  } | null
  entitlementBoundary: {
    overrideLive: boolean
    trialLive: boolean
    hasSubscription: boolean
  } | null
  evaluationWeek: string
  deliveryCount: number
  delivery: { id: string; deliveredAt: string; recordedAt: string; provenance: string } | null
  latestCheck: { id: string; outcome: string; checkedAt: string; recordedAt: string } | null
  baselineFacts: WitnessFact[]
}

export type PersistedReceiptHeader = {
  id: string
  runId: string
  createdAt: string
  updatedAt: string
  liveCheckId: string
  liveCheckedAt: string | null
  deliveryEventId: string
  deliveryAt: string | null
  runStatus: string
}

export type PersistedReceiptSubject = {
  ordinal: number
  question: string
  platform: string
  baseline_observation_id: string
  baseline_run_id: string | null
  baseline_mentioned: boolean
  baseline_recorded_at_iso: string | null
  baseline_week: string | null
  baseline_snapshot: Record<string, unknown> | null
  baseline_provenance: Record<string, unknown> | null
  baseline_prompt_snapshot_id: string | null
  baseline_model_id: string | null
  baseline_actual_model: string | null
  baseline_identity: Record<string, unknown> | null
  baseline_brand: Record<string, unknown> | null
  baseline_finished_at_iso: string | null
  scheduled: boolean
  exclusion_reason: RecheckReason | null
  run_item_id: string | null
  header_run_id: string
  header_account_id: string
  header_client_id: string
  item_id: string | null
  item_run_id: string | null
  item_account_id: string | null
  item_client_id: string | null
  item_prompt_snapshot_id: string | null
  item_snapshot: Record<string, unknown> | null
  item_platform: string | null
  item_model_id: string | null
  item_status: string | null
  item_attempt_count: number | null
  item_fence: number | null
  item_accepted_attempt_id: string | null
  item_classification_status: string | null
  item_classification_attempt_count: number | null
  fa_id: string | null
  fa_accepted: boolean | null
  fa_collection_status: string | null
  fa_attempt_number: number | null
  fa_fence: number | null
  fa_has_answer: boolean | null
  fa_actual_model: string | null
  fa_finished_at_iso: string | null
  fa_class_status: string | null
  fa_brand_mentioned: boolean | null
  fa_method: string | null
  fa_version: string | null
  fa_identity: Record<string, unknown> | null
  fa_classifier_method: string | null
  fa_classifier_version: string | null
  fa_collector: string | null
  fa_collector_version: string | null
  fa_grounding: string | null
  fa_search_evidence: Record<string, unknown> | null
  evidence_readable: boolean
  classification_exhausted: boolean
  baseline_before_delivery: boolean
  follow_up_after_confirmation: boolean
  visible_name_conflict: boolean
  bi_id: string | null
  bi_run_id: string | null
  bi_prompt_snapshot_id: string | null
  bi_model_id: string | null
  bi_platform: string | null
  bi_snapshot: Record<string, unknown> | null
  bi_attempt_count: number | null
  bi_fence: number | null
  ba_id: string | null
  ba_accepted: boolean | null
  ba_collection_status: string | null
  ba_attempt_number: number | null
  ba_fence: number | null
  ba_finished_at_iso: string | null
  ba_collector: string | null
  ba_collector_version: string | null
  ba_classifier_version: string | null
  ba_grounding: string | null
  ba_search_evidence: Record<string, unknown> | null
  ba_identity: Record<string, unknown> | null
  ba_classifier_method: string | null
  ba_classification_method: string | null
  ba_classification_version: string | null
  br_brand: Record<string, unknown> | null
}

export type PersistedReceipt = {
  header: PersistedReceiptHeader
  subjects: PersistedReceiptSubject[]
}

type PlanningInput = {
  webSearchEnabled: boolean
  allowedModels: readonly ModelVariant[]
  budgetCap: number
}

export function canonicalTimestampMicros(value: unknown): string | null {
  if (value === null || value === undefined || typeof value !== 'string') return null
  try {
    const canonical = deliveryTime(value, 6)
    const match = /^(.*\.\d{3})(\d{3})?Z$/.exec(canonical)
    if (!match) return null
    return `${match[1]}${match[2] ?? '000'}Z`
  } catch {
    return null
  }
}

export function buildPlanFingerprint(witness: Witness, planning: PlanningInput): string {
  const models = [...planning.allowedModels]
    .map(variant => ({ platform: variant.platform, model: variant.model }))
    .sort((left, right) => {
      if (left.platform !== right.platform) return left.platform < right.platform ? -1 : 1
      if (left.model !== right.model) return left.model < right.model ? -1 : 1
      return 0
    })
  return fingerprintEvidence({
    format: 'answer-recheck.plan-fingerprint.v1',
    witness,
    planning: {
      webSearchEnabled: planning.webSearchEnabled,
      allowedModels: models,
      budgetCap: planning.budgetCap,
    },
  })
}

export function extractPulseSnapshots(version: VersionDetail): import('@/lib/opportunities/types').PulseSnapshotEvidence[] {
  const wrappers: unknown[] = version.schemaVersion === 1
    ? [version.evidenceSnapshot]
    : Array.isArray(version.evidenceSnapshots) ? version.evidenceSnapshots : []
  const snapshots: import('@/lib/opportunities/types').PulseSnapshotEvidence[] = []
  for (const wrapper of wrappers) {
    const evidence = isRecord(wrapper) ? wrapper.evidence : null
    if (isRecord(evidence) && evidence.kind === 'pulse-metric') snapshots.push(evidence as never)
  }
  return snapshots
}

export function factsFromWitness(
  facts: readonly WitnessFact[],
  snapshots: readonly import('@/lib/opportunities/types').PulseSnapshotEvidence[],
): RecheckBaselineFact[] {
  const byObservation = new Map<string, WitnessFact>()
  for (const fact of facts) {
    if (typeof fact.observationId !== 'string') continue
    byObservation.set(fact.observationId.toLowerCase(), fact)
  }
  const output: RecheckBaselineFact[] = []
  for (let ordinal = 0; ordinal < snapshots.length; ordinal += 1) {
    const snapshot = snapshots[ordinal]
    const fact = snapshot && typeof snapshot.id === 'string'
      ? byObservation.get(snapshot.id.toLowerCase())
      : undefined
    if (fact) output.push({ ...fact, ordinal })
  }
  return output
}

export function buildPreviewView(input: {
  versionId: string
  contentHash: string
  block: RecheckBlock | null
  plan: RecheckPlan | null
  confirmed: { liveCheckId: string; checkedAt: string } | null
  planFingerprint: string | null
}): AnswerRecheckView {
  const empty = input.block === 'no_pulse_baseline' || input.block === 'scope_too_large'
  const plan = empty ? null : input.plan
  const seedByOrdinal = new Map((plan?.items ?? []).map(seed => [seed.ordinal, seed]))
  const subjects: RecheckSubjectView[] = []
  if (plan) {
    for (const subject of plan.subjects) {
      const seed = seedByOrdinal.get(subject.ordinal)
      const scheduled = seed !== undefined && subject.exclusionReason === null
      const state = recheckSubjectState({
        scheduled,
        exclusionReason: subject.exclusionReason,
        baselineMentioned: subject.baseline.mentioned,
        baselineActualModel: seed?.baselineActualModel ?? null,
        storedScopeMatches: true,
        identityMatches: true,
        followUp: { kind: 'not_started' },
        integrity: {
          baselineBeforeDelivery: seed?.comparable.beforeDelivery ?? false,
          followUpAfterConfirmation: false,
          contextMatches: true,
        },
      })
      subjects.push({
        ordinal: subject.ordinal,
        question: subject.question,
        platform: subject.platform,
        state: state.state,
        reason: state.reason,
        baseline: {
          observationId: subject.baseline.observationId,
          runId: seed?.baselineRunId ?? null,
          week: subject.baseline.week,
          recordedAt: canonicalTimestampMicros(subject.baseline.recordedAt),
          mentioned: subject.baseline.mentioned,
        },
        followUp: null,
      })
    }
  }
  const expectedAnswers = plan?.expectedAnswers ?? 0
  const platforms = plan?.platforms ?? []
  const canStart = input.block === null && input.planFingerprint !== null
  return {
    versionId: input.versionId,
    contentHash: input.contentHash,
    planFingerprint: canStart ? input.planFingerprint : null,
    block: input.block,
    canStart,
    status: 'none',
    expectedAnswers,
    platforms,
    confirmed: input.confirmed,
    recheck: null,
    counts: summarizeRecheckSubjects(subjects),
    subjects,
  }
}

export function buildCreatedView(input: {
  versionId: string
  contentHash: string
  plan: RecheckPlan
  confirmed: { liveCheckId: string; checkedAt: string }
  recheckId: string
  runId: string
  createdAt: string
  updatedAt: string
}): AnswerRecheckView {
  const seedByOrdinal = new Map(input.plan.items.map(seed => [seed.ordinal, seed]))
  const subjects: RecheckSubjectView[] = input.plan.subjects.map(subject => {
    const seed = seedByOrdinal.get(subject.ordinal)
    const scheduled = seed !== undefined && subject.exclusionReason === null
    const state = recheckSubjectState({
      scheduled,
      exclusionReason: subject.exclusionReason,
      baselineMentioned: subject.baseline.mentioned,
      baselineActualModel: seed?.baselineActualModel ?? null,
      storedScopeMatches: true,
      identityMatches: true,
      followUp: { kind: 'not_started' },
      integrity: {
        baselineBeforeDelivery: seed?.comparable.beforeDelivery ?? false,
        followUpAfterConfirmation: false,
        contextMatches: true,
      },
    })
    return {
      ordinal: subject.ordinal,
      question: subject.question,
      platform: subject.platform,
      state: state.state,
      reason: state.reason,
      baseline: {
        observationId: subject.baseline.observationId,
        runId: seed?.baselineRunId ?? null,
        week: subject.baseline.week,
        recordedAt: canonicalTimestampMicros(subject.baseline.recordedAt),
        mentioned: subject.baseline.mentioned,
      },
      followUp: null,
    }
  })
  return {
    versionId: input.versionId,
    contentHash: input.contentHash,
    planFingerprint: null,
    block: null,
    canStart: false,
    status: input.plan.expectedAnswers > 0 ? 'queued' : 'blocked',
    expectedAnswers: input.plan.expectedAnswers,
    platforms: input.plan.platforms,
    confirmed: input.confirmed,
    recheck: {
      id: input.recheckId,
      runId: input.runId,
      createdAt: input.createdAt,
      updatedAt: input.updatedAt,
    },
    counts: summarizeRecheckSubjects(subjects),
    subjects,
  }
}

export function buildPersistedView(
  rawReceipt: unknown,
  expected: { versionId: string; contentHash: string },
  options: { allowedModels?: readonly ModelVariant[] } = {},
): AnswerRecheckView {
  const receipt = parseReceipt(rawReceipt)
  const header = receipt.header
  if (header.contentHash !== expected.contentHash) throw new Error('ANSWER_RECHECK_UNAVAILABLE')
  if (receipt.subjects.length > ANSWER_RECHECK_SUBJECT_LIMIT) throw new Error('ANSWER_RECHECK_UNAVAILABLE')
  const allowedModels = options.allowedModels
    ? new Set(options.allowedModels.map(variant => pairKey(variant.platform, variant.model)))
    : null
  const subjects: RecheckSubjectView[] = receipt.subjects.map(subject => subjectViewFromRow(subject, allowedModels))
  const scheduled = receipt.subjects.filter(subject => subject.scheduled)
  const expectedAnswers = scheduled.length
  const platforms = Array.from(new Set(scheduled.map(subject => subject.platform))).sort()
  const confirmed = header.liveCheckedAt === null
    ? null
    : { liveCheckId: header.liveCheckId, checkedAt: header.liveCheckedAt }
  return {
    versionId: expected.versionId,
    contentHash: expected.contentHash,
    planFingerprint: null,
    block: null,
    canStart: false,
    status: deriveStatus(receipt.subjects),
    expectedAnswers,
    platforms,
    confirmed,
    recheck: {
      id: header.id,
      runId: header.runId,
      createdAt: header.createdAt,
      updatedAt: header.updatedAt,
    },
    counts: summarizeRecheckSubjects(subjects),
    subjects,
  }
}

function parseReceipt(value: unknown): PersistedReceipt & { header: PersistedReceiptHeader & { contentHash: string } } {
  if (!isRecord(value) || !isRecord(value.header) || !Array.isArray(value.subjects)) {
    throw new Error('ANSWER_RECHECK_UNAVAILABLE')
  }
  const header = value.header
  const id = nonEmpty(header.id)
  const runId = nonEmpty(header.runId)
  const createdAt = canonicalTimestampMicros(header.createdAt)
  const updatedAt = canonicalTimestampMicros(header.updatedAt)
  const liveCheckId = nonEmpty(header.liveCheckId)
  const deliveryEventId = nonEmpty(header.deliveryEventId)
  const contentHash = nonEmpty(header.contentHash)
  if (!id || !runId || !createdAt || !updatedAt || !liveCheckId || !deliveryEventId || !contentHash) {
    throw new Error('ANSWER_RECHECK_UNAVAILABLE')
  }
  return {
    header: {
      id,
      runId,
      createdAt,
      updatedAt,
      liveCheckId,
      liveCheckedAt: canonicalTimestampMicros(header.liveCheckedAt),
      deliveryEventId,
      deliveryAt: canonicalTimestampMicros(header.deliveryAt),
      runStatus: typeof header.runStatus === 'string' ? header.runStatus : 'queued',
      contentHash,
    },
    subjects: value.subjects as PersistedReceiptSubject[],
  }
}

function subjectViewFromRow(row: PersistedReceiptSubject, allowedModels: ReadonlySet<string> | null): RecheckSubjectView {
  const ordinal = Number(row.ordinal)
  if (!Number.isSafeInteger(ordinal) || ordinal < 1 || ordinal > ANSWER_RECHECK_SUBJECT_LIMIT) {
    throw new Error('ANSWER_RECHECK_UNAVAILABLE')
  }
  const baselineMentioned = row.baseline_mentioned
  if (typeof baselineMentioned !== 'boolean') throw new Error('ANSWER_RECHECK_UNAVAILABLE')
  const baseline: RecheckSubjectView['baseline'] = {
    observationId: row.baseline_observation_id,
    runId: row.baseline_run_id ?? null,
    week: row.baseline_week ?? null,
    recordedAt: canonicalTimestampMicros(row.baseline_recorded_at_iso),
    mentioned: baselineMentioned,
  }
  const scheduled = row.scheduled === true
  if (!scheduled) {
    const state = recheckSubjectState({
      scheduled: false,
      exclusionReason: row.exclusion_reason,
      baselineMentioned,
      baselineActualModel: row.baseline_actual_model ?? null,
      storedScopeMatches: true,
      identityMatches: true,
      followUp: { kind: 'not_started' },
      integrity: { baselineBeforeDelivery: true, followUpAfterConfirmation: true, contextMatches: true },
    })
    return {
      ordinal,
      question: row.question,
      platform: row.platform,
      state: state.state,
      reason: state.reason,
      baseline,
      followUp: null,
    }
  }

  const itemPresent = row.item_id !== null && row.run_item_id === row.item_id
  if (!itemPresent) {
    const state = recheckSubjectState({
      scheduled: true,
      exclusionReason: null,
      baselineMentioned,
      baselineActualModel: row.baseline_actual_model ?? null,
      storedScopeMatches: false,
      identityMatches: false,
      followUp: { kind: 'missing' },
      integrity: { baselineBeforeDelivery: row.baseline_before_delivery === true, followUpAfterConfirmation: false, contextMatches: false },
    })
    return {
      ordinal,
      question: row.question,
      platform: row.platform,
      state: state.state,
      reason: state.reason,
      baseline,
      followUp: null,
    }
  }

  const status = typeof row.item_status === 'string' && ITEM_STATUSES.has(row.item_status)
    ? row.item_status as 'queued' | 'running' | 'retry_wait' | 'succeeded' | 'failed' | 'blocked' | 'absent'
    : 'failed'
  const classificationStatus = typeof row.item_classification_status === 'string' && CLASSIFICATION_STATUSES.has(row.item_classification_status)
    ? row.item_classification_status as 'classified' | 'unknown' | 'failed' | 'fallback' | 'legacy_unknown'
    : 'unknown'
  const brandMentioned = typeof row.fa_brand_mentioned === 'boolean' ? row.fa_brand_mentioned : null
  const recordedAt = canonicalTimestampMicros(row.fa_finished_at_iso)
  const followUp: RecheckFollowUpInput = {
    kind: 'item',
    status,
    evidenceReadable: row.evidence_readable === true,
    classificationStatus,
    classificationExhausted: row.classification_exhausted === true,
    brandMentioned,
    visibleNameConflict: row.visible_name_conflict === true,
    actualModel: row.fa_actual_model ?? null,
    recordedAt,
  }
  const input: RecheckSubjectInput = {
    scheduled: true,
    exclusionReason: null,
    baselineMentioned,
    baselineActualModel: row.baseline_actual_model ?? null,
    storedScopeMatches: storedScopeMatches(row),
    identityMatches: identityMatches(row),
    followUp,
    integrity: {
      baselineBeforeDelivery: row.baseline_before_delivery === true,
      followUpAfterConfirmation: row.follow_up_after_confirmation === true,
      contextMatches: contextMatches(row),
    },
  }
  let state = recheckSubjectState(input)
  if (
    allowedModels !== null
    && row.item_status === 'succeeded'
    && row.item_classification_status !== 'classified'
    && row.evidence_readable === true
    && input.storedScopeMatches
    && input.identityMatches
    && (state.state === 'awaiting' || (state.state === 'incomplete' && state.reason === 'classification_unknown'))
    && row.item_platform !== null
    && row.item_model_id !== null
    && !allowedModels.has(pairKey(row.item_platform, row.item_model_id))
  ) {
    state = { state: 'not_comparable', reason: 'platform_unavailable' }
  }
  return {
    ordinal,
    question: row.question,
    platform: row.platform,
    state: state.state,
    reason: state.reason,
    baseline,
    followUp: recordedAt !== null || brandMentioned !== null ? { mentioned: brandMentioned, recordedAt } : null,
  }
}

function deriveStatus(rows: readonly PersistedReceiptSubject[]): RecheckRunStatus {
  const scheduled = rows.filter(row => row.scheduled)
  let succeeded = 0
  let failed = 0
  let pending = 0
  let blocked = 0
  let absent = 0
  let classified = 0
  let mentioned = 0
  let classificationExhausted = 0
  let running = false
  for (const row of scheduled) {
    const status = row.item_status
    if (status === null) {
      failed += 1
      continue
    }
    if (status === 'succeeded') {
      succeeded += 1
      if (row.item_classification_status === 'classified') {
        classified += 1
        if (row.fa_brand_mentioned === true) mentioned += 1
      }
    } else if (status === 'failed') failed += 1
    else if (status === 'blocked') blocked += 1
    else if (status === 'absent') absent += 1
    else {
      pending += 1
      if (status === 'running') running = true
    }
    if (row.classification_exhausted === true) classificationExhausted += 1
  }
  const coverage = coverageFromCounts({
    expected: scheduled.length,
    succeeded,
    failed,
    pending,
    blocked,
    absent,
    classified,
    mentioned,
    classificationExhausted,
  })
  return coverage.status === 'queued' && running ? 'running' : coverage.status
}

function storedScopeMatches(row: PersistedReceiptSubject): boolean {
  if (row.item_id === null || row.run_item_id !== row.item_id) return false
  if (row.item_run_id !== row.header_run_id || row.item_account_id !== row.header_account_id || row.item_client_id !== row.header_client_id) return false
  const snapshot = row.baseline_snapshot
  const itemSnapshot = row.item_snapshot
  const originalSnapshot = row.bi_snapshot
  if (!isRecord(snapshot) || !isRecord(itemSnapshot) || !isRecord(originalSnapshot)) return false
  if (typeof snapshot.question !== 'string' || !snapshot.question.trim()) return false
  if (normalizeDisplay(snapshot.question) !== normalizeDisplay(row.question)) return false
  if (typeof row.platform !== 'string' || !row.platform.trim()) return false
  const itemPlatform = row.item_platform
  const itemModel = row.item_model_id
  if (typeof itemPlatform !== 'string' || !itemPlatform.trim()) return false
  if (normalizeDisplay(itemPlatform) !== normalizeDisplay(row.platform)) return false
  if (row.baseline_prompt_snapshot_id === null || row.baseline_model_id === null) return false
  if (itemModel !== row.baseline_model_id) return false
  if (row.item_prompt_snapshot_id !== row.baseline_prompt_snapshot_id) return false
  if (!jsonEqual(itemSnapshot, snapshot)) return false
  if (
    row.bi_id === null
    || row.bi_run_id !== row.baseline_run_id
    || row.bi_prompt_snapshot_id !== row.baseline_prompt_snapshot_id
    || row.bi_model_id !== row.baseline_model_id
    || row.bi_platform !== itemPlatform
    || !jsonEqual(originalSnapshot, snapshot)
  ) return false
  return true
}

function identityMatches(row: PersistedReceiptSubject): boolean {
  const identity = row.baseline_identity
  const brand = row.baseline_brand
  if (!validIdentity(identity) || !validBrand(brand)) return false
  if (row.bi_id === null || row.ba_id === null || row.br_brand === null) return false
  if (!validIdentity(row.ba_identity) || !jsonEqual(identity, row.ba_identity)) return false
  if (!validBrand(row.br_brand) || !jsonEqual(brand, row.br_brand)) return false
  const classifiedAttempt = row.fa_id !== null
    && (row.item_classification_status === 'classified' || row.fa_class_status === 'classified')
  if (classifiedAttempt) {
    if (!validIdentity(row.fa_identity) || !jsonEqual(identity, row.fa_identity)) return false
  }
  return true
}

function contextMatches(row: PersistedReceiptSubject): boolean {
  const provenance = parseProvenance(row.baseline_provenance)
  if (!provenance) return false
  if (row.fa_id === null) return false
  if (row.fa_collector !== provenance.collector) return false
  if (row.fa_collector_version !== provenance.collectorVersion) return false
  if (row.fa_grounding !== provenance.grounding) return false
  const followSearch = row.fa_search_evidence === null
    ? null
    : parseSearchEvidence(row.fa_search_evidence, provenance.grounding)
  if (row.fa_search_evidence !== null && followSearch === null) return false
  if (followSearch) {
    if (followSearch.requested !== provenance.searchEvidence.requested) return false
    if (provenance.searchEvidence.aioContext) {
      if (!followSearch.aioContext || !jsonEqual(provenance.searchEvidence.aioContext, followSearch.aioContext)) return false
    }
  }
  if (provenance.searchEvidence.execution === 'confirmed') {
    if (!followSearch || followSearch.execution !== 'confirmed' || followSearch.basis !== 'provider-search-event') return false
  }
  if (row.fa_classifier_version !== provenance.classifierVersion) return false
  if (row.fa_version !== provenance.classifierVersion) return false
  if (row.fa_classifier_method !== row.fa_method || !row.fa_method || !row.fa_classifier_method) return false
  if (!CLASSIFIER_METHODS.has(row.fa_method) || !CLASSIFIER_METHODS.has(row.fa_classifier_method)) return false
  if (row.item_classification_status === 'classified' || row.fa_class_status === 'classified') {
    if (row.fa_class_status !== 'classified') return false
  }
  return true
}

type ParsedProvenance = {
  collector: string
  collectorVersion: string
  classifierVersion: string
  grounding: Grounding
  searchEvidence: SearchEvidence
}

function parseProvenance(value: unknown): ParsedProvenance | null {
  if (!isRecord(value)) return null
  const collector = nonEmpty(value.collector)
  const collectorVersion = nonEmpty(value.collectorVersion)
  const classifierVersion = nonEmpty(value.classifierVersion)
  const grounding = parseGrounding(value.grounding)
  if (!collector || !collectorVersion || !classifierVersion || !grounding) return null
  if (classifierVersion !== ANALYSIS_VERSION) return null
  const searchEvidence = parseSearchEvidence(value.searchEvidence, grounding)
  if (!searchEvidence) return null
  return { collector, collectorVersion, classifierVersion, grounding, searchEvidence }
}

function parseSearchEvidence(value: unknown, grounding: Grounding): SearchEvidence | null {
  if (!isRecord(value)) return null
  const requested = parseGrounding(value.requested)
  if (!requested || requested !== grounding) return null
  if (value.execution !== 'confirmed' && value.execution !== 'unknown') return null
  if (value.basis !== 'provider-search-event' && value.basis !== 'request-only' && value.basis !== 'legacy') return null
  if (value.execution === 'confirmed' && (value.basis !== 'provider-search-event' || requested === 'none')) return null
  if (value.execution === 'unknown' && value.basis === 'provider-search-event') return null
  let aioContext: AioContext | undefined
  if (Object.hasOwn(value, 'aioContext') && value.aioContext !== undefined && value.aioContext !== null) {
    const parsed = parseAioContext(value.aioContext)
    if (!parsed) return null
    aioContext = parsed
  }
  return aioContext
    ? { requested, execution: value.execution, basis: value.basis, aioContext }
    : { requested, execution: value.execution, basis: value.basis }
}

function parseGrounding(value: unknown): Grounding | null {
  return value === 'none' || value === 'native' || value === 'web' ? value : null
}

function parseAioContext(value: unknown): AioContext | null {
  if (!isRecord(value)) return null
  if (typeof value.locationCode !== 'number' || !Number.isSafeInteger(value.locationCode)) return null
  if (typeof value.languageCode !== 'string') return null
  const candidate = { locationCode: value.locationCode, languageCode: value.languageCode }
  return isSupportedAioContext(candidate) ? candidate : null
}

function validIdentity(value: unknown): value is { name: string; aliases: string[]; revision: number } {
  if (!isRecord(value)) return false
  if (typeof value.name !== 'string' || !value.name.trim()) return false
  if (!Array.isArray(value.aliases) || value.aliases.some(alias => typeof alias !== 'string' || !alias.trim())) return false
  if (typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision < 0) return false
  return true
}

function validBrand(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false
  if (typeof value.name !== 'string' || !value.name.trim()) return false
  if (!Array.isArray(value.competitors) || value.competitors.some(name => typeof name !== 'string' || !name.trim())) return false
  if (value.industry !== undefined && !(value.industry === null || typeof value.industry === 'string')) return false
  if (value.competitorRefs !== undefined) {
    if (!Array.isArray(value.competitorRefs)) return false
    for (const ref of value.competitorRefs) {
      if (!isRecord(ref) || typeof ref.name !== 'string' || !ref.name.trim()) return false
      if (ref.aliases !== undefined && (!Array.isArray(ref.aliases) || ref.aliases.some(alias => typeof alias !== 'string'))) return false
    }
  }
  return true
}

function jsonEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (left === null || right === null || typeof left !== typeof right) return false
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
    return left.every((value, index) => jsonEqual(value, right[index]))
  }
  if (isRecord(left) && isRecord(right)) {
    const leftKeys = Object.keys(left)
    const rightKeys = Object.keys(right)
    if (leftKeys.length !== rightKeys.length) return false
    return leftKeys.every(key => Object.hasOwn(right, key) && jsonEqual(left[key], right[key]))
  }
  return false
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function normalizeDisplay(value: string): string {
  return value.normalize('NFC').trim()
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null
}

function pairKey(platform: string, model: string): string {
  return JSON.stringify([platform, model])
}
