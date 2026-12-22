import {
  parsePilotConfig,
  PILOT_QUESTIONS_PER_BRAND,
// @ts-expect-error -- the plain-node preflight CLI imports this module
} from './contract.ts'
// @ts-expect-error -- the plain-node preflight CLI imports this module
import { pulseExecutionGate } from './gate.ts'
import type { PilotBudgetPosition } from './math.ts'

export type PilotCohortTarget = {
  clientId: string
  exists: boolean
  active: boolean
  geminiEntitled: boolean
  activeMonitorQuestions: number
  invalidQuestions: number
}

export type PilotReadinessInput = {
  env: Record<string, string | undefined>
  now?: number
  targets?: readonly PilotCohortTarget[]
  budget?: PilotBudgetPosition | null
  dbError?: boolean
}

export type PilotReadiness = {
  state: 'ready' | 'not_ready'
  ready: boolean
  gate: 'pilot' | 'unrestricted' | 'blocked'
  gateCode: string | null
  blockers: string[]
  notes: string[]
  key: 'missing' | 'invalid' | 'distinct' | 'unknown'
  window: { startAt: string | null; endAt: string | null; now: string }
  cohort: Array<{
    clientId: string
    exists: boolean
    active: boolean
    geminiEntitled: boolean
    activeMonitorQuestions: number | null
    invalidQuestions: number | null
  }>
  budget: {
    budgetUsd: number
    committedUsd: number
    remainingUsd: number
    collectionSlots: number
    classificationSlots: number
    collectionAttempts: number
    classificationAttempts: number
  } | null
}

const GATE_BLOCKERS: Record<string, string> = {
  PULSE_COLLECTION_PAUSED: 'collection_paused',
  PULSE_PILOT_CONFIG_INVALID: 'pilot_config_invalid',
  PULSE_PILOT_LEDGER_REQUIRED: 'ledger_flag_off',
  PULSE_PILOT_NOT_STARTED: 'pilot_not_started',
  PULSE_PILOT_ENDED: 'pilot_ended',
}

/**
 * Pure activation-readiness evaluation. The caller supplies read-only cohort
 * facts and the budget position; nothing here reads or mutates the database.
 * Blockers use closed codes only (plus the configured UUIDs), never values
 * from the environment such as keys or connection strings.
 */
export function evaluatePilotReadiness(input: PilotReadinessInput): PilotReadiness {
  const now = input.now ?? Date.now()
  const env = input.env
  const gate = pulseExecutionGate(env, now)
  const parsed = parsePilotConfig(env)
  const blockers = new Set<string>()
  const notes = new Set<string>()

  if (gate.state === 'unrestricted') blockers.add('pilot_not_configured')
  else if (gate.state === 'blocked') {
    blockers.add(GATE_BLOCKERS[gate.code] ?? 'pilot_config_invalid')
    if (gate.code === 'PULSE_PILOT_CONFIG_INVALID' && !parsed.ok) {
      for (const reason of parsed.reasons) blockers.add(`config:${reason}`)
    }
  }

  const rawKey = env.PULSE_PILOT_OPENROUTER_API_KEY ?? ''
  const key: PilotReadiness['key'] = !rawKey
    ? 'missing'
    : rawKey !== rawKey.trim() || rawKey === (env.OPENROUTER_API_KEY ?? '').trim()
      ? 'invalid'
      : 'distinct'

  let startAt: string | null = null
  let endAt: string | null = null
  if (gate.state === 'pilot') {
    startAt = gate.startAt
    endAt = gate.endAt
  } else if (parsed.ok) {
    startAt = parsed.config.startAt
    endAt = new Date(parsed.config.endMs).toISOString()
  }

  const configActive = parsed.ok && gate.state !== 'unrestricted'
  if (configActive) {
    if (key !== 'distinct') blockers.add('provider_key_unavailable')
    else {
      notes.add('provider_key_distinct')
      notes.add('provider_key_cap_unverified')
    }
    if (input.dbError) blockers.add('cohort_unavailable')
    else if (!input.targets) blockers.add('cohort_unavailable')
    else {
      const expected = parsed.config.clientIds
      if (input.targets.length !== expected.length) blockers.add('cohort_shape')
      for (const clientId of expected) {
        const target = input.targets.find(entry => entry.clientId.toLowerCase() === clientId)
        if (!target || !target.exists) {
          blockers.add(`brand_missing:${clientId}`)
          continue
        }
        if (!target.active) blockers.add(`brand_inactive:${clientId}`)
        if (!target.geminiEntitled) blockers.add(`brand_not_gemini:${clientId}`)
        if (target.activeMonitorQuestions !== PILOT_QUESTIONS_PER_BRAND) {
          blockers.add(`brand_question_count:${clientId}:${target.activeMonitorQuestions}`)
        }
        if (target.invalidQuestions > 0) blockers.add(`brand_invalid_question:${clientId}`)
      }
    }
    if (input.dbError) blockers.add('budget_unavailable')
    else if (!input.budget) blockers.add('budget_unavailable')
    else {
      if (input.budget.collectionSlots <= 0) blockers.add('no_collection_budget')
      if (input.budget.classificationSlots <= 0) blockers.add('no_classification_budget')
    }
  }

  const ready = blockers.size === 0
  return {
    state: ready ? 'ready' : 'not_ready',
    ready,
    gate: gate.state,
    gateCode: gate.state === 'blocked' ? gate.code : null,
    blockers: [...blockers].sort(),
    notes: [...notes].sort(),
    key,
    window: { startAt, endAt, now: new Date(now).toISOString() },
    cohort: (input.targets ?? []).map(target => ({
      clientId: target.clientId,
      exists: target.exists,
      active: target.active,
      geminiEntitled: target.geminiEntitled,
      activeMonitorQuestions: target.exists ? target.activeMonitorQuestions : null,
      invalidQuestions: target.exists ? target.invalidQuestions : null,
    })),
    budget: input.budget
      ? {
          budgetUsd: input.budget.budgetUsd,
          committedUsd: input.budget.committedUsd,
          remainingUsd: input.budget.remainingUsd,
          collectionSlots: input.budget.collectionSlots,
          classificationSlots: input.budget.classificationSlots,
          collectionAttempts: input.budget.collectionAttempts,
          classificationAttempts: input.budget.classificationAttempts,
        }
      : null,
  }
}
