import 'server-only'
import { validIds, versionDTO, retryWrite } from '@/lib/change-sets/store'
import type { VersionDetail } from '@/lib/change-sets/types'
import { db } from '@/lib/db'
import { deliveryHash, deliveryId } from '@/lib/delivery/input'
import { liveCheckVerifies, type VerificationOutcome } from '@/lib/delivery/verification'
import { isFeatureEnabled } from '@/lib/flags'
import { pulseManifestFor } from '@/lib/pulse/manifest'
import { pulsePlatformsFor } from '@/lib/pulse/platforms'
import { answerRecheckBudget, type AnswerRecheckView, type RecheckBlock } from './contract'
import { buildRecheckPlan, type RecheckPlan } from './plan'
import {
  buildCreatedView,
  buildPersistedView,
  buildPlanFingerprint,
  buildPreviewView,
  canonicalTimestampMicros,
  extractPulseSnapshots,
  factsFromWitness,
  type Witness,
} from './read-model'
import {
  loadRecheckState,
  lockRecheckSources,
  writeRecheckStatement,
  type LoadedRecheckState,
  type NormalizedRecheckScope,
  type RecheckWriteRow,
} from './sql'
import type { ModelVariant } from '@/lib/pulse/runs/schema'
import type { CommercialAccount } from '@/lib/tier'
import { resolveCommercialEntitlement } from '@/lib/tier'

export type RecheckScope = {
  accountId: string
  actorId: string
  clientId: string
  itemId: string
  versionId: string
}

export type RecheckCreateInput = {
  contentHash: string
  liveCheckId: string
  planFingerprint: string
  requestId: string
}

export type RecheckReadResult =
  | { kind: 'ok'; value: AnswerRecheckView }
  | { kind: 'denied' | 'not_found' }

export type RecheckCreateResult =
  | { kind: 'created' | 'replayed'; value: AnswerRecheckView; runId: string }
  | { kind: 'denied' | 'not_found' | 'not_open' | 'conflict' | 'quota_exceeded' }

type Planning = {
  webSearchEnabled: boolean
  allowedModels: readonly ModelVariant[]
  budgetCap: number
}

type PlannedState = {
  planning: Planning
  snapshots: ReturnType<typeof extractPulseSnapshots>
  plan: RecheckPlan | null
  tooLarge: boolean
  confirmed: { liveCheckId: string; checkedAt: string } | null
  block: RecheckBlock | null
  planFingerprint: string | null
}

export async function readAnswerRecheck(scope: RecheckScope, now?: Date): Promise<RecheckReadResult> {
  const normalized = normalizeScope(scope)
  if (!normalized) return { kind: 'not_found' }
  const anchorIso = normalizeNow(now)
  const sql = db()
  const loaded = await loadState(sql, normalized, anchorIso)
  if (!loaded.member) return { kind: 'denied' }
  if (!loaded.owned || !loaded.version) return { kind: 'not_found' }
  const version = versionDTO(loaded.version)
  if (loaded.target_header) {
    if (!loaded.receipt) throw new Error('ANSWER_RECHECK_UNAVAILABLE')
    return {
      kind: 'ok',
      value: buildPersistedView(
        loaded.receipt,
        { versionId: version.id, contentHash: version.contentHash },
        { allowedModels: persistedAllowedModels(loaded.witness, loaded.anchor_at) },
      ),
    }
  }
  if (loaded.client_status !== 'active') return { kind: 'not_found' }
  const planned = planLoaded(loaded, version)
  return {
    kind: 'ok',
    value: buildPreviewView({
      versionId: version.id,
      contentHash: version.contentHash,
      block: planned.block,
      plan: planned.plan,
      confirmed: planned.confirmed,
      planFingerprint: planned.planFingerprint,
    }),
  }
}

export async function createAnswerRecheck(
  scope: RecheckScope,
  input: RecheckCreateInput,
  now?: Date,
): Promise<RecheckCreateResult> {
  const normalized = normalizeScope(scope)
  if (!normalized) return { kind: 'not_found' }
  const normalizedInput = normalizeCreateInput(input)
  if (!normalizedInput) return { kind: 'conflict' }
  const anchorIso = normalizeNow(now)
  const sql = db()
  const loaded = await loadState(sql, normalized, anchorIso, normalizedInput.contentHash, normalizedInput.requestId)
  if (!loaded.member) return { kind: 'denied' }
  if (!loaded.owned || !loaded.version) return { kind: 'not_found' }
  const rawVersionHash = loaded.version.content_hash
  if (typeof rawVersionHash !== 'string' || rawVersionHash !== normalizedInput.contentHash) return { kind: 'not_found' }
  const version = versionDTO(loaded.version)

  const requestMatches = loaded.request_header
    ? headerMatchesTarget(loaded.request_header, normalized, normalizedInput.contentHash)
    : false
  if (loaded.request_header && !requestMatches) return { kind: 'conflict' }
  const replayHeader = loaded.target_header
  if (replayHeader) {
    if (!loaded.receipt) throw new Error('ANSWER_RECHECK_UNAVAILABLE')
    return {
      kind: 'replayed',
      value: buildPersistedView(
        loaded.receipt,
        { versionId: version.id, contentHash: version.contentHash },
        { allowedModels: persistedAllowedModels(loaded.witness, loaded.anchor_at) },
      ),
      runId: String(replayHeader.run_id),
    }
  }
  if (loaded.request_header) return { kind: 'conflict' }
  if (loaded.client_status !== 'active') return { kind: 'not_found' }

  const planned = planLoaded(loaded, version)
  if (planned.block === 'quota_exceeded') return { kind: 'quota_exceeded' }
  if (planned.block !== null) return { kind: 'not_open' }
  if (!planned.plan || !planned.confirmed || !planned.planFingerprint) return { kind: 'not_open' }
  const plan = planned.plan
  const confirmed = planned.confirmed
  const planFingerprint = planned.planFingerprint
  if (normalizedInput.liveCheckId !== confirmed.liveCheckId) return { kind: 'conflict' }
  if (normalizedInput.planFingerprint !== planFingerprint) return { kind: 'conflict' }
  if (!plan.startAuthorized || plan.deliveryAt === null || plan.expectedAnswers < 1) {
    return { kind: 'not_open' }
  }

  const manifest = buildManifest(plan)
  const planItems = plan.items.map(seed => ({
    promptSnapshotId: seed.promptSnapshotId,
    snapshot: seed.snapshot,
    platform: seed.platform,
    model: seed.modelId,
  }))
  const planSubjects = buildPlanSubjects(plan)
  const baselineIds = collectBaselineLockIds(loaded.witness.baselineFacts)
  const writeResult = await retryWrite(async () => {
    const results = await sql.transaction([
      ...lockRecheckSources(sql, normalized, baselineIds),
      writeRecheckStatement(sql, {
        scope: normalized,
        anchorIso,
        contentHash: normalizedInput.contentHash,
        liveCheckId: normalizedInput.liveCheckId,
        requestId: normalizedInput.requestId,
        planFingerprint: normalizedInput.planFingerprint,
        expectedWitness: loaded.witness,
        manifestJson: JSON.stringify(manifest),
        planItemsJson: JSON.stringify(planItems),
        planSubjectsJson: JSON.stringify(planSubjects),
        expectedAnswers: plan.expectedAnswers,
        expectedSubjectCount: plan.subjects.length,
        budgetCap: planned.planning.budgetCap,
      }),
    ], { isolationLevel: 'ReadCommitted' })
    const row = results.at(-1)?.[0] as RecheckWriteRow | undefined
    if (!row) throw new Error('ANSWER_RECHECK_UNAVAILABLE')
    return mapWriteResult(row, normalized, version, planned)
  })
  return writeResult
}

function mapWriteResult(
  row: RecheckWriteRow,
  scope: NormalizedRecheckScope,
  version: VersionDetail,
  planned: PlannedState,
): RecheckCreateResult {
  switch (row.kind) {
    case 'created': {
      if (!planned.plan || !planned.confirmed || !row.recheck_id || !row.run_id || !row.created_at_iso || !row.updated_at_iso) {
        throw new Error('ANSWER_RECHECK_UNAVAILABLE')
      }
      return {
        kind: 'created',
        value: buildCreatedView({
          versionId: version.id,
          contentHash: version.contentHash,
          plan: planned.plan,
          confirmed: planned.confirmed,
          recheckId: row.recheck_id,
          runId: row.run_id,
          createdAt: row.created_at_iso,
          updatedAt: row.updated_at_iso,
        }),
        runId: row.run_id,
      }
    }
    case 'replayed': {
      if (!row.receipt || !row.witness || row.anchor_at === null || row.anchor_at === undefined) {
        throw new Error('ANSWER_RECHECK_UNAVAILABLE')
      }
      const value = buildPersistedView(
        row.receipt,
        { versionId: version.id, contentHash: version.contentHash },
        { allowedModels: persistedAllowedModels(row.witness as Witness, row.anchor_at) },
      )
      return { kind: 'replayed', value, runId: value.recheck?.runId ?? '' }
    }
    case 'denied':
    case 'not_found':
    case 'not_open':
    case 'conflict':
    case 'quota_exceeded':
      return { kind: row.kind }
    default:
      throw new Error('ANSWER_RECHECK_UNAVAILABLE')
  }
}

function planLoaded(loaded: LoadedRecheckState, version: VersionDetail): PlannedState {
  const witness = loaded.witness
  const planning = resolvePlanning(witness, loaded.anchor_at)
  const snapshots = extractPulseSnapshots(version)
  const facts = factsFromWitness(witness.baselineFacts, snapshots)
  const deliveryAt = witness.deliveryCount === 1 ? witness.delivery?.deliveredAt ?? null : null
  let plan: RecheckPlan | null = null
  let tooLarge = false
  if (snapshots.length > 0) {
    try {
      plan = buildRecheckPlan({
        snapshots,
        facts,
        deliveryAt,
        webSearchEnabled: planning.webSearchEnabled,
        allowedModels: planning.allowedModels,
      })
    } catch (error) {
      if (error instanceof RangeError && error.message === 'ANSWER_RECHECK_SCOPE_TOO_LARGE') tooLarge = true
      else throw error
    }
  }
  const confirmed = confirmedFrom(witness, version)
  const block = deriveBlock({
    version,
    latestVersionId: loaded.latest_id,
    hasPulseBaseline: snapshots.length > 0,
    tooLarge,
    plan,
    confirmed,
    reservedUnits: Number(loaded.reserved_units),
    budgetCap: planning.budgetCap,
  })
  const planFingerprint = block === null && plan !== null
    ? buildPlanFingerprint(witness, planning, plan)
    : null
  return { planning, snapshots, plan, tooLarge, confirmed, block, planFingerprint }
}

function resolvePlanning(witness: Witness, anchorAt: Date | string): Planning {
  const account = witness.account
  const anchor = parseAnchor(anchorAt)
  const boundary = witness.entitlementBoundary
  let trialEndsAt = account?.trialEndsAt ?? null
  let overrideExpiresAt = account?.overrideExpiresAt ?? null
  if (account && boundary) {
    if (overrideExpiresAt !== null && overrideExpiresAt !== 'infinity') {
      overrideExpiresAt = boundary.overrideLive
        ? null
        : new Date(anchor.getTime() - 60_000).toISOString()
    }
    if (trialEndsAt !== null && trialEndsAt !== 'infinity') {
      trialEndsAt = boundary.trialLive
        ? new Date(anchor.getTime() + 86_400_000).toISOString()
        : new Date(anchor.getTime() - 60_000).toISOString()
    }
  }
  const commercial: CommercialAccount = account
    ? {
      plan: account.plan,
      status: account.status,
      stripe_subscription_id: account.stripeSubscriptionId,
      trial_ends_at: trialEndsAt,
      override_plan: account.overridePlan,
      override_expires_at: overrideExpiresAt,
    }
    : null
  const entitlement = resolveCommercialEntitlement(commercial, anchor)
  return {
    webSearchEnabled: isFeatureEnabled('pulse_grounding'),
    allowedModels: pulseManifestFor(pulsePlatformsFor(entitlement.features.platform_access)),
    budgetCap: answerRecheckBudget(entitlement.features.max_brands),
  }
}

function persistedAllowedModels(witness: Witness, anchorAt: Date | string) {
  if (!witness.client || witness.client.status !== 'active') return []
  return resolvePlanning(witness, anchorAt).allowedModels
}

function confirmedFrom(witness: Witness, version: VersionDetail): { liveCheckId: string; checkedAt: string } | null {
  if (witness.deliveryCount !== 1 || !witness.delivery || !witness.latestCheck) return null
  const kind = version.editSpec?.kind
  if (!kind) return null
  const outcome = witness.latestCheck.outcome
  if (outcome !== 'found' && outcome !== 'missing' && outcome !== 'fetch_failed') return null
  if (!liveCheckVerifies(kind, outcome as VerificationOutcome)) return null
  const checkedAt = canonicalTimestampMicros(witness.latestCheck.checkedAt)
  if (!checkedAt) return null
  return { liveCheckId: witness.latestCheck.id, checkedAt }
}

function deriveBlock(input: {
  version: VersionDetail
  latestVersionId: string | null
  hasPulseBaseline: boolean
  tooLarge: boolean
  plan: RecheckPlan | null
  confirmed: { liveCheckId: string; checkedAt: string } | null
  reservedUnits: number
  budgetCap: number
}): RecheckBlock | null {
  if (input.version.decision?.decision !== 'approved') return 'not_approved'
  if (input.latestVersionId === null || input.version.id !== input.latestVersionId) return 'superseded'
  if (!input.hasPulseBaseline) return 'no_pulse_baseline'
  if (input.tooLarge) return 'scope_too_large'
  const allPlatformUnavailable = input.plan !== null
    && input.plan.subjects.length > 0
    && input.plan.subjects.every(subject => subject.exclusionReason === 'platform_unavailable')
  if (input.plan !== null && input.plan.items.length === 0 && !allPlatformUnavailable) return 'no_comparable_baseline'
  if (!input.confirmed) return 'not_live_confirmed'
  if (input.plan !== null && input.plan.items.length === 0) return 'no_platforms'
  if (input.plan !== null && input.reservedUnits + input.plan.expectedAnswers > input.budgetCap) return 'quota_exceeded'
  return null
}

function buildManifest(plan: RecheckPlan): Record<string, unknown> {
  return {
    version: 'answer-recheck.v1',
    brand: plan.items[0]?.baselineBrand ?? null,
    items: plan.items.map(seed => ({
      ...seed.snapshot,
      platform: seed.platform,
      model: seed.modelId,
    })),
  }
}

function buildPlanSubjects(plan: RecheckPlan) {
  const byOrdinal = new Map(plan.items.map(seed => [seed.ordinal, seed]))
  return plan.subjects.map(subject => {
    const seed = byOrdinal.get(subject.ordinal)
    const scheduled = seed !== undefined && subject.exclusionReason === null
    return {
      ordinal: subject.ordinal,
      question: subject.question,
      platform: subject.platform,
      observationId: subject.baseline.observationId,
      baselineRunId: seed?.baselineRunId ?? null,
      baselineRunItemId: seed?.baselineItemId ?? null,
      baselineAttemptId: seed?.baselineAttemptId ?? null,
      baselineMentioned: subject.baseline.mentioned,
      baselineRecordedAt: canonicalTimestampMicros(subject.baseline.recordedAt),
      baselineWeek: subject.baseline.week,
      baselineFinishedAt: seed?.baselineFinishedAt ?? null,
      baselineSnapshot: seed?.snapshot ?? null,
      baselineProvenance: seed
        ? {
          collector: seed.baselineCollector,
          collectorVersion: seed.baselineCollectorVersion,
          classifierVersion: seed.baselineClassifierVersion,
          grounding: seed.baselineGrounding,
          searchEvidence: seed.baselineSearchEvidence,
        }
        : null,
      promptSnapshotId: seed?.promptSnapshotId ?? null,
      modelId: seed?.modelId ?? null,
      baselineActualModel: seed?.baselineActualModel ?? null,
      baselineIdentity: seed?.baselineIdentity ?? null,
      baselineBrand: seed?.baselineBrand ?? null,
      scheduled,
      exclusionReason: scheduled ? null : subject.exclusionReason ?? 'baseline_not_reproducible',
    }
  })
}

function collectBaselineLockIds(facts: readonly (Witness['baselineFacts'][number])[]) {
  const add = (set: Set<string>, value: unknown) => {
    if (typeof value === 'string' && validIds(value)) set.add(value.toLowerCase())
  }
  const runIds = new Set<string>()
  const itemIds = new Set<string>()
  const attemptIds = new Set<string>()
  const observationIds = new Set<string>()
  for (const fact of facts) {
    add(runIds, fact.runId)
    add(itemIds, fact.itemId)
    add(attemptIds, fact.attemptId)
    add(observationIds, fact.observationId)
  }
  return {
    runIds: [...runIds].sort(),
    itemIds: [...itemIds].sort(),
    attemptIds: [...attemptIds].sort(),
    observationIds: [...observationIds].sort(),
  }
}

async function loadState(
  sql: ReturnType<typeof db>,
  scope: NormalizedRecheckScope,
  anchorIso: string | null,
  contentHash?: string,
  requestId?: string,
): Promise<LoadedRecheckState> {
  return loadRecheckState(sql, scope, anchorIso, { contentHash: contentHash ?? null, requestId: requestId ?? null })
}

function headerMatchesTarget(header: Record<string, unknown>, scope: NormalizedRecheckScope, contentHash: string): boolean {
  return String(header.client_id ?? '').toLowerCase() === scope.clientId
    && String(header.work_item_id ?? '').toLowerCase() === scope.itemId
    && String(header.version_id ?? '').toLowerCase() === scope.versionId
    && String(header.content_hash ?? '') === contentHash
}

function normalizeScope(raw: unknown): NormalizedRecheckScope | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  try {
    const accountId = deliveryId(value.accountId)
    const actorId = deliveryId(value.actorId)
    const clientId = deliveryId(value.clientId)
    const itemId = deliveryId(value.itemId)
    const versionId = deliveryId(value.versionId)
    return { accountId, actorId, clientId, itemId, versionId }
  } catch {
    return null
  }
}

function normalizeCreateInput(raw: unknown): RecheckCreateInput | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  try {
    const contentHash = deliveryHash(value.contentHash)
    const liveCheckId = deliveryId(value.liveCheckId)
    const requestId = deliveryId(value.requestId)
    if (typeof value.planFingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(value.planFingerprint)) return null
    return { contentHash, liveCheckId, planFingerprint: value.planFingerprint, requestId }
  } catch {
    return null
  }
}

function normalizeNow(value: Date | undefined): string | null {
  if (value === undefined) return null
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) throw new Error('INVALID_RECHECK_INPUT')
  return value.toISOString()
}

function parseAnchor(value: Date | string): Date {
  const parsed = value instanceof Date ? new Date(value.getTime()) : new Date(value)
  if (!Number.isFinite(parsed.getTime())) throw new Error('ANSWER_RECHECK_UNAVAILABLE')
  return parsed
}
