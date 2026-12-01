// This module also runs in the standalone, opt-in monitoring probe.
export type AiOverviewConfig = { apiKey: string; locationCode: number; languageCode: string }
export type AioFailure = 'credentials_missing' | 'authentication' | 'balance' | 'cost_limit' | 'rate_limit' | 'provider_unavailable' | 'malformed' | 'timeout' | 'transport' | 'invalid_request' | 'followup_unavailable'
type Receipt = { requestId?: string; httpStatus?: number; retryAt?: Date }
type Failure = Receipt & { status: 'failed'; reason: AioFailure }
type Reference = { url: string; title: string | null }
type Result = Failure | (Receipt & {status: 'present'; text: string; references: Reference[]}) | (Receipt & {status: 'absent'})
type Json = Record<string, unknown>
const record = (v: unknown): Json | undefined => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Json : undefined
const text = (v: unknown) => typeof v === 'string' ? v.trim() : ''

// Frozen Pulse contexts use Google Ads geographic target IDs. SerpApi accepts country names and Google country codes.
const markets: Record<number, [string, string]> = {
  2344: ['Hong Kong', 'hk'], 2158: ['Taiwan', 'tw'], 2702: ['Singapore', 'sg'], 2392: ['Japan', 'jp'],
  2410: ['South Korea', 'kr'], 2840: ['United States', 'us'], 2826: ['United Kingdom', 'uk'],
  2036: ['Australia', 'au'], 2124: ['Canada', 'ca'],
}

export function aiOverviewConfig(env: Record<string, string | undefined>): AiOverviewConfig | null {
  const apiKey = env.SERPAPI_API_KEY?.trim()
  return apiKey ? { apiKey, locationCode: 2344, languageCode: 'zh-TW' } : null
}

function blockText(blocks: unknown): string[] {
  if (!Array.isArray(blocks)) return []
  return blocks.flatMap(value => {
    const block = record(value)
    if (!block) return []
    const table = Array.isArray(block.table) ? block.table.filter(Array.isArray).map(row => row.map(text).filter(Boolean).join(' | ')) : []
    return [text(block.title), text(block.subtitle), text(block.snippet), ...table, ...blockText(block.list), ...blockText(block.text_blocks)].filter(Boolean)
  })
}

function citations(values: unknown): Reference[] {
  const refs = new Map<string, Reference>()
  for (const value of Array.isArray(values) ? values : []) {
    const ref = record(value), url = text(ref?.link)
    if (/^https?:\/\//i.test(url) && URL.canParse(url) && !refs.has(url)) refs.set(url, { url, title: text(ref?.title) || null })
  }
  return [...refs.values()]
}

async function search(params: Record<string, string>, apiKey: string, signal: AbortSignal, fetchImpl: typeof fetch): Promise<Failure | (Receipt & {status:'success'; body: Json})> {
  const url = new URL('https://serpapi.com/search')
  url.search = new URLSearchParams({...params, output: 'json', api_key: apiKey}).toString()
  try {
    const response = await fetchImpl(url, {signal, redirect:'error', cache:'no-store'})
    let body: Json | undefined
    try { body = record(await response.json()) } catch (error) { if (signal.aborted) throw error }
    const metadata = record(body?.search_metadata)
    const receipt = { httpStatus: response.status, requestId: text(metadata?.id) || undefined }
    if (!response.ok) {
      let reason: AioFailure = 'invalid_request'
      if ([401,403].includes(response.status)) reason = 'authentication'
      else if (response.status === 402 || (response.status === 429 && /run out of searches|no (?:searches|credits) left|exhausted.*search|searches.*exhausted/i.test(text(body?.error)))) reason = 'balance'
      else if (response.status === 429) reason = 'rate_limit'
      else if (response.status >= 500) reason = 'transport'
      const header = response.headers.get('retry-after')
      const time = header && (/^\d+$/.test(header) ? Date.now() + Number(header)*1000 : Date.parse(header))
      return { status:'failed', reason, ...receipt, retryAt: time && Number.isFinite(new Date(time).getTime()) ? new Date(time) : undefined }
    }
    if (!body || body.error || metadata?.status !== 'Success' || !receipt.requestId) return {status:'failed', reason:'malformed', ...receipt}
    return {status:'success', body, ...receipt}
  } catch {
    return {status:'failed', reason: signal.aborted ? 'timeout' : 'transport'}
  }
}

export async function fetchAiOverview(question: string, config: AiOverviewConfig, fetchImpl: typeof fetch = fetch, callerSignal?: AbortSignal): Promise<Result> {
  const market = markets[config.locationCode]
  if (!market || !['en','zh-TW'].includes(config.languageCode) || !question.trim()) return {status:'failed', reason:'invalid_request'}
  const timeout = AbortSignal.timeout(60_000)
  const signal = callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout
  let page = await search({engine:'google', q:question, location:market[0], gl:market[1], hl:config.languageCode}, config.apiKey, signal, fetchImpl)
  if (page.status === 'failed') return page
  const firstReceipt = {requestId:page.requestId, httpStatus:page.httpStatus}
  const echoed = record(page.body.search_parameters)
  if (echoed && ((echoed.q !== undefined && echoed.q !== question) || (echoed.gl !== undefined && echoed.gl !== market[1]) ||
    (echoed.hl !== undefined && text(echoed.hl).toLowerCase() !== config.languageCode.toLowerCase()))) {
    return {status:'failed', reason:'malformed', ...firstReceipt}
  }
  if (!Object.hasOwn(page.body,'ai_overview')) {
    const organic = page.body.organic_results
    return Array.isArray(organic) && organic.some(value => text(record(value)?.title) || text(record(value)?.link))
      ? {status:'absent', ...firstReceipt} : {status:'failed', reason:'malformed', ...firstReceipt}
  }
  let overview = record(page.body.ai_overview)
  const token = text(overview?.page_token)
  if (token && !blockText(overview?.text_blocks).length) {
    page = await search({engine:'google_ai_overview', page_token:token}, config.apiKey, signal, fetchImpl)
    if (page.status === 'failed') return {...page, requestId:page.requestId ?? firstReceipt.requestId, reason:page.reason === 'rate_limit' ? 'followup_unavailable' : page.reason}
    overview = record(page.body.ai_overview)
  }
  const receipt = {requestId:page.requestId, httpStatus:page.httpStatus}
  if (overview?.error) return {status:'failed', reason:'followup_unavailable', ...receipt}
  const answer = blockText(overview?.text_blocks).join('\n')
  if (!answer) return {status:'failed', reason:'malformed', ...receipt}
  return {status:'present', text:answer, references:citations(overview?.references), ...receipt}
}

/** The free Account API reports a count of searches, not a monetary balance. */
export async function remainingSearches(config: AiOverviewConfig, fetchImpl: typeof fetch = fetch): Promise<number | null> {
  const url = new URL('https://serpapi.com/account.json')
  url.searchParams.set('api_key', config.apiKey)
  try {
    const response = await fetchImpl(url, {signal:AbortSignal.timeout(10_000), redirect:'error', cache:'no-store'})
    if (!response.ok) return null
    const body = record(await response.json())
    const count = body?.total_searches_left
    return !body?.error && typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : null
  } catch { return null }
}
