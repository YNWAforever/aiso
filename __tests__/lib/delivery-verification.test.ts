import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildDeliveryVerification,
  decodeDeliveryVerificationResult,
  decodeDeliveryVerificationView,
  liveCheckVerifies,
  taskVerificationState,
  type DeliveryVerificationInput,
  type DeliveryVerificationResult,
  type DeliveryVerificationView,
} from '@/lib/delivery/verification'

const at = '2026-12-17T01:00:00.000Z'
const next = '2026-12-17T01:01:00.000Z'
const identity = { versionId: 'version-1', contentHash: 'a'.repeat(64) }
const approved: DeliveryVerificationInput['version'] = {
  id: identity.versionId,
  contentHash: identity.contentHash,
  decision: { decision: 'approved' },
  editSpec: { kind: 'meta' },
}
const latestCheck = { outcome: 'found', checkedAt: at, structuredData: 'pass' } as const
const receipt = { status: 'completed', completedAt: at } as const
const manual = { provenance: 'self_reported', deliveredAt: at, recordedAt: next } as const

function input(overrides: Partial<DeliveryVerificationInput> = {}): DeliveryVerificationInput {
  return {
    version: approved,
    latestVersionId: approved.id,
    activeAttestation: null,
    exportedAt: null,
    handoff: { state: 'none', receipt: null },
    latestCheck: null,
    domainReady: true,
    now: new Date(at),
    ...overrides,
  }
}

describe('live verification meaning', () => {
  it.each([
    ['jsonld', 'found', true],
    ['jsonld_remove', 'missing', true],
    ['jsonld_remove', 'found', false],
    ['jsonld_remove', 'fetch_failed', false],
    ['meta', 'fetch_failed', false],
    ['meta', 'missing', false],
    ['llms_txt', 'found', true],
  ] as const)('matches %s with %s as %s', (kind, outcome, verified) => {
    expect(liveCheckVerifies(kind, outcome)).toBe(verified)
  })

  it.each([
    ['llms_txt', null, 'unchecked'],
    ['llms_txt', 'found', 'confirmed'],
    ['jsonld_remove', 'found', 'not_matched'],
    ['meta', 'fetch_failed', 'unavailable'],
  ] as const)('maps %s with %s to %s', (kind, outcome, state) => {
    expect(taskVerificationState(kind, outcome)).toBe(state)
  })
})

describe('buildDeliveryVerification', () => {
  it('uses the first applicable block and preserves the cooldown deadline independently', () => {
    const facts = input({
      version: { ...approved, decision: null, editSpec: null },
      latestVersionId: 'newer',
      domainReady: false,
      latestCheck,
    })
    expect(buildDeliveryVerification(facts)).toMatchObject({ block: 'not_approved', canCheck: false, nextCheckAt: next })
    facts.version = { ...facts.version, decision: approved.decision }
    expect(buildDeliveryVerification(facts)).toMatchObject({ block: 'superseded', nextCheckAt: next })
    facts.latestVersionId = approved.id
    expect(buildDeliveryVerification(facts)).toMatchObject({ block: 'no_edit_spec', nextCheckAt: next })
    facts.version = approved
    expect(buildDeliveryVerification(facts)).toMatchObject({ block: 'no_delivery', nextCheckAt: next })
    facts.exportedAt = at
    expect(buildDeliveryVerification(facts)).toMatchObject({ block: 'domain_unverified', nextCheckAt: next })
    expect(buildDeliveryVerification({ ...facts, now: new Date(next) })).toMatchObject({
      block: 'domain_unverified',
      nextCheckAt: null,
    })
    facts.domainReady = true
    expect(buildDeliveryVerification(facts)).toMatchObject({ block: 'too_soon', nextCheckAt: next })
  })

  it.each([
    ['no route', {}, 'none', null],
    ['withdrawn-only', { activeAttestation: null, latestCheck }, 'none', null],
    ['export', { exportedAt: at }, 'exported', at],
    ['sent over export', { exportedAt: at, handoff: { state: 'sent', receipt: null } }, 'handoff_sent', null],
    ['unknown over export', { exportedAt: at, handoff: { state: 'unknown', receipt: null } }, 'handoff_unknown', null],
    ['completed over sent', { handoff: { state: 'sent', receipt } }, 'handoff_completed', at],
    ['completed receipt with failed job', { handoff: { state: 'failed', receipt } }, 'handoff_completed', at],
    ['active attestation over all routes', { activeAttestation: manual, exportedAt: next, handoff: { state: 'sent', receipt } }, 'self_reported', at],
    ['active verified delivery', { activeAttestation: { ...manual, provenance: 'verified_live' } }, 'verified_live', at],
    ['sending', { handoff: { state: 'sending', receipt: null } }, 'none', null],
    ['failed', { handoff: { state: 'failed', receipt: null } }, 'none', null],
    ['rejected', { handoff: { state: 'sent', receipt: { ...receipt, status: 'rejected' } } }, 'none', null],
    ['rejected with export', { exportedAt: at, handoff: { state: 'unknown', receipt: { ...receipt, status: 'rejected' } } }, 'exported', at],
  ] satisfies [string, Partial<DeliveryVerificationInput>, string, string | null][])('derives route evidence for %s', (_label, facts, state, time) => {
    const view = buildDeliveryVerification(input(facts))
    expect(view.delivery).toEqual({ state, at: time })
    expect(view.block).toBe(state === 'none' ? 'no_delivery' : null)
    expect(view.canCheck).toBe(state !== 'none')
    const retainedCheck = 'latestCheck' in facts ? facts.latestCheck : null
    expect(view.check).toEqual(retainedCheck ? { ...latestCheck, state: 'confirmed' } : null)
  })

  it.each([
    [59_999, 'too_soon', next, false],
    [60_000, null, null, true],
    [60_001, null, null, true],
  ] as const)('evaluates the cooldown at %i ms', (elapsed, block, nextCheckAt, canCheck) => {
    expect(buildDeliveryVerification(input({
      exportedAt: at,
      latestCheck,
      now: new Date(Date.parse(at) + elapsed),
    }))).toMatchObject({ block, nextCheckAt, canCheck })
  })

  it.each([
    ['self_reported', 'found', 'confirmed'],
    ['verified_live', 'missing', 'not_matched'],
    ['verified_live', 'fetch_failed', 'unavailable'],
  ] as const)('keeps %s delivery while reporting %s as %s', (provenance, outcome, state) => {
    const check = { ...latestCheck, outcome }
    const view = buildDeliveryVerification(input({
      activeAttestation: { ...manual, provenance },
      latestCheck: check,
    }))
    expect(view.delivery).toEqual({ state: provenance, at })
    expect(view.check).toEqual({ ...check, state })
  })
})

const view: DeliveryVerificationView = {
  ...identity,
  block: 'too_soon',
  canCheck: false,
  nextCheckAt: next,
  delivery: { state: 'self_reported', at },
  check: { ...latestCheck, state: 'confirmed' },
}
const result: DeliveryVerificationResult = {
  verification: view,
  check: { outcome: 'found', verified: true, createdDelivery: false },
}

describe('verification decoders', () => {
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(at))
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns fresh copies with only public fields at every depth', () => {
    const payload = {
      ...result,
      extra: 'private',
      verification: {
        ...view,
        extra: 'private',
        delivery: { ...view.delivery, extra: 'private' },
        check: { ...view.check, extra: 'private' },
      },
      check: { ...result.check, extra: 'private' },
    }
    const decoded = decodeDeliveryVerificationResult(payload, identity)
    expect(decoded).toEqual(result)
    expect(decoded).not.toBe(payload)
    expect(decoded.verification.delivery).not.toBe(payload.verification.delivery)
    expect(decoded.verification.check).not.toBe(payload.verification.check)
    expect(decoded.check).not.toBe(payload.check)
  })

  it('accepts nullable fields and preserves timestamp precision', () => {
    const empty = { ...view, block: 'no_delivery', nextCheckAt: null, delivery: { state: 'none', at: null }, check: null }
    expect(decodeDeliveryVerificationView(empty, identity)).toEqual(empty)
    const precise = { ...view, delivery: { ...view.delivery, at: '2026-12-17T01:00:00.123456Z' } }
    expect(decodeDeliveryVerificationView(precise, identity)).toEqual(precise)
  })

  it.each([
    ['found', 'confirmed'],
    ['found', 'not_matched'],
    ['missing', 'confirmed'],
    ['missing', 'not_matched'],
    ['fetch_failed', 'unavailable'],
  ] as const)('accepts a recorded %s outcome with state %s', (outcome, state) => {
    const payload = { ...view, check: { ...latestCheck, outcome, state } }
    expect(decodeDeliveryVerificationView(payload, identity)).toEqual(payload)
  })

  it.each([
    ['blocked view allowing checks', { ...view, block: 'no_delivery', canCheck: true, nextCheckAt: null, delivery: { state: 'none', at: null } }],
    ['unblocked view disallowing checks', { ...view, block: null, canCheck: false, nextCheckAt: null }],
    ['cooldown without a deadline', { ...view, nextCheckAt: null }],
    ['unblocked view with a cooldown deadline', { ...view, block: null, canCheck: true }],
  ])('rejects a %s', (_label, payload) => {
    expect(() => decodeDeliveryVerificationView(payload, identity)).toThrow()
  })

  it.each([
    ['at the deadline', next],
    ['after the deadline', '2026-12-17T01:01:00.001Z'],
    ['with an ahead client clock', '2026-12-17T02:00:00.000Z'],
  ])('accepts a server cooldown in both GET and POST responses %s', (_label, receivingTime) => {
    const verification = buildDeliveryVerification(input({
      activeAttestation: manual,
      latestCheck,
      now: new Date(Date.parse(next) - 1),
    }))
    expect(verification).toMatchObject({ block: 'too_soon', nextCheckAt: next })
    vi.mocked(Date.now).mockReturnValue(Date.parse(receivingTime))
    expect(decodeDeliveryVerificationView(verification, identity)).toEqual(verification)
    const payload = { ...result, verification }
    expect(decodeDeliveryVerificationResult(payload, identity)).toEqual(payload)
  })

  it.each([next, null])('accepts a domain block with deadline %s', nextCheckAt => {
    const payload = { ...view, block: 'domain_unverified', nextCheckAt }
    expect(decodeDeliveryVerificationView(payload, identity)).toEqual(payload)
  })

  it.each([
    ['fetch_failed', 'confirmed'],
    ['fetch_failed', 'not_matched'],
    ['fetch_failed', 'unchecked'],
    ['found', 'unavailable'],
    ['found', 'unchecked'],
    ['missing', 'unavailable'],
    ['missing', 'unchecked'],
  ] as const)('rejects a recorded %s outcome with state %s', (outcome, state) => {
    const payload = { ...view, check: { ...latestCheck, outcome, state } }
    expect(() => decodeDeliveryVerificationView(payload, identity)).toThrow()
  })

  it.each([
    ['fetch_failed', true, true],
    ['fetch_failed', true, false],
    ['fetch_failed', false, true],
    ['found', false, true],
    ['missing', false, true],
  ] as const)('rejects a POST outcome of %s with verified=%s and createdDelivery=%s', (outcome, verified, createdDelivery) => {
    const payload = { ...result, check: { outcome, verified, createdDelivery } }
    expect(() => decodeDeliveryVerificationResult(payload, identity)).toThrow()
  })

  it.each([
    ['fetch_failed', false, false, 'unavailable'],
    ['found', true, true, 'confirmed'],
    ['missing', true, true, 'confirmed'],
    ['missing', false, false, 'not_matched'],
  ] as const)('accepts a POST outcome of %s with verified=%s and createdDelivery=%s', (outcome, verified, createdDelivery, state) => {
    const payload = {
      verification: { ...view, check: { ...latestCheck, outcome, state } },
      check: { outcome, verified, createdDelivery },
    }
    expect(decodeDeliveryVerificationResult(payload, identity)).toEqual(payload)
  })

  it.each([
    ['missing required field', { ...view, check: undefined }],
    ['wrong version', { ...view, versionId: 'different' }],
    ['wrong hash', { ...view, contentHash: 'b'.repeat(64) }],
    ['invalid block', { ...view, block: 'blocked' }],
    ['invalid canCheck', { ...view, canCheck: 0 }],
    ['invalid next timestamp', { ...view, nextCheckAt: 'tomorrow' }],
    ['invalid delivery state', { ...view, delivery: { state: 'delivered', at } }],
    ['invalid delivery timestamp', { ...view, delivery: { state: 'self_reported', at: '123' } }],
    ['missing delivery timestamp', { ...view, delivery: { state: 'self_reported' } }],
    ['invalid check state', { ...view, check: { ...view.check, state: 'ok' } }],
    ['invalid check outcome', { ...view, check: { ...view.check, outcome: 'absent' } }],
    ['invalid checked timestamp', { ...view, check: { ...view.check, checkedAt: '2026-02-30T01:00:00Z' } }],
    ['invalid structured data', { ...view, check: { ...view.check, structuredData: 'unknown' } }],
  ])('rejects a view with %s', (_label, payload) => {
    expect(() => decodeDeliveryVerificationView(payload, identity)).toThrow()
  })

  it.each([
    ['missing verification', { check: result.check }],
    ['wrong verification scope', { ...result, verification: { ...view, versionId: 'different' } }],
    ['missing check summary', { verification: view }],
    ['invalid outcome', { ...result, check: { ...result.check, outcome: 'absent' } }],
    ['non-boolean verified', { ...result, check: { ...result.check, verified: 'true' } }],
    ['missing createdDelivery', { ...result, check: { outcome: 'found', verified: true } }],
  ])('rejects a result with %s', (_label, payload) => {
    expect(() => decodeDeliveryVerificationResult(payload, identity)).toThrow()
  })
})
