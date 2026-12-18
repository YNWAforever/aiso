import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  getProfile: vi.fn(),
  getServerSession: vi.fn(),
  readDeliveryVerification: vi.fn(),
  recordDeliveryVerification: vi.fn(),
  checkEditSpecDomainPinned: vi.fn(),
  fetchLivePage: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ getProfile: m.getProfile }))
vi.mock('@/lib/neon-auth', () => ({ getServerSession: m.getServerSession }))
vi.mock('@/lib/delivery/verification-store', () => ({
  readDeliveryVerification: m.readDeliveryVerification,
  recordDeliveryVerification: m.recordDeliveryVerification,
}))
vi.mock('@/lib/site-edit/domain', () => ({ checkEditSpecDomainPinned: m.checkEditSpecDomainPinned }))
vi.mock('@/lib/site-edit/live-check', () => ({ fetchLivePage: m.fetchLivePage }))

import { GET, POST } from '@/app/api/clients/[clientId]/work-items/[workItemId]/versions/[versionId]/delivery/verification/route'

const accountId = 'a0000000-0000-4000-8000-000000000001'
const actorId = 'b0000000-0000-4000-8000-000000000001'
const clientId = 'c0000000-0000-4000-8000-000000000001'
const itemId = 'd0000000-0000-4000-8000-000000000001'
const versionId = 'e0000000-0000-4000-8000-000000000001'
const scope = { accountId, actorId, clientId, itemId, versionId }
const hash = 'a'.repeat(64)
const url = 'https://aiso.example/verification'
const spec = { schemaVersion: 1, kind: 'meta', targetUrl: 'https://www.bakery.example/', title: 'Frozen title' }
const pin = { clientDomain: 'www.bakery.example', verifiedDomain: 'bakery.example' }
const now = new Date('2026-12-17T01:00:00Z')
const facts = {
  version: { id: versionId, contentHash: hash, decision: { decision: 'approved' }, editSpec: spec },
  latestVersionId: versionId,
  activeAttestation: null,
  exportedAt: '2026-12-17T00:00:00Z',
  handoff: { state: 'none', receipt: null },
  latestCheck: null,
}
const context = (id = clientId) => ({ params: Promise.resolve({
  clientId: id, workItemId: itemId.toUpperCase(), versionId: versionId.toUpperCase(),
}) })
const get = () => GET(new Request(url), context(clientId.toUpperCase()))
const post = (body = JSON.stringify({ contentHash: hash }), id = clientId) =>
  POST(new Request(url, { method: 'POST', body }), context(id))

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toEqual({ error: `DELIVERY_VERIFICATION_${code}` })
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', '1')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  m.getProfile.mockResolvedValue({ id: actorId, account_id: accountId })
  m.getServerSession.mockResolvedValue({ data: null, error: null })
  m.readDeliveryVerification.mockResolvedValue({ kind: 'ok', value: facts })
  m.checkEditSpecDomainPinned.mockResolvedValue({ result: 'ok', pin })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('delivery verification API', () => {
  it.each(['', 'true', ' 1'])('keeps the feature dark for flag %j', async flag => {
    vi.stubEnv('FEATURE_DELIVERY_VERIFICATION', flag)
    await expectError(await get(), 404, 'NOT_FOUND')
    await expectError(await post('{', 'bad-id'), 404, 'NOT_FOUND')
    for (const mock of Object.values(m)) expect(mock).not.toHaveBeenCalled()
  })

  it('rejects anonymous requests before accessing the store', async () => {
    m.getProfile.mockResolvedValue(null)
    await expectError(await get(), 401, 'UNAUTHENTICATED')
    await expectError(await post(), 401, 'UNAUTHENTICATED')
    expect(m.readDeliveryVerification).not.toHaveBeenCalled()
  })

  it('denies a signed-in user with no active profile before accessing the store', async () => {
    m.getProfile.mockResolvedValue(null)
    m.getServerSession.mockResolvedValue({ data: { user: { id: actorId } }, error: null })
    await expectError(await get(), 403, 'DENIED')
    await expectError(await post(), 403, 'DENIED')
    expect(m.readDeliveryVerification).not.toHaveBeenCalled()
    expect(m.fetchLivePage).not.toHaveBeenCalled()
  })

  it('maps a fallback session error to 503 without logging session details', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getProfile.mockResolvedValue(null)
    m.getServerSession.mockResolvedValue({ data: null, error: new Error('Private session details') })
    await expectError(await get(), 503, 'UNAVAILABLE')
    expect(log.mock.calls).toEqual([['DELIVERY_VERIFICATION_UNAVAILABLE']])
    expect(m.readDeliveryVerification).not.toHaveBeenCalled()
  })

  it.each([
    ['malformed JSON', '{', clientId],
    ['missing body', '', clientId],
    ['missing key', '{}', clientId],
    ['duplicate hash', `{"contentHash":"${'b'.repeat(64)}","contentHash":"${hash}"}`, clientId],
    ['duplicate decoded key', `{"contentHash":"${'b'.repeat(64)}","content\\u0048ash":"${hash}"}`, clientId],
    ['extra key', JSON.stringify({ contentHash: hash, accountId }), clientId],
    ['non-string hash', '{"contentHash":123}', clientId],
    ['uppercase hash', JSON.stringify({ contentHash: hash.toUpperCase() }), clientId],
    ['short hash', JSON.stringify({ contentHash: 'a' }), clientId],
    ['array', JSON.stringify([{ contentHash: hash }]), clientId],
    ['malformed array', `[{"contentHash":"${hash}"},]`, clientId],
    ['null', 'null', clientId],
    ['oversized body', JSON.stringify({ contentHash: hash }).padEnd(1025), clientId],
    ['invalid ID', JSON.stringify({ contentHash: hash }), 'bad-id'],
  ])('rejects %s before store or fetch work', async (_name, body, id) => {
    await expectError(await post(body, id), 400, 'INVALID_INPUT')
    expect(m.readDeliveryVerification).not.toHaveBeenCalled()
    expect(m.fetchLivePage).not.toHaveBeenCalled()
  })

  it.each([
    ['hash character', `{"contentHash":"\\u0061${hash.slice(1)}"}`],
    ['key character', `{"content\\u0048ash":"${hash}"}`],
  ])('accepts an escaped %s and records the decoded hash', async (_name, body) => {
    m.fetchLivePage.mockResolvedValue({ outcome: 'missing', checkedAt: now })
    m.recordDeliveryVerification.mockResolvedValue({ kind: 'recorded', outcome: 'missing', verified: false, createdDelivery: false })
    expect((await post(body)).status).toBe(201)
    expect(m.recordDeliveryVerification).toHaveBeenCalledExactlyOnceWith(scope, hash, expect.any(Object))
  })

  it.each([['not_found', 404, 'NOT_FOUND'], ['denied', 403, 'DENIED']])(
    'maps a scoped read returning %s', async (kind, status, code) => {
      m.readDeliveryVerification.mockResolvedValue({ kind })
      await expectError(await get(), status, code)
      await expectError(await post(), status, code)
      expect(m.checkEditSpecDomainPinned).not.toHaveBeenCalled()
      expect(m.fetchLivePage).not.toHaveBeenCalled()
      expect(m.recordDeliveryVerification).not.toHaveBeenCalled()
    },
  )

  it('returns the scoped current view with no fetch or write', async () => {
    const response = await get()
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toEqual({ verification: {
      versionId, contentHash: hash, canCheck: true, block: null, nextCheckAt: null,
      delivery: { state: 'exported', at: facts.exportedAt }, check: null,
    } })
    expect(m.readDeliveryVerification).toHaveBeenCalledWith(scope)
    expect(m.checkEditSpecDomainPinned).toHaveBeenCalledWith(accountId, clientId, spec)
    expect(m.fetchLivePage).not.toHaveBeenCalled()
    expect(m.recordDeliveryVerification).not.toHaveBeenCalled()
  })

  it('rejects a stale hash before checking the domain or fetching', async () => {
    await expectError(await post(JSON.stringify({ contentHash: 'b'.repeat(64) })), 409, 'CONFLICT')
    expect(m.checkEditSpecDomainPinned).not.toHaveBeenCalled()
    expect(m.fetchLivePage).not.toHaveBeenCalled()
    expect(m.recordDeliveryVerification).not.toHaveBeenCalled()
  })

  it.each([
    ['not_approved', { version: { ...facts.version, decision: null } }, 409, 'NOT_OPEN'],
    ['superseded', { latestVersionId: itemId }, 409, 'NOT_OPEN'],
    ['no_edit_spec', { version: { ...facts.version, editSpec: null } }, 409, 'NOT_OPEN'],
    ['no_delivery', { exportedAt: null }, 409, 'NOT_OPEN'],
    ['too_soon', { latestCheck: { outcome: 'missing', checkedAt: now.toISOString(), structuredData: null } }, 429, 'TOO_SOON'],
  ] as const)('refuses a %s check before fetching', async (block, overrides, status, code) => {
    m.readDeliveryVerification.mockResolvedValue({ kind: 'ok', value: { ...facts, ...overrides } })
    expect((await (await get()).json()).verification.block).toBe(block)
    await expectError(await post(), status, code)
    expect(m.fetchLivePage).not.toHaveBeenCalled()
    expect(m.recordDeliveryVerification).not.toHaveBeenCalled()
  })

  it.each(['unverified', 'mismatch'])('blocks a frozen target whose domain is %s', async result => {
    m.checkEditSpecDomainPinned.mockResolvedValue({ result, pin: null })
    expect((await (await get()).json()).verification.block).toBe('domain_unverified')
    await expectError(await post(), 409, 'DOMAIN_UNVERIFIED')
    expect(m.fetchLivePage).not.toHaveBeenCalled()
    expect(m.recordDeliveryVerification).not.toHaveBeenCalled()
  })

  it.each([
    ['found', true, true, 'confirmed', 200],
    ['missing', false, false, 'not_matched', 200],
    ['fetch_failed', false, false, 'unavailable', null],
  ] as const)('returns the committed %s result even when follow-up reads would fail', async (outcome, verified, createdDelivery, state, httpStatus) => {
    const fetched = { outcome, httpStatus, checkedAt: now, pageSha256: null }
    const latestCheck = { outcome, checkedAt: now.toISOString(), structuredData: null }
    m.fetchLivePage.mockResolvedValue(fetched)
    m.recordDeliveryVerification.mockResolvedValue({ kind: 'recorded', outcome, verified, createdDelivery })
    m.readDeliveryVerification.mockResolvedValueOnce({ kind: 'ok', value: facts })
      .mockRejectedValue(new Error('Store unavailable after write'))
    m.checkEditSpecDomainPinned.mockResolvedValueOnce({ result: 'ok', pin })
      .mockRejectedValue(new Error('Domain lookup unavailable after write'))
    const response = await post(` \r\n { "contentHash" : "${hash}" } \t `)
    expect(response.status).toBe(201)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toEqual({ verification: {
      versionId, contentHash: hash, canCheck: false, block: 'too_soon', nextCheckAt: '2026-12-17T01:01:00.000Z',
      delivery: createdDelivery ? { state: 'verified_live', at: now.toISOString() } : { state: 'exported', at: facts.exportedAt },
      check: { ...latestCheck, state },
    }, check: { outcome, verified, createdDelivery } })
    expect(m.fetchLivePage).toHaveBeenCalledExactlyOnceWith(spec.targetUrl, spec)
    expect(m.recordDeliveryVerification).toHaveBeenCalledExactlyOnceWith(scope, hash, {
      ...fetched, structuredData: null, targetUrl: spec.targetUrl, kind: spec.kind, pin,
    })
    expect(m.checkEditSpecDomainPinned).toHaveBeenCalledBefore(m.fetchLivePage)
    expect(m.readDeliveryVerification).toHaveBeenCalledTimes(2)
    expect(m.checkEditSpecDomainPinned).toHaveBeenCalledTimes(1)
  })

  it('includes a concurrent manual attestation from the post-write snapshot', async () => {
    const checkedAt = now.toISOString()
    const deliveredAt = '2026-12-17T00:59:59.000Z'
    m.fetchLivePage.mockResolvedValue({ outcome: 'found', checkedAt: now })
    m.recordDeliveryVerification.mockResolvedValue({ kind: 'recorded', outcome: 'found', verified: true, createdDelivery: false })
    m.readDeliveryVerification.mockResolvedValueOnce({ kind: 'ok', value: facts }).mockResolvedValueOnce({
      kind: 'ok',
      value: {
        ...facts,
        activeAttestation: { provenance: 'self_reported', deliveredAt, recordedAt: checkedAt },
        latestCheck: { outcome: 'found', checkedAt, structuredData: null },
      },
    })
    const response = await post()
    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({
      verification: { delivery: { state: 'self_reported', at: deliveredAt }, check: { outcome: 'found', checkedAt } },
      check: { outcome: 'found', verified: true, createdDelivery: false },
    })
    expect(m.readDeliveryVerification).toHaveBeenCalledTimes(2)
    expect(m.readDeliveryVerification.mock.invocationCallOrder[1]).toBeGreaterThan(m.recordDeliveryVerification.mock.invocationCallOrder[0])
    expect(m.checkEditSpecDomainPinned).toHaveBeenCalledTimes(1)
  })

  it.each(['not_found', 'denied'])('keeps the committed result when the follow-up read returns %s', async kind => {
    m.fetchLivePage.mockResolvedValue({ outcome: 'found', checkedAt: now })
    m.recordDeliveryVerification.mockResolvedValue({ kind: 'recorded', outcome: 'found', verified: true, createdDelivery: true })
    m.readDeliveryVerification.mockResolvedValueOnce({ kind: 'ok', value: facts }).mockResolvedValueOnce({ kind })
    const response = await post()
    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({
      verification: { delivery: { state: 'verified_live' }, check: { outcome: 'found', checkedAt: now.toISOString() } },
      check: { outcome: 'found', verified: true, createdDelivery: true },
    })
    expect(m.readDeliveryVerification).toHaveBeenCalledTimes(2)
    expect(m.checkEditSpecDomainPinned).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['denied', 403, 'DENIED'],
    ['not_found', 404, 'NOT_FOUND'],
    ['ineligible', 409, 'CONFLICT'],
    ['domain_unverified', 409, 'DOMAIN_UNVERIFIED'],
    ['too_soon', 429, 'TOO_SOON'],
  ])('honors a write-time %s after fetching', async (kind, status, code) => {
    m.fetchLivePage.mockResolvedValue({ outcome: 'fetch_failed', checkedAt: now })
    m.recordDeliveryVerification.mockResolvedValue({ kind })
    await expectError(await post(), status, code)
    expect(m.fetchLivePage).toHaveBeenCalledTimes(1)
    expect(m.readDeliveryVerification).toHaveBeenCalledTimes(1)
  })

  it.each(['getProfile', 'readDeliveryVerification', 'checkEditSpecDomainPinned', 'recordDeliveryVerification'] as const)(
    'maps a %s outage to 503 and logs only a fixed label', async dependency => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      m.fetchLivePage.mockResolvedValue({ outcome: 'fetch_failed', checkedAt: now })
      m[dependency].mockRejectedValue(new Error(`${spec.targetUrl} <html>Private bakery</html> ${spec.title}`))
      await expectError(await post(), 503, 'UNAVAILABLE')
      expect(log.mock.calls).toEqual([['DELIVERY_VERIFICATION_UNAVAILABLE']])
    },
  )
})
