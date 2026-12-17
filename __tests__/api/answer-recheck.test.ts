import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnswerRecheckView } from '@/lib/pulse/recheck/contract'

const m = vi.hoisted(() => ({
  getProfile: vi.fn(),
  getServerSession: vi.fn(),
  readAnswerRecheck: vi.fn(),
  createAnswerRecheck: vi.fn(),
  wakeAcceptedPulse: vi.fn(),
  after: vi.fn(),
  fetch: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/server', () => ({ after: m.after }))
vi.mock('@/lib/auth', () => ({ getProfile: m.getProfile }))
vi.mock('@/lib/neon-auth', () => ({ getServerSession: m.getServerSession }))
vi.mock('@/lib/pulse/recheck/store', () => ({
  readAnswerRecheck: m.readAnswerRecheck,
  createAnswerRecheck: m.createAnswerRecheck,
}))
vi.mock('@/lib/pulse/runs/continuation', () => ({ wakeAcceptedPulse: m.wakeAcceptedPulse }))

import { GET, POST } from '@/app/api/clients/[clientId]/work-items/[workItemId]/versions/[versionId]/answer-recheck/route'

const accountId = 'a1000000-0000-4000-8000-000000000001'
const actorId = 'b1000000-0000-4000-8000-000000000001'
const clientId = 'c1000000-0000-4000-8000-000000000001'
const itemId = 'd1000000-0000-4000-8000-000000000001'
const versionId = 'e1000000-0000-4000-8000-000000000001'
const liveCheckId = 'f1000000-0000-4000-8000-000000000001'
const requestId = '11000000-0000-4000-8000-000000000001'
const runId = '21000000-0000-4000-8000-000000000001'
const recheckId = '31000000-0000-4000-8000-000000000001'
const observationId = '41000000-0000-4000-8000-000000000001'
const contentHash = 'a'.repeat(64)
const planFingerprint = 'b'.repeat(64)
const checkedAt = '2026-12-17T00:59:00.000000Z'
const createdAt = '2026-12-17T01:00:00.000000Z'
const scope = { accountId, actorId, clientId, itemId, versionId }
const input = { contentHash, liveCheckId, planFingerprint, requestId }

const previewView: AnswerRecheckView = {
  versionId,
  contentHash,
  planFingerprint,
  block: null,
  canStart: true,
  status: 'none',
  expectedAnswers: 1,
  platforms: ['gemini-flash'],
  confirmed: { liveCheckId, checkedAt },
  recheck: null,
  counts: { matched: 0, changed: 0, awaiting: 1, incomplete: 0, notComparable: 0 },
  subjects: [{
    ordinal: 1,
    question: 'Which bakery is nearest?',
    platform: 'gemini-flash',
    state: 'awaiting',
    reason: null,
    baseline: {
      observationId,
      runId: null,
      week: '2026-12-14',
      recordedAt: '2026-12-15T00:00:00.000000Z',
      mentioned: true,
    },
    followUp: null,
  }],
}

const persistedView: AnswerRecheckView = {
  ...previewView,
  planFingerprint: null,
  canStart: false,
  status: 'queued',
  recheck: { id: recheckId, runId, createdAt, updatedAt: createdAt },
}

const routeUrl = `https://aiso.example/api/clients/${clientId}/work-items/${itemId}/versions/${versionId}/answer-recheck`
type IdOverrides = Partial<{ clientId: string; itemId: string; versionId: string }>
const context = (overrides: IdOverrides = {}) => ({
  params: Promise.resolve({
    clientId: (overrides.clientId ?? clientId).toUpperCase(),
    workItemId: (overrides.itemId ?? itemId).toUpperCase(),
    versionId: (overrides.versionId ?? versionId).toUpperCase(),
  }),
})
const get = (overrides: IdOverrides = {}, query = '') =>
  GET(new Request(`${routeUrl}${query}`, { method: 'GET' }), context(overrides))
const postRaw = (body?: string, overrides: IdOverrides = {}) =>
  POST(new Request(routeUrl, body === undefined ? { method: 'POST' } : { method: 'POST', body }), context(overrides))
const post = (body: unknown = input, overrides: IdOverrides = {}) =>
  postRaw(JSON.stringify(body), overrides)

async function expectError(responseOrPromise: Response | Promise<Response>, status: number, code: string) {
  const response = await responseOrPromise
  expect(response.status).toBe(status)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toEqual({ error: `ANSWER_RECHECK_${code}` })
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', '1')
  vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
  m.getProfile.mockResolvedValue({ id: actorId, account_id: accountId })
  m.getServerSession.mockResolvedValue({ data: null, error: null })
  m.readAnswerRecheck.mockResolvedValue({ kind: 'ok', value: previewView })
  m.createAnswerRecheck.mockResolvedValue({ kind: 'created', value: persistedView, runId })
  m.after.mockImplementation(() => {})
  m.fetch.mockImplementation(() => { throw new Error('Network access is not expected') })
  vi.stubGlobal('fetch', m.fetch)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('answer recheck API', () => {
  it.each([
    ['empty flag', '', '1'],
    ['non-literal truthy flag', 'true', '1'],
    ['whitespace-padded flag', ' 1', '1'],
    ['pulse_attempts off', '1', '0'],
    ['pulse_attempts empty', '1', ''],
  ])('keeps both handlers dark before dependencies for %s', async (_name, recheckFlag, attemptsFlag) => {
    vi.stubEnv('FEATURE_PULSE_ANSWER_RECHECK', recheckFlag)
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', attemptsFlag)
    await expectError(get({ clientId: 'bad-id' }), 404, 'NOT_FOUND')
    await expectError(postRaw('{', { clientId: 'bad-id' }), 404, 'NOT_FOUND')
    for (const mock of Object.values(m)) expect(mock).not.toHaveBeenCalled()
  })

  it('returns 401 for an unauthenticated session before store access', async () => {
    m.getProfile.mockResolvedValue(null)
    await expectError(get(), 401, 'UNAUTHENTICATED')
    await expectError(post(), 401, 'UNAUTHENTICATED')
    expect(m.getProfile).toHaveBeenCalledTimes(2)
    expect(m.readAnswerRecheck).not.toHaveBeenCalled()
    expect(m.createAnswerRecheck).not.toHaveBeenCalled()
    expect(m.after).not.toHaveBeenCalled()
    expect(m.wakeAcceptedPulse).not.toHaveBeenCalled()
    expect(m.fetch).not.toHaveBeenCalled()
  })

  it('returns 403 for a signed-in user without an active profile', async () => {
    m.getProfile.mockResolvedValue(null)
    m.getServerSession.mockResolvedValue({ data: { user: { id: actorId } }, error: null })
    await expectError(get(), 403, 'DENIED')
    await expectError(post(), 403, 'DENIED')
    expect(m.readAnswerRecheck).not.toHaveBeenCalled()
    expect(m.createAnswerRecheck).not.toHaveBeenCalled()
    expect(m.after).not.toHaveBeenCalled()
    expect(m.wakeAcceptedPulse).not.toHaveBeenCalled()
    expect(m.fetch).not.toHaveBeenCalled()
  })

  it.each(['getProfile', 'getServerSession'] as const)(
    'maps a %s outage to 503 without logging session details',
    async dependency => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      m.getProfile.mockResolvedValue(null)
      const privateError = new Error('Bearer secret-token https://private.example/path RAW_ANSWER_SENTINEL')
      if (dependency === 'getProfile') m.getProfile.mockRejectedValue(privateError)
      else m.getServerSession.mockResolvedValue({ data: null, error: privateError })
      await expectError(get(), 503, 'UNAVAILABLE')
      await expectError(post(), 503, 'UNAVAILABLE')
      expect(log.mock.calls).toEqual([['ANSWER_RECHECK_UNAVAILABLE'], ['ANSWER_RECHECK_UNAVAILABLE']])
      expect(m.readAnswerRecheck).not.toHaveBeenCalled()
      expect(m.createAnswerRecheck).not.toHaveBeenCalled()
      expect(m.after).not.toHaveBeenCalled()
      expect(m.wakeAcceptedPulse).not.toHaveBeenCalled()
      expect(m.fetch).not.toHaveBeenCalled()
    },
  )

  it('maps malformed server-owned identity to unavailable rather than caller input', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getProfile.mockResolvedValue({ id: 'bad-id', account_id: accountId })
    await expectError(get(), 503, 'UNAVAILABLE')
    expect(log.mock.calls).toEqual([['ANSWER_RECHECK_UNAVAILABLE']])
    expect(m.readAnswerRecheck).not.toHaveBeenCalled()
  })

  it('returns the scoped view on GET without writes, wakes, or network calls', async () => {
    const response = await get({}, '?accountId=foreign&rawAnswer=secret')
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toEqual({ answerRecheck: previewView })
    expect(m.readAnswerRecheck).toHaveBeenCalledExactlyOnceWith(scope)
    expect(m.createAnswerRecheck).not.toHaveBeenCalled()
    expect(m.after).not.toHaveBeenCalled()
    expect(m.wakeAcceptedPulse).not.toHaveBeenCalled()
    expect(m.fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['denied', 403, 'DENIED'],
    ['not_found', 404, 'NOT_FOUND'],
  ] as const)('maps a scoped read returning %s without writes', async (kind, status, code) => {
    m.readAnswerRecheck.mockResolvedValue({ kind })
    await expectError(get(), status, code)
    expect(m.createAnswerRecheck).not.toHaveBeenCalled()
    expect(m.after).not.toHaveBeenCalled()
    expect(m.wakeAcceptedPulse).not.toHaveBeenCalled()
    expect(m.fetch).not.toHaveBeenCalled()
  })

  it.each(['read', 'create'] as const)(
    'maps a %s outage to 503 with only a fixed safe log',
    async operation => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      const privateError = new Error(
        'https://www.bakery.example/private RAW_ANSWER_SENTINEL provider-body-sentinel Bearer secret-token Which bakery?',
      )
      if (operation === 'read') m.readAnswerRecheck.mockRejectedValue(privateError)
      else m.createAnswerRecheck.mockRejectedValue(privateError)
      await expectError(operation === 'read' ? get() : post(), 503, 'UNAVAILABLE')
      expect(log.mock.calls).toEqual([['ANSWER_RECHECK_UNAVAILABLE']])
      expect(JSON.stringify(log.mock.calls)).not.toMatch(
        /RAW_ANSWER|provider-body|secret-token|bakery|private\.example/i,
      )
      expect(m.after).not.toHaveBeenCalled()
      expect(m.wakeAcceptedPulse).not.toHaveBeenCalled()
      expect(m.fetch).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['client', { clientId: 'bad-id' }],
    ['work item', { itemId: 'bad-id' }],
    ['version', { versionId: 'not-a-uuid' }],
  ] as const)('rejects a malformed %s id for both handlers before store access', async (_name, overrides) => {
    await expectError(get(overrides), 400, 'INVALID_INPUT')
    await expectError(post(input, overrides), 400, 'INVALID_INPUT')
    expect(m.readAnswerRecheck).not.toHaveBeenCalled()
    expect(m.createAnswerRecheck).not.toHaveBeenCalled()
    expect(m.after).not.toHaveBeenCalled()
    expect(m.wakeAcceptedPulse).not.toHaveBeenCalled()
    expect(m.fetch).not.toHaveBeenCalled()
  })

  const duplicateExact = `{"contentHash":"${'c'.repeat(64)}","contentHash":"${contentHash}","liveCheckId":"${liveCheckId}","planFingerprint":"${planFingerprint}","requestId":"${requestId}"}`
  const duplicateDecoded = `{"content\\u0048ash":"${'c'.repeat(64)}","contentHash":"${contentHash}","liveCheckId":"${liveCheckId}","planFingerprint":"${planFingerprint}","requestId":"${requestId}"}`

  it.each([
    ['malformed JSON', '{'],
    ['empty body', ''],
    ['missing body', undefined],
    ['whitespace-only body', ' \r\n\t '],
    ['missing key', JSON.stringify({ contentHash, liveCheckId, planFingerprint })],
    ['extra key', JSON.stringify({ ...input, accountId })],
    ['duplicate key', duplicateExact],
    ['duplicate decoded key', duplicateDecoded],
    ['non-string content hash', JSON.stringify({ ...input, contentHash: 123 })],
    ['uppercase content hash', JSON.stringify({ ...input, contentHash: contentHash.toUpperCase() })],
    ['short content hash', JSON.stringify({ ...input, contentHash: 'a' })],
    ['non-string plan fingerprint', JSON.stringify({ ...input, planFingerprint: 1 })],
    ['uppercase plan fingerprint', JSON.stringify({ ...input, planFingerprint: planFingerprint.toUpperCase() })],
    ['short plan fingerprint', JSON.stringify({ ...input, planFingerprint: 'b' })],
    ['invalid live check UUID', JSON.stringify({ ...input, liveCheckId: 'not-a-uuid' })],
    ['invalid request UUID', JSON.stringify({ ...input, requestId: 'ffffffff-ffff-ffff-ffff-ffffffffffff' })],
    ['top-level array', JSON.stringify([input])],
    ['malformed array', `[${JSON.stringify(input)},]`],
    ['top-level null', 'null'],
    ['oversized body', JSON.stringify(input).padEnd(1025, ' ')],
  ] as const)('rejects %s before store access', async (_name, body) => {
    await expectError(postRaw(body), 400, 'INVALID_INPUT')
    expect(m.readAnswerRecheck).not.toHaveBeenCalled()
    expect(m.createAnswerRecheck).not.toHaveBeenCalled()
    expect(m.after).not.toHaveBeenCalled()
    expect(m.wakeAcceptedPulse).not.toHaveBeenCalled()
    expect(m.fetch).not.toHaveBeenCalled()
  })

  it('accepts escaped decoded keys and values, whitespace, and normalizes UUID casing', async () => {
    const body = ` \r\n { "content\\u0048ash" : "\\u0061${contentHash.slice(1)}", "liveCheckId" : "${liveCheckId.toUpperCase()}", "planFingerprint" : "${planFingerprint}", "requestId" : "${requestId.toUpperCase()}" } \t `
    const response = await postRaw(body)
    expect(response.status).toBe(201)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toEqual({ answerRecheck: persistedView })
    expect(m.createAnswerRecheck).toHaveBeenCalledExactlyOnceWith(scope, input)
  })

  it('accepts exactly 1024 bytes and rejects 1025 bytes', async () => {
    const base = JSON.stringify(input)
    const accepted = base.padEnd(1024, ' ')
    expect(new TextEncoder().encode(accepted).byteLength).toBe(1024)
    expect((await postRaw(accepted)).status).toBe(201)
    await expectError(postRaw(base.padEnd(1025, ' ')), 400, 'INVALID_INPUT')
    expect(m.createAnswerRecheck).toHaveBeenCalledTimes(1)
  })

  it('creates once, returns 201, and schedules the wake only after the response is handed off', async () => {
    const response = await post()
    expect(response.status).toBe(201)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toEqual({ answerRecheck: persistedView })
    expect(m.createAnswerRecheck).toHaveBeenCalledExactlyOnceWith(scope, input)
    expect(m.after).toHaveBeenCalledTimes(1)
    expect(m.wakeAcceptedPulse).not.toHaveBeenCalled()
    expect(m.fetch).not.toHaveBeenCalled()
    expect(m.createAnswerRecheck.mock.invocationCallOrder[0])
      .toBeLessThan(m.after.mock.invocationCallOrder[0])

    await m.after.mock.calls[0][0]()
    expect(m.wakeAcceptedPulse).toHaveBeenCalledExactlyOnceWith({ accountId, clientId, runId })
    expect(m.fetch).not.toHaveBeenCalled()
  })

  it('returns a replay as 200 without scheduling another wake', async () => {
    m.createAnswerRecheck.mockResolvedValue({ kind: 'replayed', value: persistedView, runId })
    const response = await post()
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toEqual({ answerRecheck: persistedView })
    expect(m.createAnswerRecheck).toHaveBeenCalledExactlyOnceWith(scope, input)
    expect(m.after).not.toHaveBeenCalled()
    expect(m.wakeAcceptedPulse).not.toHaveBeenCalled()
    expect(m.fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['denied', 403, 'DENIED'],
    ['not_found', 404, 'NOT_FOUND'],
    ['not_open', 409, 'NOT_OPEN'],
    ['conflict', 409, 'CONFLICT'],
    ['quota_exceeded', 429, 'QUOTA_EXCEEDED'],
  ] as const)('maps create %s to the fixed error without waking', async (kind, status, code) => {
    m.createAnswerRecheck.mockResolvedValue({ kind })
    await expectError(post(), status, code)
    expect(m.createAnswerRecheck).toHaveBeenCalledExactlyOnceWith(scope, input)
    expect(m.after).not.toHaveBeenCalled()
    expect(m.wakeAcceptedPulse).not.toHaveBeenCalled()
    expect(m.fetch).not.toHaveBeenCalled()
  })

  it('keeps the committed 201 receipt when wake registration fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.after.mockImplementation(() => {
      throw new Error('private question https://private.example RAW_ANSWER_SENTINEL')
    })
    const response = await post()
    expect(response.status).toBe(201)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toEqual({ answerRecheck: persistedView })
    expect(log.mock.calls).toEqual([['ANSWER_RECHECK_WAKE_UNAVAILABLE']])
    expect(m.wakeAcceptedPulse).not.toHaveBeenCalled()
    expect(m.fetch).not.toHaveBeenCalled()
  })
})
