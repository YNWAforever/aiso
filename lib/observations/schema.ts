import { AIO_PLATFORM, type AioContext } from '@/lib/pulse/aio-keys'
import {readSearchEvidence} from '@/lib/pulse/grounding'
import type { ObservationDetailRecord, ObservationV2, Observation, ObservationDetailDto, ObservationDetailRow, PulseSourceRow, Question } from '@/lib/observations/types'
import { normalizeProviderCitations, safeEvidenceUrl } from '@/lib/pulse/provider-citations'

const POSTGRES_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})[T ](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/
const POSTGRES_SPACE_ONLY = /^[\t\n\v\f\r ]*$/

function validTimestamp(value: string): boolean {
  const match = POSTGRES_TIMESTAMP.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year === 0) return false
  const date = new Date(0)
  date.setUTCHours(0, 0, 0, 0)
  date.setUTCFullYear(year, month - 1, day)
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function recordedContext(value: unknown): AioContext | null {
  if (!value || typeof value !== 'object') return null
  const { locationCode, languageCode } = value as Partial<AioContext>
  return typeof locationCode === 'number' && Number.isSafeInteger(locationCode) && locationCode > 0
    && typeof languageCode === 'string' && /^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(languageCode)
    ? { locationCode, languageCode } : null
}

export function projectObservation(row: PulseSourceRow, currentPrompt: Question | null): Observation
export function projectObservation(row: PulseSourceRow, currentPrompt: Question | null, version: 1 | 2): ObservationV2
export function projectObservation(row: PulseSourceRow, currentPrompt: Question | null, version: 1 | 2 = 1): ObservationV2 {
  const aio = version === 2 && row.platform === AIO_PLATFORM
  const aioContext = aio ? recordedContext(row.aio_context) : null
  const declined = aio && row.collection_outcome === 'declined'
  const hasAnswer = typeof row.has_answer === 'boolean'
    ? row.has_answer
    : typeof row.raw_answer === 'string' && !POSTGRES_SPACE_ONLY.test(row.raw_answer)
  const classified = row.classification_status==='classified'&&typeof row.brand_mentioned === 'boolean'
  const promptId = row.prompt_id?.toLowerCase() ?? null
  const linkedPrompt = promptId !== null && currentPrompt?.id.toLowerCase() === promptId
    ? {
        id: currentPrompt.id.toLowerCase(),
        question: currentPrompt.question,
        category: currentPrompt.category,
        language: currentPrompt.language,
        isActive: currentPrompt.isActive,
      }
    : null
  const model=typeof row.actual_model==='string'&&row.actual_model?row.actual_model:null
  const market=!aio && typeof row.market==='string'&&row.market?row.market:null
  const collectedAt=typeof row.collected_at==='string'&&validTimestamp(row.collected_at)?row.collected_at:null
  const limitations:string[]=[]
  if(!model)limitations.push('model-unrecorded')
  if(!market && !aioContext)limitations.push('market-unrecorded')
  if(!collectedAt)limitations.push('collection-time-unrecorded')
  if (!hasAnswer && !declined) limitations.push('answer-unavailable')
  if (!classified && !declined) limitations.push('classification-unavailable')

  return {
    id: row.id.toLowerCase(),
    sourceKind: 'pulse-metric',
    promptId,
    question: row.question,
    platform: row.platform,
    scanWeek: row.scan_week,
    recordedAt: typeof row.created_at === 'string' && validTimestamp(row.created_at) ? row.created_at : null,
    collectedAt,
    model,
    market,
    ...(aio ? { aioContext } : {}),
    result: declined ? 'no_overview' : hasAnswer && classified ? 'success' : 'incomplete',
    hasAnswer: !declined && hasAnswer,
    brandMentioned: !declined && hasAnswer && classified ? row.brand_mentioned : null,
    currentPrompt: linkedPrompt,
    limitations,
  }
}

/** Only explicit public HTTP(S) text links; no fetch or provider-citation inference. */
export function textEvidenceLinks(answer:string):ObservationDetailDto['links']{
  const links=new Set<string>()
  for(const match of answer.matchAll(/https?:\/\/[^\s<>"']+/gi)){
    const candidate=match[0].replace(/[.,;:!?\])}]+$/,'')
    const url=safeEvidenceUrl(candidate)
    if(url)links.add(url)
    if(links.size>=50)break
  }
  return [...links].map(url=>({url,kind:'text-link' as const}))
}
function withoutAioContext<T extends object>(value: T): T {
  const copy: T & { aioContext?: unknown } = { ...value }
  delete copy.aioContext
  return copy
}

export function projectObservationDetail(row: ObservationDetailRow): ObservationDetailDto
export function projectObservationDetail(row: ObservationDetailRow, version: 1 | 2): ObservationDetailRecord
export function projectObservationDetail(row: ObservationDetailRow, version: 1 | 2 = 1): ObservationDetailRecord {
  const conflict = row.matched_name
  const base=projectObservation(conflict ? {...row, brand_mentioned:null} : row,null,version)
  const citations=normalizeProviderCitations(row.provider_citations)
  const providerUrls=new Set(citations?.map(c=>c.url))
  const links:ObservationDetailDto['links']=base.hasAnswer?[
    ...(citations??[]).map(c=>({...c,kind:'provider-citation' as const})),
    ...textEvidenceLinks(row.raw_answer??'').filter(c=>!providerUrls.has(c.url)),
  ]:[]
  const status=conflict ? 'fallback' : ['classified','fallback','failed'].includes(row.classification_status??'')
    ? row.classification_status as 'classified'|'fallback'|'failed':'legacy_unknown'
  const sentiment=status==='classified'&&row.brand_mentioned===true&&['positive','neutral','negative'].includes(row.sentiment??'')
    ? row.sentiment as 'positive'|'neutral'|'negative':'unknown'
  const grounding = row.grounding === 'web' || row.grounding === 'native' || row.grounding === 'none' ? row.grounding : null
  const searchEvidence = readSearchEvidence(row.search_evidence, grounding)
  return {...base,rawAnswer:base.hasAnswer?row.raw_answer:null,
    promptSnapshot: version === 1 && row.snapshot ? withoutAioContext(row.snapshot) : row.snapshot,
    brandSnapshot:row.brand_snapshot,requestedModel:row.requested_model,collector:row.collector,
    collectorVersion:row.collector_version,providerRequestId:row.provider_request_id,
    classification:{status,method:row.classifier_method,version:row.classifier_version,brandMentioned:base.brandMentioned,
      sentiment,matchedText:conflict ? [conflict] : Array.isArray(row.matched_text)?row.matched_text.filter((v):v is string=>typeof v==='string'):[]},
    links,providerFinishReason:row.provider_finish_reason??null,
    searchEvidence: version === 1 ? withoutAioContext(searchEvidence) : searchEvidence, grounding,
    limitations:[...base.limitations,...(conflict?['mention-identity-unverified']:[]),...(citations===null?['provider-citations-unrecorded']:[])]}
}
