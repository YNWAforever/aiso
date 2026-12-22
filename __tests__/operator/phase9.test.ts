import { describe, expect, it } from 'vitest'
import {
  PILOT_DURATION_MS,
  PILOT_QUESTIONS_PER_BRAND,
  PILOT_TOTAL_BUDGET_MICROS,
  parsePilotConfig,
  parsePilotWindow,
} from '@/lib/pulse/pilot/contract'
import {
  PHASE9_EVIDENCE_GRACE_MS,
  PHASE9_REQUIREMENTS,
  PHASE9_RULE_VERSION,
  deriveEvidenceWindow,
  evaluatePhase9,
  formatPhase9Snapshot,
  type Phase9FrictionFacts,
  type Phase9HostedEvidence,
  type Phase9PilotFacts,
} from '@/lib/operator/phase9'

const BRAND_A = '20000000-0000-4000-8000-000000000011'
const BRAND_B = '20000000-0000-4000-8000-000000000012'
const START = '2027-01-04T00:00:00Z'
const START_MS = Date.parse(START)
const END_MS = START_MS + PILOT_DURATION_MS
const DUE_MS = END_MS + PHASE9_EVIDENCE_GRACE_MS
const WINDOW_ENV = { PULSE_PILOT_CLIENT_IDS: `${BRAND_A},${BRAND_B}`, PULSE_PILOT_START_AT: START }

const HOSTED_BLOCKED: Phase9HostedEvidence = {
  valid: true, ready: false, observed: 0, total: 6, fullyCovered: 0, failedRows: [],
  blockers: ['isolated_test_owner', 'distinct_approver', 'designated_mailbox', 'stripe_test_mode', 'controlled_scan_target'],
  prematureRows: [],
}
const HOSTED_READY: Phase9HostedEvidence = {
  valid: true, ready: true, observed: 6, total: 6, fullyCovered: 6, failedRows: [], blockers: [], prematureRows: [],
}
const FRICTION: Phase9FrictionFacts = { available: true, totalHits: 12, rows: 3, unavailableReason: null }
const PERFECT_FACTS: Phase9PilotFacts = {
  collectionAttempts: 70,
  classificationAttempts: 70,
  collectionKnownMicros: 1_000_000,
  collectionHeldMicros: 0,
  classificationKnownMicros: 200_000,
  classificationHeldMicros: 0,
  brands: [
    { completedCanonicalRuns: 4, summarizedCanonicalRuns: 4 },
    { completedCanonicalRuns: 4, summarizedCanonicalRuns: 4 },
  ],
  nonCohortAttempts: 0,
  nonCanonicalAttempts: 0,
  nonGeminiAttempts: 0,
  postWindowAttempts: 0,
  nonCanonicalRuns: 0,
  manifestViolations: 0,
}

const facts = (overrides: Partial<Phase9PilotFacts> = {}): Phase9PilotFacts => ({ ...PERFECT_FACTS, ...overrides })

describe('pilot evidence window parsing', () => {
  it('needs only the two brand IDs and start timestamp, not a provider key or enable flag', () => {
    const parsed = parsePilotWindow({ PULSE_PILOT_CLIENT_IDS: ` ${BRAND_A.toUpperCase()} , ${BRAND_B} `, PULSE_PILOT_START_AT: START })
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.window).toMatchObject({
        clientIds: [BRAND_A, BRAND_B],
        startAt: new Date(START_MS).toISOString(),
        startMs: START_MS,
        endMs: END_MS,
      })
    }
    expect(parsePilotWindow(WINDOW_ENV)).toMatchObject({ ok: true })
    expect(parsePilotConfig(WINDOW_ENV)).toMatchObject({ ok: false, reasons: ['api_key_missing'] })
    expect(parsePilotWindow({ PULSE_PILOT_CLIENT_IDS: `${BRAND_A},${BRAND_B}`, PULSE_PILOT_START_AT: 'not-a-date' }))
      .toEqual({ ok: false, reasons: ['start_at_format'] })
    expect(parsePilotWindow({ PULSE_PILOT_CLIENT_IDS: BRAND_A, PULSE_PILOT_START_AT: START }))
      .toEqual({ ok: false, reasons: ['client_ids_count'] })
  })

  it('maps every boundary instant to one window state', () => {
    expect(deriveEvidenceWindow(WINDOW_ENV, START_MS - 1).state).toBe('scheduled')
    expect(deriveEvidenceWindow(WINDOW_ENV, START_MS).state).toBe('open')
    expect(deriveEvidenceWindow(WINDOW_ENV, END_MS - 1).state).toBe('open')
    expect(deriveEvidenceWindow(WINDOW_ENV, END_MS).state).toBe('settling')
    expect(deriveEvidenceWindow(WINDOW_ENV, DUE_MS - 1).state).toBe('settling')
    expect(deriveEvidenceWindow(WINDOW_ENV, DUE_MS).state).toBe('closed')
    expect(deriveEvidenceWindow(WINDOW_ENV, START_MS)).toMatchObject({
      startAt: new Date(START_MS).toISOString(),
      endAt: new Date(END_MS).toISOString(),
      closeoutDueAt: new Date(DUE_MS).toISOString(),
      configReasons: [],
    })
    expect(() => deriveEvidenceWindow(WINDOW_ENV, Number.NaN)).toThrow('Invalid evidence clock')
  })

  it('reports unconfigured and invalid windows without inventing dates', () => {
    expect(deriveEvidenceWindow({}, 0)).toMatchObject({
      state: 'not_configured', startAt: null, endAt: null, closeoutDueAt: null, configReasons: ['pilot_not_configured'],
    })
    expect(deriveEvidenceWindow({ PULSE_PILOT_START_AT: START }, 0).configReasons)
      .toContain('pilot_window_invalid:client_ids_count')
    expect(deriveEvidenceWindow({ PULSE_PILOT_CLIENT_IDS: BRAND_A, PULSE_PILOT_START_AT: START }, 0).configReasons)
      .toEqual(expect.arrayContaining(['pilot_window_invalid:client_ids_count']))
  })
})

describe('Phase 9 automatic closeout policy', () => {
  it('pins the rule version and all ten widen requirements', () => {
    expect(PHASE9_RULE_VERSION).toBe('2026-12-23.v1')
    expect(PHASE9_REQUIREMENTS).toEqual([
      'hosted_register_valid', 'hosted_prerequisites_met', 'hosted_rows_observed_pass', 'hosted_coverage_complete',
      'pilot_runs_complete', 'pilot_summaries_complete', 'pilot_attempt_evidence', 'pilot_cost_evidence',
      'pilot_no_guard_violations', 'pilot_within_budget',
    ])
    expect(PILOT_QUESTIONS_PER_BRAND).toBe(8)
    expect(PILOT_TOTAL_BUDGET_MICROS).toBe(25_000_000)
  })

  it('stays paused when no evidence window is configured and needs no database facts', () => {
    const snapshot = evaluatePhase9({ env: {}, now: 0, hosted: HOSTED_BLOCKED })
    expect(snapshot).toMatchObject({
      readOnly: true,
      outcome: 'paused',
      closeoutDue: false,
      reasons: ['pilot_not_configured'],
      missingRequirements: [],
      pilot: { available: false, reason: 'not_requested' },
      friction: { available: false, totalHits: null, rows: null, unavailableReason: 'not_requested' },
      window: { state: 'not_configured', startAt: null, endAt: null, closeoutDueAt: null },
    })
    expect(snapshot.nextActions).toEqual(['configure_pilot_window', 'keep_pulse_paused', 'resolve_hosted_prerequisites'])
    expect(formatPhase9Snapshot(snapshot)).toContain('Outcome: PAUSED')
  })

  it('marks a partial or invalid window config as paused, never as configured', () => {
    const malformed = evaluatePhase9({
      env: { PULSE_PILOT_CLIENT_IDS: `${BRAND_A},${BRAND_B}`, PULSE_PILOT_START_AT: 'not-a-date' },
      now: START_MS,
      hosted: HOSTED_BLOCKED,
    })
    expect(malformed.outcome).toBe('paused')
    expect(malformed.reasons).toEqual(['pilot_window_invalid:start_at_format'])
    expect(malformed.nextActions).toContain('fix_pilot_window_config')
  })

  it('reports pending through scheduled, open and settling with no closeout due', () => {
    for (const [now, reason] of [
      [START_MS - 1, 'window_scheduled'],
      [START_MS, 'window_open'],
      [END_MS, 'window_settling'],
      [DUE_MS - 1, 'window_settling'],
    ] as const) {
      const snapshot = evaluatePhase9({
        env: WINDOW_ENV, now, hosted: HOSTED_BLOCKED, facts: PERFECT_FACTS, friction: FRICTION,
      })
      expect(snapshot).toMatchObject({ outcome: 'pending', closeoutDue: false, reasons: [reason], stopReasons: [] })
      expect(snapshot.nextActions).toContain('await_evidence_window')
    }
  })

  it('holds at closeout when facts are unavailable or hosted evidence is missing', () => {
    const noFacts = evaluatePhase9({
      env: WINDOW_ENV, now: DUE_MS, hosted: HOSTED_READY, facts: null, factsUnavailableReason: 'database_url_missing',
    })
    expect(noFacts).toMatchObject({
      outcome: 'hold',
      closeoutDue: true,
      reasons: ['evidence_unavailable'],
      pilot: { available: false, reason: 'database_url_missing' },
    })
    expect(noFacts.missingRequirements).toEqual([
      'pilot_runs_complete', 'pilot_summaries_complete', 'pilot_attempt_evidence',
      'pilot_cost_evidence', 'pilot_no_guard_violations', 'pilot_within_budget',
    ])
    expect(noFacts.nextActions).toEqual(['complete_pilot_evidence', 'keep_pulse_paused', 'restore_evidence_access'])

    const hostedMissing = evaluatePhase9({
      env: WINDOW_ENV, now: DUE_MS, hosted: HOSTED_BLOCKED, facts: PERFECT_FACTS, friction: FRICTION,
    })
    expect(hostedMissing).toMatchObject({ outcome: 'hold', closeoutDue: true, reasons: ['requirements_unmet'], stopReasons: [] })
    expect(hostedMissing.missingRequirements).toEqual([
      'hosted_prerequisites_met', 'hosted_rows_observed_pass', 'hosted_coverage_complete',
    ])
    expect(hostedMissing.nextActions).toEqual(['keep_pulse_paused', 'resolve_hosted_prerequisites'])
  })

  it('widens only when the window is closed and every hosted and pilot requirement passes', () => {
    const snapshot = evaluatePhase9({
      env: WINDOW_ENV, now: DUE_MS, hosted: HOSTED_READY, facts: PERFECT_FACTS, friction: FRICTION,
    })
    expect(snapshot).toMatchObject({
      outcome: 'widen', closeoutDue: true, reasons: [], stopReasons: [], missingRequirements: [],
      hosted: HOSTED_READY, friction: FRICTION,
    })
    expect(snapshot.pilot).toMatchObject({
      available: true, committedMicros: 1_200_000, budgetMicros: 25_000_000, guardViolations: 0,
    })
    expect(snapshot.nextActions).toEqual(['keep_pulse_paused', 'review_widen_decision'])
  })

  it('lists each missing pilot requirement without ever widening', () => {
    const cases: Array<[Partial<Phase9PilotFacts>, string[]]> = [
      [{ brands: [{ completedCanonicalRuns: 4, summarizedCanonicalRuns: 4 }, { completedCanonicalRuns: 3, summarizedCanonicalRuns: 4 }] }, ['pilot_runs_complete']],
      [{ brands: [{ completedCanonicalRuns: 4, summarizedCanonicalRuns: 4 }, { completedCanonicalRuns: 4, summarizedCanonicalRuns: 3 }] }, ['pilot_summaries_complete']],
      [{ collectionAttempts: 0 }, ['pilot_attempt_evidence']],
      [{ classificationKnownMicros: 0 }, ['pilot_cost_evidence']],
      [{ collectionKnownMicros: 0 }, ['pilot_cost_evidence']],
    ]
    for (const [override, missing] of cases) {
      const snapshot = evaluatePhase9({
        env: WINDOW_ENV, now: DUE_MS, hosted: HOSTED_READY, facts: facts(override), friction: FRICTION,
      })
      expect(snapshot.outcome, JSON.stringify(override)).toBe('hold')
      expect(snapshot.missingRequirements, JSON.stringify(override)).toEqual(missing)
      expect(snapshot.nextActions).toContain('complete_pilot_evidence')
      expect(snapshot.nextActions).toContain('keep_pulse_paused')
    }
  })

  it.each([
    ['nonCohortAttempts', 'nonCohortAttempts'],
    ['nonCanonicalAttempts', 'nonCanonicalAttempts'],
    ['nonGeminiAttempts', 'nonGeminiAttempts'],
    ['postWindowAttempts', 'postWindowAttempts'],
    ['nonCanonicalRuns', 'nonCanonicalRuns'],
    ['manifestViolations', 'manifestViolations'],
  ] as const)('stops on any %s guard violation, with precedence over pending/hold/widen', (key, field) => {
    const snapshot = evaluatePhase9({
      env: WINDOW_ENV, now: START_MS + 1000, hosted: HOSTED_READY, facts: facts({ [field]: 1 }), friction: FRICTION,
    })
    expect(snapshot).toMatchObject({
      outcome: 'stop', closeoutDue: false, reasons: ['guard_violation'], stopReasons: ['guard_violation'],
      missingRequirements: [],
    })
    expect(snapshot.pilot).toMatchObject({ available: true, guardViolations: 1 })
    expect(snapshot.nextActions).toEqual(['investigate_guard_failure', 'keep_pulse_paused'])
    expect(key).toBe(field)
  })

  it('stops on budget overrun, invalid register and failed hosted rows even at open/closed states', () => {
    const overBudget = evaluatePhase9({
      env: WINDOW_ENV, now: DUE_MS, hosted: HOSTED_READY,
      facts: facts({ collectionKnownMicros: PILOT_TOTAL_BUDGET_MICROS + 1 }),
    })
    expect(overBudget).toMatchObject({
      outcome: 'stop', closeoutDue: true, reasons: ['budget_exceeded'], stopReasons: ['budget_exceeded'],
    })

    const invalid = evaluatePhase9({
      env: WINDOW_ENV, now: END_MS, hosted: { ...HOSTED_BLOCKED, valid: false }, facts: PERFECT_FACTS,
    })
    expect(invalid).toMatchObject({ outcome: 'stop', closeoutDue: false, reasons: ['hosted_register_invalid'] })
    expect(invalid.nextActions).toEqual(['investigate_hosted_failure', 'keep_pulse_paused'])

    const premature = evaluatePhase9({
      env: WINDOW_ENV, now: END_MS, hosted: { ...HOSTED_BLOCKED, prematureRows: ['scan_creation'] }, facts: PERFECT_FACTS,
    })
    expect(premature.stopReasons).toEqual(['hosted_register_invalid'])

    const failed = evaluatePhase9({
      env: WINDOW_ENV, now: DUE_MS, hosted: { ...HOSTED_READY, ready: false, failedRows: ['payment_test_mode'] }, facts: PERFECT_FACTS,
    })
    expect(failed).toMatchObject({ outcome: 'stop', closeoutDue: true, reasons: ['hosted_row_failed'] })
    expect(failed.nextActions).toEqual(['investigate_hosted_failure', 'keep_pulse_paused'])
  })

  it('fails a pending closeout safely when database facts are unavailable', () => {
    const snapshot = evaluatePhase9({
      env: WINDOW_ENV, now: START_MS + 1000, hosted: HOSTED_BLOCKED, facts: null, factsUnavailableReason: 'database_error',
    })
    expect(snapshot).toMatchObject({
      outcome: 'pending', reasons: ['window_open'], pilot: { available: false, reason: 'database_error' },
    })
  })

  it('never emits environment secrets, connection strings or free-text data', () => {
    const providerValue = ['phase9', 'provider', 'sentinel'].join('-')
    const dbValue = ['phase9', 'db', 'sentinel'].join('-')
    const dsn = ['postgresql://sentinel-user', ':', dbValue, '@sentinel.invalid/db'].join('')
    const snapshot = evaluatePhase9({
      env: { ...WINDOW_ENV, PULSE_PILOT_OPENROUTER_API_KEY: providerValue, DATABASE_URL: dsn, PULSE_COLLECTION_PAUSED: '1' },
      now: DUE_MS, hosted: HOSTED_READY, facts: PERFECT_FACTS, friction: FRICTION,
    })
    const output = JSON.stringify(snapshot) + formatPhase9Snapshot(snapshot)
    expect(output).not.toContain(providerValue)
    expect(output).not.toContain(dbValue)
    expect(output).not.toContain('postgresql://')
    expect(snapshot.generatedAt).toBe(new Date(DUE_MS).toISOString())
  })
})
