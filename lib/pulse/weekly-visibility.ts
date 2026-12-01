import type { ObservedPulseSummary, PulseCoverageView, PulseDisplayState } from './observed-summary'
import { crossesAioCutover } from './cutover'

/**
 * One brand-week of visibility evidence, shared by alert evaluation and the
 * owner's monitor screen.
 *
 * The counts are the ones the answer log and the monthly report already use:
 * an answer is an answer, a refused AI Overview is an observation, and only
 * classified answers carry a mention. `projectObservedSummary` computes them;
 * this module only names the record, says whether a week can decide an alert,
 * and says why not when it cannot.
 *
 * Pure: no database, no clock, no catalogue. The evaluator, the cron route and
 * the server-rendered monitor panel all call the same functions, so a decision
 * explained on screen is the decision the cron made.
 */

export type WeeklyProvenance = PulseCoverageView['provenance']

/**
 * `complete` is the only state an alert may use. The others are the reasons:
 * still collecting, waiting for classification, nothing answered, two writers
 * for one week, a damaged ledger, or no evidence at all.
 */
export type WeeklyState = 'complete' | 'partial' | 'unclassified' | 'no_answers' | 'mixed' | 'empty'

/** A week's question sample, for deciding whether two weeks are comparable. */
export type WeeklySample = { sample: string | null; size: number } | null

export type WeeklyEvidence = {
  provenance: WeeklyProvenance
  /** Checks the canonical run expected. Null on a legacy-only week, which never invents one. */
  expected: number | null
  /** Checks finished, answered or refused. */
  settled: number
  /** Metric rows for the week after canonical-over-legacy deduplication. */
  recorded: number
  /** Rows the platform actually answered. */
  answered: number
  /** Rows recorded with no AI Overview. Observed, never an answer. */
  noOverview: number
  /** Answered rows a classifier assessed. */
  classified: number
  /** Classified rows where the brand appeared. */
  mentioned: number
  state: WeeklyState
  /** The item ledger disagrees with the frozen manifest, so no count is trustworthy. */
  ledgerMismatch: boolean
  sample: string | null
  sampleSize: number
}

/** A week, its stored score, and the brand-wide platform boundary. */
export type AlertWeek = {
  week: string
  /** `pulse_weekly_summary` share of voice for the aggregate row, or null. */
  score: number | null
  evidence: WeeklyEvidence
  /** First week this brand was measured on Google AI Overviews (lib/pulse/cutover.ts). */
  aioFirstWeek?: string | null
}

export type WeekReason =
  | 'no_week'        // no rollup and no run for the week
  | 'stale'          // the week is not the database's current week
  | 'partial'        // still collecting, failed, blocked, or a damaged ledger
  | 'unclassified'   // answers saved, classification not finished
  | 'no_answers'     // every check finished without an answer
  | 'mixed'          // legacy and ledger rows for one week: no honest denominator
  | 'ledger_mismatch'

export type ComparisonReason =
  | 'baseline_missing'  // nothing earlier to compare with
  | 'baseline_partial'  // the earlier week cannot decide either
  | 'sample_changed'    // different questions, platforms or collection context
  | 'platform_changed'  // the comparison straddles the Google AI Overviews boundary

export type WeekVerdict = { usable: true } | { usable: false; reason: WeekReason }
export type ComparisonVerdict = { comparable: true } | { comparable: false; reason: ComparisonReason }

export type AlertVerdict = {
  week: WeekVerdict
  /** Null when the week itself is unusable: no comparison was attempted. */
  comparison: ComparisonVerdict | null
}

const EMPTY_EVIDENCE: WeeklyEvidence = {
  provenance: 'legacy', expected: null, settled: 0, recorded: 0, answered: 0,
  noOverview: 0, classified: 0, mentioned: 0, state: 'empty', ledgerMismatch: false,
  sample: null, sampleSize: 0,
}

/**
 * Name a week's state from the shared projection.
 *
 * `summary.state` already encodes the honesty rules (ledger count against the
 * manifest, rollup against evidence, mixed provenance), so this function
 * classifies rather than re-deriving them.
 */
export function weeklyEvidence(
  summary: Pick<ObservedPulseSummary, 'state' | 'coverage'>,
  sample: WeeklySample = null,
): WeeklyEvidence {
  const coverage = summary.coverage
  if (!coverage) return sample ? { ...EMPTY_EVIDENCE, sample: sample.sample, sampleSize: sample.size } : EMPTY_EVIDENCE
  const base: WeeklyEvidence = {
    provenance: coverage.provenance,
    expected: coverage.expected,
    settled: coverage.settled,
    recorded: coverage.recorded,
    answered: coverage.collected,
    noOverview: coverage.declined,
    classified: coverage.classified,
    mentioned: coverage.mentioned,
    state: 'partial',
    ledgerMismatch: summary.state === 'error',
    sample: sample?.sample ?? null,
    sampleSize: sample?.size ?? coverage.recorded,
  }
  return { ...base, state: weeklyState(base, summary.state === 'complete') }
}

function weeklyState(e: WeeklyEvidence, projectionComplete: boolean): WeeklyState {
  // A damaged ledger outranks every count it produced.
  if (e.ledgerMismatch) return 'partial'
  if (e.provenance === 'mixed') return 'mixed'
  if (e.recorded === 0) return e.expected === null || e.expected === 0 ? 'empty' : e.settled >= e.expected ? 'no_answers' : 'partial'
  // Nothing answered this week: the checks finished, but there is no rate to report.
  if (e.answered === 0) return e.settled >= (e.expected ?? e.recorded) ? 'no_answers' : 'partial'
  // An unsettled week is still collecting, whatever its answers say so far.
  const settled = e.expected !== null ? e.expected > 0 && e.settled === e.expected : e.settled === e.recorded
  if (!settled) return 'partial'
  // A settled ledger writes one observation per finished check. Fewer rows (or
  // more) means the answer log and the ledger disagree, so the rate on top of
  // them is not trustworthy.
  if (e.expected !== null && e.expected > 0 && e.recorded !== e.expected) return 'partial'
  if (e.classified < e.answered) return 'unclassified'
  // The projection also refuses a week whose stored rollup disagrees with the
  // evidence it was built from. An alert must not quote a score the counts do
  // not support, so a projection that is not complete is never complete here.
  return projectionComplete ? 'complete' : 'partial'
}

/** Why this week cannot decide an alert, or null when it can. */
export function weeklyReason(evidence: WeeklyEvidence): WeekReason | null {
  switch (evidence.state) {
    case 'complete': return null
    case 'mixed': return 'mixed'
    case 'unclassified': return 'unclassified'
    case 'no_answers': return 'no_answers'
    case 'partial': return evidence.ledgerMismatch ? 'ledger_mismatch' : 'partial'
    case 'empty': return 'partial'
  }
}

/**
 * Whether two weeks tracked the same sample: same questions, platforms and
 * frozen collection context. A month can change a prompt bank between weeks,
 * and a share-of-voice delta across that change is not the brand moving.
 */
export function sameWeeklySample(latest: WeeklyEvidence, previous: WeeklyEvidence): boolean {
  return latest.sample !== null && previous.sample !== null
    && latest.sample === previous.sample && latest.sampleSize === previous.sampleSize
}

/** The decision both the evaluator and the monitor panel apply. */
export function alertVerdict(input: {
  latest: AlertWeek | null | undefined
  previous: AlertWeek | null | undefined
  /** The database's current week. Omitted by the panel, which shows freshness separately. */
  currentWeek?: string | null
  /** First Google AI Overviews week for this brand, from canonical-preference rows only. */
  cutoverWeek?: string | null
}): AlertVerdict {
  const latest = input.latest
  if (!latest) return { week: { usable: false, reason: 'no_week' }, comparison: null }
  if (input.currentWeek && latest.week !== input.currentWeek) {
    return { week: { usable: false, reason: 'stale' }, comparison: null }
  }
  const reason = weeklyReason(latest.evidence)
  if (reason) return { week: { usable: false, reason }, comparison: null }
  // A complete week with no stored score has not had its rollup written yet, so
  // the threshold rule has nothing to compare against.
  if (latest.score === null) return { week: { usable: false, reason: 'partial' }, comparison: null }
  // The boundary is a property of the brand's own weeks, so the latest week
  // supplies it unless the caller states one explicitly.
  const cutoverWeek = input.cutoverWeek !== undefined ? input.cutoverWeek : latest.aioFirstWeek ?? null
  return { week: { usable: true }, comparison: compareWeeks(latest, input.previous, cutoverWeek) }
}

function compareWeeks(
  latest: AlertWeek,
  previous: AlertWeek | null | undefined,
  cutoverWeek: string | null,
): ComparisonVerdict {
  if (!previous) return { comparable: false, reason: 'baseline_missing' }
  const reason = weeklyReason(previous.evidence)
  if (reason) return { comparable: false, reason: 'baseline_partial' }
  // A complete baseline without a stored score cannot yield a numeric delta either.
  if (previous.score === null) return { comparable: false, reason: 'baseline_partial' }
  if (crossesAioCutover(cutoverWeek, latest.week, previous.week)) {
    return { comparable: false, reason: 'platform_changed' }
  }
  if (!sameWeeklySample(latest.evidence, previous.evidence)) {
    return { comparable: false, reason: 'sample_changed' }
  }
  return { comparable: true }
}

/**
 * The counts sentence a notification, an email and the panel all state.
 *
 * English only: notification and email bodies are system content the catalogue
 * does not translate, matching the rest of the alert text. The panel passes its
 * own localized template instead.
 */
export function evidenceSentence(evidence: WeeklyEvidence, brandName: string): string {
  const parts = [`${evidence.mentioned} of ${evidence.classified} classified answers mentioned ${brandName}`]
  parts.push(evidence.expected !== null
    ? `${evidence.answered} of ${evidence.expected} checks had an answer`
    : `${evidence.answered} answers recorded`)
  if (evidence.noOverview > 0) parts.push(`${evidence.noOverview} had no AI Overview`)
  return `${parts.join('; ')}.`
}

/** True when the state is one an owner can act on by waiting rather than by fixing data. */
export function isTransientState(state: WeeklyState): boolean {
  return state === 'partial' || state === 'unclassified'
}

export type { PulseDisplayState }
