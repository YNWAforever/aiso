import type { EditSpecKind } from '@/lib/site-edit/edit-spec'
import { LIVE_CHECK_SPACING_MS } from '@/lib/site-edit/live-check-policy'
import { deliveryTime } from './input'

const outcomes = ['found', 'missing', 'fetch_failed'] as const
const blocks = ['not_approved', 'superseded', 'no_edit_spec', 'no_delivery', 'domain_unverified', 'too_soon', null] as const
const routeStates = ['none', 'exported', 'handoff_sent', 'handoff_unknown', 'handoff_completed', 'self_reported', 'verified_live'] as const
const liveStates = ['unchecked', 'confirmed', 'not_matched', 'unavailable'] as const
const structuredDataStates = ['pass', 'warn', 'fail', null] as const

export type VerificationOutcome = typeof outcomes[number]
export type VerificationBlock = typeof blocks[number]
export type DeliveryRouteState = typeof routeStates[number]
export type LiveState = typeof liveStates[number]

export type DeliveryVerificationCheck = {
  outcome: VerificationOutcome
  checkedAt: string
  state: LiveState
  structuredData: typeof structuredDataStates[number]
}

export type DeliveryVerificationView = {
  versionId: string
  contentHash: string
  block: VerificationBlock
  canCheck: boolean
  nextCheckAt: string | null
  delivery: { state: DeliveryRouteState; at: string | null }
  check: DeliveryVerificationCheck | null
}

export type TaskVerification = { state: LiveState; checkedAt: string | null }

export type DeliveryVerificationInput = {
  version: {
    id: string
    contentHash: string
    editSpec?: { kind: EditSpecKind } | null
    decision: { decision: 'approved' | 'changes_requested' } | null
  }
  latestVersionId: string
  activeAttestation: {
    provenance: 'self_reported' | 'verified_live'
    deliveredAt: string
    recordedAt: string
  } | null
  exportedAt: string | null
  handoff: {
    state: 'none' | 'sending' | 'sent' | 'failed' | 'unknown'
    receipt: { status: 'completed' | 'rejected'; completedAt: string } | null
  }
  latestCheck: Omit<DeliveryVerificationCheck, 'state'> | null
  domainReady: boolean
  now: Date
}

export type DeliveryVerificationResult = {
  verification: DeliveryVerificationView
  check: { outcome: VerificationOutcome; verified: boolean; createdDelivery: boolean }
}

type VerificationIdentity = Pick<DeliveryVerificationView, 'versionId' | 'contentHash'>

export function liveCheckVerifies(kind: EditSpecKind, outcome: VerificationOutcome): boolean {
  return outcome === (kind === 'jsonld_remove' ? 'missing' : 'found')
}

export function taskVerificationState(kind: EditSpecKind, outcome: VerificationOutcome | null): LiveState {
  if (outcome === null) return 'unchecked'
  if (outcome === 'fetch_failed') return 'unavailable'
  return liveCheckVerifies(kind, outcome) ? 'confirmed' : 'not_matched'
}

function deliveryRoute(input: DeliveryVerificationInput): DeliveryVerificationView['delivery'] {
  const { activeAttestation, handoff, exportedAt } = input
  if (activeAttestation) return { state: activeAttestation.provenance, at: activeAttestation.deliveredAt }
  if (handoff.receipt?.status === 'completed') return { state: 'handoff_completed', at: handoff.receipt.completedAt }
  if (!handoff.receipt) {
    if (handoff.state === 'sent') return { state: 'handoff_sent', at: null }
    if (handoff.state === 'unknown') return { state: 'handoff_unknown', at: null }
  }
  if (exportedAt !== null) return { state: 'exported', at: exportedAt }
  return { state: 'none', at: null }
}

function checkBlock(
  input: DeliveryVerificationInput,
  route: DeliveryRouteState,
  coolingDown: boolean,
): VerificationBlock {
  if (input.version.decision?.decision !== 'approved') return 'not_approved'
  if (input.version.id !== input.latestVersionId) return 'superseded'
  if (!input.version.editSpec) return 'no_edit_spec'
  if (route === 'none') return 'no_delivery'
  if (!input.domainReady) return 'domain_unverified'
  if (coolingDown) return 'too_soon'
  return null
}

export function buildDeliveryVerification(input: DeliveryVerificationInput): DeliveryVerificationView {
  const { version, latestCheck, now } = input
  const delivery = deliveryRoute(input)
  const eligibleAt = latestCheck ? Date.parse(latestCheck.checkedAt) + LIVE_CHECK_SPACING_MS : NaN
  const block = checkBlock(input, delivery.state, eligibleAt > now.getTime())
  const check = latestCheck && version.editSpec ? {
    outcome: latestCheck.outcome,
    checkedAt: latestCheck.checkedAt,
    state: taskVerificationState(version.editSpec.kind, latestCheck.outcome),
    structuredData: latestCheck.structuredData,
  } : null

  return {
    versionId: version.id,
    contentHash: version.contentHash,
    block,
    canCheck: block === null,
    nextCheckAt: block === 'too_soon' ? new Date(eligibleAt).toISOString() : null,
    delivery,
    check,
  }
}

function invalid(): never {
  throw new Error('INVALID_DELIVERY_VERIFICATION')
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object') invalid()
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) invalid()
  return value as Record<string, unknown>
}

function literal<T>(value: unknown, allowed: readonly T[]): T {
  const match = allowed.find(candidate => candidate === value)
  if (match === undefined) invalid()
  return match
}

function boolean(value: unknown): boolean {
  if (typeof value !== 'boolean') invalid()
  return value
}

function timestamp(value: unknown): string {
  if (typeof value !== 'string') invalid()
  deliveryTime(value, 6)
  return value
}

function nullableTimestamp(value: unknown): string | null {
  return value === null ? null : timestamp(value)
}

function decodeCheck(value: unknown): DeliveryVerificationCheck | null {
  if (value === null) return null
  const check = record(value)
  const outcome = literal(check.outcome, outcomes)
  const state = literal(check.state, liveStates)
  // The payload carries no edit kind, so either loaded outcome may be a match.
  if (state === 'unchecked' || (state === 'unavailable') !== (outcome === 'fetch_failed')) invalid()
  return {
    outcome,
    checkedAt: timestamp(check.checkedAt),
    state,
    structuredData: literal(check.structuredData, structuredDataStates),
  }
}

export function decodeDeliveryVerificationView(value: unknown, expected: VerificationIdentity): DeliveryVerificationView {
  const view = record(value)
  if (view.versionId !== expected.versionId || view.contentHash !== expected.contentHash) invalid()
  const block = literal(view.block, blocks)
  const canCheck = boolean(view.canCheck)
  const nextCheckAt = nullableTimestamp(view.nextCheckAt)
  if (canCheck !== (block === null)) invalid()
  if (block === 'too_soon') {
    if (nextCheckAt === null || Date.parse(nextCheckAt) <= Date.now()) invalid()
  } else if (nextCheckAt !== null) {
    invalid()
  }
  const delivery = record(view.delivery)
  return {
    versionId: expected.versionId,
    contentHash: expected.contentHash,
    block,
    canCheck,
    nextCheckAt,
    delivery: {
      state: literal(delivery.state, routeStates),
      at: nullableTimestamp(delivery.at),
    },
    check: decodeCheck(view.check),
  }
}

export function decodeDeliveryVerificationResult(value: unknown, expected: VerificationIdentity): DeliveryVerificationResult {
  const result = record(value)
  const check = record(result.check)
  const outcome = literal(check.outcome, outcomes)
  const verified = boolean(check.verified)
  const createdDelivery = boolean(check.createdDelivery)
  if ((outcome === 'fetch_failed' && verified) || (createdDelivery && !verified)) invalid()
  return {
    verification: decodeDeliveryVerificationView(result.verification, expected),
    check: { outcome, verified, createdDelivery },
  }
}
