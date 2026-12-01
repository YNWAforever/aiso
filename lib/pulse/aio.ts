import 'server-only'
import { aiOverviewConfig, fetchAiOverview, type AiOverviewConfig, type AioFailure } from '@/lib/integrations/serpapi/ai-overview'
import type { ProviderEvidence } from './runs/schema'
import { AIO_MODEL } from './aio-keys'
export { AIO_MODEL, AIO_PLATFORM } from './aio-keys'
export type { AioFailure }

export type AiOverviewCollection =
  | { kind:'present'; evidence:ProviderEvidence }
  | { kind:'absent'; receipt:Omit<ProviderEvidence,'answer'> }
  | { kind:'unavailable'; reason:AioFailure; retryAt?:Date; receipt?:Omit<ProviderEvidence,'answer'> }

export function aiOverviewCollectorConfig(env: Record<string, string | undefined> = process.env) {
  return aiOverviewConfig(env)
}

export async function collectAiOverview(question:string, config:AiOverviewConfig|null, fetchImpl:typeof fetch = fetch, signal?:AbortSignal): Promise<AiOverviewCollection> {
  if (!config) return {kind:'unavailable', reason:'credentials_missing'}
  const result = await fetchAiOverview(question, config, fetchImpl, signal)
  const completed = result.status !== 'failed'
  const receipt: Omit<ProviderEvidence,'answer'> = {
    actualModel:AIO_MODEL, requestId:result.requestId ?? null, promptTokens:null, completionTokens:null,
    costUsd:null, httpStatus:result.httpStatus ?? null, grounding:'native',
    searchEvidence:{requested:'native', execution:completed?'confirmed':'unknown', basis:completed?'provider-search-event':'request-only',
      aioContext:{locationCode:config.locationCode,languageCode:config.languageCode}},
  }
  if (result.status === 'absent') return {kind:'absent',receipt}
  if (result.status === 'failed') return {kind:'unavailable',reason:result.reason,retryAt:result.retryAt,receipt}
  return {kind:'present',evidence:{...receipt,answer:result.text,providerCitations:result.references}}
}
