import {
  parsePilotWindow,
  PILOT_TOTAL_BUDGET_MICROS,
  type PilotEnv,
// @ts-expect-error -- the plain-node operator CLI imports this module directly
} from '../pulse/pilot/contract.ts'

export const PHASE9_SCHEMA_VERSION = 1
export const PHASE9_RULE_VERSION = '2026-12-23.v1'
export const PHASE9_EVIDENCE_GRACE_MS = 24 * 60 * 60 * 1000
export const PHASE9_MIN_COMPLETED_RUNS_PER_BRAND = 4
export const PHASE9_REQUIRED_HOSTED_ROWS = 6

export type EvidenceWindowState = 'not_configured' | 'scheduled' | 'open' | 'settling' | 'closed'

export type PinnedEvidenceWindow = {
  state: EvidenceWindowState
  clientIds: readonly [string, string] | null
  startAt: string | null
  endAt: string | null
  closeoutDueAt: string | null
  startMs: number | null
  endMs: number | null
  closeoutDueMs: number | null
  configReasons: string[]
}

export type Phase9Outcome = 'paused' | 'pending' | 'widen' | 'hold' | 'stop'

export type Phase9HostedEvidence = {
  valid: boolean
  ready: boolean
  observed: number
  total: number
  fullyCovered: number
  failedRows: string[]
  blockers: string[]
  prematureRows: string[]
}

export type Phase9BrandFacts = {
  completedCanonicalRuns: number
  summarizedCanonicalRuns: number
}

export type Phase9PilotFacts = {
  collectionAttempts: number
  classificationAttempts: number
  collectionKnownMicros: number
  collectionHeldMicros: number
  classificationKnownMicros: number
  classificationHeldMicros: number
  brands: Phase9BrandFacts[]
  nonCohortAttempts: number
  nonCanonicalAttempts: number
  nonGeminiAttempts: number
  postWindowAttempts: number
  nonCanonicalRuns: number
  manifestViolations: number
}

export type Phase9PilotSummary =
  | ({
      available: true
      budgetMicros: number
      committedMicros: number
      guardViolations: number
    } & Phase9PilotFacts)
  | { available: false; reason: string }

export type Phase9FrictionFacts = {
  available: boolean
  totalHits: number | null
  rows: number | null
  unavailableReason: string | null
}

export const PHASE9_REQUIREMENTS = [
  'hosted_register_valid',
  'hosted_prerequisites_met',
  'hosted_rows_observed_pass',
  'hosted_coverage_complete',
  'pilot_runs_complete',
  'pilot_summaries_complete',
  'pilot_attempt_evidence',
  'pilot_cost_evidence',
  'pilot_no_guard_violations',
  'pilot_within_budget',
] as const

export type Phase9Requirement = (typeof PHASE9_REQUIREMENTS)[number]

export type Phase9Snapshot = {
  schemaVersion: number
  ruleVersion: string
  generatedAt: string
  readOnly: true
  outcome: Phase9Outcome
  closeoutDue: boolean
  window: {
    state: EvidenceWindowState
    startAt: string | null
    endAt: string | null
    closeoutDueAt: string | null
    configReasons: string[]
  }
  hosted: Phase9HostedEvidence
  pilot: Phase9PilotSummary
  friction: Phase9FrictionFacts
  reasons: string[]
  stopReasons: string[]
  missingRequirements: Phase9Requirement[]
  nextActions: string[]
}

export type Phase9EvaluationInput = {
  env?: PilotEnv
  now?: number
  hosted: Phase9HostedEvidence
  facts?: Phase9PilotFacts | null
  friction?: Phase9FrictionFacts | null
  factsUnavailableReason?: 'database_url_missing' | 'database_error' | null
}

const EMPTY_HOSTED: Phase9HostedEvidence = {
  valid: false, ready: false, observed: 0, total: 6, fullyCovered: 0,
  failedRows: [], blockers: [], prematureRows: [],
}

const EMPTY_FRICTION: Phase9FrictionFacts = {
  available: false, totalHits: null, rows: null, unavailableReason: 'not_requested',
}

function nonEmpty(value: string | undefined): boolean {
  return (value ?? '').trim().length > 0
}

/**
 * The automatic evidence window derives only from the non-secret pilot start
 * and two brand IDs. It never requires the provider key, never needs the
 * enable flag, and never mutates configuration.
 */
export function deriveEvidenceWindow(env: PilotEnv = process.env, now = Date.now()): PinnedEvidenceWindow {
  const parsed = parsePilotWindow(env)
  if (!parsed.ok) {
    const inputsPresent = nonEmpty(env.PULSE_PILOT_CLIENT_IDS) || nonEmpty(env.PULSE_PILOT_START_AT)
    return {
      state: 'not_configured',
      clientIds: null,
      startAt: null,
      endAt: null,
      closeoutDueAt: null,
      startMs: null,
      endMs: null,
      closeoutDueMs: null,
      configReasons: inputsPresent
        ? parsed.reasons.map(reason => `pilot_window_invalid:${reason}`)
        : ['pilot_not_configured'],
    }
  }
  if (!Number.isFinite(now)) throw new TypeError('Invalid evidence clock')
  const { clientIds, startAt, startMs, endMs } = parsed.window
  const closeoutDueMs = endMs + PHASE9_EVIDENCE_GRACE_MS
  const state: EvidenceWindowState = now < startMs
    ? 'scheduled'
    : now < endMs
      ? 'open'
      : now < closeoutDueMs
        ? 'settling'
        : 'closed'
  return {
    state,
    clientIds,
    startAt,
    endAt: new Date(endMs).toISOString(),
    closeoutDueAt: new Date(closeoutDueMs).toISOString(),
    startMs,
    endMs,
    closeoutDueMs,
    configReasons: [],
  }
}

function safeHosted(value: Phase9HostedEvidence): Phase9HostedEvidence {
  return {
    valid: value.valid === true,
    ready: value.ready === true,
    observed: Number.isSafeInteger(value.observed) && value.observed >= 0 ? value.observed : 0,
    total: Number.isSafeInteger(value.total) && value.total >= 0 ? value.total : PHASE9_REQUIRED_HOSTED_ROWS,
    fullyCovered: Number.isSafeInteger(value.fullyCovered) && value.fullyCovered >= 0 ? value.fullyCovered : 0,
    failedRows: Array.isArray(value.failedRows) ? [...new Set(value.failedRows)].sort() : [],
    blockers: Array.isArray(value.blockers) ? [...new Set(value.blockers)].sort() : [],
    prematureRows: Array.isArray(value.prematureRows) ? [...new Set(value.prematureRows)].sort() : [],
  }
}

function pilotSummary(facts: Phase9PilotFacts | null, unavailableReason: string): Phase9PilotSummary {
  if (!facts) return { available: false, reason: unavailableReason }
  const committedMicros =
    facts.collectionKnownMicros + facts.collectionHeldMicros
    + facts.classificationKnownMicros + facts.classificationHeldMicros
  const guardViolations =
    facts.nonCohortAttempts + facts.nonCanonicalAttempts + facts.nonGeminiAttempts
    + facts.postWindowAttempts + facts.nonCanonicalRuns + facts.manifestViolations
  return {
    ...facts,
    brands: facts.brands.map(brand => ({
      completedCanonicalRuns: branchSafeCount(brand.completedCanonicalRuns),
      summarizedCanonicalRuns: branchSafeCount(brand.summarizedCanonicalRuns),
    })),
    available: true,
    budgetMicros: PILOT_TOTAL_BUDGET_MICROS,
    committedMicros,
    guardViolations,
  }
}

function branchSafeCount(value: number): number {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0
}

function requirementMap(hosted: Phase9HostedEvidence, pilot: Phase9PilotSummary): Record<Phase9Requirement, boolean> {
  const facts = pilot.available ? pilot : null
  const everyBrand = (test: (brand: Phase9BrandFacts) => boolean) =>
    facts !== null && facts.brands.length === 2 && facts.brands.every(test)
  return {
    hosted_register_valid: hosted.valid,
    hosted_prerequisites_met: hosted.valid && hosted.ready && hosted.blockers.length === 0 && hosted.prematureRows.length === 0,
    hosted_rows_observed_pass: hosted.valid && hosted.total === PHASE9_REQUIRED_HOSTED_ROWS
      && hosted.observed === PHASE9_REQUIRED_HOSTED_ROWS && hosted.failedRows.length === 0,
    hosted_coverage_complete: hosted.valid && hosted.fullyCovered === PHASE9_REQUIRED_HOSTED_ROWS && hosted.failedRows.length === 0,
    pilot_runs_complete: everyBrand(brand => brand.completedCanonicalRuns >= PHASE9_MIN_COMPLETED_RUNS_PER_BRAND),
    pilot_summaries_complete: everyBrand(brand =>
      brand.summarizedCanonicalRuns >= PHASE9_MIN_COMPLETED_RUNS_PER_BRAND
      && brand.summarizedCanonicalRuns >= brand.completedCanonicalRuns),
    pilot_attempt_evidence: facts !== null && facts.collectionAttempts > 0 && facts.classificationAttempts > 0,
    pilot_cost_evidence: facts !== null && facts.collectionKnownMicros > 0 && facts.classificationKnownMicros > 0,
    pilot_no_guard_violations: facts !== null && facts.guardViolations === 0,
    pilot_within_budget: facts !== null && facts.committedMicros <= PILOT_TOTAL_BUDGET_MICROS,
  }
}

function pendingReason(state: EvidenceWindowState): string {
  if (state === 'scheduled') return 'window_scheduled'
  if (state === 'open') return 'window_open'
  return 'window_settling'
}

function nextActionsFor(snapshot: Pick<Phase9Snapshot, 'outcome' | 'window' | 'hosted' | 'pilot' | 'stopReasons' | 'missingRequirements'>): string[] {
  const actions = new Set<string>(['keep_pulse_paused'])
  const blockers = snapshot.hosted.blockers
  if (snapshot.outcome === 'paused') {
    actions.add(snapshot.window.configReasons.includes('pilot_not_configured') ? 'configure_pilot_window' : 'fix_pilot_window_config')
    if (blockers.length > 0) actions.add('resolve_hosted_prerequisites')
    if (snapshot.hosted.prematureRows.length > 0 || !snapshot.hosted.valid) actions.add('investigate_hosted_failure')
  } else if (snapshot.outcome === 'pending') {
    actions.add('await_evidence_window')
  } else if (snapshot.outcome === 'stop') {
    if (snapshot.stopReasons.some(reason => reason.startsWith('hosted_'))) actions.add('investigate_hosted_failure')
    else actions.add('investigate_guard_failure')
  } else if (snapshot.outcome === 'hold') {
    if (!snapshot.pilot.available) actions.add('restore_evidence_access')
    if (snapshot.missingRequirements.some(key => key.startsWith('hosted_'))) {
      if (blockers.length > 0) actions.add('resolve_hosted_prerequisites')
      else actions.add('complete_hosted_evidence')
    }
    if (snapshot.missingRequirements.some(key => key.startsWith('pilot_'))) actions.add('complete_pilot_evidence')
  } else if (snapshot.outcome === 'widen') {
    actions.add('review_widen_decision')
  }
  return [...actions].sort()
}

/**
 * Pure closeout policy. Every missing input fails closed (paused/hold/pending);
 * only a closed window with every requirement explicitly satisfied can return
 * `widen`. The decision never mutates state or activates anything.
 */
export function evaluatePhase9(input: Phase9EvaluationInput): Phase9Snapshot {
  const env = input.env ?? process.env
  const now = input.now ?? Date.now()
  const window = deriveEvidenceWindow(env, now)
  const hosted = safeHosted(input.hosted ?? EMPTY_HOSTED)
  const fallbackReason = input.factsUnavailableReason ?? 'facts_unavailable'
  const pilot = pilotSummary(input.facts ?? null, window.state === 'not_configured' ? 'not_requested' : fallbackReason)
  const friction = input.friction ?? EMPTY_FRICTION
  const stopReasons = new Set<string>()

  if (window.state !== 'not_configured') {
    if (!hosted.valid || hosted.prematureRows.length > 0) stopReasons.add('hosted_register_invalid')
    if (hosted.failedRows.length > 0) stopReasons.add('hosted_row_failed')
    if (pilot.available) {
      if (pilot.committedMicros > PILOT_TOTAL_BUDGET_MICROS) stopReasons.add('budget_exceeded')
      if (pilot.guardViolations > 0) stopReasons.add('guard_violation')
    }
  }

  const stop = [...stopReasons].sort()
  let outcome: Phase9Outcome
  let reasons: string[]
  let missingRequirements: Phase9Requirement[] = []

  if (window.state === 'not_configured') {
    outcome = 'paused'
    reasons = [...window.configReasons]
  } else if (stop.length > 0) {
    outcome = 'stop'
    reasons = [...stop]
  } else if (window.state !== 'closed') {
    outcome = 'pending'
    reasons = [pendingReason(window.state)]
  } else {
    const requirements = requirementMap(hosted, pilot)
    missingRequirements = PHASE9_REQUIREMENTS.filter(key => !requirements[key])
    if (!pilot.available) {
      outcome = 'hold'
      reasons = ['evidence_unavailable']
    } else if (missingRequirements.length === 0) {
      outcome = 'widen'
      reasons = []
    } else {
      outcome = 'hold'
      reasons = ['requirements_unmet']
    }
  }

  const base = {
    schemaVersion: PHASE9_SCHEMA_VERSION,
    ruleVersion: PHASE9_RULE_VERSION,
    generatedAt: new Date(Number.isFinite(now) ? now : Date.now()).toISOString(),
    readOnly: true as const,
    outcome,
    closeoutDue: window.state === 'closed',
    window: {
      state: window.state,
      startAt: window.startAt,
      endAt: window.endAt,
      closeoutDueAt: window.closeoutDueAt,
      configReasons: [...window.configReasons],
    },
    hosted,
    pilot,
    friction,
    reasons,
    stopReasons: stop,
    missingRequirements,
    nextActions: [] as string[],
  }
  base.nextActions = nextActionsFor(base)
  return base
}

function formatUsd(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(4)}`
}

/** Human-readable closed-vocabulary summary; safe to print in logs and CI. */
export function formatPhase9Snapshot(snapshot: Phase9Snapshot): string {
  const lines = [
    `Phase 9 operator snapshot · rule ${snapshot.ruleVersion} · ${snapshot.generatedAt} · read-only`,
    `Outcome: ${snapshot.outcome.toUpperCase()}${snapshot.closeoutDue ? ' (closeout due)' : ''}`,
  ]
  if (snapshot.window.state === 'not_configured') {
    lines.push(`Evidence window: not configured (${snapshot.window.configReasons.join(', ')})`)
  } else {
    lines.push(`Evidence window: ${snapshot.window.state} · ${snapshot.window.startAt} → ${snapshot.window.endAt} · closeout due ${snapshot.window.closeoutDueAt}`)
  }
  lines.push(
    `Hosted acceptance: ${snapshot.hosted.observed}/${snapshot.hosted.total} observed · `
    + `${snapshot.hosted.fullyCovered}/${snapshot.hosted.total} fully covered · `
    + `blockers ${snapshot.hosted.blockers.length ? snapshot.hosted.blockers.join(', ') : 'none'}`,
  )
  if (snapshot.hosted.failedRows.length || snapshot.hosted.prematureRows.length) {
    lines.push(`Hosted failures: ${[...new Set([...snapshot.hosted.failedRows, ...snapshot.hosted.prematureRows])].join(', ')}`)
  }
  if (snapshot.pilot.available) {
    lines.push(
      `Pilot evidence: ${snapshot.pilot.collectionAttempts} collection attempts · ${snapshot.pilot.classificationAttempts} classification attempts · `
      + `committed ${formatUsd(snapshot.pilot.committedMicros)} of ${formatUsd(snapshot.pilot.budgetMicros)} · `
      + `guard violations ${snapshot.pilot.guardViolations}`,
    )
    lines.push(`Pilot brands: ${snapshot.pilot.brands.map((brand, index) =>
      `#${index + 1} completed ${brand.completedCanonicalRuns}, summarized ${brand.summarizedCanonicalRuns}`).join(' · ')}`)
  } else {
    lines.push(`Pilot evidence: unavailable (${snapshot.pilot.reason})`)
  }
  lines.push(snapshot.friction.available
    ? `Friction aggregate: ${snapshot.friction.totalHits} accepted hits across ${snapshot.friction.rows} row(s)`
    : `Friction aggregate: unavailable (${snapshot.friction.unavailableReason ?? 'not_requested'})`)
  if (snapshot.missingRequirements.length) lines.push(`Missing requirements: ${snapshot.missingRequirements.join(', ')}`)
  if (snapshot.reasons.length && snapshot.outcome !== 'stop') lines.push(`Reasons: ${snapshot.reasons.join(', ')}`)
  if (snapshot.stopReasons.length) lines.push(`Stop reasons: ${snapshot.stopReasons.join(', ')}`)
  lines.push(`Next actions: ${snapshot.nextActions.join(', ') || 'none'}`)
  return lines.join('\n')
}
