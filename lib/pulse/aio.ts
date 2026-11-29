import 'server-only'
import {aiOverviewConfig, fetchAiOverview, type AiOverviewConfig, type AiOverviewResult} from '@/lib/integrations/dataforseo/ai-overview'
import type { ProviderEvidence } from './runs/schema'
import { AIO_MODEL } from './aio-keys'
export { AIO_MODEL, AIO_PLATFORM } from './aio-keys'

export type AioFailure = 'credentials_missing'|'authentication'|'balance'|'cost_limit'|'rate_limit'|'provider_unavailable'|'malformed'|'timeout'|'transport'|'invalid_request'
export type AiOverviewCollection =
  | { kind:'present'; evidence:ProviderEvidence }
  | { kind:'absent'; receipt:Omit<ProviderEvidence,'answer'> }
  | { kind:'unavailable'; reason:AioFailure; retryAt?:Date; receipt?:Omit<ProviderEvidence,'answer'> }

/** DataForSEO's five-digit codes distinguish billing, limits and search engine errors even under HTTP 200. */
function aioFailure(result: Extract<AiOverviewResult,{status:'failed'}>): AioFailure {
  if (result.reason === 'credentials_missing' || result.reason === 'transport' || result.reason === 'timeout') return result.reason
  if (result.reason === 'unparseable') return 'malformed'
  switch (result.code) {
    case 401: case 403: case 40100: case 40104: case 40207: return 'authentication'
    case 402: case 40200: case 40210: return 'balance'
    case 40203: return 'cost_limit'
    case 429: case 40202: case 40205: case 40206: case 40209: return 'rate_limit'
    case 40103: case 50303: case 50304: return 'provider_unavailable'
    case 40101: case 40102: return 'malformed'
    default: return (result.code ?? 0) >= 50000 || (result.httpStatus ?? 0) >= 500 ? 'transport' : 'invalid_request'
  }
}
export function aiOverviewCollectorConfig(env: Record<string, string | undefined> = process.env): AiOverviewConfig | null {
  return aiOverviewConfig(env)
}

export async function collectAiOverview(question:string, config:AiOverviewConfig|null, fetchImpl:typeof fetch = fetch, signal?:AbortSignal): Promise<AiOverviewCollection> {
  if (!config) return {kind:'unavailable', reason:'credentials_missing'}
  const result = await fetchAiOverview(question, config, fetchImpl, signal)
  const completed = result.status !== 'failed'
  const receipt: Omit<ProviderEvidence,'answer'> = {
    actualModel:AIO_MODEL, requestId:result.requestId ?? null, promptTokens:null, completionTokens:null,
    costUsd:result.costUsd ?? null, httpStatus:result.httpStatus ?? null, grounding:'native',
    searchEvidence:{requested:'native', execution:completed?'confirmed':'unknown', basis:completed?'provider-search-event':'request-only',
      aioContext:{locationCode:config.locationCode,languageCode:config.languageCode}},
  }
  if (result.status === 'absent') return {kind:'absent',receipt}
  if (result.status === 'failed') {
    const reason=aioFailure(result)
    const wait=result.code===40205 ? 3_600_000 : result.code===40206 ? 86_400_000 : 60_000
    const retryAt=reason==='rate_limit' ? new Date(Math.max(Date.now()+wait,result.retryAt?.getTime()??0)) : result.retryAt
    return {kind:'unavailable',reason,retryAt,receipt}
  }
  return {kind:'present',evidence:{...receipt,answer:result.text,providerCitations:result.references.map(ref => ({url:ref.url,title:ref.title}))}}
}
