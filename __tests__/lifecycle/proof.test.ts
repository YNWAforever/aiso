import { describe, expect, it } from 'vitest'
import { LIFECYCLE_TOUCHPOINTS, type LifecycleTouchpoint } from '@/lib/lifecycle/contract'
import {
  deriveLifecycleProofWindow,
  emptyLifecycleProofCounts,
  evaluateLifecycleProof,
  formatLifecycleProof,
  lifecycleProofThresholds,
  LIFECYCLE_PROOF_MAX_DISMISSED_PERCENT,
  LIFECYCLE_PROOF_MAX_CURRENTLY_DISABLED_PERCENT,
  LIFECYCLE_PROOF_MIN_ACTIONED_PERCENT,
  LIFECYCLE_PROOF_MIN_DELIVERED,
  LIFECYCLE_PROOF_RULE_VERSION,
  normalizeLifecycleProofAccounts,
  parseLifecycleProofTimestamp,
  type LifecycleProofCounts,
  type LifecycleProofLoadedFacts,
} from '@/lib/lifecycle/proof'

const NOW = Date.parse('2026-12-24T12:00:00.000Z')
const WINDOW = { since: '2026-12-01', until: '2026-12-22' }
const ACCOUNT_A = '10000000-0000-4000-8000-000000000121'
const ACCOUNT_B = '10000000-0000-4000-8000-000000000122'

function makeCounts(overrides: Partial<LifecycleProofCounts> & { pending?: number } = {}): LifecycleProofCounts {
  const { pending = 0, ...rest } = overrides
  const delivered = rest.delivered ?? 0
  const actioned = rest.actioned ?? 0
  const dismissed = rest.dismissed ?? 0
  const cancelled = rest.cancelled ?? 0
  const expired = rest.expired ?? 0
  const active = Math.max(0, delivered - actioned - dismissed) + pending
  return {
    ...emptyLifecycleProofCounts(),
    delivered,
    actioned,
    dismissed,
    cancelled,
    expired,
    reserved: rest.reserved ?? active + actioned + dismissed + cancelled + expired,
    active: rest.active ?? active,
    staleReserved: rest.staleReserved ?? 0,
    cadenceViolations: rest.cadenceViolations ?? 0,
    reachedRecipients: rest.reachedRecipients ?? delivered,
    currentlyDisabledRecipients: rest.currentlyDisabledRecipients ?? 0,
    medianSecondsToDelivery: rest.medianSecondsToDelivery ?? null,
    medianSecondsToSettle: rest.medianSecondsToSettle ?? null,
  }
}

function makeFacts(
  overrides: Partial<Record<LifecycleTouchpoint, Partial<LifecycleProofCounts> & { pending?: number }>> = {},
): LifecycleProofLoadedFacts {
  const facts = {} as LifecycleProofLoadedFacts
  for (const touchpoint of LIFECYCLE_TOUCHPOINTS) facts[touchpoint] = makeCounts(overrides[touchpoint])
  return facts
}

const WIDE = {
  delivered: 20, actioned: 4, dismissed: 6, reachedRecipients: 20, currentlyDisabledRecipients: 4,
} satisfies Partial<LifecycleProofCounts>

function wideFacts() {
  return makeFacts(Object.fromEntries(LIFECYCLE_TOUCHPOINTS.map(tp => [tp, WIDE])) as Parameters<typeof makeFacts>[0])
}

describe('lifecycle proof thresholds and parser', () => {
  it('pins the fixed rule thresholds and parser behavior', () => {
    expect(lifecycleProofThresholds()).toEqual({
      minDelivered: 20, maxDismissedPercent: 30, maxCurrentlyDisabledPercent: 20, minActionedPercent: 20,
    })
    expect([LIFECYCLE_PROOF_MIN_DELIVERED, LIFECYCLE_PROOF_MAX_DISMISSED_PERCENT,
      LIFECYCLE_PROOF_MAX_CURRENTLY_DISABLED_PERCENT, LIFECYCLE_PROOF_MIN_ACTIONED_PERCENT]).toEqual([20, 30, 20, 20])
    expect(parseLifecycleProofTimestamp('2026-12-01')).toBe(Date.UTC(2026, 11, 1))
    expect(parseLifecycleProofTimestamp('2026-12-01T08:00:00+08:00')).toBe(Date.UTC(2026, 11, 1))
    expect(parseLifecycleProofTimestamp('2026-12-01T00:00:00.125Z')).toBe(Date.UTC(2026, 11, 1, 0, 0, 0, 125))
    for (const invalid of ['', '2026-02-30', '2026-13-01', '2026-12-01T24:00:00Z', '2026-12-01 00:00:00', '2026-12-01T00:00:00', 123, null]) {
      expect(parseLifecycleProofTimestamp(invalid)).toBeNull()
    }
  })

  it('normalizes account scope and validates UUIDs only when requested', () => {
    expect(normalizeLifecycleProofAccounts([])).toBeNull()
    expect(normalizeLifecycleProofAccounts(null)).toBeNull()
    expect(normalizeLifecycleProofAccounts([ACCOUNT_B, ACCOUNT_A, ACCOUNT_B.toUpperCase()])).toEqual([ACCOUNT_A, ACCOUNT_B])
    expect(normalizeLifecycleProofAccounts(['not-a-uuid'])).toBe('invalid')
  })

  it('derives open, closed and invalid windows with a 180-day ceiling', () => {
    expect(deriveLifecycleProofWindow({ since: '2026-12-01', until: '2026-12-22', now: NOW })).toMatchObject({
      state: 'closed', since: '2026-12-01T00:00:00.000Z', until: '2026-12-22T00:00:00.000Z',
    })
    expect(deriveLifecycleProofWindow({ since: '2026-12-01', until: '2026-12-25', now: NOW }).state).toBe('open')
    expect(deriveLifecycleProofWindow({ since: '2026-12-22', until: '2026-12-22', now: NOW }).state).toBe('invalid')
    expect(deriveLifecycleProofWindow({ since: '2026-12-22', until: '2026-12-01', now: NOW }).state).toBe('invalid')
    expect(deriveLifecycleProofWindow({ since: '2026-02-30', until: '2026-12-01', now: NOW }).state).toBe('invalid')
    const since = '2026-01-01T00:00:00.000Z'
    const exact = new Date(Date.parse(since) + 180 * 86_400_000).toISOString()
    expect(deriveLifecycleProofWindow({ since, until: exact, now: NOW }).state).toBe('closed')
    const over = new Date(Date.parse(exact) + 1).toISOString()
    expect(deriveLifecycleProofWindow({ since, until: over, now: NOW }).state).toBe('invalid')
  })
})

describe('lifecycle proof fail-closed evaluation', () => {
  it('holds with zero facts when evidence is missing and keeps the snapshot read-only', () => {
    const snapshot = evaluateLifecycleProof({ now: NOW, window: WINDOW, facts: null })
    expect(snapshot).toMatchObject({
      schemaVersion: 1, phase: 12, stage: '12.0', ruleVersion: LIFECYCLE_PROOF_RULE_VERSION,
      generatedAt: '2026-12-24T12:00:00.000Z', readOnly: true, outcome: 'hold',
      window: { state: 'closed', since: '2026-12-01T00:00:00.000Z', until: '2026-12-22T00:00:00.000Z' },
      scope: { accounts: null },
      evidence: { available: false, reason: 'facts_unavailable' },
      reasons: ['facts_unavailable'],
      nextActions: ['keep_lifecycle_inapp_disabled', 'restore_database_access'],
    })
    expect(snapshot.touchpoints.map(entry => entry.touchpoint)).toEqual([...LIFECYCLE_TOUCHPOINTS])
    for (const entry of snapshot.touchpoints) {
      expect(entry).toMatchObject({ decision: 'hold', reasons: ['facts_unavailable'], counts: emptyLifecycleProofCounts() })
    }
  })

  it('reports database_url_missing and query_failed as holds', () => {
    for (const reason of ['database_url_missing', 'query_failed'] as const) {
      const snapshot = evaluateLifecycleProof({ now: NOW, window: WINDOW, facts: null, factsUnavailableReason: reason })
      expect(snapshot.evidence).toEqual({ available: false, reason })
      expect(snapshot.outcome).toBe('hold')
      expect(snapshot.reasons).toEqual(['facts_unavailable'])
    }
  })

  it('holds an open window even when all facts would otherwise widen', () => {
    const facts = wideFacts()
    const snapshot = evaluateLifecycleProof({
      now: Date.parse('2026-12-21T23:59:59.000Z'), window: { since: '2026-12-01', until: '2026-12-22' }, facts,
    })
    expect(snapshot.window.state).toBe('open')
    expect(snapshot.outcome).toBe('hold')
    expect(snapshot.evidence).toEqual({ available: true, reason: null })
    expect(snapshot.reasons).toEqual(['window_open'])
    expect(snapshot.nextActions).toEqual(['await_window_close', 'keep_lifecycle_inapp_disabled'])
    for (const entry of snapshot.touchpoints) {
      expect(entry.decision).toBe('hold')
      expect(entry.reasons).toEqual(['window_open'])
      expect(entry.counts).toEqual(facts[entry.touchpoint])
    }
  })

  it('holds an invalid window with zero counts', () => {
    const snapshot = evaluateLifecycleProof({
      now: NOW, window: { since: '2026-12-22', until: '2026-12-01' }, facts: wideFacts(),
    })
    expect(snapshot.window).toEqual({ state: 'invalid', since: null, until: null })
    expect(snapshot.outcome).toBe('hold')
    expect(snapshot.reasons).toEqual(['window_invalid'])
    expect(snapshot.nextActions).toEqual(['fix_receipt_window', 'keep_lifecycle_inapp_disabled'])
    expect(snapshot.touchpoints.every(entry => entry.decision === 'hold')).toBe(true)
    expect(snapshot.touchpoints.every(entry => entry.counts.reserved === 0)).toBe(true)
  })

  it('fails closed on malformed facts and broken count invariants', () => {
    const missing = { weekly_next_move: emptyLifecycleProofCounts() } as unknown as LifecycleProofLoadedFacts
    const missingSnapshot = evaluateLifecycleProof({ now: NOW, window: WINDOW, facts: missing })
    expect(missingSnapshot.evidence).toEqual({ available: false, reason: 'invalid_facts' })
    expect(missingSnapshot.outcome).toBe('hold')
    expect(missingSnapshot.reasons).toEqual(['facts_unavailable'])

    const broken = wideFacts()
    broken.weekly_next_move = { ...broken.weekly_next_move, reserved: 999 }
    expect(evaluateLifecycleProof({ now: NOW, window: WINDOW, facts: broken }).evidence)
      .toEqual({ available: false, reason: 'invalid_facts' })

    const fractional = wideFacts()
    fractional.monthly_close = { ...fractional.monthly_close, actioned: 4.5 }
    expect(evaluateLifecycleProof({ now: NOW, window: WINDOW, facts: fractional }).reasons).toEqual(['facts_unavailable'])

    const nanMedian = wideFacts()
    nanMedian.approval_nudge = { ...nanMedian.approval_nudge, medianSecondsToDelivery: Number.NaN }
    expect(evaluateLifecycleProof({ now: NOW, window: WINDOW, facts: nanMedian }).evidence.available).toBe(false)

    const tooManyReached = wideFacts()
    tooManyReached.delivery_nudge = { ...tooManyReached.delivery_nudge, reachedRecipients: 21 }
    expect(evaluateLifecycleProof({ now: NOW, window: WINDOW, facts: tooManyReached }).evidence.reason).toBe('invalid_facts')
  })
})

describe('lifecycle proof thresholds and precedence', () => {
  it('widens exactly at the inclusive boundaries', () => {
    const facts = wideFacts()
    const snapshot = evaluateLifecycleProof({ now: NOW, window: WINDOW, facts })
    expect(snapshot.outcome).toBe('widen')
    expect(snapshot.reasons).toEqual(['thresholds_met'])
    expect(snapshot.nextActions).toEqual(['keep_lifecycle_inapp_disabled', 'review_manual_widening'])
    for (const entry of snapshot.touchpoints) {
      expect(entry.decision).toBe('widen')
      expect(entry.reasons).toEqual(['thresholds_met'])
    }
    // 30% dismissed, 20% disabled, 20% actioned: each exact boundary passes.
    expect(facts.weekly_next_move).toMatchObject({
      delivered: 20, dismissed: 6, actioned: 4, reachedRecipients: 20, currentlyDisabledRecipients: 4,
    })
  })

  it('holds below the delivered sample floor even with every reminder dismissed', () => {
    const facts = makeFacts({ weekly_next_move: { delivered: 19, dismissed: 19, reachedRecipients: 19, currentlyDisabledRecipients: 19 } })
    const snapshot = evaluateLifecycleProof({ now: NOW, window: WINDOW, facts })
    expect(snapshot.touchpoints[0]).toMatchObject({ decision: 'hold', reasons: ['insufficient_evidence'] })
    expect(snapshot.reasons).not.toContain('dismissal_above_threshold')
    expect(snapshot.reasons).not.toContain('currently_disabled_above_threshold')

    const withCadence = makeFacts({ weekly_next_move: { delivered: 19, dismissed: 19, reachedRecipients: 19, cadenceViolations: 1 } })
    expect(evaluateLifecycleProof({ now: NOW, window: WINDOW, facts: withCadence }).touchpoints[0].reasons)
      .toEqual(['cadence_violation', 'insufficient_evidence'])
  })

  it('retires above the dismissal ceiling and never at the boundary', () => {
    const held = evaluateLifecycleProof({
      now: NOW, window: WINDOW, facts: makeFacts({ weekly_next_move: { ...WIDE, dismissed: 6 } }),
    })
    expect(held.touchpoints[0].decision).toBe('widen')
    const retired = evaluateLifecycleProof({
      now: NOW, window: WINDOW, facts: makeFacts({ weekly_next_move: { ...WIDE, dismissed: 7 } }),
    })
    expect(retired.touchpoints[0]).toMatchObject({ decision: 'retire', reasons: ['dismissal_above_threshold'] })
    expect(retired.outcome).toBe('retire')
  })

  it('retires above the currently-disabled ceiling and never at the boundary', () => {
    const held = evaluateLifecycleProof({
      now: NOW, window: WINDOW, facts: makeFacts({ weekly_next_move: { ...WIDE, currentlyDisabledRecipients: 4 } }),
    })
    expect(held.touchpoints[0].decision).toBe('widen')
    const retired = evaluateLifecycleProof({
      now: NOW, window: WINDOW, facts: makeFacts({ weekly_next_move: { ...WIDE, currentlyDisabledRecipients: 5 } }),
    })
    expect(retired.touchpoints[0]).toMatchObject({ decision: 'retire', reasons: ['currently_disabled_above_threshold'] })
  })

  it('holds when actioned is below the floor and lists every applicable signal', () => {
    const below = evaluateLifecycleProof({
      now: NOW, window: WINDOW, facts: makeFacts({ weekly_next_move: { ...WIDE, actioned: 3, dismissed: 0 } }),
    })
    expect(below.touchpoints[0]).toMatchObject({ decision: 'hold', reasons: ['actioned_below_threshold'] })
    expect(below.outcome).toBe('hold')
    expect(below.nextActions).toEqual(['collect_more_evidence', 'keep_lifecycle_inapp_disabled'])

    const combined = evaluateLifecycleProof({
      now: NOW, window: WINDOW,
      facts: makeFacts({ weekly_next_move: { ...WIDE, dismissed: 7, actioned: 3, cadenceViolations: 1 } }),
    })
    expect(combined.touchpoints[0].decision).toBe('retire')
    expect(combined.touchpoints[0].reasons).toEqual(['actioned_below_threshold', 'cadence_violation', 'dismissal_above_threshold'])
  })

  it('never widens with a cadence violation, even at healthy rates', () => {
    const snapshot = evaluateLifecycleProof({
      now: NOW, window: WINDOW, facts: makeFacts({ weekly_next_move: { ...WIDE, cadenceViolations: 1 } }),
    })
    expect(snapshot.touchpoints[0]).toMatchObject({ decision: 'hold', reasons: ['cadence_violation'] })
    expect(snapshot.outcome).toBe('hold')
    expect(snapshot.nextActions).toContain('investigate_integrity')
  })

  it('aggregates widen only when every touchpoint widens and retire over hold', () => {
    const allWide = evaluateLifecycleProof({ now: NOW, window: WINDOW, facts: wideFacts() })
    expect(allWide.outcome).toBe('widen')

    const oneHold = wideFacts()
    oneHold.monthly_close = makeCounts({ ...WIDE, actioned: 3 })
    const oneHoldSnapshot = evaluateLifecycleProof({ now: NOW, window: WINDOW, facts: oneHold })
    expect(oneHoldSnapshot.outcome).toBe('hold')
    expect(oneHoldSnapshot.reasons).toEqual(['actioned_below_threshold', 'thresholds_met'])

    const oneRetire = wideFacts()
    oneRetire.monthly_close = makeCounts({ ...WIDE, dismissed: 7 })
    expect(evaluateLifecycleProof({ now: NOW, window: WINDOW, facts: oneRetire }).outcome).toBe('retire')
    expect(evaluateLifecycleProof({ now: NOW, window: WINDOW, facts: oneRetire }).nextActions)
      .toEqual(['keep_lifecycle_inapp_disabled', 'review_touchpoint_retirement'])
  })

  it('preserves medians and normalizes account scope in the output', () => {
    const facts = wideFacts()
    facts.weekly_next_move = makeCounts({ ...WIDE, medianSecondsToDelivery: 12.5, medianSecondsToSettle: 400 })
    const snapshot = evaluateLifecycleProof({
      now: NOW, window: WINDOW, facts, accounts: [ACCOUNT_B, ACCOUNT_A, ACCOUNT_B.toUpperCase()],
    })
    expect(snapshot.scope.accounts).toEqual([ACCOUNT_A, ACCOUNT_B])
    expect(snapshot.touchpoints[0].counts.medianSecondsToDelivery).toBe(12.5)
    expect(snapshot.touchpoints[0].counts.medianSecondsToSettle).toBe(400)
    expect(snapshot.evidence).toEqual({ available: true, reason: null })
  })

  it('formats a stable human summary without row data', () => {
    const facts = wideFacts()
    facts.weekly_next_move = makeCounts({ ...WIDE, medianSecondsToDelivery: 12, medianSecondsToSettle: 34 })
    const widen = formatLifecycleProof(evaluateLifecycleProof({ now: NOW, window: WINDOW, facts }))
    expect(widen).toContain('Phase 12.0 lifecycle receipt · rule 2026-12-24.v1 · 2026-12-24T12:00:00.000Z · read-only')
    expect(widen).toContain('Outcome: WIDEN')
    expect(widen).toContain('Window: closed · 2026-12-01T00:00:00.000Z → 2026-12-22T00:00:00.000Z')
    expect(widen).toContain('Scope: all accounts')
    expect(widen).toContain('Evidence: available')
    expect(widen).toContain('Thresholds: min delivered 20 · max dismissed 30% · max currently disabled 20% · min actioned 20%')
    expect(widen).toContain('- weekly_next_move: WIDEN (thresholds_met) · reserved 20 · delivered 20 · actioned 4 · dismissed 6')
    expect(widen).toContain('medianDelivery 12s · medianSettle 34s')
    expect(widen).toContain('Next actions: keep_lifecycle_inapp_disabled, review_manual_widening')

    const missing = formatLifecycleProof(evaluateLifecycleProof({
      now: NOW, window: WINDOW, facts: null, factsUnavailableReason: 'database_url_missing',
    }))
    expect(missing).toContain('Outcome: HOLD')
    expect(missing).toContain('Evidence: unavailable (database_url_missing)')
    expect(missing).toContain('medianDelivery - · medianSettle -')
    expect(missing).not.toContain('DATABASE_URL')
    expect(missing).not.toContain('postgresql://')
  })
})
