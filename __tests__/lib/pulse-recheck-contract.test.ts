import { describe, expect, it } from 'vitest'
import {
  ANSWER_RECHECK_ANSWERS_PER_BRAND_PER_WEEK,
  ANSWER_RECHECK_SUBJECT_LIMIT,
  answerRecheckBudget,
  decodeAnswerRecheckView,
  recheckConfirmationSignature,
  recheckSubjectState,
  summarizeRecheckSubjects,
  type AnswerRecheckView,
  type RecheckFollowUpInput,
  type RecheckReason,
  type RecheckState,
  type RecheckSubjectInput,
  type RecheckSubjectView,
} from '@/lib/pulse/recheck/contract'

const VERSION_ID = '123e4567-e89b-42d3-a456-426614174001'
const OTHER_VERSION_ID = '123e4567-e89b-42d3-a456-426614174099'
const CONTENT_HASH = 'a'.repeat(64)
const PLAN_FINGERPRINT = 'b'.repeat(64)
const LIVE_CHECK_ID = '123e4567-e89b-42d3-a456-426614174002'
const OTHER_LIVE_CHECK_ID = '123e4567-e89b-42d3-a456-426614174022'
const RECHECK_ID = '123e4567-e89b-42d3-a456-426614174003'
const RUN_ID = '123e4567-e89b-42d3-a456-426614174004'
const OBSERVATION_ID = '123e4567-e89b-42d3-a456-426614174101'
const BASELINE_RUN_ID = '123e4567-e89b-42d3-a456-426614174006'
const CHECKED_AT = '2026-12-17T03:04:05.000Z'
const INVALID = 'INVALID_ANSWER_RECHECK'

type ItemFollowUp = Extract<RecheckFollowUpInput, { kind: 'item' }>

const baseItem: ItemFollowUp = {
  kind: 'item',
  status: 'succeeded',
  evidenceReadable: true,
  classificationStatus: 'classified',
  classificationExhausted: false,
  brandMentioned: true,
  visibleNameConflict: false,
  actualModel: 'gpt-4o',
  recordedAt: CHECKED_AT,
}

const baseInput: RecheckSubjectInput = {
  scheduled: true,
  exclusionReason: null,
  baselineMentioned: false,
  baselineActualModel: 'gpt-4o',
  storedScopeMatches: true,
  identityMatches: true,
  followUp: baseItem,
  integrity: {
    baselineBeforeDelivery: true,
    followUpAfterConfirmation: true,
    contextMatches: true,
  },
}

function withItem(overrides: Partial<ItemFollowUp>): RecheckSubjectInput {
  return { ...baseInput, followUp: { ...baseItem, ...overrides } }
}

function subjectView(
  ordinal: number,
  state: RecheckState,
  reason: RecheckReason | null = null,
): RecheckSubjectView {
  return {
    ordinal,
    question: `Question ${ordinal}`,
    platform: 'gemini-flash',
    state,
    reason,
    baseline: {
      observationId: `123e4567-e89b-42d3-a456-4266141741${String(ordinal).padStart(2, '0')}`,
      runId: BASELINE_RUN_ID,
      week: '2026-12-14',
      recordedAt: '2026-12-15T01:02:03.456Z',
      mentioned: false,
    },
    followUp: null,
  }
}

function readyView(): AnswerRecheckView {
  return {
    versionId: VERSION_ID,
    contentHash: CONTENT_HASH,
    planFingerprint: PLAN_FINGERPRINT,
    block: null,
    canStart: true,
    status: 'none',
    expectedAnswers: 1,
    platforms: ['gemini-flash'],
    confirmed: { liveCheckId: LIVE_CHECK_ID, checkedAt: CHECKED_AT },
    recheck: null,
    counts: { matched: 0, changed: 0, awaiting: 1, incomplete: 0, notComparable: 0 },
    subjects: [subjectView(1, 'awaiting')],
  }
}

function persistedView(): AnswerRecheckView {
  return {
    ...readyView(),
    planFingerprint: null,
    canStart: false,
    status: 'queued',
    recheck: {
      id: RECHECK_ID,
      runId: RUN_ID,
      createdAt: CHECKED_AT,
      updatedAt: '2026-12-17T03:05:00.000Z',
    },
  }
}

function blockedView(): AnswerRecheckView {
  return {
    ...readyView(),
    planFingerprint: null,
    block: 'not_live_confirmed',
    canStart: false,
    confirmed: null,
    expectedAnswers: 0,
    platforms: [],
    counts: { matched: 0, changed: 0, awaiting: 0, incomplete: 0, notComparable: 0 },
    subjects: [],
  }
}

function resultView(
  state: 'matched' | 'changed',
  baselineMentioned: boolean,
  followUpMentioned: boolean | null,
  recordedAt: string | null = CHECKED_AT,
): AnswerRecheckView {
  const view = persistedView()
  view.subjects[0].state = state
  view.subjects[0].baseline.mentioned = baselineMentioned
  view.subjects[0].followUp = { mentioned: followUpMentioned, recordedAt }
  view.counts = state === 'matched'
    ? { matched: 1, changed: 0, awaiting: 0, incomplete: 0, notComparable: 0 }
    : { matched: 0, changed: 1, awaiting: 0, incomplete: 0, notComparable: 0 }
  return view
}

function mutate(value: unknown, path: readonly string[], next: unknown): unknown {
  const copy = structuredClone(value) as Record<string, unknown>
  let cursor = copy
  for (const key of path.slice(0, -1)) {
    const child = cursor[key]
    if (child === null || typeof child !== 'object') throw new Error('Invalid test path')
    cursor = child as Record<string, unknown>
  }
  cursor[path[path.length - 1]] = next
  return copy
}

function addKey(value: unknown, path: readonly string[], key: string): unknown {
  const copy = structuredClone(value) as Record<string, unknown>
  let cursor = copy
  for (const segment of path) {
    const child = cursor[segment]
    if (child === null || typeof child !== 'object') throw new Error('Invalid test path')
    cursor = child as Record<string, unknown>
  }
  cursor[key] = 'unexpected'
  return copy
}

function removeKey(value: unknown, path: readonly string[], key: string): unknown {
  const copy = structuredClone(value) as Record<string, unknown>
  let cursor = copy
  for (const segment of path) {
    const child = cursor[segment]
    if (child === null || typeof child !== 'object') throw new Error('Invalid test path')
    cursor = child as Record<string, unknown>
  }
  delete cursor[key]
  return copy
}

describe('answer recheck limits and budget', () => {
  it('pins the subject limit and per-brand weekly allowance', () => {
    expect(ANSWER_RECHECK_SUBJECT_LIMIT).toBe(50)
    expect(ANSWER_RECHECK_ANSWERS_PER_BRAND_PER_WEEK).toBe(100)
    expect(answerRecheckBudget(0)).toBe(100)
    expect(answerRecheckBudget(3)).toBe(300)
    expect(answerRecheckBudget(-2)).toBe(100)
    expect(answerRecheckBudget(1)).toBe(100)
    expect(answerRecheckBudget(2)).toBe(200)
  })
})

describe('recheckSubjectState', () => {
  it('preserves the required task assertions', () => {
    expect(
      recheckSubjectState({
        ...baseInput,
        scheduled: false,
        exclusionReason: 'platform_unavailable',
      }),
    ).toEqual({ state: 'not_comparable', reason: 'platform_unavailable' })
    expect(
      recheckSubjectState({
        ...baseInput,
        baselineMentioned: false,
        followUp: baseItem,
      }),
    ).toEqual({ state: 'changed', reason: null })
    expect(
      recheckSubjectState({
        ...baseInput,
        followUp: { ...baseItem, actualModel: 'gpt-4o-mini' },
      }),
    ).toEqual({ state: 'not_comparable', reason: 'actual_model_changed' })
    expect(
      recheckSubjectState({
        ...baseInput,
        followUp: { kind: 'missing' },
      }),
    ).toEqual({ state: 'incomplete', reason: 'evidence_missing' })
  })

  it.each([
    ['unscheduled baseline exclusion', { ...baseInput, scheduled: false, exclusionReason: 'baseline_not_reproducible' }, { state: 'not_comparable', reason: 'baseline_not_reproducible' }],
    ['unreadable succeeded item', withItem({ evidenceReadable: false }), { state: 'incomplete', reason: 'evidence_missing' }],
    ['unreadable queued item stays pending', withItem({ status: 'queued', evidenceReadable: false }), { state: 'awaiting', reason: null }],
    ['unreadable failed item keeps collection failure', withItem({ status: 'failed', evidenceReadable: false }), { state: 'incomplete', reason: 'collection_failed' }],
    ['scope mismatch before pending', { ...withItem({ status: 'queued' }), storedScopeMatches: false }, { state: 'not_comparable', reason: 'question_scope_changed' }],
    ['identity mismatch', { ...baseInput, identityMatches: false }, { state: 'not_comparable', reason: 'identity_changed' }],
    ['queued item', withItem({ status: 'queued' }), { state: 'awaiting', reason: null }],
    ['running item', withItem({ status: 'running' }), { state: 'awaiting', reason: null }],
    ['retry wait item', withItem({ status: 'retry_wait' }), { state: 'awaiting', reason: null }],
    ['absent item', withItem({ status: 'absent' }), { state: 'incomplete', reason: 'no_overview' }],
    ['failed collection', withItem({ status: 'failed' }), { state: 'incomplete', reason: 'collection_failed' }],
    ['blocked collection', withItem({ status: 'blocked' }), { state: 'incomplete', reason: 'collection_blocked' }],
    ['unknown classification with attempts left', withItem({ classificationStatus: 'unknown' }), { state: 'awaiting', reason: 'classification_pending' }],
    ['fallback classification with attempts left', withItem({ classificationStatus: 'fallback' }), { state: 'awaiting', reason: 'classification_pending' }],
    ['failed classification with attempts left', withItem({ classificationStatus: 'failed' }), { state: 'awaiting', reason: 'classification_pending' }],
    ['exhausted unknown classification', withItem({ classificationStatus: 'unknown', classificationExhausted: true }), { state: 'incomplete', reason: 'classification_unknown' }],
    ['exhausted fallback classification', withItem({ classificationStatus: 'fallback', classificationExhausted: true }), { state: 'incomplete', reason: 'classification_unknown' }],
    ['exhausted failed classification', withItem({ classificationStatus: 'failed', classificationExhausted: true }), { state: 'incomplete', reason: 'classification_unknown' }],
    ['legacy unknown classification', withItem({ classificationStatus: 'legacy_unknown' }), { state: 'incomplete', reason: 'classification_unknown' }],
    ['classified without definite mention', withItem({ brandMentioned: null }), { state: 'incomplete', reason: 'classification_unknown' }],
    ['literal absence with visible name conflict', withItem({ brandMentioned: false, visibleNameConflict: true }), { state: 'incomplete', reason: 'mention_needs_review' }],
    ['visible name conflict on mention', withItem({ brandMentioned: true, visibleNameConflict: true }), { state: 'incomplete', reason: 'mention_needs_review' }],
    ['baseline model unknown', { ...baseInput, baselineActualModel: null }, { state: 'not_comparable', reason: 'baseline_model_unknown' }],
    ['blank baseline model unknown', { ...baseInput, baselineActualModel: '  ' }, { state: 'not_comparable', reason: 'baseline_model_unknown' }],
    ['follow-up model unknown', withItem({ actualModel: null }), { state: 'not_comparable', reason: 'recheck_model_unknown' }],
    ['changed actual model', withItem({ actualModel: 'gpt-4o-mini' }), { state: 'not_comparable', reason: 'actual_model_changed' }],
    ['matching verdicts', { ...baseInput, baselineMentioned: true, followUp: baseItem }, { state: 'matched', reason: null }],
    ['opposite verdicts', { ...baseInput, baselineMentioned: false, followUp: baseItem }, { state: 'changed', reason: null }],
    ['changed collection context', { ...baseInput, integrity: { baselineBeforeDelivery: true, followUpAfterConfirmation: true, contextMatches: false } }, { state: 'not_comparable', reason: 'collection_context_changed' }],
    ['follow-up before confirmation', { ...baseInput, integrity: { baselineBeforeDelivery: true, followUpAfterConfirmation: false, contextMatches: true } }, { state: 'not_comparable', reason: 'collection_context_changed' }],
    ['baseline not before delivery', { ...baseInput, integrity: { baselineBeforeDelivery: false, followUpAfterConfirmation: true, contextMatches: true } }, { state: 'not_comparable', reason: 'baseline_not_reproducible' }],
  ] as Array<[string, RecheckSubjectInput, { state: RecheckState; reason: RecheckReason | null }]>)(
    'derives %s',
    (_name, input, expected) => {
      expect(recheckSubjectState(input)).toEqual(expected)
    },
  )

  it.each([
    ['matched', true, true],
    ['changed', false, true],
  ] as const)('requires recordedAt before a %s verdict', (_name, baselineMentioned, followUpMentioned) => {
    for (const recordedAt of [null, '', '   ']) {
      expect(
        recheckSubjectState({
          ...baseInput,
          baselineMentioned,
          followUp: { ...baseItem, brandMentioned: followUpMentioned, recordedAt },
        }),
      ).toEqual({ state: 'incomplete', reason: 'evidence_missing' })
    }
  })

  it('treats not_started as a preview unaffected by stored structure or integrity flags', () => {
    expect(
      recheckSubjectState({
        ...baseInput,
        storedScopeMatches: false,
        identityMatches: false,
        integrity: {
          baselineBeforeDelivery: false,
          followUpAfterConfirmation: false,
          contextMatches: false,
        },
        followUp: { kind: 'not_started' },
      }),
    ).toEqual({ state: 'awaiting', reason: null })
  })

  it('keeps a missing persisted item incomplete regardless of integrity flags', () => {
    expect(
      recheckSubjectState({
        ...baseInput,
        storedScopeMatches: false,
        identityMatches: false,
        integrity: {
          baselineBeforeDelivery: false,
          followUpAfterConfirmation: false,
          contextMatches: false,
        },
        followUp: { kind: 'missing' },
      }),
    ).toEqual({ state: 'incomplete', reason: 'evidence_missing' })
  })

  it.each(['baseline_not_reproducible', 'conflicting_baseline', 'platform_unavailable', 'baseline_model_unknown'] as const)(
    'preserves valid exclusion reason %s',
    (exclusionReason) => {
      expect(
        recheckSubjectState({ ...baseInput, scheduled: false, exclusionReason }),
      ).toEqual({ state: 'not_comparable', reason: exclusionReason })
    },
  )

  it.each([
    'collection_failed',
    'classification_pending',
    'collection_context_changed',
    'actual_model_changed',
    'evidence_missing',
    'mention_needs_review',
    null,
  ] as Array<RecheckReason | null>)('normalizes impossible exclusion reason %s', (exclusionReason) => {
    expect(
      recheckSubjectState({ ...baseInput, scheduled: false, exclusionReason }),
    ).toEqual({ state: 'not_comparable', reason: 'baseline_not_reproducible' })
  })

  it('keeps pending and collection-failure states independent of comparison integrity proof', () => {
    expect(
      recheckSubjectState({
        ...baseInput,
        integrity: {
          baselineBeforeDelivery: true,
          followUpAfterConfirmation: false,
          contextMatches: false,
        },
        followUp: { ...baseItem, status: 'queued' },
      }),
    ).toEqual({ state: 'awaiting', reason: null })
    expect(
      recheckSubjectState({
        ...baseInput,
        integrity: {
          baselineBeforeDelivery: false,
          followUpAfterConfirmation: false,
          contextMatches: false,
        },
        followUp: { ...baseItem, status: 'failed' },
      }),
    ).toEqual({ state: 'incomplete', reason: 'collection_failed' })
  })
})

describe('summarizeRecheckSubjects', () => {
  it('summarizes all five states', () => {
    const subjects = [
      subjectView(1, 'matched'),
      subjectView(2, 'changed'),
      subjectView(3, 'awaiting', 'classification_pending'),
      subjectView(4, 'incomplete', 'collection_failed'),
      subjectView(5, 'not_comparable', 'collection_context_changed'),
    ]
    expect(summarizeRecheckSubjects(subjects)).toEqual({
      matched: 1,
      changed: 1,
      awaiting: 1,
      incomplete: 1,
      notComparable: 1,
    })
  })

  it('returns zero counts for no subjects', () => {
    expect(summarizeRecheckSubjects([])).toEqual({
      matched: 0,
      changed: 0,
      awaiting: 0,
      incomplete: 0,
      notComparable: 0,
    })
  })
})

describe('recheckConfirmationSignature', () => {
  it('includes the reviewed plan fingerprint in the UI-only tuple', () => {
    expect(recheckConfirmationSignature(readyView())).toBe(
      JSON.stringify([
        VERSION_ID,
        CONTENT_HASH,
        LIVE_CHECK_ID,
        CHECKED_AT,
        'none',
        1,
        ['gemini-flash'],
        PLAN_FINGERPRINT,
      ]),
    )
  })

  it('changes with live-check, status, workload, platforms, and fingerprint', () => {
    const view = readyView()
    const signature = recheckConfirmationSignature(view)
    const changedLiveCheck: AnswerRecheckView = {
      ...view,
      confirmed: { liveCheckId: OTHER_LIVE_CHECK_ID, checkedAt: CHECKED_AT },
    }
    const changedCheckedAt: AnswerRecheckView = {
      ...view,
      confirmed: { liveCheckId: LIVE_CHECK_ID, checkedAt: '2026-12-17T03:06:07.000Z' },
    }
    const changedExpected: AnswerRecheckView = { ...view, expectedAnswers: 2 }
    const changedPlatforms: AnswerRecheckView = { ...view, platforms: ['gemini-flash', 'gpt-4o'] }
    const changedFingerprint: AnswerRecheckView = { ...view, planFingerprint: 'c'.repeat(64) }
    const queued = persistedView()
    const running: AnswerRecheckView = { ...queued, status: 'running' }

    expect(recheckConfirmationSignature(changedLiveCheck)).not.toBe(signature)
    expect(recheckConfirmationSignature(changedCheckedAt)).not.toBe(signature)
    expect(recheckConfirmationSignature(changedExpected)).not.toBe(signature)
    expect(recheckConfirmationSignature(changedPlatforms)).not.toBe(signature)
    expect(recheckConfirmationSignature(changedFingerprint)).not.toBe(signature)
    expect(recheckConfirmationSignature(running)).not.toBe(recheckConfirmationSignature(queued))
  })
})

describe('decodeAnswerRecheckView', () => {
  const expected = { versionId: VERSION_ID, contentHash: CONTENT_HASH }
  const tooManySubjects = readyView()
  tooManySubjects.expectedAnswers = 51
  tooManySubjects.counts = { matched: 0, changed: 0, awaiting: 51, incomplete: 0, notComparable: 0 }
  tooManySubjects.subjects = Array.from({ length: 51 }, (_, index) => subjectView(index + 1, 'awaiting'))

  const twoSubjects = readyView()
  twoSubjects.expectedAnswers = 2
  twoSubjects.counts = { matched: 0, changed: 0, awaiting: 2, incomplete: 0, notComparable: 0 }
  twoSubjects.subjects = [subjectView(1, 'awaiting'), subjectView(2, 'awaiting')]

  const subjectsWithFollowUp = readyView()
  subjectsWithFollowUp.subjects[0].followUp = { mentioned: true, recordedAt: CHECKED_AT }

  const previewMatched = readyView()
  previewMatched.subjects[0] = { ...subjectView(1, 'matched'), followUp: { mentioned: false, recordedAt: CHECKED_AT } }
  previewMatched.counts = { matched: 1, changed: 0, awaiting: 0, incomplete: 0, notComparable: 0 }

  const previewChanged = readyView()
  previewChanged.subjects[0] = { ...subjectView(1, 'changed'), followUp: { mentioned: true, recordedAt: CHECKED_AT } }
  previewChanged.counts = { matched: 0, changed: 1, awaiting: 0, incomplete: 0, notComparable: 0 }

  const previewIncomplete = readyView()
  previewIncomplete.subjects[0] = subjectView(1, 'incomplete', 'no_overview')
  previewIncomplete.counts = { matched: 0, changed: 0, awaiting: 0, incomplete: 1, notComparable: 0 }

  const previewPendingClassification = readyView()
  previewPendingClassification.subjects[0] = subjectView(1, 'awaiting', 'classification_pending')

  const previewImpossibleExclusion = readyView()
  previewImpossibleExclusion.subjects[0] = subjectView(1, 'not_comparable', 'collection_context_changed')
  previewImpossibleExclusion.counts = { matched: 0, changed: 0, awaiting: 0, incomplete: 0, notComparable: 1 }

  it('accepts complete ready, persisted, and blocked fixtures by reference', () => {
    for (const view of [readyView(), persistedView(), blockedView()]) {
      expect(decodeAnswerRecheckView(view, expected)).toBe(view)
    }
  })

  it('accepts matched and changed results with definite verdicts and timestamps', () => {
    for (const view of [
      resultView('matched', true, true),
      resultView('matched', false, false),
      resultView('changed', false, true),
      resultView('changed', true, false),
    ]) {
      expect(decodeAnswerRecheckView(view, expected)).toBe(view)
    }
  })

  it('accepts a ready preview with an excluded baseline subject', () => {
    const view = readyView()
    const excluded = subjectView(2, 'not_comparable', 'platform_unavailable')
    excluded.platform = 'gpt-4o'
    view.subjects = [subjectView(1, 'awaiting'), excluded]
    view.expectedAnswers = 1
    view.platforms = ['gemini-flash']
    view.counts = { matched: 0, changed: 0, awaiting: 1, incomplete: 0, notComparable: 1 }
    expect(decodeAnswerRecheckView(view, expected)).toBe(view)
  })

  it('accepts a persisted view without a current confirmation', () => {
    const view = persistedView()
    view.confirmed = null
    expect(decodeAnswerRecheckView(view, expected)).toBe(view)
  })

  it('accepts nullable optional baseline and follow-up fields', () => {
    const view = readyView()
    view.subjects[0].baseline.runId = null
    view.subjects[0].baseline.week = null
    view.subjects[0].baseline.recordedAt = null
    view.subjects[0].followUp = { mentioned: null, recordedAt: null }
    expect(decodeAnswerRecheckView(view, expected)).toBe(view)
  })

  it('rejects mismatched expected version or hash', () => {
    expect(() => decodeAnswerRecheckView(readyView(), { versionId: OTHER_VERSION_ID, contentHash: CONTENT_HASH }))
      .toThrow(INVALID)
    expect(() => decodeAnswerRecheckView(readyView(), { versionId: VERSION_ID, contentHash: 'c'.repeat(64) }))
      .toThrow(INVALID)
    expect(() => decodeAnswerRecheckView(readyView(), { versionId: 'bad', contentHash: CONTENT_HASH }))
      .toThrow(INVALID)
  })

  it.each([
    ['wrong version id', mutate(readyView(), ['versionId'], OTHER_VERSION_ID)],
    ['wrong content hash', mutate(readyView(), ['contentHash'], 'c'.repeat(64))],
    ['uppercase content hash', mutate(readyView(), ['contentHash'], 'A'.repeat(64))],
    ['ready missing plan fingerprint', mutate(readyView(), ['planFingerprint'], null)],
    ['ready uppercase plan fingerprint', mutate(readyView(), ['planFingerprint'], 'B'.repeat(64))],
    ['ready short plan fingerprint', mutate(readyView(), ['planFingerprint'], 'b'.repeat(63))],
    ['ready non-hex plan fingerprint', mutate(readyView(), ['planFingerprint'], 'g'.repeat(64))],
    ['blocked non-null plan fingerprint', mutate(blockedView(), ['planFingerprint'], PLAN_FINGERPRINT)],
    ['persisted non-null plan fingerprint', mutate(persistedView(), ['planFingerprint'], PLAN_FINGERPRINT)],
    ['ready without confirming check', mutate(readyView(), ['confirmed'], null)],
    ['canStart false on ready view', mutate(readyView(), ['canStart'], false)],
    ['canStart true on blocked view', mutate(blockedView(), ['canStart'], true)],
    ['canStart true on persisted view', mutate(persistedView(), ['canStart'], true)],
    ['unknown block', mutate(blockedView(), ['block'], 'other')],
    ['unknown run status', mutate(readyView(), ['status'], 'done')],
    ['none status with recheck', mutate(persistedView(), ['status'], 'none')],
    ['non-none status without recheck', mutate(readyView(), ['status'], 'queued')],
    ['negative expected answers', mutate(readyView(), ['expectedAnswers'], -1)],
    ['fractional expected answers', mutate(readyView(), ['expectedAnswers'], 1.5)],
    ['unsafe expected answers', mutate(readyView(), ['expectedAnswers'], Number.MAX_SAFE_INTEGER + 1)],
    ['string expected answers', mutate(readyView(), ['expectedAnswers'], '1')],
    ['expected answers exceeding subjects', mutate(readyView(), ['expectedAnswers'], 2)],
    ['ready without expected answers', mutate(readyView(), ['expectedAnswers'], 0)],
    ['ready without platforms', mutate(readyView(), ['platforms'], [])],
    ['ready with mismatched platforms', mutate(readyView(), ['platforms'], ['gpt-4o'])],
    ['duplicate platforms', mutate(persistedView(), ['platforms'], ['gemini-flash', 'gemini-flash'])],
    ['unsorted platforms', mutate(persistedView(), ['platforms'], ['gpt-4o', 'gemini-flash'])],
    ['counts sum mismatch', mutate(readyView(), ['counts', 'awaiting'], 2)],
    ['counts state mismatch with equal sum', mutate(readyView(), ['counts'], { matched: 1, changed: 0, awaiting: 0, incomplete: 0, notComparable: 0 })],
    ['negative counts', mutate(readyView(), ['counts', 'matched'], -1)],
    ['fractional counts', mutate(readyView(), ['counts', 'matched'], 0.5)],
    ['extra top-level key', addKey(readyView(), [], 'extra')],
    ['missing top-level key', removeKey(readyView(), [], 'planFingerprint')],
    ['extra counts key', addKey(readyView(), ['counts'], 'extra')],
    ['extra confirmed key', addKey(readyView(), ['confirmed'], 'extra')],
    ['missing confirmed key', removeKey(readyView(), ['confirmed'], 'checkedAt')],
    ['extra recheck key', addKey(persistedView(), ['recheck'], 'extra')],
    ['missing recheck key', removeKey(persistedView(), ['recheck'], 'updatedAt')],
    ['extra subject key', addKey(readyView(), ['subjects', '0'], 'extra')],
    ['extra baseline key', addKey(readyView(), ['subjects', '0', 'baseline'], 'extra')],
    ['extra follow-up key', addKey(subjectsWithFollowUp, ['subjects', '0', 'followUp'], 'extra')],
    ['malformed subject state', mutate(readyView(), ['subjects', '0', 'state'], 'pending')],
    ['malformed subject reason', mutate(readyView(), ['subjects', '0', 'reason'], 'mystery')],
    ['preview matched state', previewMatched],
    ['preview changed state', previewChanged],
    ['preview incomplete state', previewIncomplete],
    ['preview classification pending state', previewPendingClassification],
    ['preview impossible exclusion reason', previewImpossibleExclusion],
    ['matched without follow-up', mutate(resultView('matched', true, true), ['subjects', '0', 'followUp'], null)],
    ['changed without follow-up', mutate(resultView('changed', false, true), ['subjects', '0', 'followUp'], null)],
    ['matched with null follow-up verdict', mutate(resultView('matched', true, true), ['subjects', '0', 'followUp', 'mentioned'], null)],
    ['changed with null follow-up verdict', mutate(resultView('changed', false, true), ['subjects', '0', 'followUp', 'mentioned'], null)],
    ['matched with null follow-up timestamp', mutate(resultView('matched', true, true), ['subjects', '0', 'followUp', 'recordedAt'], null)],
    ['changed with null follow-up timestamp', mutate(resultView('changed', false, true), ['subjects', '0', 'followUp', 'recordedAt'], null)],
    ['matched with unequal verdicts', resultView('matched', false, true)],
    ['changed with equal verdicts', resultView('changed', false, false)],
    ['matched with reason', mutate(readyView(), ['subjects', '0'], { ...subjectView(1, 'matched'), reason: 'evidence_missing' })],
    ['awaiting with incomplete reason', mutate(readyView(), ['subjects', '0', 'reason'], 'collection_failed')],
    ['incomplete without reason', mutate(readyView(), ['subjects', '0'], { ...subjectView(1, 'incomplete'), reason: null })],
    ['not comparable without reason', mutate(readyView(), ['subjects', '0'], { ...subjectView(1, 'not_comparable'), reason: null })],
    ['duplicate ordinal', mutate(twoSubjects, ['subjects', '1', 'ordinal'], 1)],
    ['noncontiguous ordinal', mutate(twoSubjects, ['subjects', '1', 'ordinal'], 3)],
    ['duplicate subject observation', mutate(twoSubjects, ['subjects', '1', 'baseline', 'observationId'], OBSERVATION_ID)],
    ['too many subjects', tooManySubjects],
    ['empty question', mutate(readyView(), ['subjects', '0', 'question'], '  ')],
    ['non-string question', mutate(readyView(), ['subjects', '0', 'question'], 3)],
    ['empty platform', mutate(readyView(), ['subjects', '0', 'platform'], '')],
    ['non-array platforms', mutate(readyView(), ['platforms'], 'gemini-flash')],
    ['non-string platform entry', mutate(readyView(), ['platforms'], ['gemini-flash', 4])],
    ['empty platform entry', mutate(readyView(), ['platforms'], [''])],
    ['non-array subjects', mutate(readyView(), ['subjects'], {})],
    ['invalid version uuid', mutate(readyView(), ['versionId'], 'bad')],
    ['invalid observation uuid', mutate(readyView(), ['subjects', '0', 'baseline', 'observationId'], 'bad')],
    ['invalid baseline run uuid', mutate(readyView(), ['subjects', '0', 'baseline', 'runId'], 'bad')],
    ['invalid live check uuid', mutate(readyView(), ['confirmed', 'liveCheckId'], 'bad')],
    ['invalid recheck uuid', mutate(persistedView(), ['recheck', 'id'], 'bad')],
    ['invalid recheck run uuid', mutate(persistedView(), ['recheck', 'runId'], 'bad')],
    ['invalid checked timestamp', mutate(readyView(), ['confirmed', 'checkedAt'], 'not-a-time')],
    ['impossible checked date', mutate(readyView(), ['confirmed', 'checkedAt'], '2026-02-30T00:00:00Z')],
    ['invalid baseline recorded timestamp', mutate(readyView(), ['subjects', '0', 'baseline', 'recordedAt'], 'not-a-time')],
    ['invalid follow-up recorded timestamp', mutate(subjectsWithFollowUp, ['subjects', '0', 'followUp', 'recordedAt'], 'not-a-time')],
    ['invalid recheck created timestamp', mutate(persistedView(), ['recheck', 'createdAt'], 'not-a-time')],
    ['invalid recheck updated timestamp', mutate(persistedView(), ['recheck', 'updatedAt'], 'not-a-time')],
    ['invalid baseline week', mutate(readyView(), ['subjects', '0', 'baseline', 'week'], '2026-02-30')],
    ['non-boolean baseline mentioned', mutate(readyView(), ['subjects', '0', 'baseline', 'mentioned'], 'false')],
    ['non-boolean follow-up mentioned', mutate(subjectsWithFollowUp, ['subjects', '0', 'followUp', 'mentioned'], 'true')],
    ['confirmed not object', mutate(readyView(), ['confirmed'], true)],
    ['recheck not object', mutate(persistedView(), ['recheck'], 'recheck')],
    ['null view', null],
    ['array view', []],
  ] as Array<[string, unknown]>)('rejects %s', (_name, value) => {
    expect(() => decodeAnswerRecheckView(value, expected)).toThrow(INVALID)
  })
})
