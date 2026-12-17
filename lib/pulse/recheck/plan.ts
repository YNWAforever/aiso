import { createHash } from 'node:crypto'
import { ANSWER_RECHECK_SUBJECT_LIMIT, type RecheckExclusionReason } from './contract'
import { deliveryHash, deliveryId, deliveryTime } from '@/lib/delivery/input'
import type { PulseSnapshotEvidence } from '@/lib/opportunities/types'
import { ANALYSIS_VERSION } from '@/lib/pulse/analysis-fallback'
import {
  AIO_MODEL,
  AIO_PLATFORM,
  LEGACY_AIO_MODEL,
  isSupportedAioContext,
  type AioContext,
} from '@/lib/pulse/aio-keys'
import {
  groundingFor,
  searchEvidenceFor,
  type Grounding,
  type SearchEvidence,
} from '@/lib/pulse/grounding'
import { ENTITLEMENT_TO_RUNTIME } from '@/lib/pulse/platforms'
import type { ModelVariant } from '@/lib/pulse/runs/schema'
import {
  isPromptLanguage,
  isPromptMarket,
  parsePromptContext,
  promptCollectionMessages,
  type PromptLanguage,
} from '@/lib/prompts/context'

const INVALID_PLAN = 'INVALID_RECHECK_PLAN'
const SCOPE_TOO_LARGE = 'ANSWER_RECHECK_SCOPE_TOO_LARGE'
const SUPPORTED_PLATFORMS = new Set(Object.values(ENTITLEMENT_TO_RUNTIME))

export type RecheckBaselineFact = {
  ordinal: number
  observationId: string
  question: string
  platform: string
  promptId: string | null
  scanWeek: string | null
  recordedAt: string | null
  brandMentioned: boolean | null
  collectionOutcome: string | null
  classificationStatus: string | null
  conflictMatchedName: string | null
  runId: string | null
  runPurpose: string | null
  itemId: string | null
  itemStatus: string | null
  itemModelId: string | null
  itemPlatform: string | null
  promptSnapshotId: string | null
  itemSnapshot: Record<string, unknown> | null
  attemptId: string | null
  attemptRawAnswer: string | null
  attemptActualModel: string | null
  attemptFinishedAt: string | null
  attemptClassificationMethod: string | null
  classification: Record<string, unknown> | null
  manifestBrand: Record<string, unknown> | null
  acceptedAttempt: boolean
  attemptCollectionStatus: string | null
  attemptRequestedModel: string | null
  attemptCollector: string | null
  attemptCollectorVersion: string | null
  attemptClassifierVersion: string | null
  attemptGrounding: string | null
  attemptSearchEvidence: Record<string, unknown> | null
}

export type RecheckPlanSubject = {
  ordinal: number
  question: string
  platform: string
  baseline: {
    observationId: string
    mentioned: boolean
    recordedAt: string | null
    week: string | null
  }
  exclusionReason: RecheckExclusionReason | null
}

export type RecheckBaselineIdentity = {
  name: string
  aliases: string[]
  revision: number
}

export type RecheckContextVersion = '2026-10-03.v1' | '2026-10-26.v1'

export type RecheckComparableMetadata = {
  question: string
  displayQuestion: string
  platform: string
  mentioned: boolean
  language: PromptLanguage
  market: string
  contextVersion: RecheckContextVersion
  aioContext: AioContext | null
  requestedModel: string
  actualModel: string
  collector: string
  collectorVersion: string
  classifierVersion: string
  grounding: Grounding
  searchEvidence: SearchEvidence
  finishedAt: string
  deliveryAt: string | null
  beforeDelivery: boolean
}

export type RecheckRunItemSeed = {
  ordinal: number
  promptSnapshotId: string
  snapshot: Record<string, unknown>
  platform: string
  modelId: string
  baselineBrand: Record<string, unknown>
  baselineIdentity: RecheckBaselineIdentity
  baselineActualModel: string
  baselineRunId: string
  baselineItemId: string
  baselineAttemptId: string
  baselineFinishedAt: string
  baselineRequestedModel: string
  baselineCollector: string
  baselineCollectorVersion: string
  baselineClassifierVersion: string
  baselineGrounding: Grounding
  baselineSearchEvidence: SearchEvidence
  comparable: RecheckComparableMetadata
}

export type RecheckPlan = {
  subjects: RecheckPlanSubject[]
  items: RecheckRunItemSeed[]
  expectedAnswers: number
  platforms: string[]
  /** Canonical UTC-microsecond anchor from the active delivery, or null for preview-only planning. */
  deliveryAt: string | null
  /** True only when a delivery anchor authorized baseline-before-delivery checks. Store must require this and deliveryAt to create. */
  startAuthorized: boolean
}

type SnapshotRead = {
  dedupeKey: string
  valid: boolean
  observationId: string | null
  rawObservationId: string
  question: string
  platform: string
  rawMentioned: boolean | null
  recordedAt: string | null
  week: string | null
  promptId: string | null
  answerDigest: string | null
}

type SnapshotContext = {
  language: PromptLanguage
  market: string
  contextVersion: RecheckContextVersion
  aioContext: AioContext | null
  rawQuestion: string
}

type ResolvedBaseline = {
  targetKey: string
  conflictMarker: boolean
  actualModel: string | null
  platform: string
  modelId: string
  grounding: Grounding
  promptSnapshotId: string
  snapshot: Record<string, unknown>
  baselineBrand: Record<string, unknown>
  baselineIdentity: RecheckBaselineIdentity
  baselineRunId: string
  baselineItemId: string
  baselineAttemptId: string
  baselineFinishedAt: string
  baselineRequestedModel: string
  baselineCollector: string
  baselineCollectorVersion: string
  baselineClassifierVersion: string
  baselineSearchEvidence: SearchEvidence
  question: string
  displayQuestion: string
  mentioned: boolean
  language: PromptLanguage
  market: string
  contextVersion: RecheckContextVersion
  aioContext: AioContext | null
}

export function buildRecheckPlan(input: {
  snapshots: readonly PulseSnapshotEvidence[]
  facts: readonly RecheckBaselineFact[]
  deliveryAt: string | null
  webSearchEnabled: boolean
  allowedModels: readonly ModelVariant[]
}): RecheckPlan {
  if (
    input === null
    || typeof input !== 'object'
    || !Array.isArray(input.snapshots)
    || !Array.isArray(input.facts)
    || !Array.isArray(input.allowedModels)
    || typeof input.webSearchEnabled !== 'boolean'
  ) invalidPlan()

  let delivery: string | null = null
  if (input.deliveryAt !== null) {
    delivery = canonicalTimestamp(input.deliveryAt)
    if (delivery === null) invalidPlan()
  }

  const allowedModelKeys = new Set<string>()
  for (const variant of input.allowedModels) {
    if (!isPlainObject(variant)) continue
    if (typeof variant.platform !== 'string' || !nonBlank(variant.platform)) continue
    if (typeof variant.model !== 'string' || !nonBlank(variant.model)) continue
    allowedModelKeys.add(pairKey(variant.platform, variant.model))
  }

  const factByOrdinal = new Map<number, RecheckBaselineFact | 'duplicate'>()
  for (const candidate of input.facts) {
    if (!isPlainObject(candidate)) continue
    const ordinal = candidate.ordinal
    if (typeof ordinal !== 'number' || !Number.isSafeInteger(ordinal) || ordinal < 0) continue
    if (factByOrdinal.has(ordinal)) factByOrdinal.set(ordinal, 'duplicate')
    else factByOrdinal.set(ordinal, candidate as unknown as RecheckBaselineFact)
  }

  type Entry = {
    inputIndex: number
    snapshot: SnapshotRead
    fact: RecheckBaselineFact | 'duplicate' | undefined
  }
  const entries: Entry[] = []
  const seen = new Set<string>()
  for (let index = 0; index < input.snapshots.length; index += 1) {
    const read = readSnapshot(input.snapshots[index], index)
    if (seen.has(read.dedupeKey)) continue
    seen.add(read.dedupeKey)
    entries.push({ inputIndex: index, snapshot: read, fact: factByOrdinal.get(index) })
  }
  if (entries.length > ANSWER_RECHECK_SUBJECT_LIMIT) throw new RangeError(SCOPE_TOO_LARGE)

  const resolved = entries.map(entry => {
    if (!entry.snapshot.valid) return null
    if (entry.fact === undefined || entry.fact === 'duplicate') return null
    return resolveBaseline(entry.snapshot, entry.fact, delivery)
  })

  const targetCounts = new Map<string, number>()
  for (const candidate of resolved) {
    if (candidate === null) continue
    targetCounts.set(candidate.targetKey, (targetCounts.get(candidate.targetKey) ?? 0) + 1)
  }

  const subjects: RecheckPlanSubject[] = []
  const items: RecheckRunItemSeed[] = []
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]!
    const ordinal = index + 1
    const candidate = resolved[index] ?? null
    let reason: RecheckExclusionReason | null = null

    if (candidate === null) {
      reason = 'baseline_not_reproducible'
    } else if (candidate.conflictMarker || (targetCounts.get(candidate.targetKey) ?? 0) > 1) {
      reason = 'conflicting_baseline'
    } else if (candidate.actualModel === null) {
      reason = 'baseline_model_unknown'
    } else if (!isRunnable(candidate, allowedModelKeys, input.webSearchEnabled)) {
      reason = 'platform_unavailable'
    } else {
      const actualModel = candidate.actualModel
      items.push({
        ordinal,
        promptSnapshotId: candidate.promptSnapshotId,
        snapshot: candidate.snapshot,
        platform: candidate.platform,
        modelId: candidate.modelId,
        baselineBrand: candidate.baselineBrand,
        baselineIdentity: candidate.baselineIdentity,
        baselineActualModel: actualModel,
        baselineRunId: candidate.baselineRunId,
        baselineItemId: candidate.baselineItemId,
        baselineAttemptId: candidate.baselineAttemptId,
        baselineFinishedAt: candidate.baselineFinishedAt,
        baselineRequestedModel: candidate.baselineRequestedModel,
        baselineCollector: candidate.baselineCollector,
        baselineCollectorVersion: candidate.baselineCollectorVersion,
        baselineClassifierVersion: candidate.baselineClassifierVersion,
        baselineGrounding: candidate.grounding,
        baselineSearchEvidence: candidate.baselineSearchEvidence,
        comparable: {
          question: candidate.question,
          displayQuestion: candidate.displayQuestion,
          platform: candidate.platform,
          mentioned: candidate.mentioned,
          language: candidate.language,
          market: candidate.market,
          contextVersion: candidate.contextVersion,
          aioContext: candidate.aioContext,
          requestedModel: candidate.baselineRequestedModel,
          actualModel,
          collector: candidate.baselineCollector,
          collectorVersion: candidate.baselineCollectorVersion,
          classifierVersion: candidate.baselineClassifierVersion,
          grounding: candidate.grounding,
          searchEvidence: candidate.baselineSearchEvidence,
          finishedAt: candidate.baselineFinishedAt,
          deliveryAt: delivery,
          beforeDelivery: delivery !== null,
        },
      })
    }

    const fact = entry.fact === undefined || entry.fact === 'duplicate' ? null : entry.fact
    const fallbackQuestion = fact && typeof fact.question === 'string' && nonBlank(fact.question)
      ? normalizeDisplay(fact.question)
      : entry.snapshot.question
    const fallbackPlatform = fact && typeof fact.platform === 'string' && nonBlank(fact.platform)
      ? normalizeDisplay(fact.platform)
      : entry.snapshot.platform
    subjects.push({
      ordinal,
      question: nonBlank(entry.snapshot.question) ? entry.snapshot.question : fallbackQuestion,
      platform: nonBlank(entry.snapshot.platform) ? entry.snapshot.platform : fallbackPlatform,
      baseline: {
        observationId: entry.snapshot.observationId
          ?? (fact ? parseUuid(fact.observationId) : null)
          ?? entry.snapshot.rawObservationId,
        mentioned: entry.snapshot.rawMentioned
          ?? (fact && typeof fact.brandMentioned === 'boolean' ? fact.brandMentioned : false),
        recordedAt: entry.snapshot.recordedAt,
        week: entry.snapshot.week,
      },
      exclusionReason: reason,
    })
  }

  return {
    subjects,
    items,
    expectedAnswers: items.length,
    platforms: Array.from(new Set(items.map(item => subjects[item.ordinal - 1]?.platform ?? item.platform))).sort(),
    deliveryAt: delivery,
    startAuthorized: delivery !== null,
  }
}

function resolveBaseline(
  snapshot: SnapshotRead,
  fact: RecheckBaselineFact,
  delivery: string | null,
): ResolvedBaseline | null {
  if (!snapshot.valid || snapshot.observationId === null || snapshot.week === null || snapshot.answerDigest === null) {
    return null
  }
  if (!isPlainObject(fact)) return null

  const observationId = parseUuid(fact.observationId)
  if (observationId === null || observationId !== snapshot.observationId) return null

  const runId = parseUuid(fact.runId)
  if (runId === null || fact.runPurpose !== 'canonical') return null
  const itemId = parseUuid(fact.itemId)
  if (itemId === null || fact.itemStatus !== 'succeeded') return null
  const promptSnapshotId = parseUuid(fact.promptSnapshotId)
  if (promptSnapshotId === null) return null
  const attemptId = parseUuid(fact.attemptId)
  if (attemptId === null) return null
  if (fact.acceptedAttempt !== true || fact.attemptCollectionStatus !== 'succeeded') return null
  if (fact.collectionOutcome !== 'answered' || fact.classificationStatus !== 'classified') return null
  if (typeof fact.brandMentioned !== 'boolean' || fact.brandMentioned !== snapshot.rawMentioned) return null

  if (fact.conflictMatchedName !== null && typeof fact.conflictMatchedName !== 'string') return null
  const conflictMarker = fact.conflictMatchedName !== null

  if (snapshot.promptId !== null) {
    if (fact.promptId === null) return null
    const factPromptId = parseUuid(fact.promptId)
    if (factPromptId === null || factPromptId !== snapshot.promptId) return null
  } else if (fact.promptId !== null && parseUuid(fact.promptId) === null) {
    return null
  }

  if (typeof fact.question !== 'string' || !nonBlank(fact.question)) return null
  if (normalizeDisplay(fact.question) !== normalizeDisplay(snapshot.question)) return null
  if (typeof fact.platform !== 'string' || !nonBlank(fact.platform)) return null
  if (normalizeDisplay(fact.platform) !== normalizeDisplay(snapshot.platform)) return null
  if (typeof fact.itemPlatform !== 'string' || fact.itemPlatform !== fact.platform) return null
  if (typeof fact.scanWeek !== 'string' || !isDateOnly(fact.scanWeek) || fact.scanWeek !== snapshot.week) return null
  if (fact.recordedAt !== null && typeof fact.recordedAt !== 'string') return null

  const itemSnapshot = parseJsonObject(fact.itemSnapshot)
  if (itemSnapshot === null) return null
  if (typeof fact.itemModelId !== 'string' || !nonBlank(fact.itemModelId)) return null
  const modelId = fact.itemModelId
  const rawQuestion = itemSnapshot.question
  if (typeof rawQuestion !== 'string' || !nonBlank(rawQuestion) || rawQuestion !== fact.question) return null
  const context = readSnapshotContext(itemSnapshot, fact.platform, modelId)
  if (context === null) return null

  if (typeof fact.attemptRawAnswer !== 'string' || !nonBlank(fact.attemptRawAnswer)) return null
  const digest = createHash('sha256').update(JSON.stringify(fact.attemptRawAnswer), 'utf8').digest('hex')
  if (digest !== snapshot.answerDigest) return null
  const finishedAt = canonicalTimestamp(fact.attemptFinishedAt)
  if (finishedAt === null) return null
  if (delivery !== null && !(finishedAt < delivery)) return null
  if (typeof fact.attemptRequestedModel !== 'string' || fact.attemptRequestedModel !== modelId) return null

  const rawClassification = parseJsonObject(fact.classification)
  if (rawClassification === null) return null
  if (rawClassification.classificationStatus !== 'classified') return null
  if (typeof rawClassification.brandMentioned !== 'boolean' || rawClassification.brandMentioned !== fact.brandMentioned) {
    return null
  }
  if (typeof rawClassification.method !== 'string' || !nonBlank(rawClassification.method)) return null
  if (typeof fact.attemptClassificationMethod !== 'string' || fact.attemptClassificationMethod !== rawClassification.method) {
    return null
  }
  if (typeof fact.attemptClassifierVersion !== 'string' || fact.attemptClassifierVersion !== ANALYSIS_VERSION) return null
  if (rawClassification.version !== fact.attemptClassifierVersion) return null
  const baselineIdentity = parseIdentity(rawClassification.identity)
  if (baselineIdentity === null) return null

  const expectedCollector = fact.platform === AIO_PLATFORM ? 'serpapi' : 'openrouter_api'
  if (typeof fact.attemptCollector !== 'string' || fact.attemptCollector !== expectedCollector) return null
  if (typeof fact.attemptCollectorVersion !== 'string' || !nonBlank(fact.attemptCollectorVersion)) return null

  const grounding = fact.attemptGrounding
  if (!isGrounding(grounding)) return null
  const nativePlatform = groundingFor(fact.platform, false) === 'native'
  if (nativePlatform ? grounding !== 'native' : grounding === 'native') return null
  const searchEvidence = parseSearchEvidence(fact.attemptSearchEvidence, grounding, context.aioContext)
  if (searchEvidence === null) return null

  const baselineBrand = parseBaselineBrand(fact.manifestBrand)
  if (baselineBrand === null) return null
  const actualModel = typeof fact.attemptActualModel === 'string' && nonBlank(fact.attemptActualModel)
    ? fact.attemptActualModel
    : null

  return {
    targetKey: pairKey(promptSnapshotId, modelId),
    conflictMarker,
    actualModel,
    platform: fact.platform,
    modelId,
    grounding,
    promptSnapshotId,
    snapshot: structuredClone(itemSnapshot),
    baselineBrand,
    baselineIdentity,
    baselineRunId: runId,
    baselineItemId: itemId,
    baselineAttemptId: attemptId,
    baselineFinishedAt: finishedAt,
    baselineRequestedModel: fact.attemptRequestedModel,
    baselineCollector: fact.attemptCollector,
    baselineCollectorVersion: fact.attemptCollectorVersion,
    baselineClassifierVersion: fact.attemptClassifierVersion,
    baselineSearchEvidence: searchEvidence,
    question: context.rawQuestion,
    displayQuestion: snapshot.question,
    mentioned: fact.brandMentioned,
    language: context.language,
    market: context.market,
    contextVersion: context.contextVersion,
    aioContext: context.aioContext,
  }
}

function isRunnable(
  candidate: ResolvedBaseline,
  allowedModels: ReadonlySet<string>,
  webSearchEnabled: boolean,
): boolean {
  if (!SUPPORTED_PLATFORMS.has(candidate.platform)) return false
  const supportedModel = candidate.platform === AIO_PLATFORM
    ? candidate.modelId === AIO_MODEL
    : candidate.modelId !== AIO_MODEL && candidate.modelId !== LEGACY_AIO_MODEL
  if (!supportedModel) return false
  if (!allowedModels.has(pairKey(candidate.platform, candidate.modelId))) return false
  if (candidate.grounding === 'web' && !webSearchEnabled) return false
  return true
}

function readSnapshot(value: unknown, inputIndex: number): SnapshotRead {
  if (!isPlainObject(value)) invalidPlan()
  const observationId = parseUuid(value.id)
  const rawObservationId = typeof value.id === 'string' ? value.id : ''
  const question = typeof value.question === 'string' ? value.question : ''
  const platform = typeof value.platform === 'string' ? value.platform : ''
  const rawMentioned = typeof value.brandMentioned === 'boolean' ? value.brandMentioned : null
  const recordedAtValid = value.recordedAt === null || canonicalTimestamp(value.recordedAt) !== null
  const recordedAt = typeof value.recordedAt === 'string' && recordedAtValid ? value.recordedAt : null
  const week = typeof value.scanWeek === 'string' && isDateOnly(value.scanWeek) ? value.scanWeek : null
  const promptId = value.promptId === null ? null : parseUuid(value.promptId)
  const answerDigest = parseHash(value.answerDigest)
  const valid = value.kind === 'pulse-metric'
    && observationId !== null
    && nonBlank(question)
    && nonBlank(platform)
    && rawMentioned !== null
    && recordedAtValid
    && week !== null
    && (value.promptId === null || promptId !== null)
    && answerDigest !== null
    && value.result === 'success'
    && value.hasAnswer === true
    && value.provenance === 'retained-pulse-metric'
  const dedupeKey = observationId ?? (rawObservationId.trim() !== '' ? rawObservationId.toLowerCase() : `snapshot:${inputIndex}`)
  return {
    dedupeKey,
    valid,
    observationId,
    rawObservationId,
    question,
    platform,
    rawMentioned,
    recordedAt,
    week,
    promptId,
    answerDigest,
  }
}

function readSnapshotContext(
  itemSnapshot: Record<string, unknown>,
  platform: string,
  modelId: string,
): SnapshotContext | null {
  const rawQuestion = itemSnapshot.question
  if (typeof rawQuestion !== 'string' || !nonBlank(rawQuestion)) return null
  const language = itemSnapshot.language
  const market = itemSnapshot.market
  if (!isPromptLanguage(language) || !isPromptMarket(market)) return null
  let context: { language: PromptLanguage; market: string | null }
  try {
    context = parsePromptContext({ language, market })
  } catch {
    return null
  }
  if (context.market === null) return null

  const contextVersion = itemSnapshot.contextVersion
  if (contextVersion !== '2026-10-03.v1' && contextVersion !== '2026-10-26.v1') return null
  if (contextVersion === '2026-10-26.v1') {
    const monitoring = itemSnapshot.monitoring
    if (!isPlainObject(monitoring)) return null
    if (monitoring.locale !== context.language || monitoring.market !== context.market) return null
  }

  const isAio = platform === AIO_PLATFORM || modelId === AIO_MODEL || modelId === LEGACY_AIO_MODEL
  let aioContext: AioContext | null = null
  if (isAio) {
    aioContext = parseAioContext(itemSnapshot.aioContext)
    if (aioContext === null) return null
  }

  try {
    const messages = promptCollectionMessages({
      question: rawQuestion,
      language: context.language,
      market: context.market,
      contextVersion,
      ...(isPlainObject(itemSnapshot.monitoring) ? { monitoring: itemSnapshot.monitoring } : {}),
    })
    if (messages.length !== 2 || messages[1]?.content !== rawQuestion) return null
  } catch {
    return null
  }

  return {
    language: context.language,
    market: context.market,
    contextVersion,
    aioContext,
    rawQuestion,
  }
}

function parseSearchEvidence(
  value: unknown,
  grounding: Grounding,
  snapshotAioContext: AioContext | null,
): SearchEvidence | null {
  if (value === null || value === undefined) return searchEvidenceFor(grounding)
  if (!isPlainObject(value)) return null
  const requested = value.requested
  if (!isGrounding(requested) || requested !== grounding) return null
  const execution = value.execution
  if (execution !== 'confirmed' && execution !== 'unknown') return null
  const basis = value.basis
  if (basis !== 'provider-search-event' && basis !== 'request-only' && basis !== 'legacy') return null
  if (execution === 'confirmed' && basis !== 'provider-search-event') return null
  if (execution === 'unknown' && basis === 'provider-search-event') return null
  if (execution === 'confirmed' && requested === 'none') return null

  let aioContext: AioContext | undefined
  if (Object.hasOwn(value, 'aioContext') && value.aioContext !== undefined && value.aioContext !== null) {
    const parsed = parseAioContext(value.aioContext)
    if (parsed === null) return null
    if (
      snapshotAioContext !== null
      && (parsed.locationCode !== snapshotAioContext.locationCode || parsed.languageCode !== snapshotAioContext.languageCode)
    ) return null
    aioContext = parsed
  }
  return aioContext
    ? { requested, execution, basis, aioContext }
    : { requested, execution, basis }
}

function parseIdentity(value: unknown): RecheckBaselineIdentity | null {
  if (!isPlainObject(value)) return null
  if (typeof value.name !== 'string' || !nonBlank(value.name)) return null
  if (!Array.isArray(value.aliases)) return null
  const aliases: string[] = []
  for (const alias of value.aliases) {
    if (typeof alias !== 'string' || !nonBlank(alias)) return null
    aliases.push(alias)
  }
  if (
    typeof value.revision !== 'number'
    || !Number.isSafeInteger(value.revision)
    || value.revision < 0
  ) return null
  return { name: value.name, aliases, revision: value.revision }
}

function parseBaselineBrand(value: unknown): Record<string, unknown> | null {
  const brand = parseJsonObject(value)
  if (brand === null) return null
  if (typeof brand.name !== 'string' || !nonBlank(brand.name)) return null
  if (!Array.isArray(brand.competitors)) return null
  for (const competitor of brand.competitors) {
    if (typeof competitor !== 'string' || !nonBlank(competitor)) return null
  }
  if (brand.industry !== undefined && !(brand.industry === null || typeof brand.industry === 'string')) return null
  if (brand.competitorRefs !== undefined) {
    if (!Array.isArray(brand.competitorRefs)) return null
    for (const ref of brand.competitorRefs) {
      if (!isPlainObject(ref) || typeof ref.name !== 'string' || !nonBlank(ref.name)) return null
      if (ref.aliases !== undefined) {
        if (!Array.isArray(ref.aliases) || ref.aliases.some(alias => typeof alias !== 'string')) return null
      }
    }
  }
  return structuredClone(brand)
}

function parseAioContext(value: unknown): AioContext | null {
  if (!isPlainObject(value)) return null
  if (!Object.hasOwn(value, 'locationCode') || !Object.hasOwn(value, 'languageCode')) return null
  if (typeof value.locationCode !== 'number' || !Number.isSafeInteger(value.locationCode)) return null
  if (typeof value.languageCode !== 'string') return null
  const candidate: AioContext = { locationCode: value.locationCode, languageCode: value.languageCode }
  return isSupportedAioContext(candidate) ? candidate : null
}

function parseJsonObject(value: unknown): Record<string, unknown> | null {
  if (!isPlainObject(value)) return null
  return isJsonValue(value, new Set()) ? value : null
}

function isJsonValue(value: unknown, seen: Set<object>): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value !== 'object') return false
  if (seen.has(value)) return false
  seen.add(value)
  try {
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index += 1) {
        if (!Object.hasOwn(value, index) || !isJsonValue(value[index], seen)) return false
      }
      return true
    }
    if (!isPlainObject(value)) return false
    if (Object.getOwnPropertySymbols(value).length > 0) return false
    for (const child of Object.values(value)) if (!isJsonValue(child, seen)) return false
    return true
  } finally {
    seen.delete(value)
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isGrounding(value: unknown): value is Grounding {
  return value === 'none' || value === 'native' || value === 'web'
}

function pairKey(platform: string, model: string): string {
  return JSON.stringify([platform, model])
}

function parseUuid(value: unknown): string | null {
  try {
    return deliveryId(value)
  } catch {
    return null
  }
}

function parseHash(value: unknown): string | null {
  try {
    return deliveryHash(value)
  } catch {
    return null
  }
}

function canonicalTimestamp(value: unknown): string | null {
  if (typeof value !== 'string') return null
  let utc: string
  try {
    utc = deliveryTime(value, 6)
  } catch {
    return null
  }
  const match = /^(.+\.\d{3})(\d{3})?Z$/.exec(utc)
  if (!match) return null
  return `${match[1]}${match[2] ?? '000'}Z`
}

function isDateOnly(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  try {
    deliveryTime(`${value}T00:00:00.000Z`, 3)
    return true
  } catch {
    return false
  }
}

function normalizeDisplay(value: string): string {
  return value.normalize('NFC').trim()
}

function nonBlank(value: string): boolean {
  return value.trim().length > 0
}

function invalidPlan(): never {
  throw new TypeError(INVALID_PLAN)
}
