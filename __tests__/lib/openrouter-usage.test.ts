import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { callMultiPlatform, callOpenRouter, callOpenRouterWithEvidence } from '@/lib/openrouter'

// Distinctive so a leak into the log line cannot be missed.
const PROMPT = 'PROMPT-TEXT-customer-page-content'
const REPLY = 'REPLY-TEXT-model-answer'

function completion(overrides: Record<string, unknown> = {}) {
  return {
    id: 'gen-123',
    model: 'anthropic/claude-4.5-haiku-20251001',
    choices: [{ finish_reason: 'stop', message: { content: REPLY } }],
    usage: { prompt_tokens: 120, completion_tokens: 45, total_tokens: 165, cost: 0.00042 },
    ...overrides,
  }
}

// A fresh Response per call: a body can be read only once, so sharing one
// would fail every call after the first in a fan-out.
function respondWith(body: unknown) {
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response(JSON.stringify(body), { status: 200 })))
}

function call() {
  return callOpenRouter({
    label: 'fix.rewrite_chunks',
    model: 'anthropic/claude-haiku-4-5',
    messages: [{ role: 'user', content: PROMPT }],
  })
}

let info: ReturnType<typeof vi.spyOn>
let warn: ReturnType<typeof vi.spyOn>
let error: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  info = vi.spyOn(console, 'info').mockImplementation(() => {})
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  error = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('callOpenRouter usage logging', () => {

  it('retains bounded provider annotations with public links, not URLs inferred from answer text', async () => {
    const annotations = [
      {type:'url_citation', url_citation:{url:'https://source.example/article',title:'Primary source'}},
      {type:'url_citation', url_citation:{url:'https://source.example/article',title:'Duplicate'}},
      ...['javascript:alert(1)','https://user:secret@example.com/','http://127.0.0.1/','http://[::1]/','https://example.internal/'].map(url=>({type:'url_citation',url_citation:{url}})),
      {type:'other', url_citation:{url:'https://ignored.example/'}}, null,
    ]
    respondWith(completion({choices:[{finish_reason:'stop',message:{content:REPLY+' https://text.example/',annotations}}]}))
    const evidence=await callOpenRouterWithEvidence({label:'pulse.platform',model:'requested/model',messages:[]})
    expect(evidence).toMatchObject({providerCitations:[{url:'https://source.example/article',title:'Primary source'}],providerFinishReason:'stop',searchEvidence:{requested:'none',execution:'unknown',basis:'request-only'}})
  })

  it('distinguishes absent annotations from an explicitly empty annotation list', async () => {
    respondWith(completion())
    expect(await callOpenRouterWithEvidence({label:'pulse.platform',model:'model',messages:[]})).toMatchObject({providerCitations:null})
    respondWith(completion({choices:[{message:{content:REPLY,annotations:[]}}]}))
    expect(await callOpenRouterWithEvidence({label:'pulse.platform',model:'model',messages:[]})).toMatchObject({providerCitations:[]})
  })

  it('bounds citation payloads and leaves invalid usage unknown', async () => {
    respondWith(completion({usage:{prompt_tokens:-2,completion_tokens:1.5,cost:-0.1},choices:[{message:{content:REPLY,
      annotations:Array.from({length:70},(_,i)=>({type:'url_citation',url_citation:{url:`https://source.example/${i}`,title:'x'.repeat(1000)}}))}}]}))
    const evidence=await callOpenRouterWithEvidence({label:'pulse.platform',model:'model',messages:[]})
    expect(evidence).toMatchObject({promptTokens:null,completionTokens:null,costUsd:null})
    expect(evidence.providerCitations).toHaveLength(50)
    expect(evidence.providerCitations?.[0].title?.length).toBe(300)
  })

  it('bounds canonical citation URLs after Unicode percent encoding',async()=>{
    respondWith(completion({choices:[{message:{content:REPLY,annotations:Array.from({length:50},(_,i)=>({
      type:'url_citation',url_citation:{url:`https://source.example/${i}/`+'文'.repeat(4000),title:'Unicode path'},
    }))}}]}))
    const evidence=await callOpenRouterWithEvidence({label:'pulse.platform',model:'model',messages:[]})
    expect(evidence.providerCitations).toEqual([])
    expect(evidence.answer).toBe(REPLY)
  })

  it('returns served model, request and usage evidence for durable attempts',async()=>{
    respondWith(completion())
    expect(await callOpenRouterWithEvidence({label:'pulse.platform',model:'requested/model',messages:[{role:'user',content:PROMPT}]}))
      .toEqual({searchEvidence:{requested:'none',execution:'unknown',basis:'request-only'},answer:REPLY,actualModel:'anthropic/claude-4.5-haiku-20251001',requestId:'gen-123',promptTokens:120,completionTokens:45,costUsd:0.00042,httpStatus:200,providerCitations:null,providerFinishReason:'stop'})
    respondWith({choices:[{message:{content:REPLY}}]})
    expect(await callOpenRouterWithEvidence({label:'pulse.platform',model:'requested/model',messages:[{role:'user',content:PROMPT}]}))
      .toMatchObject({actualModel:null,requestId:null,costUsd:null})
  })

  it('logs one metadata line per completion and still returns the reply', async () => {
    respondWith(completion())

    await expect(call()).resolves.toBe(REPLY)

    expect(info).toHaveBeenCalledTimes(1)
    expect(info).toHaveBeenCalledWith({
      event: 'openrouter_usage',
      label: 'fix.rewrite_chunks',
      model: 'anthropic/claude-haiku-4-5',
      servedBy: 'anthropic/claude-4.5-haiku-20251001',
      generationId: 'gen-123',
      promptTokens: 120,
      completionTokens: 45,
      costUsd: 0.00042,
      finishReason: 'stop',
    })
    expect(warn).not.toHaveBeenCalled()
  })

  it('never logs the prompt or the reply', async () => {
    respondWith(completion())

    await call()

    const logged = JSON.stringify([...info.mock.calls, ...warn.mock.calls])
    expect(logged).not.toContain(PROMPT)
    expect(logged).not.toContain(REPLY)
  })

  it('warns when the reply was cut off at max_tokens', async () => {
    // The failure this exists for: callers parse the reply and fall back on a
    // parse error, so a truncated reply otherwise looks like a bad answer.
    respondWith(completion({ choices: [{ finish_reason: 'length', message: { content: '{"rewritten":"half' } }] }))

    await call()

    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'openrouter_truncated', label: 'fix.rewrite_chunks', finishReason: 'length' }),
    )
    expect(info).not.toHaveBeenCalled()
  })

  it('logs nulls rather than failing the call when metadata is missing', async () => {
    respondWith({ choices: [{ message: { content: REPLY } }] })

    await expect(call()).resolves.toBe(REPLY)

    expect(info).toHaveBeenCalledWith({
      event: 'openrouter_usage',
      label: 'fix.rewrite_chunks',
      model: 'anthropic/claude-haiku-4-5',
      servedBy: null,
      generationId: null,
      promptTokens: null,
      completionTokens: null,
      costUsd: null,
      finishReason: null,
    })
  })

  it('labels every call of a platform fan-out, distinguished by model', async () => {
    respondWith(completion())

    await callMultiPlatform([{ role: 'user', content: PROMPT }], 500, ['gpt-4o', 'claude-haiku'])

    const lines = info.mock.calls.map((args: unknown[]) => args[0] as { label: string; model: string })
    expect(lines.map((line: { label: string }) => line.label)).toEqual(['pulse.platform', 'pulse.platform'])
    expect(lines.map((line: { model: string }) => line.model).sort()).toEqual(['anthropic/claude-haiku-4-5', 'openai/gpt-4o'])
  })

})

describe('callOpenRouter failure logging', () => {
  it.each(['', '  \n\t'])('rejects blank output so a worker can record a failed attempt (%j)', async content => {
    respondWith(completion({choices:[{message:{content}}]}))
    await expect(call()).rejects.toThrow('OpenRouter returned no content')
  })

  it.each(['length','content_filter'])('rejects incomplete Pulse samples instead of counting them as observations: %s', async finish_reason => {
    respondWith(completion({choices:[{finish_reason,message:{content:'A partial answer'}}]}))
    await expect(callOpenRouterWithEvidence({label:'pulse.platform',model:'model',messages:[]})).rejects.toThrow('OpenRouter returned incomplete content')
  })
  // Every caller catches a failed call and substitutes a default, so without a
  // line here a missing or revoked key is silent. It was: production ran three
  // weeks with every scan's c18/c19 on fallback values and nothing in the logs.
  const failure = (fields: Record<string, unknown>) => ({
    event: 'openrouter_failed',
    label: 'fix.rewrite_chunks',
    model: 'anthropic/claude-haiku-4-5',
    ...fields,
  })

  it('logs missing_api_key and never sends the request when the key is unset', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', '')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(call()).rejects.toThrow('OPENROUTER_API_KEY is not set')

    expect(fetchMock).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledWith(failure({ reason: 'missing_api_key' }))
  })

  it('logs only reason and status for an HTTP error', async () => {
    const body = JSON.stringify({ error: { message: 'No auth credentials found', code: 401 } })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status: 401 })))

    await expect(call()).rejects.toThrow('OpenRouter request failed (HTTP 401)')

    expect(error).toHaveBeenCalledWith(failure({ reason: 'http_error', status: 401 }))
    expect(info).not.toHaveBeenCalled()
  })

  it('does not expose a non-JSON provider body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('upstream down', { status: 502 })))

    await expect(call()).rejects.toThrow('OpenRouter request failed (HTTP 502)')

    expect(error).toHaveBeenCalledWith(failure({ reason: 'http_error', status: 502 }))
  })

  it('omits provider diagnostics that could echo credentials or page text', async () => {
    const body = JSON.stringify({ error: {
      code: 'invalid_schema', message: 'test-key ' + 'x'.repeat(300),
      metadata: { raw: JSON.stringify({ error: { message: PROMPT, type: 'invalid_request_error' } }) },
    } })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status: 400 })))
    await expect(call()).rejects.toThrow('OpenRouter request failed (HTTP 400)')
    expect(error).toHaveBeenCalledWith(failure({ reason: 'http_error', status: 400 }))
    expect(JSON.stringify(error.mock.calls)).not.toContain('test-key')
    expect(JSON.stringify(error.mock.calls)).not.toContain(PROMPT)
  })

  it('ignores malformed error codes instead of logging arbitrary objects', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: { code: { request: PROMPT }, message: 'Provider returned error' },
    }), { status: 400 })))
    await expect(call()).rejects.toThrow('OpenRouter request failed (HTTP 400)')
    expect(error).toHaveBeenCalledWith(failure({ reason: 'http_error', status: 400 }))
  })

  it('logs timeout and network failures apart', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('signal timed out', 'TimeoutError')))
    await expect(call()).rejects.toThrow('OpenRouter request timed out')
    expect(error).toHaveBeenLastCalledWith(failure({ reason: 'timeout' }))

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')))
    await expect(call()).rejects.toThrow('OpenRouter request failed')
    expect(error).toHaveBeenLastCalledWith(failure({ reason: 'network' }))
  })

  // Production, 2026-12-15: OpenRouter answers a non-streaming request with 200
  // headers at once and keeps the connection alive with whitespace while the
  // model works, so fetch() resolves long before the body is complete. Gemini
  // 3.8 Flash (1,500-2,500 completion tokens with thinking) can still be writing
  // when Pulse's provider deadline aborts. The abort then surfaces from
  // res.json(), and every such deadline was logged as `invalid_json`, at a
  // constant ~40 s after each /api/cron/pulse request started.
  it('logs a deadline that lands while the 200 body is still arriving as a timeout, not invalid_json', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      const signal = init.signal!
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('\n         \n'))
          // undici errors the body stream with the signal's reason on abort.
          signal.addEventListener('abort', () => controller.error(signal.reason), { once: true })
        },
      })
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })
    }))
    const deadline = new AbortController()
    const pending = callOpenRouterWithEvidence({
      label: 'pulse.platform', model: 'google/gemini-3.8-flash',
      messages: [{ role: 'user', content: PROMPT }], signal: deadline.signal,
    })
    await new Promise(resolve => setTimeout(resolve, 0))
    deadline.abort(new DOMException('Provider deadline', 'TimeoutError'))

    await expect(pending).rejects.toThrow('OpenRouter request timed out')
    expect(error).toHaveBeenCalledWith({
      event: 'openrouter_failed', label: 'pulse.platform', model: 'google/gemini-3.8-flash',
      reason: 'timeout', phase: 'body',
    })
    expect(error).not.toHaveBeenCalledWith(expect.objectContaining({ reason: 'invalid_json' }))
  })

  it('logs invalid_json when a 200 body does not parse', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>gateway</html>', { status: 200 })))

    await expect(call()).rejects.toThrow()

    expect(error).toHaveBeenCalledWith(failure({ reason: 'invalid_json' }))
  })

  it('logs usage and no_content when a completion carries no text', async () => {
    // Tokens were still spent, so the usage line is kept.
    respondWith(completion({ choices: [{ finish_reason: 'stop', message: { content: null } }] }))

    await expect(call()).rejects.toThrow('OpenRouter returned no content')

    expect(info).toHaveBeenCalledWith(expect.objectContaining({ event: 'openrouter_usage', completionTokens: 45 }))
    expect(error).toHaveBeenCalledWith(failure({ reason: 'no_content', finishReason: 'stop' }))
  })

  it('never logs the prompt on a failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(`echo: ${PROMPT}`, { status: 400 })))

    await expect(call()).rejects.toThrow()

    expect(JSON.stringify(error.mock.calls)).not.toContain(PROMPT)
  })

  it('does not log untrusted identifiers on a malformed completion', async () => {
    respondWith({ model: PROMPT, id: PROMPT, choices: [{ finish_reason: PROMPT }], usage: { completion_tokens: 2 } })
    await expect(call()).rejects.toThrow('OpenRouter returned no content')
    expect(JSON.stringify([...info.mock.calls, ...error.mock.calls])).not.toContain(PROMPT)
    expect(info).toHaveBeenCalledWith(expect.objectContaining({ completionTokens: 2 }))
  })

  it.each(['json', 'text', 'network', 'invalid-json'] as const)('excludes synthetic customer text from %s errors and recursive formatting', async mode => {
    const { format } = await import('node:util')
    const secret = `${PROMPT} customer-private-sentinel`
    if (mode === 'network') vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error(secret, { cause: { secret } })))
    else vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      mode === 'json' ? JSON.stringify({ error: { message: secret, metadata: { raw: secret } } }) : secret,
      { status: mode === 'invalid-json' ? 200 : 400 },
    )))
    const thrown = await call().catch(error => error)
    expect(thrown).toBeInstanceOf(Error)
    expect(thrown).not.toHaveProperty('cause')
    expect(format(thrown)).not.toContain(secret)
    expect(JSON.stringify(thrown)).not.toContain(secret)
    expect(format([...error.mock.calls, ...warn.mock.calls, ...info.mock.calls])).not.toContain(secret)
  })
})
