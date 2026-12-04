import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ profile: vi.fn(), sql: vi.fn(), answerUsage: new Map<string, number>(),
  turns: new Map<string, { id: string; prompt: string; live: unknown; account: unknown; client: unknown; profile: unknown; position: number }>(),
  prompts: new Map<number, string>(), savedReply: null as unknown, savedReceipts: null as unknown,
  nextId: 0, missingTurn: false, failFinish: false, loseFinishAck: false }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ getProfile: mocks.profile }))
vi.mock('@/lib/db', () => ({ db: () => mocks.sql }))

const clientId = '11111111-1111-4111-8111-111111111111'
const accountA = '10000000-0000-4000-8000-000000000001'
const accountB = '10000000-0000-4000-8000-000000000002'
const profileId = '10000000-0000-4000-8000-000000000003'
const threadId = '55555555-5555-4555-8555-555555555555'
const position = 2
const prompt = 'PRIVATE QUESTION: What does this brand do?'
const reply = 'PRIVATE MODEL REPLY'
/** Prior turns returned by the history read; empty means a fresh conversation. */
let historyRows: unknown[] = []
let outbound: ReturnType<typeof vi.fn>
let info: ReturnType<typeof vi.spyOn>
let warn: ReturnType<typeof vi.spyOn>
let error: ReturnType<typeof vi.spyOn>
const body = (platforms = ['gemini-flash'], overrides: Record<string, unknown> = {}) => (
  { prompt, platforms, language: 'zh-HK', threadId, position, ...overrides })
const attachedSourceId = '33333333-3333-4333-8333-333333333333'
const attachRow = {
  id: attachedSourceId, label: 'Approved brand facts', version_id: '44444444-4444-4444-8444-444444444444',
  version_number: 2, content_hash: 'b'.repeat(64),
  content: { schemaVersion: 1, entries: [{ question: 'Which flour?', answer: 'Rice flour.' }] },
}

function answerQuota(strings: TemplateStringsArray, values: unknown[]) {
  if (!strings.join('').includes('studio_live_weekly_usage')) return undefined
  const [accountId, brandId, week, count, cap] = values as [string, string, string, number, number]
  const key = `${accountId}:${brandId}:${week}`
  const current = mocks.answerUsage.get(key) ?? 0
  if (current + count > cap) return [{ allowed: false, answer_count: current }]
  const next = current + count
  mocks.answerUsage.set(key, next)
  return [{ allowed: true, answer_count: next }]
}

function defaultSql(strings: TemplateStringsArray, ...values: unknown[]) {
  const text = strings.join('')
  // Mock only the SQL boundary. Real ownership queries, CAS, projections and
  // provider client run above this stateful in-memory table.
  if (text.includes('select u.id, u.prompt, u.live')) {
    if (mocks.missingTurn) return []
    const [thread, position, account, client, profile] = values
    const key = JSON.stringify([thread, position, account, client, profile])
    if (!mocks.turns.has(key)) mocks.turns.set(key, {
      id: `66666666-6666-4666-8666-${String(++mocks.nextId).padStart(12, '0')}`,
      prompt: mocks.prompts.get(Number(position)) ?? prompt, live: null,
      account, client, profile, position: Number(position),
    })
    return [{ ...structuredClone(mocks.turns.get(key)!), reply: mocks.savedReply, receipts: mocks.savedReceipts }]
  }
  if (text.includes('update studio_thread_turns set live')) {
    const finish = text.includes("live->>'token'")
    const [encoded, id, ...rest] = values
    const [account, client, profile] = finish ? rest : rest.slice(1)
    const row = [...mocks.turns.values()].find(value => value.id === id && value.account === account && value.client === client && value.profile === profile)
    if (!row) return []
    const current = row.live as { token?: string; state?: string } | null
    if (finish ? current?.token !== rest[3] || current?.state !== 'pending' : row.live !== null || row.prompt !== rest[0]) return []
    if (finish && mocks.failFinish) throw Error('completion storage unavailable')
    row.live = JSON.parse(String(encoded))
    if (finish && mocks.loseFinishAck) { mocks.loseFinishAck = false; throw Error('acknowledgement lost') }
    return [{ id: row.id }]
  }
  if (text.includes('from studio_threads t')) return [{ id: threadId }]
  if (text.includes('from studio_thread_turns')) {
    if (historyRows.length) return [...historyRows].reverse()
    const [, account, client, profile, before] = values
    return [...mocks.turns.values()].filter(row => row.account === account && row.client === client && row.profile === profile && row.position < Number(before))
      .sort((a, b) => b.position - a.position).slice(0, 10).map(row => ({ position: row.position, prompt: row.prompt, live: structuredClone(row.live) }))
  }
  const quota = answerQuota(strings, values)
  if (quota) return quota
  if (text.includes('as used')) return [{ used: 0 }]
  return [{ id: clientId, brand_name: 'Example Brand' }]
}

function attachSql(row: typeof attachRow | null) {
  return (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('')
    if (text.includes('from client_sources s') && text.includes('v.version_number = s.latest_version')) return row ? [row] : []
    return defaultSql(strings, ...values)
  }
}

async function send(input: unknown = body(), id = clientId, raw = false) {
  const { POST } = await import('@/app/api/dashboard/clients/[clientId]/studio/answer/route')
  const response = await POST(new Request('https://app.example/api/studio', { method: 'POST', body: raw ? input as string : JSON.stringify(input) }), { params: Promise.resolve({ clientId: id }) })
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  return response
}

function completion(finish = 'stop') {
  return Response.json({ id: prompt, model: reply, usage: { prompt_tokens: 10, completion_tokens: 20, cost: 0.001 },
    choices: [{ finish_reason: finish, message: { content: reply, annotations: [
      { type: 'url_citation', url_citation: { url: 'https://source.example/article', title: 'Source' } },
      { type: 'url_citation', url_citation: { url: 'http://127.0.0.1/private' } },
    ] } }] })
}

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO_LIVE', '1')
  vi.stubEnv('FEATURE_PULSE_GROUNDING', '0')
  vi.stubEnv('AISO_LLM_TASK_CALLS', '3')
  vi.stubEnv('AISO_LLM_TASK_TOKENS', '12000')
  vi.stubEnv('AISO_LLM_MAX_OUTPUT_TOKENS', '4000')
  vi.stubEnv('OPENROUTER_API_KEY', 'mock-only')
  mocks.profile.mockResolvedValue({ id: profileId, account_id: accountA, accounts: { override_plan: 'pro' } })
  mocks.answerUsage.clear()
  mocks.turns.clear(); mocks.prompts.clear(); mocks.nextId = 0
  mocks.missingTurn = false; mocks.failFinish = false; mocks.loseFinishAck = false
  mocks.savedReply = null; mocks.savedReceipts = null
  historyRows = []
  mocks.sql.mockImplementation(defaultSql)
  outbound = vi.fn(async () => completion())
  vi.stubGlobal('fetch', outbound)
  info = vi.spyOn(console, 'info').mockImplementation(() => {})
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  error = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })

it.each([['0', '1'], ['1', '0'], ['0', '0'], ['1', 'true'], ['1', undefined]])('returns 404 with no auth, SQL or outbound when flags are %s/%s', async (studio, live) => {
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', studio)
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO_LIVE', live)
  expect((await send()).status).toBe(404)
  expect(mocks.profile).not.toHaveBeenCalled()
  expect(mocks.sql).not.toHaveBeenCalled()
  expect(outbound).not.toHaveBeenCalled()
})
it('requires authentication before validating UUID or ownership', async () => {
  mocks.profile.mockResolvedValue(null)
  expect((await send(body(), 'bad')).status).toBe(401)
  expect(mocks.sql).not.toHaveBeenCalled()
  expect(outbound).not.toHaveBeenCalled()
})
it('rejects bad UUID and foreign ownership before entitlement or calls', async () => {
  expect((await send(body(), 'bad')).status).toBe(404)
  expect(mocks.sql).not.toHaveBeenCalled()
  mocks.profile.mockResolvedValue({ id: profileId, account_id: 'other', accounts: null })
  mocks.sql.mockResolvedValue([])
  expect((await send()).status).toBe(404)
  expect(mocks.sql.mock.calls[0].slice(1)).toEqual([clientId, 'other'])
  expect(outbound).not.toHaveBeenCalled()
})
it('returns UPGRADE_REQUIRED only after owned-brand lookup', async () => {
  mocks.profile.mockResolvedValue({ id: profileId, account_id: accountA, accounts: { plan: 'free' } })
  const response = await send()
  expect(response.status).toBe(403)
  expect(await response.json()).toEqual({ error: 'UPGRADE_REQUIRED' })
  expect(outbound).not.toHaveBeenCalled()
})
it.each([null, [], {}, { ...body(), prompt: '' }, { ...body(), prompt: ' '.repeat(10) },
  { ...body(), prompt: 'x'.repeat(1001) }, { ...body(), platforms: [] }, { ...body(), platforms: ['gemini'] },
  { ...body(), platforms: ['gemini-flash', 'gemini-flash'] }, { ...body(), platforms: [1] },
  { ...body(), language: 'zh-TW' }, { ...body(), language: ['en'] }, { ...body(), accountId: 'foreign' },
  { ...body(), attachedSourceId: 'not-a-uuid' }, { ...body(), attachedSourceId: { id: attachedSourceId } },
  { ...body(), threadId: 'not-a-uuid' }, { ...body(), threadId: undefined },
  { ...body(), position: -1 }, { ...body(), position: 1.5 }, { ...body(), position: 50 }, { ...body(), position: 51 }, { ...body(), position: '2' },
])('rejects invalid input %# without outbound', async input => {
  const response = await send(input)
  expect(response.status).toBe(400)
  expect(await response.json()).toEqual({ error: 'INVALID_STUDIO_INPUT' })
  expect(outbound).not.toHaveBeenCalled()
})
it('bounds actual bytes and rejects malformed JSON at stable 400', async () => {
  for (const text of ['{bad', ' '.repeat(4097), JSON.stringify({ ...body(), prompt: '文'.repeat(1000), extra: 'x'.repeat(1500) })]) {
    expect((await send(text, clientId, true)).status).toBe(400)
  }
  expect(outbound).not.toHaveBeenCalled()
})
it('accepts only Basic plan Gemini, without altering entitlement logic', async () => {
  mocks.profile.mockResolvedValue({ id: profileId, account_id: accountA, accounts: { override_plan: 'basic' } })
  expect((await send(body(['gpt-4o']))).status).toBe(400)
  expect(outbound).not.toHaveBeenCalled()
  expect((await send()).status).toBe(200)
  expect(outbound).toHaveBeenCalledTimes(1)
})
it('fails closed when the brand-week LIVE allowance is already spent', async () => {
  // The cap is a fixed business rule (10 per brand per week), not an env knob:
  // the only way to be refused is for this brand's counter to be at the cap.
  const week = (await import('@/lib/conversation-studio/live-quota')).studioWeek()
  mocks.answerUsage.set(`${accountA}:${clientId}:${week}`, 10)
  const response = await send()
  expect(response.status).toBe(429)
  expect(await response.json()).toEqual({ error: 'STUDIO_QUOTA_EXCEEDED' })
  expect(outbound).not.toHaveBeenCalled()
})
it('reserves the entire fan-out budget before sending anything', async () => {
  vi.stubEnv('AISO_LLM_TASK_CALLS', '1')
  const response = await send(body(['gemini-flash', 'gpt-4o']))
  expect(response.status).toBe(429)
  expect(await response.json()).toEqual({ error: 'STUDIO_BUDGET_EXCEEDED' })
  expect(outbound).not.toHaveBeenCalled()
})
it('reserves token budget before the provider and clamps each completion', async () => {
  vi.stubEnv('AISO_LLM_TASK_TOKENS', '100')
  expect((await send()).status).toBe(429)
  expect(outbound).not.toHaveBeenCalled()
  vi.stubEnv('AISO_LLM_MAX_OUTPUT_TOKENS', '50')
  const response = await send()
  expect(response.status).toBe(200)
  const options = outbound.mock.calls[0][1] as RequestInit
  expect(JSON.parse(options.body as string).max_tokens).toBe(50)
  expect(options.signal).toBeInstanceOf(AbortSignal)
})
it('sends one localized question, preserves safe citations and logs only studio metadata', async () => {
  const response = await send()
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ quota: { cap: 10, remaining: 9, scope: 'brand' }, answers: [{
    platform: 'gemini-flash', coverage: 'present', answer: reply, finishReason: 'stop', grounding: 'none',
    searchEvidence: { requested: 'none', execution: 'unknown' }, citations: [{ url: 'https://source.example/article', title: 'Source' }],
  }] })
  const sent = JSON.parse((outbound.mock.calls[0][1] as RequestInit).body as string)
  expect(sent.messages).toHaveLength(2)
  expect(sent.messages[0].content).toContain('zh-HK')
  expect(sent.messages[0].content).toContain('Example Brand')
  expect(sent.messages[1]).toEqual({ role: 'user', content: prompt })
  expect(sent.messages[0].content).toContain('Do not claim access to anything outside this discussion, such as other threads, brand databases, or records you were not given.')
  expect(sent.messages[0].content).not.toContain('your visible conversation history')
  expect(sent.messages[0].content).not.toContain('studio_attached_source')
  expect(sent.plugins).toBeUndefined()
  expect(info).toHaveBeenCalledWith(expect.objectContaining({ event: 'openrouter_usage', label: 'studio.answer', promptTokens: 10 }))
  expect(JSON.stringify([info.mock.calls, warn.mock.calls, error.mock.calls])).not.toMatch(/PRIVATE QUESTION|PRIVATE MODEL/)
})
it('attaches only the explicitly selected usable source as fenced data', async () => {
  mocks.sql.mockImplementation(attachSql(attachRow))
  const response = await send({ ...body(), attachedSourceId })
  expect(response.status).toBe(200)
  const data = await response.json()
  expect(data.attachment).toMatchObject({
    sourceId: attachedSourceId, label: 'Approved brand facts', versionId: attachRow.version_id,
    versionNumber: 2, contentHash: attachRow.content_hash, entriesIncluded: 1, entriesTotal: 1, truncated: false,
  })
  const sent = JSON.parse((outbound.mock.calls[0][1] as RequestInit).body as string)
  expect(sent.messages).toHaveLength(2)
  expect(sent.messages[0].content).toContain('Example Brand')
  expect(sent.messages[0].content).toContain('the only explicitly attached source body available')
  expect(sent.messages[0].content).toContain('<studio_attached_source')
  expect(sent.messages[0].content).toContain('Which flour?')
  expect(sent.messages[0].content).toContain('Rice flour.')
  expect(sent.messages[1]).toEqual({ role: 'user', content: prompt })
  const sourceCall = mocks.sql.mock.calls.find(call => call[0].join('').includes('from client_sources s'))!
  const text = sourceCall[0].join('?')
  expect(text).toMatch(/s\.account_id = \? and s\.client_id = \?/)
  expect(text).toMatch(/s\.agent_use_allowed = true/)
  expect(text).toMatch(/s\.revoked_at is null/)
  expect(text).toMatch(/v\.approved_at is not null/)
  expect(sourceCall.slice(1)).toEqual([accountA, clientId, attachedSourceId])
})
it.each(['foreign', 'unapproved', 'revoked', 'not-agent-usable'])('rejects a %s source before any provider call', async () => {
  mocks.sql.mockImplementation(attachSql(null))
  const response = await send({ ...body(), attachedSourceId })
  expect(response.status).toBe(404)
  expect(await response.json()).toEqual({ error: 'STUDIO_ATTACH_UNAVAILABLE' })
  expect(outbound).not.toHaveBeenCalled()
})
it('still stops LIVE when the brand-week allowance is spent, even with a source attached', async () => {
  const week = (await import('@/lib/conversation-studio/live-quota')).studioWeek()
  mocks.answerUsage.set(`${accountA}:${clientId}:${week}`, 10)
  mocks.sql.mockImplementation(attachSql(attachRow))
  const response = await send({ ...body(), attachedSourceId })
  expect(response.status).toBe(429)
  expect(await response.json()).toEqual({ error: 'STUDIO_QUOTA_EXCEEDED' })
  expect(outbound).not.toHaveBeenCalled()
})
it('honours the attach inject budget and reports truncation in metadata', async () => {
  const entries = Array.from({ length: 20 }, (_, index) => ({ question: `Q${index}`, answer: 'A'.repeat(1000) }))
  mocks.sql.mockImplementation(attachSql({ ...attachRow, content: { schemaVersion: 1, entries } }))
  const data = await (await send({ ...body(), attachedSourceId })).json()
  expect(data.attachment).toMatchObject({ entriesTotal: 20, truncated: true })
  expect(data.attachment.entriesIncluded).toBeLessThan(20)
  expect(data.attachment.characters).toBeLessThanOrEqual(8000)
  const sent = JSON.parse((outbound.mock.calls[0][1] as RequestInit).body as string)
  expect(sent.messages[0].content).toContain('Q0')
  expect(sent.messages[0].content.length).toBeLessThan(9000)
})
it('keeps partial and total failures explicit and charges attempted calls without retry', async () => {
  outbound.mockResolvedValueOnce(Response.json({ error: prompt }, { status: 503 }))
  const partial = await (await send(body(['gemini-flash', 'gpt-4o']))).json()
  expect(partial.answers.map((a: { coverage: string }) => a.coverage).sort()).toEqual(['missing', 'present'])
  expect(partial.answers.find((a: { coverage: string }) => a.coverage === 'missing')).toMatchObject({ answer: null, error: 'PROVIDER_UNAVAILABLE' })
  outbound.mockRejectedValue(new Error(prompt))
  const failed = await (await send(body(undefined, { position: 3 }))).json()
  expect(failed.answers[0]).toMatchObject({ coverage: 'missing', answer: null })
  expect(outbound).toHaveBeenCalledTimes(3)
  expect(failed.quota.remaining).toBe(7)
  expect(JSON.stringify([info.mock.calls, warn.mock.calls, error.mock.calls])).not.toContain(prompt)
})
it('meters LIVE per brand in one account and keeps another account separate', async () => {
  const week = (await import('@/lib/conversation-studio/live-quota')).studioWeek()
  mocks.answerUsage.set(`${accountA}:${clientId}:${week}`, 10)
  expect((await send()).status).toBe(429)
  expect((await send(body(), '22222222-2222-4222-8222-222222222222')).status).toBe(200)
  expect(outbound).toHaveBeenCalledTimes(1)
  mocks.profile.mockResolvedValue({ id: profileId, account_id: accountB, accounts: { override_plan: 'pro' } })
  expect((await send()).status).toBe(200)
})
it('does not borrow Pulse web-search allowance for Studio chat', async () => {
  vi.stubEnv('FEATURE_PULSE_GROUNDING', '1')
  vi.stubEnv('PULSE_GROUNDED_ANSWERS_PER_WEEK', '1')
  mocks.sql.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    if (strings.join('').includes('as used')) return [{ used: 0 }]
    return defaultSql(strings, ...values)
  })
  await send()
  await send(body(undefined, { position: 3 }))
  const requests = outbound.mock.calls.map(call => JSON.parse((call[1] as RequestInit).body as string))
  expect(requests).toHaveLength(2)
  for (const request of requests) {
    expect(request.plugins).toBeUndefined()
    expect(request.web_search_options).toBeUndefined()
  }
  expect(mocks.sql.mock.calls.some(call => call[0].join('').includes('as used'))).toBe(false)
})
it('keeps explicitly selected native search honest without consulting Pulse allowance', async () => {
  vi.stubEnv('FEATURE_PULSE_GROUNDING', '1')
  mocks.sql.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    if (strings.join('').includes('as used')) throw new Error('private DB details')
    return defaultSql(strings, ...values)
  })
  const data = await (await send(body(['perplexity-sonar', 'gemini-flash']))).json()
  expect(data.answers.map((a: { grounding: string }) => a.grounding).sort()).toEqual(['native', 'none'])
  expect(outbound.mock.calls.every(call => !JSON.parse((call[1] as RequestInit).body as string).plugins)).toBe(true)
  expect(mocks.sql.mock.calls.some(call => call[0].join('').includes('as used'))).toBe(false)
})
it('returns unavailable on SQL failure, never a false foreign-brand result', async () => {
  mocks.sql.mockRejectedValue(new Error(prompt))
  expect((await send()).status).toBe(503)
  expect(outbound).not.toHaveBeenCalled()
  expect(error).not.toHaveBeenCalled()
})

it('aborts stalled provider calls at the shared timeout with no retry', async () => {
  // Load modules before fake time so module loading does not race the clock.
  await import('@/app/api/dashboard/clients/[clientId]/studio/answer/route')
  vi.useFakeTimers()
  // Node's native AbortSignal.timeout uses internal timers, so wire its public
  // contract to fake time while keeping request.signal composition real.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), ms)
    return controller.signal
  })
  outbound.mockImplementation((_url: string, options: RequestInit) => new Promise((_resolve, reject) => {
    options.signal!.addEventListener('abort', () => reject(options.signal!.reason), { once: true })
  }))
  const pending = send()
  await vi.advanceTimersByTimeAsync(20_001)
  const response = await pending
  expect(response.status).toBe(200)
  expect((await response.json()).answers[0]).toMatchObject({ coverage: 'missing', error: 'PROVIDER_UNAVAILABLE' })
  expect(outbound).toHaveBeenCalledTimes(1)
})

it('uses the existing UTC Monday boundary for the durable brand-week', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-28T12:00:00Z'))
  const { reserveStudioAnswers, studioWeek } = await import('@/lib/conversation-studio/live-quota')
  expect(studioWeek()).toBe('2026-10-26')
  expect((await reserveStudioAnswers(accountA, clientId, 10, studioWeek())).remaining).toBe(0)
  vi.setSystemTime(new Date('2026-11-01T23:59:59Z'))
  await expect(reserveStudioAnswers(accountA, clientId, 1, studioWeek())).rejects.toThrow('STUDIO_QUOTA_EXCEEDED')
  vi.setSystemTime(new Date('2026-11-02T00:00:00Z'))
  expect(studioWeek()).toBe('2026-11-02')
  expect((await reserveStudioAnswers(accountA, clientId, 1, studioWeek())).remaining).toBe(9)
})

it("continues a thread: earlier prompts and this platform's answers become context", async () => {
  historyRows = [
    { position: 1, prompt: 'FIRST QUESTION', live: { reply: { answers: [{ platform: 'gemini-flash', answer: 'FIRST ANSWER' }], quota: { cap: 10, remaining: 9, scope: 'brand' } } } },
  ]
  const response = await send(body(undefined, { position: 2 }))
  expect(response.status).toBe(200)
  const sent = JSON.parse((outbound.mock.calls[0][1] as RequestInit).body as string)
  expect(sent.messages).toHaveLength(4)
  expect(sent.messages[1]).toEqual({ role: 'user', content: 'FIRST QUESTION' })
  expect(sent.messages[2]).toEqual({ role: 'assistant', content: 'FIRST ANSWER' })
  expect(sent.messages[3]).toEqual({ role: 'user', content: prompt })
  expect(sent.messages[0].content).toContain('earlier messages for follow-up context')
  expect(sent.messages[0].content).toContain('The earlier user and assistant messages in this discussion are your visible conversation history; use them to answer follow-ups, and you may acknowledge details the user asked you to keep in mind.')
  expect(sent.messages[0].content).toContain('Do not claim access to anything outside this discussion, such as other threads, brand databases, or records you were not given.')
  expect(sent.messages[0].content).not.toContain('Do not claim access to saved records or conversation history beyond the messages supplied here.')
})

it('answers a follow-up from the verified weekly turn even without a live reply', async () => {
  const current = { week: '2026-10-26', sovScore: 20, totalQueries: 20, brandMentions: 4 }
  const previous = { week: '2026-10-19', sovScore: 50, totalQueries: 20, brandMentions: 10 }
  const comparison = { status: 'matched', platform: 'perplexity-sonar', question: '哪間麵包店提供無麩質選擇？',
    current: { id: '12345678-1234-4123-8123-123456789abc', week: current.week, mentioned: false, excerpt: 'Shop B.' },
    previous: { id: 'abcdef12-1234-4123-8123-123456789abc', week: previous.week, mentioned: true, excerpt: 'Shop A.' } }
  const weekly = { status: 'ready', selectedWeek: current.week, current, previous, comparison }
  historyRows = [
    { position: 1, prompt: 'Weekly report', live: null, weekly_pulse: weekly, receipts: [{ kind: 'compose', id: null, records: 2, truncated: false, digest: 'a'.repeat(64) }] },
    { position: 2, prompt: 'Legacy turn', live: null, weekly_pulse: { ...weekly, current: { ...current, sovScore: 99.99 } }, receipts: null },
  ]
  const prompt = '是哪條問題？'
  mocks.prompts.set(3, prompt)
  expect((await send(body(undefined, { position: 3, prompt }))).status).toBe(200)
  const messages = JSON.parse((outbound.mock.calls[0][1] as RequestInit).body as string).messages
  const history = messages.find((message: { role: string }) => message.role === 'assistant').content
  expect(history).toContain(comparison.question)
  expect(history).toContain(comparison.current.id)
  expect(history).toContain(comparison.previous.id)
  expect(history).toContain('"sovScore":20')
  expect(history).toContain('"sovScore":50')
  expect(history).not.toContain('99.99')
  expect(messages.at(-1)).toEqual({ role: 'user', content: prompt })
  expect(outbound).toHaveBeenCalledTimes(1)
})

it("rejects a thread that is not this principal's own without spending quota", async () => {
  mocks.sql.mockImplementation((strings: TemplateStringsArray, ...values: unknown[]) => {
    if (strings.join('').includes('from studio_threads t')) return []
    return defaultSql(strings, ...values)
  })
  const response = await send()
  expect(response.status).toBe(404)
  expect(await response.json()).toEqual({ error: 'NOT_FOUND' })
  expect(outbound).not.toHaveBeenCalled()
})

it('caps replayed history so a long thread cannot grow input tokens without bound', async () => {
  historyRows = Array.from({ length: 6 }, (_, index) => ({
    position: index + 1,
    prompt: 'x'.repeat(2_000),
    live: { reply: { answers: [{ platform: 'gemini-flash', answer: 'y'.repeat(2_000) }], quota: { cap: 10, remaining: 9, scope: 'brand' } } },
  }))
  expect((await send(body(undefined, { position: 7 }))).status).toBe(200)
  const sent = JSON.parse((outbound.mock.calls[0][1] as RequestInit).body as string)
  // The 8,000-char window holds exactly two clipped pairs (4 x 2,000 chars).
  expect(sent.messages.slice(1, -1)).toHaveLength(4)
  expect(sent.messages.slice(1, -1).every((message: { content: string }) => message.content.length <= 2_001)).toBe(true)
})

it('claims concurrent answer requests once and replays the persisted completion without quota spend', async () => {
  let entered!: () => void, release!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  const gate = new Promise<void>(resolve => { release = resolve })
  outbound.mockImplementation(async () => { entered(); await gate; return completion() })
  const first = send(); await started
  const second = await send()
  expect(second.status).toBe(409); expect(await second.json()).toEqual({ error: 'STUDIO_ANSWER_PENDING' })
  expect(outbound).toHaveBeenCalledTimes(1)
  release()
  const response = await first, original = await response.json()
  expect(response.status).toBe(200)
  expect((await send()).status).toBe(200)
  expect(await (await send()).json()).toEqual(original)
  expect(outbound).toHaveBeenCalledTimes(1)
  expect([...mocks.answerUsage.values()]).toEqual([1])
  const { projectManagedAnswer } = await import('@/lib/conversation-studio/live-store')
  expect(projectManagedAnswer([...mocks.turns.values()][0].live)).toEqual({ answerState: 'complete', live: { reply: original } })
  expect(JSON.stringify(projectManagedAnswer([...mocks.turns.values()][0].live))).not.toMatch(/signature|token|origin/)
})
it('the actual stored assistant completion becomes the next turn model context', async () => {
  expect((await send()).status).toBe(200)
  mocks.prompts.set(3, 'Explain your previous answer.')
  expect((await send(body(undefined, { position: 3, prompt: 'Explain your previous answer.' }))).status).toBe(200)
  const messages = JSON.parse((outbound.mock.calls[1][1] as RequestInit).body as string).messages
  expect(messages.slice(1)).toEqual([{ role: 'user', content: prompt }, { role: 'assistant', content: reply }, { role: 'user', content: 'Explain your previous answer.' }])
})
it('binds the exact persisted current prompt and rejects nonexistent turns before any spend', async () => {
  expect((await send(body(undefined, { prompt: 'A different unpersisted question' }))).status).toBe(409)
  mocks.missingTurn = true
  expect((await send()).status).toBe(404)
  expect(outbound).not.toHaveBeenCalled(); expect(mocks.answerUsage.size).toBe(0)
})
it('does not spend for a brand removed from the Studio rollout', async () => {
  vi.stubEnv('STUDIO_ROLLOUT_CLIENT_IDS', '22222222-2222-4222-8222-222222222222')
  expect((await send()).status).toBe(404)
  expect(mocks.sql).not.toHaveBeenCalled(); expect(outbound).not.toHaveBeenCalled()
})
it('a completed claim rejects changed model selection without replacing the answer', async () => {
  expect((await send()).status).toBe(200)
  expect((await send(body(['gpt-4o']))).status).toBe(409)
  expect(outbound).toHaveBeenCalledTimes(1); expect([...mocks.answerUsage.values()]).toEqual([1])
})
it('reconciles a lost database completion acknowledgement from the committed row', async () => {
  mocks.loseFinishAck = true
  expect((await send()).status).toBe(200)
  expect((await send()).status).toBe(200)
  expect(outbound).toHaveBeenCalledTimes(1)
})
it('does not return a false completion or regenerate when completion storage is unavailable', async () => {
  mocks.failFinish = true
  const first = await send()
  expect(first.status).toBe(409); expect(await first.json()).toEqual({ error: 'STUDIO_ANSWER_UNKNOWN' })
  expect((await send()).status).toBe(409)
  vi.useFakeTimers(); vi.setSystemTime(new Date(Date.now() + 91_000))
  const unknown = await send()
  expect(await unknown.json()).toEqual({ error: 'STUDIO_ANSWER_UNKNOWN' })
  expect(outbound).toHaveBeenCalledTimes(1); expect([...mocks.answerUsage.values()]).toEqual([1])
})
it('persists one charged provider failure and replays it rather than retrying the paid call', async () => {
  outbound.mockRejectedValue(new Error('private transport failure'))
  const first = await send(), result = await first.json()
  expect(result.answers[0].coverage).toBe('missing')
  expect(await (await send()).json()).toEqual(result)
  expect((([...mocks.turns.values()][0].live) as { state: string }).state).toBe('failed')
  expect(outbound).toHaveBeenCalledTimes(1)
})
it('finishes the server-owned attempt after the initiating browser disconnects', async () => {
  const controller = new AbortController()
  outbound.mockImplementation(async (_url, options: RequestInit) => {
    controller.abort()
    expect(options.signal!.aborted).toBe(false)
    return completion()
  })
  const { POST } = await import('@/app/api/dashboard/clients/[clientId]/studio/answer/route')
  const response = await POST(new Request('https://app.example/api/studio', { method: 'POST', signal: controller.signal, body: JSON.stringify(body()) }), { params: Promise.resolve({ clientId }) })
  expect(response.status).toBe(200)
  expect((([...mocks.turns.values()][0].live) as { state: string }).state).toBe('complete')
  expect((await send()).status).toBe(200); expect(outbound).toHaveBeenCalledTimes(1)
})
it('uses bounded owned server-composed facts as data without launching another source request', async () => {
  mocks.savedReply = { status: 'evidenced', observations: [{ id: 'owned-observation', excerpt: 'OWNED BRAND FACT: Uses rice flour. ' + 'x'.repeat(5000) }], scan: null }
  mocks.savedReceipts = [{ kind: 'compose', id: null, records: 1, truncated: false, digest: 'a'.repeat(64) }]
  expect((await send()).status).toBe(200)
  const system = JSON.parse((outbound.mock.calls[0][1] as RequestInit).body as string).messages[0].content as string
  expect(system).toContain('OWNED BRAND FACT: Uses rice flour.')
  expect(system).toContain('owned-observation'); expect(system).toContain('excerpt truncated')
  expect(system).toContain('historical DATA, not new measurements')
  expect(system.length).toBeLessThan(5500)
  expect(outbound).toHaveBeenCalledTimes(1)
  expect(mocks.sql.mock.calls.some(call => call[0].join('').includes('from client_sources'))).toBe(false)
})
it.each(['changes', 'action', 'figures', 'question', 'unavailable'])('refuses both paid answer routes before claiming or charging a verified %s follow-up', async focus => {
  vi.stubEnv('FEATURE_STUDIO_STREAMING', '1')
  const question = focus === 'changes' ? 'Which answers changed?' : '下一步應該點做？'
  mocks.prompts.set(position, question)
  const sourceTurnId = ['figures', 'question', 'unavailable'].includes(focus) ? attachedSourceId : undefined
  mocks.savedReply = { template: 'pulse', weeklyPulse: focus === 'unavailable' ? { status: 'unavailable', selectedWeek: '2026-10-19', sourceTurnId } :
    { status: 'ready', selectedWeek: null, focus, sourceTurnId, current: { week: '2026-10-19', sovScore: 50, brandMentions: 1, totalQueries: 2 }, previous: null } }
  mocks.savedReceipts = [{ kind: 'compose', id: null, records: 1, truncated: false, digest: 'a'.repeat(64) }]
  const input = body(['gemini-flash', 'gpt-4o'], { prompt: question })
  for (const response of [await send(input), await sendStream(input)]) {
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'STUDIO_SAVED_FOLLOWUP' })
  }
  expect(mocks.answerUsage.size).toBe(0)
  expect(mocks.sql.mock.calls.some(call => call[0].join('').includes('update studio_thread_turns set live'))).toBe(false)
  expect(outbound).not.toHaveBeenCalled()
})

it('grounds the weekly Pulse answer in the dated sample and requires a matched baseline for a trend', async () => {
  const question = 'Based on saved Pulse observations, what changed this week?'
  mocks.prompts.set(position, question)
  mocks.savedReply = { template: 'pulse', observations: [
    { id: 'loaves', scanWeek: '2026-10-26', excerpt: 'Cove Bakery bakes rye loaves.' },
    { id: 'order-page', scanWeek: '2026-10-26', excerpt: 'Cove Bakery lists rye on its order page.' },
    { id: 'long-extract', excerpt: 'A'.repeat(5_000) },
  ], weeklyPulse: { status: 'ready', selectedWeek: '2026-10-26',
    current: { week: '2026-10-26', sovScore: 50, brandMentions: 15, totalQueries: 44 },
    previous: { week: '2026-10-19', sovScore: 37.5, brandMentions: 9, totalQueries: 27 } } }
  mocks.savedReceipts = [{ kind: 'compose', id: null, records: 2, truncated: false, digest: 'a'.repeat(64) }]
  expect((await send(body(['gemini-flash'], { prompt: question }))).status).toBe(200)
  const system = JSON.parse((outbound.mock.calls[0][1] as RequestInit).body as string).messages[0].content as string
  expect(system).toContain('same question, platform and collection context')
  expect(system).toContain('including no change')
  expect(system).toContain('cite its observation')
  expect(system).toContain('Cove Bakery bakes rye loaves.')
  expect(system).toContain('Cove Bakery lists rye on its order page.')
  expect(system).toContain('"weeklyChangeInPercentagePoints":12.5')
  expect(system).toContain('"week":"2026-10-19"')
  expect(system).toContain('brand’s saved all-platform report rows')
  expect(system).toContain('not brandMentions divided by totalQueries')
  expect(system).toContain('Studio weekly report')
})
it('does not promote legacy browser-composed cards without receipts to verified saved facts', async () => {
  mocks.savedReply = { observations: [{ excerpt: 'UNVERIFIED LEGACY CLAIM' }] }
  expect((await send()).status).toBe(200)
  const system = JSON.parse((outbound.mock.calls[0][1] as RequestInit).body as string).messages[0].content as string
  expect(system).not.toContain('UNVERIFIED LEGACY CLAIM')
  expect(system).toContain('No reliable saved research snapshot is available')
})

// ---------------------------------------------------------------------------
// Streaming transport (FEATURE_STUDIO_STREAMING). The buffered tests above pin
// the stored contract; these pin that SSE is additive: same claim, same quota,
// same persisted envelope, same replay, and JSON for every non-stream case.
// ---------------------------------------------------------------------------

/** A provider reply delivered as SSE frames. */
function streamCompletion(frames: string[] = [
  `data: ${JSON.stringify({ model: 'google/gemini-3.8-flash', choices: [{ delta: { content: reply }, finish_reason: null }] })}\n\n`,
  `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 20, cost: 0.001 } })}\n\n`,
  'data: [DONE]\n\n',
]) {
  const encoder = new TextEncoder()
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) { for (const frame of frames) controller.enqueue(encoder.encode(frame)); controller.close() },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

async function sendStream(input: unknown = body(), id = clientId) {
  const { POST } = await import('@/app/api/dashboard/clients/[clientId]/studio/answer/route')
  return POST(new Request('https://app.example/api/studio', {
    method: 'POST', headers: { accept: 'text/event-stream', 'content-type': 'application/json' }, body: JSON.stringify(input),
  }), { params: Promise.resolve({ clientId: id }) })
}

type SseEvent = { event: string; data: unknown }
function parseSse(text: string): SseEvent[] {
  return text.split('\n\n').filter(block => block.trim()).map(block => {
    const lines = block.split('\n')
    const event = lines.find(line => line.startsWith('event:'))?.slice('event:'.length).trim() ?? ''
    const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice('data:'.length).trim()).join('\n')
    return { event, data: JSON.parse(data) }
  })
}

describe('streaming answers', () => {
  beforeEach(() => {
    vi.stubEnv('FEATURE_STUDIO_STREAMING', '1')
    // Streaming tests must receive SSE from the provider mock, not a JSON completion.
    outbound.mockImplementation(async () => streamCompletion())
  })

  it('streams deltas, then persists and returns the same reply the buffered route would', async () => {
    const response = await sendStream()
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    expect(response.headers.get('cache-control')).toContain('no-store')
    const events = parseSse(await response.text())
    expect(events[0]).toEqual({ event: 'start', data: { platforms: ['gemini-flash'] } })
    expect(events.filter(event => event.event === 'delta')).toEqual([{ event: 'delta', data: { platform: 'gemini-flash', text: reply } }])
    const done = events.at(-1)!
    expect(done.event).toBe('done')
    expect(done.data).toMatchObject({ quota: { cap: 10, remaining: 9, scope: 'brand' }, answers: [{ platform: 'gemini-flash', coverage: 'present', answer: reply, finishReason: 'stop' }] })
    // Persisted exactly as the buffered response, and replayed without a second call.
    expect((([...mocks.turns.values()][0].live) as { state: string }).state).toBe('complete')
    const replay = await send()
    expect(replay.status).toBe(200)
    expect(await replay.json()).toEqual(done.data)
    expect(outbound).toHaveBeenCalledTimes(1)
    expect([...mocks.answerUsage.values()]).toEqual([1])
  })

  it('requests a real provider stream and never exceeds the buffered token bound', async () => {
    await sendStream()
    const sent = JSON.parse((outbound.mock.calls[0][1] as RequestInit).body as string)
    expect(sent.stream).toBe(true)
    expect(sent.max_tokens).toBeLessThanOrEqual(1000)
    expect(sent.response_format).toBeUndefined()
  })

  it('falls back to buffered JSON when the streaming flag is off', async () => {
    vi.stubEnv('FEATURE_STUDIO_STREAMING', '0')
    // The buffered path must still receive a normal JSON completion.
    outbound.mockImplementation(async () => completion())
    const response = await sendStream()
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(await response.json()).toMatchObject({ answers: [{ platform: 'gemini-flash', coverage: 'present', answer: reply }] })
    expect(outbound).toHaveBeenCalledTimes(1)
  })

  it('rejects SSE requests when the LIVE flag itself is off', async () => {
    vi.stubEnv('FEATURE_CONVERSATION_STUDIO_LIVE', '0')
    const response = await sendStream()
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'Not found' })
    expect(outbound).not.toHaveBeenCalled()
  })

  it('keeps validation and quota errors on the unchanged JSON contract', async () => {
    const invalid = await sendStream({ ...body(), prompt: '' })
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toEqual({ error: 'INVALID_STUDIO_INPUT' })
    const week = (await import('@/lib/conversation-studio/live-quota')).studioWeek()
    mocks.answerUsage.set(`${accountA}:${clientId}:${week}`, 10)
    const spent = await sendStream()
    expect(spent.status).toBe(429)
    expect(await spent.json()).toEqual({ error: 'STUDIO_QUOTA_EXCEEDED' })
    expect(outbound).not.toHaveBeenCalled()
  })

  it('persists an explicit missing answer instead of delivering a partial reply as complete', async () => {
    outbound.mockResolvedValue(streamCompletion([
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'PARTIAL BUT INCOMPLETE' }, finish_reason: null }] })}\n\n`,
      `data: ${JSON.stringify({ error: { message: 'upstream dropped' } })}\n\n`,
    ]))
    const response = await sendStream()
    const events = parseSse(await response.text())
    expect(events.filter(event => event.event === 'delta')).toEqual([{ event: 'delta', data: { platform: 'gemini-flash', text: 'PARTIAL BUT INCOMPLETE' } }])
    const done = events.at(-1)!
    expect(done.event).toBe('done')
    expect(done.data).toMatchObject({ answers: [{ platform: 'gemini-flash', coverage: 'missing', answer: null, error: 'PROVIDER_UNAVAILABLE' }] })
    expect((([...mocks.turns.values()][0].live) as { state: string }).state).toBe('failed')
    expect(outbound).toHaveBeenCalledTimes(1)
  })

  it('finishes and persists the answer after the browser cancels the stream', async () => {
    const response = await sendStream()
    const reader = response.body!.getReader()
    const first = await reader.read()
    expect(new TextDecoder().decode(first.value)).toContain('event: start')
    await reader.cancel()
    for (let attempt = 0; attempt < 200; attempt++) {
      const state = ([...mocks.turns.values()][0]?.live as { state?: string } | null)?.state
      if (state === 'complete') break
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    expect((([...mocks.turns.values()][0].live) as { state: string }).state).toBe('complete')
    expect(outbound).toHaveBeenCalledTimes(1)
    expect([...mocks.answerUsage.values()]).toEqual([1])
  })
})
