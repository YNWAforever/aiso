import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { AIO_MODEL, AIO_PLATFORM, LEGACY_AIO_MODEL } from '@/lib/pulse/aio-keys'
import { ANALYSIS_VERSION } from '@/lib/pulse/analysis-fallback'
import { searchEvidenceFor } from '@/lib/pulse/grounding'
import type { PulseSnapshotEvidence } from '@/lib/opportunities/types'
import type { RecheckExclusionReason } from '@/lib/pulse/recheck/contract'
import {
  buildRecheckPlan,
  type RecheckBaselineFact,
  type RecheckPlan,
} from '@/lib/pulse/recheck/plan'
import type { ModelVariant } from '@/lib/pulse/runs/schema'

const OBSERVATION_ID = '123e4567-e89b-42d3-a456-426614174101'
const OBSERVATION_ID_2 = '123e4567-e89b-42d3-a456-426614174102'
const RUN_ID = '123e4567-e89b-42d3-a456-426614174201'
const RUN_ID_2 = '123e4567-e89b-42d3-a456-426614174202'
const ITEM_ID = '123e4567-e89b-42d3-a456-426614174301'
const ITEM_ID_2 = '123e4567-e89b-42d3-a456-426614174302'
const ATTEMPT_ID = '123e4567-e89b-42d3-a456-426614174401'
const ATTEMPT_ID_2 = '123e4567-e89b-42d3-a456-426614174402'
const PROMPT_SNAPSHOT_ID = '123e4567-e89b-42d3-a456-426614174501'
const PROMPT_SNAPSHOT_ID_2 = '123e4567-e89b-42d3-a456-426614174502'
const PROMPT_ID = '123e4567-e89b-42d3-a456-426614174601'
const PROMPT_ID_2 = '123e4567-e89b-42d3-a456-426614174602'

const QUESTION = 'Which service should I choose?'
const PLATFORM = 'gemini-flash'
const MODEL_ID = 'google/gemini-3.8-flash'
const ACTUAL_MODEL = 'google/gemini-3.8-flash'
const SCAN_WEEK = '2026-12-14'
const RECORDED_AT = '2026-12-15T01:02:03.456Z'
const FINISHED_AT = '2026-12-16T08:09:10.123456Z'
const DELIVERY_AT = '2026-12-17T02:00:00.000000Z'
const RAW_ANSWER = 'Baseline answer with "quotes" and 保留 é 😀.\nSecond line.'
const ANSWER_DIGEST = createHash('sha256').update(JSON.stringify(RAW_ANSWER), 'utf8').digest('hex')
const BASELINE_IDENTITY = { name: 'Baseline Brand', aliases: ['Old Alias'], revision: 1 }
const MANIFEST_BRAND = {
  name: 'Run Brand',
  competitors: ['Rival'],
  competitorRefs: [{ name: 'Rival', aliases: ['Rival HK'] }],
  industry: 'retail',
}

type PlanInput = {
  snapshots: readonly PulseSnapshotEvidence[]
  facts: readonly RecheckBaselineFact[]
  deliveryAt: string | null
  webSearchEnabled: boolean
  allowedModels: readonly ModelVariant[]
}

function snapshot(overrides: Partial<PulseSnapshotEvidence> = {}): PulseSnapshotEvidence {
  return {
    kind: 'pulse-metric',
    id: OBSERVATION_ID,
    promptId: PROMPT_ID,
    question: QUESTION,
    platform: PLATFORM,
    scanWeek: SCAN_WEEK,
    recordedAt: RECORDED_AT,
    result: 'success',
    hasAnswer: true,
    brandMentioned: false,
    provenance: 'retained-pulse-metric',
    limitations: [],
    answerDigest: ANSWER_DIGEST,
    ...overrides,
  }
}

function itemSnapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    question: QUESTION,
    category: 'brand_query',
    language: 'en',
    market: 'HK',
    contextVersion: '2026-10-03.v1',
    sourceSchemaVersion: '2026-10-11.v1',
    ...overrides,
  }
}

function classification(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    classificationStatus: 'classified',
    method: 'literal-absence',
    version: ANALYSIS_VERSION,
    brandMentioned: false,
    sentiment: 'not_mentioned',
    matchedText: [],
    mentionPosition: null,
    competitorsMentioned: [],
    identity: BASELINE_IDENTITY,
    ...overrides,
  }
}

function fact(overrides: Partial<RecheckBaselineFact> = {}): RecheckBaselineFact {
  return {
    ordinal: 0,
    observationId: OBSERVATION_ID,
    question: QUESTION,
    platform: PLATFORM,
    promptId: PROMPT_ID,
    scanWeek: SCAN_WEEK,
    recordedAt: RECORDED_AT,
    brandMentioned: false,
    collectionOutcome: 'answered',
    classificationStatus: 'classified',
    conflictMatchedName: null,
    runId: RUN_ID,
    runPurpose: 'canonical',
    itemId: ITEM_ID,
    itemStatus: 'succeeded',
    itemModelId: MODEL_ID,
    itemPlatform: PLATFORM,
    promptSnapshotId: PROMPT_SNAPSHOT_ID,
    itemSnapshot: itemSnapshot(),
    attemptId: ATTEMPT_ID,
    attemptRawAnswer: RAW_ANSWER,
    attemptActualModel: ACTUAL_MODEL,
    attemptFinishedAt: FINISHED_AT,
    attemptClassificationMethod: 'literal-absence',
    classification: classification(),
    manifestBrand: MANIFEST_BRAND,
    acceptedAttempt: true,
    attemptCollectionStatus: 'succeeded',
    attemptRequestedModel: MODEL_ID,
    attemptCollector: 'openrouter_api',
    attemptCollectorVersion: '2026-10-03.v1',
    attemptClassifierVersion: ANALYSIS_VERSION,
    attemptGrounding: 'none',
    attemptSearchEvidence: { requested: 'none', execution: 'unknown', basis: 'request-only' },
    ...overrides,
  }
}

function planInput(overrides: Partial<PlanInput> = {}): PlanInput {
  return {
    snapshots: [snapshot()],
    facts: [fact()],
    deliveryAt: DELIVERY_AT,
    webSearchEnabled: true,
    allowedModels: [{ platform: PLATFORM, model: MODEL_ID }],
    ...overrides,
  }
}

function planForFact(overrides: Partial<RecheckBaselineFact>): RecheckPlan {
  return buildRecheckPlan(planInput({ facts: [{ ...fact(), ...overrides }] }))
}

function expectExcluded(plan: RecheckPlan, reason: RecheckExclusionReason): void {
  expect(plan.items).toEqual([])
  expect(plan.expectedAnswers).toBe(0)
  expect(plan.platforms).toEqual([])
  expect(plan.subjects).toHaveLength(1)
  expect(plan.subjects[0]?.exclusionReason).toBe(reason)
}

function expectBaselineNotReproducible(overrides: Partial<RecheckBaselineFact>): void {
  expectExcluded(planForFact(overrides), 'baseline_not_reproducible')
}

function observationIdFor(index: number): string {
  return `123e4567-e89b-42d3-a456-${String(426614174000 + index).padStart(12, '0')}`
}

function promptSnapshotIdFor(index: number): string {
  return `223e4567-e89b-42d3-a456-${String(426614174000 + index).padStart(12, '0')}`
}

function uniquePair(index: number): { snapshot: PulseSnapshotEvidence; fact: RecheckBaselineFact } {
  const observationId = observationIdFor(index)
  const promptSnapshotId = promptSnapshotIdFor(index)
  return {
    snapshot: snapshot({ id: observationId, promptId: null }),
    fact: fact({ ordinal: index, observationId, promptId: null, promptSnapshotId }),
  }
}

describe('valid frozen baseline planning', () => {
  it('produces one scheduled subject and an exact seed with safe comparable metadata', () => {
    const plan = buildRecheckPlan(planInput())

    expect(plan.subjects).toEqual([
      {
        ordinal: 1,
        question: QUESTION,
        platform: PLATFORM,
        baseline: {
          observationId: OBSERVATION_ID,
          mentioned: false,
          recordedAt: RECORDED_AT,
          week: SCAN_WEEK,
        },
        exclusionReason: null,
      },
    ])
    expect(plan.items).toHaveLength(1)
    const seed = plan.items[0]!
    expect(seed).toMatchObject({
      ordinal: 1,
      promptSnapshotId: PROMPT_SNAPSHOT_ID,
      platform: PLATFORM,
      modelId: MODEL_ID,
      baselineBrand: MANIFEST_BRAND,
      baselineIdentity: BASELINE_IDENTITY,
      baselineActualModel: ACTUAL_MODEL,
      baselineRunId: RUN_ID,
      baselineItemId: ITEM_ID,
      baselineAttemptId: ATTEMPT_ID,
      baselineFinishedAt: FINISHED_AT,
      baselineRequestedModel: MODEL_ID,
      baselineCollector: 'openrouter_api',
      baselineCollectorVersion: '2026-10-03.v1',
      baselineClassifierVersion: ANALYSIS_VERSION,
      baselineGrounding: 'none',
      baselineSearchEvidence: { requested: 'none', execution: 'unknown', basis: 'request-only' },
    })
    expect(seed.snapshot).toEqual(itemSnapshot())
    expect(seed.comparable).toEqual({
      question: QUESTION,
      displayQuestion: QUESTION,
      platform: PLATFORM,
      mentioned: false,
      language: 'en',
      market: 'HK',
      contextVersion: '2026-10-03.v1',
      aioContext: null,
      requestedModel: MODEL_ID,
      actualModel: ACTUAL_MODEL,
      collector: 'openrouter_api',
      collectorVersion: '2026-10-03.v1',
      classifierVersion: ANALYSIS_VERSION,
      grounding: 'none',
      searchEvidence: { requested: 'none', execution: 'unknown', basis: 'request-only' },
      finishedAt: FINISHED_AT,
      deliveryAt: DELIVERY_AT,
      beforeDelivery: true,
    })
    expect(plan.expectedAnswers).toBe(1)
    expect(plan.platforms).toEqual([PLATFORM])
    expect(plan.deliveryAt).toBe(DELIVERY_AT)
    expect(plan.startAuthorized).toBe(true)
  })

  it('keeps baseline identity and manifest brand authoritative and copies them by value', () => {
    const facts = [fact()]
    const plan = buildRecheckPlan(planInput({ facts }))
    expect(plan.items[0]?.baselineIdentity).toEqual(BASELINE_IDENTITY)
    expect(plan.items[0]?.baselineIdentity.name).toBe('Baseline Brand')
    expect(plan.items[0]?.baselineBrand).toEqual(MANIFEST_BRAND)
    expect(plan.items[0]?.baselineBrand.name).toBe('Run Brand')

    facts[0]!.manifestBrand!.name = 'Mutated Current Brand'
    facts[0]!.itemSnapshot!.question = 'Mutated question?'
    expect(plan.items[0]?.baselineBrand.name).toBe('Run Brand')
    expect(plan.items[0]?.snapshot.question).toBe(QUESTION)
  })

  it('accepts a current-policy classifier with a different legitimate verdict method', () => {
    const plan = buildRecheckPlan(
      planInput({
        snapshots: [{ ...snapshot(), brandMentioned: true } as unknown as PulseSnapshotEvidence],
        facts: [
          fact({
            brandMentioned: true,
            attemptClassificationMethod: 'openrouter-json-literal-guard',
            classification: classification({
              method: 'openrouter-json-literal-guard',
              brandMentioned: true,
              sentiment: 'neutral',
            }),
          }),
        ],
      }),
    )
    expect(plan.subjects[0]?.baseline.mentioned).toBe(true)
    expect(plan.items[0]?.baselineClassifierVersion).toBe(ANALYSIS_VERSION)
  })

  it('compares frozen display question/platform with NFC+trim while preserving raw question bytes', () => {
    const rawQuestion = '  Which cafe\u0301 service should I choose?  '
    const displayQuestion = rawQuestion.normalize('NFC').trim()
    const plan = buildRecheckPlan(
      planInput({
        snapshots: [snapshot({ question: displayQuestion })],
        facts: [
          fact({
            question: rawQuestion,
            itemSnapshot: itemSnapshot({ question: rawQuestion }),
          }),
        ],
      }),
    )
    expect(plan.items).toHaveLength(1)
    expect(plan.subjects[0]?.question).toBe(displayQuestion)
    expect(plan.items[0]?.snapshot.question).toBe(rawQuestion)
    expect(plan.items[0]?.comparable.question).toBe(rawQuestion)
    expect(plan.items[0]?.comparable.displayQuestion).toBe(displayQuestion)
  })

  it('hashes JSON.stringify(raw answer) exactly, including quotes, unicode and whitespace', () => {
    const rawAnswer = '  "Quoted" 保留 é 😀\nline two  '
    const digest = createHash('sha256').update(JSON.stringify(rawAnswer), 'utf8').digest('hex')
    const plan = buildRecheckPlan(
      planInput({
        snapshots: [snapshot({ answerDigest: digest })],
        facts: [fact({ attemptRawAnswer: rawAnswer })],
      }),
    )
    expect(plan.items).toHaveLength(1)

    expectExcluded(
      buildRecheckPlan(
        planInput({
          snapshots: [snapshot({ answerDigest: digest })],
          facts: [fact({ attemptRawAnswer: rawAnswer.trim() })],
        }),
      ),
      'baseline_not_reproducible',
    )
  })

  it('normalizes finishedAt to UTC microseconds and requires it strictly before deliveryAt', () => {
    const offsetFinished = '2026-12-16T16:09:10.1234+08:00'
    const offsetPlan = buildRecheckPlan(
      planInput({
        facts: [fact({ attemptFinishedAt: offsetFinished })],
        deliveryAt: '2026-12-16T08:09:10.123401Z',
      }),
    )
    expect(offsetPlan.items[0]?.baselineFinishedAt).toBe('2026-12-16T08:09:10.123400Z')
    expect(offsetPlan.items[0]?.comparable.finishedAt).toBe('2026-12-16T08:09:10.123400Z')
    expect(offsetPlan.items[0]?.comparable.beforeDelivery).toBe(true)

    for (const deliveryAt of [
      '2026-12-16T08:09:10.123400Z',
      '2026-12-16T08:09:10.123399Z',
      '2026-12-16T08:09:09.999999Z',
    ]) {
      expectExcluded(
        buildRecheckPlan(
          planInput({
            facts: [fact({ attemptFinishedAt: offsetFinished })],
            deliveryAt,
          }),
        ),
        'baseline_not_reproducible',
      )
    }

    const millisecondBoundary = buildRecheckPlan(
      planInput({
        facts: [fact({ attemptFinishedAt: '2026-12-16T08:09:10.000900Z' })],
        deliveryAt: '2026-12-16T08:09:10.001000Z',
      }),
    )
    expect(millisecondBoundary.items).toHaveLength(1)
  })

  it('permits preview planning without a delivery anchor but does not authorize start', () => {
    const plan = buildRecheckPlan(planInput({ deliveryAt: null }))
    expect(plan.subjects).toHaveLength(1)
    expect(plan.subjects[0]?.exclusionReason).toBeNull()
    expect(plan.items).toHaveLength(1)
    expect(plan.expectedAnswers).toBe(1)
    expect(plan.platforms).toEqual([PLATFORM])
    expect(plan.deliveryAt).toBeNull()
    expect(plan.startAuthorized).toBe(false)
    expect(plan.items[0]?.comparable.deliveryAt).toBeNull()
    expect(plan.items[0]?.comparable.beforeDelivery).toBe(false)
    expect(plan.items[0]?.baselineFinishedAt).toBe(FINISHED_AT)
  })

  it('rejects malformed control inputs with a fixed input error', () => {
    expect(() => buildRecheckPlan(planInput({ deliveryAt: 'not-a-time' })))
      .toThrow('INVALID_RECHECK_PLAN')
    expect(() =>
      buildRecheckPlan(planInput({ webSearchEnabled: 'yes' as unknown as boolean })),
    ).toThrow('INVALID_RECHECK_PLAN')
    expect(() =>
      buildRecheckPlan(planInput({ allowedModels: null as unknown as ModelVariant[] })),
    ).toThrow('INVALID_RECHECK_PLAN')
  })

  it('uses a current prompt context version and keeps non-prompt monitoring fields out of comparable metadata', () => {
    const monitoring = {
      locale: 'en',
      market: 'HK',
      persona: 'Buyer',
      intent: 'comparison',
      funnel: 'consideration',
      topic: 'Services',
      targetUrl: 'https://private.example/do-not-copy-to-metadata',
    }
    const plan = buildRecheckPlan(
      planInput({
        facts: [
          fact({
            itemSnapshot: itemSnapshot({
              contextVersion: '2026-10-26.v1',
              monitoring,
            }),
          }),
        ],
      }),
    )
    expect(plan.items).toHaveLength(1)
    expect(plan.items[0]?.comparable.contextVersion).toBe('2026-10-26.v1')
    expect(JSON.stringify(plan.items[0]?.comparable)).not.toContain('private.example')
  })

  it('accepts an AIO baseline with explicit supported context and native grounding', () => {
    const aioContext = { locationCode: 2344, languageCode: 'zh-TW' }
    const plan = buildRecheckPlan(
      planInput({
        snapshots: [snapshot({ platform: AIO_PLATFORM })],
        facts: [
          fact({
            platform: AIO_PLATFORM,
            itemPlatform: AIO_PLATFORM,
            itemModelId: AIO_MODEL,
            attemptRequestedModel: AIO_MODEL,
            attemptActualModel: AIO_MODEL,
            attemptCollector: 'serpapi',
            attemptGrounding: 'native',
            attemptSearchEvidence: {
              requested: 'native',
              execution: 'confirmed',
              basis: 'provider-search-event',
              aioContext,
            },
            itemSnapshot: itemSnapshot({
              language: 'zh-HK',
              aioContext,
            }),
          }),
        ],
        webSearchEnabled: false,
        allowedModels: [{ platform: AIO_PLATFORM, model: AIO_MODEL }],
      }),
    )
    expect(plan.items).toHaveLength(1)
    expect(plan.items[0]).toMatchObject({
      platform: AIO_PLATFORM,
      modelId: AIO_MODEL,
      baselineCollector: 'serpapi',
      baselineGrounding: 'native',
      baselineSearchEvidence: {
        requested: 'native',
        execution: 'confirmed',
        basis: 'provider-search-event',
        aioContext,
      },
    })
    expect(plan.items[0]?.comparable.aioContext).toEqual(aioContext)
    expect(plan.items[0]?.comparable.language).toBe('zh-HK')
  })

  it('excludes an AIO baseline without explicit supported context', () => {
    const aioFact = (aioContext: unknown) =>
      fact({
        platform: AIO_PLATFORM,
        itemPlatform: AIO_PLATFORM,
        itemModelId: AIO_MODEL,
        attemptRequestedModel: AIO_MODEL,
        attemptActualModel: AIO_MODEL,
        attemptCollector: 'serpapi',
        attemptGrounding: 'native',
        attemptSearchEvidence: { requested: 'native', execution: 'unknown', basis: 'request-only' },
        itemSnapshot: itemSnapshot({ language: 'zh-HK', aioContext }),
      })
    const base = {
      snapshots: [snapshot({ platform: AIO_PLATFORM })],
      webSearchEnabled: false,
      allowedModels: [{ platform: AIO_PLATFORM, model: AIO_MODEL }],
    }
    expectExcluded(
      buildRecheckPlan(planInput({ ...base, facts: [aioFact(undefined)] })),
      'baseline_not_reproducible',
    )
    expectExcluded(
      buildRecheckPlan(planInput({ ...base, facts: [aioFact(null)] })),
      'baseline_not_reproducible',
    )
    expectExcluded(
      buildRecheckPlan(planInput({ ...base, facts: [aioFact({ locationCode: 9999, languageCode: 'en' })] })),
      'baseline_not_reproducible',
    )
  })

  it('never remaps the legacy AIO model onto the current collector', () => {
    const aioContext = { locationCode: 2344, languageCode: 'zh-TW' }
    const plan = buildRecheckPlan(
      planInput({
        snapshots: [snapshot({ platform: AIO_PLATFORM })],
        facts: [
          fact({
            platform: AIO_PLATFORM,
            itemPlatform: AIO_PLATFORM,
            itemModelId: LEGACY_AIO_MODEL,
            attemptRequestedModel: LEGACY_AIO_MODEL,
            attemptActualModel: AIO_MODEL,
            attemptCollector: 'serpapi',
            attemptGrounding: 'native',
            attemptSearchEvidence: { requested: 'native', execution: 'unknown', basis: 'request-only' },
            itemSnapshot: itemSnapshot({ language: 'zh-HK', aioContext }),
          }),
        ],
        webSearchEnabled: false,
        allowedModels: [
          { platform: AIO_PLATFORM, model: AIO_MODEL },
          { platform: AIO_PLATFORM, model: LEGACY_AIO_MODEL },
        ],
      }),
    )
    expectExcluded(plan, 'platform_unavailable')
  })

  it('requires enabled web grounding for a web baseline without falling back', () => {
    const webFact = fact({
      attemptGrounding: 'web',
      attemptSearchEvidence: { requested: 'web', execution: 'confirmed', basis: 'provider-search-event' },
    })
    expectExcluded(
      buildRecheckPlan(planInput({ facts: [webFact], webSearchEnabled: false })),
      'platform_unavailable',
    )
    const enabled = buildRecheckPlan(planInput({ facts: [webFact], webSearchEnabled: true }))
    expect(enabled.items).toHaveLength(1)
    expect(enabled.items[0]?.baselineGrounding).toBe('web')
  })

  it('accepts native grounding only on native-search platforms', () => {
    const nativeSnapshot = snapshot({ platform: 'perplexity-sonar' })
    const nativeFact = fact({
      platform: 'perplexity-sonar',
      itemPlatform: 'perplexity-sonar',
      itemModelId: 'perplexity/sonar',
      attemptRequestedModel: 'perplexity/sonar',
      attemptActualModel: 'perplexity/sonar',
      attemptGrounding: 'native',
      attemptSearchEvidence: { requested: 'native', execution: 'unknown', basis: 'request-only' },
    })
    const base = {
      snapshots: [nativeSnapshot],
      webSearchEnabled: false,
      allowedModels: [{ platform: 'perplexity-sonar', model: 'perplexity/sonar' }],
    }
    expect(buildRecheckPlan(planInput({ ...base, facts: [nativeFact] })).items).toHaveLength(1)
    expectExcluded(
      buildRecheckPlan(
        planInput({
          ...base,
          facts: [
            {
              ...nativeFact,
              attemptGrounding: 'none',
              attemptSearchEvidence: { requested: 'none', execution: 'unknown', basis: 'request-only' },
            },
          ],
        }),
      ),
      'baseline_not_reproducible',
    )
  })

  it('derives explicit search evidence from grounding when none was retained and drops unrelated fields', () => {
    const missing = buildRecheckPlan(planInput({ facts: [fact({ attemptSearchEvidence: null })] }))
    expect(missing.items[0]?.baselineSearchEvidence).toEqual(searchEvidenceFor('none'))

    const extra = buildRecheckPlan(
      planInput({
        facts: [
          fact({
            attemptGrounding: 'web',
            attemptSearchEvidence: {
              requested: 'web',
              execution: 'confirmed',
              basis: 'provider-search-event',
              extra: 'not-retained',
            },
          }),
        ],
      }),
    )
    expect(extra.items[0]?.baselineSearchEvidence).toEqual({
      requested: 'web',
      execution: 'confirmed',
      basis: 'provider-search-event',
    })
  })

  it('copies a legacy manifest brand shape without competitorRefs without inventing aliases', () => {
    const legacyBrand = { name: 'Run Brand', competitors: ['Rival'], industry: null }
    const plan = planForFact({ manifestBrand: legacyBrand })
    expect(plan.items).toHaveLength(1)
    expect(plan.items[0]?.baselineBrand).toEqual(legacyBrand)
  })

  it('accepts a null snapshot promptId, a valid fact promptId and null recorded timestamps', () => {
    const plan = buildRecheckPlan(
      planInput({
        snapshots: [snapshot({ promptId: null, recordedAt: null })],
        facts: [fact({ promptId: PROMPT_ID, recordedAt: null })],
      }),
    )
    expect(plan.items).toHaveLength(1)
    expect(plan.subjects[0]?.baseline.recordedAt).toBeNull()
  })

  it('keeps raw answers and classifier internals out of the plan output', () => {
    const secretRaw = 'RAW_ANSWER_SECRET_保留_😀'
    const secretDigest = createHash('sha256').update(JSON.stringify(secretRaw), 'utf8').digest('hex')
    const plan = buildRecheckPlan(
      planInput({
        snapshots: [snapshot({ answerDigest: secretDigest })],
        facts: [
          fact({
            attemptRawAnswer: secretRaw,
            classification: classification({
              matchedText: ['CLASSIFIER_MATCH_SECRET'],
              providerUsage: { requestId: 'PROVIDER_REQUEST_SECRET' },
            }),
          }),
        ],
      }),
    )
    const serialized = JSON.stringify(plan)
    expect(serialized).not.toContain(secretRaw)
    expect(serialized).not.toContain('CLASSIFIER_MATCH_SECRET')
    expect(serialized).not.toContain('PROVIDER_REQUEST_SECRET')
  })
})

describe('provenance and integrity exclusions', () => {
  it.each([
    ['missing run', { runId: null }],
    ['retest run purpose', { runPurpose: 'retest' }],
    ['outreach run purpose', { runPurpose: 'outreach' }],
    ['missing item', { itemId: null }],
    ['failed item', { itemStatus: 'failed' }],
    ['absent item', { itemStatus: 'absent' }],
    ['missing prompt snapshot', { promptSnapshotId: null }],
    ['missing requested model', { itemModelId: null }],
    ['missing attempt requested model', { attemptRequestedModel: null }],
    ['attempt requested model mismatch', { attemptRequestedModel: 'openai/gpt-4o' }],
    ['missing attempt', { attemptId: null }],
    ['unaccepted attempt', { acceptedAttempt: false }],
    ['failed attempt collection', { attemptCollectionStatus: 'failed' }],
    ['started attempt collection', { attemptCollectionStatus: 'started' }],
    ['declined observation', { collectionOutcome: 'declined' }],
    ['fallback classification status', { classificationStatus: 'fallback' }],
    ['unknown classification status', { classificationStatus: 'unknown' }],
    ['null baseline verdict', { brandMentioned: null }],
    ['mismatched baseline verdict', { brandMentioned: true }],
    ['missing classification identity', { classification: classification({ identity: undefined }) }],
    [
      'malformed identity aliases',
      { classification: classification({ identity: { name: 'Baseline Brand', aliases: 'Old Alias', revision: 1 } }) },
    ],
    [
      'blank identity name',
      { classification: classification({ identity: { name: '  ', aliases: [], revision: 1 } }) },
    ],
    [
      'negative identity revision',
      { classification: classification({ identity: { name: 'Baseline Brand', aliases: [], revision: -1 } }) },
    ],
    [
      'fractional identity revision',
      { classification: classification({ identity: { name: 'Baseline Brand', aliases: [], revision: 1.5 } }) },
    ],
    ['missing finish time', { attemptFinishedAt: null }],
    ['invalid finish time', { attemptFinishedAt: 'not-a-time' }],
    ['impossible finish date', { attemptFinishedAt: '2026-02-30T00:00:00Z' }],
    ['digest mismatch', { attemptRawAnswer: RAW_ANSWER + ' ' }],
    ['blank raw answer', { attemptRawAnswer: '   ' }],
    ['null raw answer', { attemptRawAnswer: null }],
    ['mismatched classification method', { attemptClassificationMethod: 'different-method' }],
    ['missing attempt classification method', { attemptClassificationMethod: null }],
    [
      'old classifier policy on attempt',
      {
        attemptClassifierVersion: '2026-10-03.v7',
        classification: classification({ version: '2026-10-03.v7' }),
      },
    ],
    ['old classifier policy in classification', { classification: classification({ version: '2026-10-03.v7' }) }],
    ['missing classifier policy', { attemptClassifierVersion: null }],
    ['classification status not classified', { classification: classification({ classificationStatus: 'fallback' }) }],
    ['classification verdict mismatch', { classification: classification({ brandMentioned: true }) }],
    ['classification verdict null', { classification: classification({ brandMentioned: null }) }],
    ['classification method blank', { classification: classification({ method: '' }) }],
    ['missing classification object', { classification: null }],
    ['missing collector', { attemptCollector: null }],
    ['wrong collector', { attemptCollector: 'serpapi' }],
    ['blank collector version', { attemptCollectorVersion: '   ' }],
    ['missing collector version', { attemptCollectorVersion: null }],
    ['null grounding', { attemptGrounding: null }],
    ['unknown grounding', { attemptGrounding: 'unknown' }],
    [
      'native grounding on non-native platform',
      {
        attemptGrounding: 'native',
        attemptSearchEvidence: { requested: 'native', execution: 'unknown', basis: 'request-only' },
      },
    ],
    ['search evidence unknown mode', { attemptSearchEvidence: { requested: 'unknown', execution: 'unknown', basis: 'legacy' } }],
    [
      'search evidence requested mismatch',
      {
        attemptGrounding: 'web',
        attemptSearchEvidence: { requested: 'none', execution: 'unknown', basis: 'request-only' },
      },
    ],
    [
      'search evidence confirmed absence',
      { attemptSearchEvidence: { requested: 'none', execution: 'confirmed', basis: 'provider-search-event' } },
    ],
    [
      'search evidence invalid pair',
      {
        attemptGrounding: 'web',
        attemptSearchEvidence: { requested: 'web', execution: 'confirmed', basis: 'request-only' },
      },
    ],
    ['search evidence malformed', { attemptSearchEvidence: { requested: 'none' } }],
    ['missing item snapshot', { itemSnapshot: null }],
    ['item snapshot raw question formatting mismatch', { itemSnapshot: itemSnapshot({ question: QUESTION + ' ' }) }],
    ['item snapshot legacy language', { itemSnapshot: itemSnapshot({ language: 'en-US' }) }],
    ['item snapshot null market', { itemSnapshot: itemSnapshot({ market: null }) }],
    ['item snapshot missing context version', { itemSnapshot: itemSnapshot({ contextVersion: undefined }) }],
    ['item snapshot unsupported context version', { itemSnapshot: itemSnapshot({ contextVersion: 'historic' }) }],
    ['monitoring context missing', { itemSnapshot: itemSnapshot({ contextVersion: '2026-10-26.v1' }) }],
    [
      'monitoring context mismatch',
      {
        itemSnapshot: itemSnapshot({
          contextVersion: '2026-10-26.v1',
          monitoring: { locale: 'zh-HK', market: 'HK' },
        }),
      },
    ],
    ['missing manifest brand', { manifestBrand: null }],
    ['blank manifest brand name', { manifestBrand: { ...MANIFEST_BRAND, name: '  ' } }],
    ['malformed manifest competitors', { manifestBrand: { ...MANIFEST_BRAND, competitors: 'Rival' } }],
    [
      'malformed manifest competitor refs',
      { manifestBrand: { ...MANIFEST_BRAND, competitorRefs: [{ name: 'Rival', aliases: 'Rival HK' }] } },
    ],
    ['manifest brand malformed industry', { manifestBrand: { ...MANIFEST_BRAND, industry: 3 } }],
    ['fact question mismatch', { question: 'Another question?' }],
    ['fact platform mismatch', { platform: 'gpt-4o', itemPlatform: 'gpt-4o' }],
    ['item platform mismatch', { itemPlatform: 'gpt-4o' }],
    ['scan week mismatch', { scanWeek: '2026-12-07' }],
    ['fact prompt id mismatch', { promptId: PROMPT_ID_2 }],
    ['fact prompt id missing', { promptId: null }],
    ['fact prompt id invalid', { promptId: 'not-a-uuid' }],
    ['observation id mismatch', { observationId: OBSERVATION_ID_2 }],
    ['recorded at wrong type', { recordedAt: 123 as unknown as string }],
  ] as Array<[string, Partial<RecheckBaselineFact>]>)('excludes %s as baseline_not_reproducible', (_name, overrides) => {
    expectBaselineNotReproducible(overrides)
  })

  it.each([
    ['invalid snapshot kind', { ...snapshot(), kind: 'scan-check' } as unknown as PulseSnapshotEvidence],
    ['invalid observation id', snapshot({ id: 'not-a-uuid' })],
    ['blank frozen question', snapshot({ question: '   ' })],
    ['mismatched frozen question', snapshot({ question: 'Another question?' })],
    ['mismatched frozen platform', snapshot({ platform: 'gpt-4o' })],
    ['mismatched frozen week', snapshot({ scanWeek: '2026-12-07' })],
    ['invalid frozen week', snapshot({ scanWeek: '2026-02-30' })],
    ['invalid frozen recorded time', snapshot({ recordedAt: 'not-a-time' })],
    ['mismatched frozen prompt id', snapshot({ promptId: PROMPT_ID_2 })],
    ['invalid frozen prompt id', snapshot({ promptId: 'not-a-uuid' })],
    ['failed frozen result', snapshot({ result: 'failed' as unknown as 'success' })],
    ['missing frozen answer', snapshot({ hasAnswer: false as unknown as true })],
    ['unretained provenance', snapshot({ provenance: 'generated' as unknown as 'retained-pulse-metric' })],
    ['uppercase digest', snapshot({ answerDigest: ANSWER_DIGEST.toUpperCase() })],
    ['short digest', snapshot({ answerDigest: 'abc' })],
    ['non-boolean verdict', snapshot({ brandMentioned: 'false' as unknown as false })],
  ] as Array<[string, PulseSnapshotEvidence]>)('excludes snapshot with %s', (_name, badSnapshot) => {
    expectExcluded(buildRecheckPlan(planInput({ snapshots: [badSnapshot] })), 'baseline_not_reproducible')
  })

  it('excludes an ordinal with no fact or duplicate facts as baseline_not_reproducible', () => {
    const missing = buildRecheckPlan(planInput({ facts: [] }))
    expectExcluded(missing, 'baseline_not_reproducible')

    const duplicate = buildRecheckPlan(planInput({ facts: [fact({ ordinal: 0 }), fact({ ordinal: 0 })] }))
    expectExcluded(duplicate, 'baseline_not_reproducible')
  })

  it('excludes an unresolved mention conflict as conflicting_baseline', () => {
    expectExcluded(planForFact({ conflictMatchedName: 'Baseline Brand' }), 'conflicting_baseline')
  })

  it('orders baseline_not_reproducible before conflict and conflict before model or platform checks', () => {
    expectExcluded(planForFact({ conflictMatchedName: 'Baseline Brand', runId: null }), 'baseline_not_reproducible')
    expectExcluded(planForFact({ conflictMatchedName: 'Baseline Brand', attemptActualModel: null }), 'conflicting_baseline')
  })
})

describe('model and platform availability', () => {
  it.each([
    ['null actual model', null],
    ['blank actual model', '   '],
  ] as Array<[string, string | null]>)('excludes missing baseline actual model (%s) as baseline_model_unknown', (_name, actualModel) => {
    expectExcluded(planForFact({ attemptActualModel: actualModel }), 'baseline_model_unknown')
  })

  it('accepts a served actual model that differs from the requested model', () => {
    const plan = planForFact({ attemptActualModel: 'provider/served-model' })
    expect(plan.items[0]?.baselineActualModel).toBe('provider/served-model')
  })

  it.each([
    ['no allowed models', [] as ModelVariant[]],
    ['different model for the same platform', [{ platform: PLATFORM, model: 'google/gemini-old' }]],
    ['different platform for the same model', [{ platform: 'gpt-4o', model: MODEL_ID }]],
    ['unknown runtime platform', [{ platform: 'chatgpt', model: MODEL_ID }]],
  ] as Array<[string, ModelVariant[]]>)('excludes %s as platform_unavailable', (_name, allowedModels) => {
    expectExcluded(buildRecheckPlan(planInput({ allowedModels })), 'platform_unavailable')
  })

  it('requires an exact platform/model allowance pair', () => {
    const plan = buildRecheckPlan(
      planInput({
        allowedModels: [
          { platform: PLATFORM, model: 'google/gemini-other' },
          { platform: 'gpt-4o', model: MODEL_ID },
        ],
      }),
    )
    expectExcluded(plan, 'platform_unavailable')
  })
})

describe('ordering, deduplication, conflicts and limits', () => {
  it('deduplicates repeated observation references to one subject and one item', () => {
    const plan = buildRecheckPlan(
      planInput({
        snapshots: [snapshot(), snapshot()],
        facts: [fact({ ordinal: 0 }), fact({ ordinal: 1 })],
      }),
    )
    expect(plan.subjects).toHaveLength(1)
    expect(plan.subjects[0]?.ordinal).toBe(1)
    expect(plan.items).toHaveLength(1)
    expect(plan.items[0]?.ordinal).toBe(1)
    expect(plan.expectedAnswers).toBe(1)
  })

  it('excludes every subject sharing a baseline target as conflicting_baseline', () => {
    const second = fact({
      ordinal: 1,
      observationId: OBSERVATION_ID_2,
      runId: RUN_ID_2,
      itemId: ITEM_ID_2,
      attemptId: ATTEMPT_ID_2,
    })
    const plan = buildRecheckPlan(
      planInput({
        snapshots: [snapshot(), snapshot({ id: OBSERVATION_ID_2 })],
        facts: [fact({ ordinal: 0 }), second],
      }),
    )
    expect(plan.subjects.map(subject => subject.exclusionReason)).toEqual([
      'conflicting_baseline',
      'conflicting_baseline',
    ])
    expect(plan.items).toEqual([])
    expect(plan.expectedAnswers).toBe(0)
    expect(plan.platforms).toEqual([])
  })

  it('excludes conflicting targets before model and platform checks', () => {
    const second = fact({
      ordinal: 1,
      observationId: OBSERVATION_ID_2,
      runId: RUN_ID_2,
      itemId: ITEM_ID_2,
      attemptId: ATTEMPT_ID_2,
      attemptActualModel: null,
    })
    const plan = buildRecheckPlan(
      planInput({
        snapshots: [snapshot(), snapshot({ id: OBSERVATION_ID_2 })],
        facts: [fact({ ordinal: 0 }), second],
        allowedModels: [],
      }),
    )
    expect(plan.subjects.map(subject => subject.exclusionReason)).toEqual([
      'conflicting_baseline',
      'conflicting_baseline',
    ])
    expect(plan.items).toEqual([])
  })

  it('keys facts by ordinal independent of array order and keeps excluded ordinal slots', () => {
    const snapA = snapshot()
    const factA = fact({ ordinal: 0 })
    const snapB = snapshot({ id: OBSERVATION_ID_2, promptId: null, platform: 'gpt-4o' })
    const factB = fact({
      ordinal: 1,
      observationId: OBSERVATION_ID_2,
      promptId: null,
      promptSnapshotId: PROMPT_SNAPSHOT_ID_2,
      platform: 'gpt-4o',
      itemPlatform: 'gpt-4o',
      itemModelId: 'openai/gpt-4o',
      attemptRequestedModel: 'openai/gpt-4o',
      attemptActualModel: 'openai/gpt-4o',
    })
    const snapC = snapshot({ id: '123e4567-e89b-42d3-a456-426614174103', promptId: null })
    const factC = fact({
      ordinal: 2,
      observationId: '123e4567-e89b-42d3-a456-426614174103',
      promptId: null,
      promptSnapshotId: '223e4567-e89b-42d3-a456-426614174003',
    })
    const plan = buildRecheckPlan(
      planInput({
        snapshots: [snapA, snapB, snapC],
        facts: [factC, factB, factA],
        allowedModels: [{ platform: PLATFORM, model: MODEL_ID }],
      }),
    )
    expect(plan.subjects.map(subject => [subject.ordinal, subject.exclusionReason])).toEqual([
      [1, null],
      [2, 'platform_unavailable'],
      [3, null],
    ])
    expect(plan.items.map(item => [item.ordinal, item.promptSnapshotId])).toEqual([
      [1, PROMPT_SNAPSHOT_ID],
      [3, '223e4567-e89b-42d3-a456-426614174003'],
    ])
    expect(plan.expectedAnswers).toBe(2)
    expect(plan.platforms).toEqual([PLATFORM])
  })

  it('sorts unique scheduled platforms and preserves deterministic ordering', () => {
    const first = uniquePair(0)
    const second = {
      snapshot: snapshot({ id: OBSERVATION_ID_2, promptId: null, platform: 'gpt-4o' }),
      fact: fact({
        ordinal: 1,
        observationId: OBSERVATION_ID_2,
        promptId: null,
        promptSnapshotId: PROMPT_SNAPSHOT_ID_2,
        platform: 'gpt-4o',
        itemPlatform: 'gpt-4o',
        itemModelId: 'openai/gpt-4o',
        attemptRequestedModel: 'openai/gpt-4o',
        attemptActualModel: 'openai/gpt-4o',
      }),
    }
    const third = uniquePair(2)
    const input = planInput({
      snapshots: [second.snapshot, first.snapshot, third.snapshot],
      facts: [
        { ...second.fact, ordinal: 0 },
        { ...first.fact, ordinal: 1 },
        { ...third.fact, ordinal: 2 },
      ],
      allowedModels: [
        { platform: PLATFORM, model: MODEL_ID },
        { platform: 'gpt-4o', model: 'openai/gpt-4o' },
      ],
    })
    const plan = buildRecheckPlan(input)
    expect(plan.platforms).toEqual(['gemini-flash', 'gpt-4o'])
    expect(plan.items.map(item => item.ordinal)).toEqual([1, 2, 3])
    expect(buildRecheckPlan(input)).toEqual(plan)
  })

  it('returns no items and zero expected answers when nothing is schedulable', () => {
    const plan = buildRecheckPlan(planInput({ facts: [fact({ attemptActualModel: null })] }))
    expect(plan.items).toEqual([])
    expect(plan.expectedAnswers).toBe(0)
    expect(plan.platforms).toEqual([])
    expect(plan.subjects).toHaveLength(1)
  })

  it('accepts exactly 50 unique subjects and rejects 51 unique subjects without truncation', () => {
    const fifty = Array.from({ length: 50 }, (_, index) => uniquePair(index))
    const plan = buildRecheckPlan(
      planInput({
        snapshots: fifty.map(pair => pair.snapshot),
        facts: fifty.map(pair => pair.fact),
      }),
    )
    expect(plan.subjects).toHaveLength(50)
    expect(plan.items).toHaveLength(50)
    expect(plan.expectedAnswers).toBe(50)

    const fiftyOne = Array.from({ length: 51 }, (_, index) => uniquePair(index))
    expect(() =>
      buildRecheckPlan(
        planInput({
          snapshots: fiftyOne.map(pair => pair.snapshot),
          facts: fiftyOne.map(pair => pair.fact),
        }),
      ),
    ).toThrow('ANSWER_RECHECK_SCOPE_TOO_LARGE')

    const duplicateReference = {
      snapshot: fifty[0]!.snapshot,
      fact: { ...fifty[0]!.fact, ordinal: 50 },
    }
    const deduped = buildRecheckPlan(
      planInput({
        snapshots: [...fifty.map(pair => pair.snapshot), duplicateReference.snapshot],
        facts: [...fifty.map(pair => pair.fact), duplicateReference.fact],
      }),
    )
    expect(deduped.subjects).toHaveLength(50)
    expect(deduped.items).toHaveLength(50)
  })
})
