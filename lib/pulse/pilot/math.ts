import {
  PILOT_CLASSIFICATION_CEILING_MICROS,
  PILOT_COLLECTION_CEILING_MICROS,
  PILOT_TOTAL_BUDGET_MICROS,
// @ts-expect-error -- the plain-node preflight CLI imports this module
} from './contract.ts'

export type PilotBudgetTotals = {
  collectionAttempts: number
  classificationAttempts: number
  collectionKnownMicros: number
  collectionHeldMicros: number
  classificationKnownMicros: number
  classificationHeldMicros: number
}

export type PilotBudgetPosition = PilotBudgetTotals & {
  budgetMicros: number
  committedMicros: number
  knownMicros: number
  heldMicros: number
  remainingMicros: number
  budgetUsd: number
  committedUsd: number
  remainingUsd: number
  collectionSlots: number
  classificationSlots: number
}

/**
 * Exact integer micro-USD budget arithmetic shared by the read-only status
 * helper, the preflight CLI and tests. Committed USD is the sum of known
 * positive costs (rounded up to whole micro-USD) and ceiling holds for every
 * missing, zero or unknown cost.
 */
export function pilotBudgetPosition(totals: PilotBudgetTotals): PilotBudgetPosition {
  const knownMicros = totals.collectionKnownMicros + totals.classificationKnownMicros
  const heldMicros = totals.collectionHeldMicros + totals.classificationHeldMicros
  const committedMicros = knownMicros + heldMicros
  const remainingMicros = Math.max(0, PILOT_TOTAL_BUDGET_MICROS - committedMicros)
  const slots = (ceilingMicros: number) =>
    Math.max(0, Math.floor((PILOT_TOTAL_BUDGET_MICROS - committedMicros) / ceilingMicros))
  return {
    ...totals,
    budgetMicros: PILOT_TOTAL_BUDGET_MICROS,
    committedMicros,
    knownMicros,
    heldMicros,
    remainingMicros,
    budgetUsd: PILOT_TOTAL_BUDGET_MICROS / 1_000_000,
    committedUsd: committedMicros / 1_000_000,
    remainingUsd: remainingMicros / 1_000_000,
    collectionSlots: slots(PILOT_COLLECTION_CEILING_MICROS),
    classificationSlots: slots(PILOT_CLASSIFICATION_CEILING_MICROS),
  }
}
