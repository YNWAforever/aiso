/**
 * Google AI Overviews for one question, through DataForSEO's Live Google Organic
 * SERP Advanced endpoint with `load_async_ai_overview: true`.
 *
 * No OpenRouter model serves Google AI Overviews (see lib/pulse/platforms.ts,
 * `google_aio`), so this is the only collector for it. It is deliberately
 * dependency-free (no `server-only`, no `@/` imports) so that
 * `scripts/aio-probe.ts` can run it under plain Node before any plan changes.
 *
 * A completed, readable search result is required to record an observation. An absent overview is a real, common
 * outcome (Google shows one only for some queries and markets) and is reported
 * as `absent`, distinct from a failed request.
 */

export const AIO_SERP_URL = 'https://api.dataforseo.com/v3/serp/google/organic/live/advanced'
export const AIO_TIMEOUT_MS = 60_000
/** Hong Kong, Traditional Chinese: the product's market (same defaults as the SERP client). */
export const AIO_DEFAULT_LOCATION_CODE = 2344
export const AIO_DEFAULT_LANGUAGE_CODE = 'zh-TW'

export type AiOverviewReference = { url: string; domain: string | null; title: string | null }

export type AiOverviewReceipt = { requestId?: string; costUsd?: number; httpStatus?: number; retryAt?: Date }
export type AiOverviewResult =
  | ({ status: 'present'; text: string; references: AiOverviewReference[] } & AiOverviewReceipt)
  | ({ status: 'absent' } & AiOverviewReceipt)
  | ({ status: 'failed'; reason: 'credentials_missing' | 'timeout' | 'transport' | 'http' | 'task' | 'unparseable'; code?: number } & AiOverviewReceipt)

export type AiOverviewConfig = { login: string; credential: string; locationCode: number; languageCode: string }

type Env = Record<string, string | undefined>

/**
 * The dashboard shows the password on its own, but it is easy to copy the whole
 * `Basic` credential instead — base64 of `login:password`. That value authenticates
 * as a header, not as a password, so it fails with a bare 401 that says nothing
 * about why. It is recognised only when it decodes to exactly `login:<non-empty>` for the
 * login that was supplied, so a real password can never be mistaken for one.
 */
function splitBasicCredential(login: string, credential: string): { login: string; credential: string } {
  const unchanged = { login, credential }
  if (credential.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(credential)) return unchanged
  const decoded = Buffer.from(credential, 'base64').toString('utf8')
  const separator = decoded.indexOf(':')
  if (separator <= 0 || !/^[\x20-\x7e]+$/.test(decoded)) return unchanged
  const user = decoded.slice(0, separator)
  const secret = decoded.slice(separator + 1)
  return user === login && secret ? { login: user, credential: secret } : unchanged
}

export function aiOverviewConfig(env: Env): AiOverviewConfig | null {
  const login = env.DATAFORSEO_LOGIN?.trim() ?? ''
  const supplied = env.DATAFORSEO_PASSWORD?.trim() ?? ''
  if (!login || !supplied) return null
  const credential = splitBasicCredential(login, supplied)
  const location = Number(env.DATAFORSEO_LOCATION_CODE)
  return {
    login: credential.login,
    credential: credential.credential,
    locationCode: Number.isSafeInteger(location) && location > 0 ? location : AIO_DEFAULT_LOCATION_CODE,
    languageCode: env.DATAFORSEO_LANGUAGE_CODE?.trim() || AIO_DEFAULT_LANGUAGE_CODE,
  }
}

/**
 * DataForSEO v3 takes a top-level JSON array of task objects; `tasks` is the
 * response envelope, not the request's. One task per billed request.
 */
export function buildAiOverviewBody(keyword: string, config: Pick<AiOverviewConfig, 'locationCode' | 'languageCode'>) {
  return [{
    keyword,
    location_code: config.locationCode,
    language_code: config.languageCode,
    depth: 10,
    load_async_ai_overview: true,
  }]
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const str = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null

function referencesOf(item: Record<string, unknown>): AiOverviewReference[] {
  const seen = new Set<string>()
  const out: AiOverviewReference[] = []
  const candidates = [...list(item.references), ...list(item.items).flatMap(element => list(record(element)?.references))]
  for (const candidate of candidates) {
    const ref = record(candidate)
    const url = str(ref?.url)
    if (!ref || !url || !/^https?:\/\//i.test(url) || seen.has(url)) continue
    seen.add(url)
    out.push({ url, domain: str(ref.domain), title: str(ref.title) })
  }
  return out
}

/**
 * What a reader sees. Markdown keeps citation and image destinations
 * (`[1](https://brand.example/…)`), which would let a cited URL count as the
 * brand being named, so links keep only their label and images and bare URLs go.
 */
export function visibleText(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[([^\]]*)\]\]\([^)]*\)/g, '[$1]')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

function textOf(item: Record<string, unknown>): string {
  const md = str(item.markdown)
  const own = str(item.text) ?? (md ? visibleText(md) || null : null)
  if (own) return own
  return list(item.items)
    .map(element => {
      const el = record(element)
      if (!el) return ''
      const md = str(el.markdown)
      return [str(el.title), str(el.text) ?? (md ? visibleText(md) : null)].filter(Boolean).join('\n')
    })
    .filter(Boolean)
    .join('\n\n')
}

/** Only recognized Google organic result types can establish that an overview was absent. */
const serpTypes = new Set([
  'answer_box','app','carousel','multi_carousel','featured_snippet','google_flights','google_reviews','third_party_reviews',
  'images','jobs','knowledge_graph','local_pack','hotels_pack','map','organic','paid','people_also_ask','related_searches',
  'people_also_search','shopping','top_stories','twitter','video','events','recipes','top_sights','scholarly_articles',
  'popular_products','questions_and_answers','find_results_on','stocks_box','commercial_units','local_services','google_hotels',
  'math_solver','currency_box','product_considerations','short_videos','refine_products','perspectives','discussions_and_forums',
  'compare_sites','refinement_chips','ai_overview',
])

/** Pure: a DataForSEO SERP response body → the AI Overview it contains, if any. */
export function parseAiOverview(payload: unknown, expected?:Pick<AiOverviewConfig,'locationCode'|'languageCode'>): AiOverviewResult {
  const body = record(payload)
  const malformed = { status: 'failed', reason: 'unparseable' } as const
  if (!body || typeof body.status_code !== 'number') return malformed
  if (body.status_code !== 20000) return {status:'failed', reason:'task', code:body.status_code}
  const tasks = list(body.tasks)
  const task = record(tasks[0])
  if (tasks.length !== 1 || !task || typeof task.status_code !== 'number') return malformed
  const receipt: AiOverviewReceipt = {}
  if (typeof task.id === 'string' && /^[a-zA-Z0-9-]{1,100}$/.test(task.id)) receipt.requestId = task.id
  if (typeof task.cost === 'number' && Number.isFinite(task.cost) && task.cost >= 0) receipt.costUsd = task.cost
  if (task.status_code !== 20000) return {status:'failed', reason:'task', code:task.status_code, ...receipt}
  const results = list(task.result)
  const serp = record(results[0])
  if (expected && ((serp?.location_code !== undefined && serp.location_code !== expected.locationCode) ||
      (serp?.language_code !== undefined && serp.language_code !== expected.languageCode))) return {...malformed,...receipt}
  const items = list(serp?.items).map(record)
  if (results.length !== 1 || !items.length || items.some(item => typeof item?.type !== 'string' || !/^[a-z][a-z0-9_]*$/.test(item.type)) ||
      (serp?.items_count !== undefined && serp.items_count !== items.length)) return {...malformed, ...receipt}
  if ((body.tasks_count !== undefined && body.tasks_count !== 1) || (body.tasks_error !== undefined && body.tasks_error !== 0) ||
      (task.result_count !== undefined && task.result_count !== 1) || (serp?.type !== undefined && serp.type !== 'organic') ||
      (serp?.item_types !== undefined && (!Array.isArray(serp.item_types) || !serp.item_types.every(type=>!!str(type))))) return {...malformed, ...receipt}
  const overviews = items.filter(item => item?.type === 'ai_overview')
  if (overviews.length > 1) return {...malformed, ...receipt}
  const overview = overviews[0]
  if (!overview) {
    const types = items.map(item=>String(item?.type))
    const declared = list(serp?.item_types)
    if (types.some(type=>!serpTypes.has(type)) || (serp?.item_types !== undefined &&
        (declared.some(type=>!types.includes(String(type))) || types.some(type=>!declared.includes(type))))) return {...malformed,...receipt}
    return {status:'absent', ...receipt}
  }
  const text = textOf(overview)
  return text ? {status:'present', text, references:referencesOf(overview), ...receipt} : {...malformed, ...receipt}
}

/** One billed SERP task. Never retries; the caller decides what a failure means. */
export async function fetchAiOverview(
  keyword: string,
  config: AiOverviewConfig | null,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<AiOverviewResult> {
  if (!config) return { status: 'failed', reason: 'credentials_missing' }
  const auth = Buffer.from(`${config.login}:${config.credential}`).toString('base64')
  const budget = signal ? AbortSignal.any([signal, AbortSignal.timeout(AIO_TIMEOUT_MS)]) : AbortSignal.timeout(AIO_TIMEOUT_MS)
  if (budget.aborted) return {status:'failed', reason:'timeout'}
  let response: Response
  try {
    response = await fetchImpl(AIO_SERP_URL, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildAiOverviewBody(keyword, config)),
      signal: budget,
    })
  } catch {
    return { status: 'failed', reason: budget.aborted ? 'timeout' : 'transport' }
  }
  let payload: unknown
  try { payload = await response.json() } catch {
    if (budget.aborted) return {status:'failed',reason:'timeout',httpStatus:response.status}
  }
  const parsed = parseAiOverview(payload,config)
  const retryHeader = response.headers.get('retry-after')?.trim()
  const now = Date.now()
  const retryTime = retryHeader && (/^\d+$/.test(retryHeader) ? now + Number(retryHeader)*1000 : Date.parse(retryHeader))
  const retry = typeof retryTime === 'number' && Number.isFinite(retryTime) && retryTime > now && retryTime <= 8.64e15 ? {retryAt:new Date(retryTime)} : {}
  if (!response.ok && !(parsed.status === 'failed' && parsed.reason === 'task')) {
    return {status:'failed',reason:'http',code:response.status,httpStatus:response.status,...retry}
  }
  return {...parsed,httpStatus:response.status,...retry}
}

/** Which of the given names appear in the overview text (case-insensitive, exact substring). */
export function namesMentioned(text: string, names: readonly string[]): string[] {
  // A domain inside a citation link is a source, not the brand being named.
  const haystack = visibleText(text).toLocaleLowerCase()
  return names.filter(name => name.trim() && haystack.includes(name.trim().toLocaleLowerCase()))
}

export const DATAFORSEO_USER_DATA_URL = 'https://api.dataforseo.com/v3/appendix/user_data'

export type CredentialCheck =
  | { ok: true; login: string; balance: number | null }
  | { ok: false; status: number | null; code: number | null; message: string }

/**
 * Proves the credential pair works before anything is billed. This is a free
 * account read, so a rejected key costs nothing and — unlike a SERP call — cannot
 * be mistaken for "Google showed no AI Overview" on questions never searched.
 */
export async function checkCredentials(
  config: AiOverviewConfig | null,
  fetchImpl: typeof fetch = fetch,
): Promise<CredentialCheck> {
  if (!config) return { ok: false, status: null, code: null, message: 'credentials_missing' }
  const auth = Buffer.from(`${config.login}:${config.credential}`).toString('base64')
  let response: Response
  try {
    response = await fetchImpl(DATAFORSEO_USER_DATA_URL, {
      headers: { Authorization: `Basic ${auth}` },
      signal: AbortSignal.timeout(5_000),
    })
  } catch {
    return { ok: false, status: null, code: null, message: 'transport' }
  }
  let body: unknown
  try { body = await response.json() } catch { return { ok: false, status: response.status, code: null, message: 'unparseable' } }
  const envelope = record(body)
  const code = typeof envelope?.status_code === 'number' ? envelope.status_code : null
  const message = str(envelope?.status_message) ?? ''
  if (!response.ok || code !== 20000) return { ok: false, status: response.status, code, message }
  const tasks = list(envelope?.tasks), task = record(tasks[0])
  const rows = list(task?.result), result = record(rows[0])
  if (tasks.length !== 1 || task?.status_code !== 20000 || rows.length !== 1 || result?.login !== config.login) {
    return {ok:false,status:response.status,code:typeof task?.status_code === 'number' ? task.status_code : null,message:'invalid_account_response'}
  }
  const balance = record(result.money)?.balance
  return { ok: true, login: config.login, balance: typeof balance === 'number' && Number.isFinite(balance) ? balance : null }
}
