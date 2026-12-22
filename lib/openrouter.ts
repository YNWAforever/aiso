import { clampOutputTokens, type TaskBudget } from '@/lib/agents/budget'
import { appOrigin } from '@/lib/app-origin'
import { citationsFromAnnotations, type ProviderCitation } from '@/lib/pulse/provider-citations'
import { groundingFor, searchEvidenceFor, type Grounding } from '@/lib/pulse/grounding'
import { pulseProviderDecision } from '@/lib/pulse/pilot/gate'
const BASE = 'https://openrouter.ai/api/v1/chat/completions'

interface Message {
  role: 'user' | 'assistant' | 'system'
  content: string
}

/** A strict JSON Schema; the root must be an object. */
export interface JsonSchemaFormat {
  name: string
  schema: Record<string, unknown>
}

/**
 * Which surface made the call, so the usage log attributes spend per feature
 * rather than per model (several surfaces share Haiku). Required, and a closed
 * list, so a new call site can neither forget it nor misspell it.
 */
export type CallLabel =
  | 'studio.answer'
  | 'improve.recommendations'
  | 'check.factual_density'
  | 'check.topical_authority'
  | 'fix.pack'
  | 'fix.rewrite_chunks'
  | 'fix.cluster_map'
  | 'fix.content_brief'
  | 'onboarding.seed_questions'
  | 'onboarding.brand_draft'
  | 'brand.name_suggestions'
  | 'pulse.platform'
  | 'pulse.answer_analysis'
  | 'pulse.suggest_questions'
  | 'report.summary_polish'
  | 'monthly_report.narrative_draft'
  | 'outreach.draft_questions'
  | 'outreach.page_judge'
  | 'outreach.pitch_writer'

interface CallOptions {
  onEvidence?:(evidence:import('@/lib/pulse/runs/schema').ProviderEvidence)=>void
  label: CallLabel
  model: string
  messages: Message[]
  maxTokens?: number
  temperature?: number
  signal?: AbortSignal
  responseFormat?: JsonSchemaFormat
  /**
   * Ask for a web-grounded answer through OpenRouter's `web` plugin (native
   * search for OpenAI, Anthropic and Google models). Costs extra per call, so
   * Pulse and Studio ask only via lib/pulse/grounding.ts's allowance.
   */
  webSearch?: boolean
}

/** Results per web search. OpenRouter's default; fixed so cost does not drift. */
const WEB_SEARCH_MAX_RESULTS = 5

// Callers that pass no signal would otherwise wait indefinitely. vercel.json
// caps the scan route at 60s and fix at 30s, so an unbounded call can consume
// the whole budget and take the surrounding request down with it.
const DEFAULT_TIMEOUT_MS = 30_000

export async function callOpenRouter(options: CallOptions): Promise<string> {
  const evidence=await callOpenRouterWithEvidence(options);options.onEvidence?.(evidence);return evidence.answer
}

/** The chat-completions body shared by the buffered and streaming calls. */
function completionBody({ model, messages, maxTokens = 2000, responseFormat, webSearch, temperature }: CallOptions) {
  return {
    model, max_tokens: clampOutputTokens(maxTokens), messages,
    ...(temperature!==undefined && Number.isFinite(temperature) && temperature>=0 && temperature<=2 ? {temperature} : {}),
    // Structured outputs: the provider enforces the schema, so a caller no longer
    // depends on the model echoing a schema written out in prose.
    // require_parameters stops OpenRouter routing to a provider that would
    // silently ignore response_format.
    ...(responseFormat && {
      response_format: {
        type: 'json_schema',
        json_schema: { name: responseFormat.name, strict: true, schema: responseFormat.schema },
      },
      provider: { require_parameters: true },
    }),
    // Low search context is the cheapest native-search tier; citations come
    // back as message.annotations either way.
    // web_search_options is not sent to OpenAI models: OpenAI's chat API
    // accepts it only on its *-search-preview models, and openai/gpt-4o
    // answered every request carrying it with a 400 (production,
    // 2026-10-10). The plugin alone still searches.
    ...(webSearch && {
      plugins: [{ id: 'web', max_results: WEB_SEARCH_MAX_RESULTS }],
      ...(!model.startsWith('openai/') && { web_search_options: { search_context_size: 'low' } }),
    }),
  }
}

function openRouterHeaders(apiKey: string) {
  return {
    'Authorization': `Bearer ${apiKey}`,
    'HTTP-Referer': appOrigin(),
    'X-Title': 'Fimmick AISO',
    'Content-Type': 'application/json',
  }
}

export class OpenRouterRateLimit extends Error {
  readonly retryAt: Date
  constructor(header: string | null) {
    super('OpenRouter request failed (HTTP 429)')
    const now = Date.now()
    const retry = header && /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header ?? '')
    this.retryAt = new Date(Number.isFinite(retry) && retry > now && retry <= 8.64e15 ? retry : now + 60_000)
  }
}

export async function callOpenRouterWithEvidence({ label, model, messages, maxTokens = 2000, signal, responseFormat, webSearch, temperature }: CallOptions): Promise<import('@/lib/pulse/runs/schema').ProviderEvidence> {
  const fail = (fields: Record<string, unknown>) => console.error({ event: 'openrouter_failed', label, model, ...fields })

  // Checked here rather than left to a 401: an empty key is a deployment fault,
  // and naming it is the difference between one log search and three weeks of
  // silent fallbacks.
  // Pulse collection and classification carry the Phase 8 gate at the last
  // provider boundary: paused/invalid states never reach fetch, and an active
  // pilot uses only Gemini Flash without web search and the dedicated key.
  const policy = pulseProviderDecision(label, model, webSearch === true)
  if (policy.action === 'deny') {
    fail({ reason: 'pulse_guard', code: policy.code })
    throw new Error(policy.code)
  }
  const apiKey = policy.apiKey ?? process.env.OPENROUTER_API_KEY
  if (!apiKey) {
    fail({ reason: 'missing_api_key' })
    throw new Error('OPENROUTER_API_KEY is not set')
  }

  const requestSignal = signal ?? AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(BASE, {
      method: 'POST',
      headers: openRouterHeaders(apiKey),
      // Clamped, never raised. The ceiling is deployer-configured and applies here
      // rather than at each call site, so a caller cannot opt out by forgetting.
      body: JSON.stringify(completionBody({ label, model, messages, maxTokens, signal, responseFormat, webSearch, temperature })),
      signal: requestSignal,
    })
  } catch (error) {
    const timeout = error instanceof DOMException && error.name === 'TimeoutError'
    fail({ reason: timeout ? 'timeout' : 'network' })
    throw new Error(timeout ? 'OpenRouter request timed out' : 'OpenRouter request failed')
  }

  if (!res.ok) {
    // Upstreams can echo prompts even inside a JSON error.message. Do not read,
    // retain as a cause, or log any error body.
    await res.body?.cancel().catch(() => {})
    fail({ reason: 'http_error', status: res.status })
    if (res.status === 429) throw new OpenRouterRateLimit(res.headers.get('retry-after'))
    throw new Error(`OpenRouter request failed (HTTP ${res.status})`)
  }

  let data: CompletionMetadata & { choices?: Array<{ message?: { content?: unknown; annotations?: unknown } }> }
  try {
    data = await res.json()
  } catch {
    // OpenRouter sends 200 headers at once and keeps a non-streaming request
    // alive with whitespace while the model works, so a deadline usually lands
    // here, mid-body, rather than in fetch(). Logged as invalid_json, every slow
    // Gemini answer looked like a malformed response (production, 2026-12-15).
    if (requestSignal.aborted) {
      fail({ reason: 'timeout', phase: 'body' })
      throw new Error('OpenRouter request timed out')
    }
    fail({ reason: 'invalid_json' })
    throw new Error('OpenRouter returned invalid JSON')
  }
  const content = data?.choices?.[0]?.message?.content
  const finishReason = str(data?.choices?.[0]?.finish_reason)
  const incomplete = label === 'pulse.platform' && finishReason !== null && finishReason !== 'stop'
  // Failed completions retain numeric usage for spend accounting, but no
  // upstream-supplied identifiers that could echo private request content.
  logUsage(label, model, typeof content === 'string' && content.trim() && !incomplete
    ? data : { usage: data?.usage, choices: [{ finish_reason: finishReason }] })
  if (typeof content !== 'string' || !content.trim()) {
    fail({ reason: 'no_content', finishReason: safeFinishReason(data?.choices?.[0]?.finish_reason) })
    throw new Error('OpenRouter returned no content')
  }
  if (incomplete) {
    fail({ reason: 'incomplete_content', finishReason: safeFinishReason(finishReason) })
    throw new Error('OpenRouter returned incomplete content')
  }
  return { answer: content, actualModel: str(data.model), requestId: str(data.id),
    promptTokens: tokens(data.usage?.prompt_tokens), completionTokens: tokens(data.usage?.completion_tokens),
    costUsd: num(data.usage?.cost), httpStatus: res.status,
    searchEvidence:searchEvidenceFor(webSearch?'web':model.startsWith('perplexity/')?'native':'none',data.usage),
    providerCitations: citationsFromAnnotations(data?.choices?.[0]?.message?.annotations), providerFinishReason: finishReason?.slice(0,64) ?? null }
}

/**
 * Streaming variant of `callOpenRouterWithEvidence`.
 *
 * The SSE body is consumed incrementally and every content delta is handed to
 * `onDelta` so a caller can render it before the completion is durable. The
 * returned evidence is the same shape as the buffered call: the full assembled
 * answer plus usage/citations, so persistence and logging stay identical.
 *
 * Deliberately no automatic retry and no silent buffered fallback: a provider
 * that rejects `stream: true` is an explicit failure for that platform, the same
 * way a failed buffered call is. Retrying here would spend twice for one answer
 * and break the Studio guarantee that an attempted provider call is never
 * silently re-dispatched.
 */
export async function callOpenRouterWithEvidenceStream(
  options: CallOptions,
  onDelta: (delta: string) => void,
): Promise<import('@/lib/pulse/runs/schema').ProviderEvidence> {
  const { label, model, signal, webSearch, responseFormat } = options
  const fail = (fields: Record<string, unknown>) => console.error({ event: 'openrouter_failed', label, model, ...fields })
  if (responseFormat) throw new Error('streaming does not support response_format')

  const policy = pulseProviderDecision(label, model, webSearch === true)
  if (policy.action === 'deny') {
    fail({ reason: 'pulse_guard', code: policy.code })
    throw new Error(policy.code)
  }
  const apiKey = policy.apiKey ?? process.env.OPENROUTER_API_KEY
  if (!apiKey) {
    fail({ reason: 'missing_api_key' })
    throw new Error('OPENROUTER_API_KEY is not set')
  }

  let res: Response
  try {
    res = await fetch(BASE, {
      method: 'POST',
      headers: openRouterHeaders(apiKey),
      // include_usage asks for the final chunk to carry token/cost accounting;
      // the assembled answer, not the chunk shape, is what callers persist.
      body: JSON.stringify({ ...completionBody(options), stream: true, stream_options: { include_usage: true } }),
      signal: signal ?? AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    })
  } catch (error) {
    const timeout = error instanceof DOMException && error.name === 'TimeoutError'
    fail({ reason: timeout ? 'timeout' : 'network' })
    throw new Error(timeout ? 'OpenRouter request timed out' : 'OpenRouter request failed')
  }

  if (!res.ok || !res.body) {
    await res.body?.cancel().catch(() => {})
    fail({ reason: 'http_error', status: res.status })
    throw new Error(`OpenRouter request failed (HTTP ${res.status})`)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let answer = ''
  let finishReason: string | null = null
  let actualModel: string | null = null
  let requestId: string | null = null
  let usage: CompletionMetadata['usage']
  const annotations: unknown[] = []
  let done = false

  try {
    outer: for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      buffer += decoder.decode(chunk.value, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline !== -1) {
        // SSE lines end with \n or \r\n, and OpenRouter may send comment lines.
        const line = buffer.slice(0, newline).replace(/\r$/, '')
        buffer = buffer.slice(newline + 1)
        newline = buffer.indexOf('\n')
        if (!line || line.startsWith(':')) continue
        if (!line.startsWith('data:')) continue
        const payload = line.slice('data:'.length).trim()
        if (payload === '[DONE]') {
          done = true
          break outer
        }
        let frame: {
          id?: unknown
          model?: unknown
          usage?: CompletionMetadata['usage']
          error?: unknown
          choices?: Array<{ finish_reason?: unknown; delta?: { content?: unknown; annotations?: unknown }; message?: { annotations?: unknown } }>
        }
        try {
          frame = JSON.parse(payload)
        } catch {
          continue
        }
        if (frame?.error) {
          fail({ reason: 'stream_error' })
          throw new Error('OpenRouter stream returned an error')
        }
        actualModel ??= str(frame.model)
        requestId ??= str(frame.id)
        if (frame.usage) usage = frame.usage
        const choice = frame.choices?.[0]
        const delta = choice?.delta?.content
        if (typeof delta === 'string' && delta) {
          answer += delta
          onDelta(delta)
        }
        for (const annotation of (choice?.delta?.annotations as unknown[] | undefined) ?? []) annotations.push(annotation)
        for (const annotation of (choice?.message?.annotations as unknown[] | undefined) ?? []) annotations.push(annotation)
        finishReason = str(choice?.finish_reason) ?? finishReason
      }
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    if (error instanceof Error && error.message === 'OpenRouter stream returned an error') throw error
    const timeout = error instanceof DOMException && error.name === 'TimeoutError'
    fail({ reason: timeout ? 'timeout' : 'stream_interrupted' })
    throw new Error(timeout ? 'OpenRouter request timed out' : 'OpenRouter stream interrupted')
  } finally {
    reader.releaseLock?.()
  }

  // A stream that ends without [DONE] or a finish reason is not a completion.
  logUsage(label, model, { usage, choices: [{ finish_reason: finishReason }] })
  if (!answer.trim()) {
    fail({ reason: 'no_content', finishReason: safeFinishReason(finishReason) })
    throw new Error('OpenRouter returned no content')
  }
  if (!done && finishReason === null) {
    fail({ reason: 'stream_incomplete' })
    throw new Error('OpenRouter returned an incomplete stream')
  }
  return { answer, actualModel, requestId,
    promptTokens: tokens(usage?.prompt_tokens), completionTokens: tokens(usage?.completion_tokens),
    costUsd: num(usage?.cost), httpStatus: res.status,
    searchEvidence: searchEvidenceFor(webSearch ? 'web' : model.startsWith('perplexity/') ? 'native' : 'none', usage),
    providerCitations: citationsFromAnnotations(annotations), providerFinishReason: finishReason?.slice(0, 64) ?? null }
}

const FINISH_REASONS = new Set(['stop', 'length', 'content_filter', 'tool_calls', 'error', 'cancelled'])

const safeFinishReason = (value: unknown): string | null => typeof value === 'string' && FINISH_REASONS.has(value) ? value : null

type CompletionMetadata = {
  id?: unknown
  model?: unknown
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; cost?: unknown; server_tool_use?:{web_search_requests?:unknown} }
  choices?: Array<{ finish_reason?: unknown }>
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null)
const tokens = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 2147483647 ? value : null)
const str = (value: unknown): string | null => (typeof value === 'string' ? value : null)

/**
 * One metadata line per completion, so spend and truncation are visible at all.
 *
 * Never the prompt or the reply: both carry customer page text. `finishReason:
 * 'length'` means the reply hit max_tokens and was cut off, and every caller
 * parses and falls back on failure, so without this line a truncation is
 * indistinguishable from a model that answered badly. `generationId` looks the
 * call up in OpenRouter's /api/v1/generation; `costUsd` is logged when
 * OpenRouter includes it and null otherwise.
 */
function logUsage(label: CallLabel, model: string, data: CompletionMetadata | null | undefined): void {
  const finishReason = safeFinishReason(data?.choices?.[0]?.finish_reason)
  const entry = {
    event: 'openrouter_usage',
    label,
    model,
    // Studio logs fixed requested models and numeric usage only. Provider IDs
    // and model strings are untrusted and could echo the private question/reply.
    servedBy: label === 'studio.answer' ? null : str(data?.model),
    generationId: label === 'studio.answer' ? null : str(data?.id),
    promptTokens: tokens(data?.usage?.prompt_tokens),
    completionTokens: tokens(data?.usage?.completion_tokens),
    costUsd: num(data?.usage?.cost),
    finishReason,
  }
  if (finishReason === 'length') console.warn({ ...entry, event: 'openrouter_truncated' })
  else console.info(entry)
}

const PLATFORMS = [
  { platform: 'perplexity-sonar',     model: 'perplexity/sonar' },
  { platform: 'perplexity-sonar-pro', model: 'perplexity/sonar-pro' },
  { platform: 'gpt-4o',               model: 'openai/gpt-4o' },
  { platform: 'claude-haiku',         model: 'anthropic/claude-haiku-4-5' },
  { platform: 'gemini-flash',         model: 'google/gemini-3.8-flash' },
]
// A retired or mistyped id fails every call to that platform, and
// callMultiPlatform drops failures, so the only symptom is a platform that
// quietly stops recording answers. `google/gemini-flash-2.0` was never a valid
// OpenRouter id and did exactly that -- to the only platform the Basic plan
// has. Check a new id first: GET https://openrouter.ai/api/v1/models/<id>/endpoints
// must return a non-empty `endpoints` list, not merely a 200.

export const PLATFORM_KEYS = PLATFORMS.map(p => p.platform)

// Google AI Overviews are collected through SerpApi and are deliberately NOT
// part of this list: it is not an OpenRouter model, so the fan-out must never
// include it. The Pulse manifest adds it separately (lib/pulse/manifest.ts).

export function modelVariantsFor(platforms: readonly string[]) {
  return PLATFORMS.filter(p => platforms.includes(p.platform)).map(p => ({ ...p }))
}

/**
 * Fans a prompt out across platforms, concurrently.
 *
 * `only` restricts the set, so a plan is billed for the platforms it actually
 * grants. It takes the keys in PLATFORM_KEYS — **not** an account's
 * `features.platform_access`, which is a different vocabulary sharing no key
 * with this one, so passing it raw selects nothing and the caller silently does
 * no work. Translate with `runtimePlatformsFor` in lib/pulse/platforms.ts.
 *
 * Omitting `only` queries all five, which is the right default for callers that
 * are not per-account.
 */
export type PlatformAnswer = {
  platform: string
  answer: string
  providerCitations: ProviderCitation[] | null
  grounding: Grounding
  searchEvidence?:import('@/lib/pulse/grounding').SearchEvidence
  requestedModel?:string
  providerEvidence?:import('@/lib/pulse/runs/schema').ProviderEvidence
}

export async function callMultiPlatform(
  messages: Message[],
  maxTokens: number | ((platform: string) => number) = 1000,
  only?: readonly string[],
  budget?: TaskBudget,
  options: { webSearch?: boolean } = {},
): Promise<PlatformAnswer[]> {
  // Only OpenRouter platforms; Google AI Overviews are collected by the Pulse
  // producer through SerpApi and never enter this fan-out.
  const selected = only ? PLATFORMS.filter(p => only.includes(p.platform)) : PLATFORMS
  // A fan-out is N calls for one unit of work, which no per-call ceiling bounds.
  // Reserved up front so an over-budget fan-out is never dispatched at all --
  // reserving afterwards would spend first and complain second.
  const limitFor = (platform: string) => typeof maxTokens === 'function' ? maxTokens(platform) : maxTokens
  if (budget) for (const { platform } of selected) budget.reserve(limitFor(platform))
  const results = await Promise.allSettled(
    selected.map(async ({ platform, model }): Promise<PlatformAnswer> => {
      // Perplexity searches by itself; the others search only when asked.
      const grounding = groundingFor(platform, options.webSearch === true)
      // `model` already tells the platforms apart in the log.
      const evidence = await callOpenRouterWithEvidence({ label: 'pulse.platform', model, messages, maxTokens: limitFor(platform), webSearch: grounding === 'web' })
      return { platform, answer: evidence.answer, providerCitations: evidence.providerCitations ?? null, grounding,searchEvidence:evidence.searchEvidence??undefined,providerEvidence:evidence,requestedModel:model }
    }),
  )
  const answers = results
    .filter((r): r is PromiseFulfilledResult<PlatformAnswer> => r.status === 'fulfilled')
    .map(r => r.value)
  return answers
}
