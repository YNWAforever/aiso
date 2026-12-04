export interface Question {
  id: string
  question: string
  category: string | null
  language: string | null
  isActive: boolean | null
}

export interface Observation {
  id: string
  sourceKind: 'pulse-metric'
  promptId: string | null
  question: string
  platform: string
  scanWeek: string
  recordedAt: string | null
  collectedAt: string|null
  model: string|null
  market: string|null
  result: 'success' | 'incomplete'
  hasAnswer: boolean
  brandMentioned: boolean | null
  currentPrompt: Question | null
  limitations: string[]
}

export type ObservationRun = { id: string; week: string; purpose: 'canonical' | 'retest' }
export type HistoricalQuestion = { promptId: string | null; question: string }

export interface ObservationResponse {
  schemaVersion: 1
  clientId: string
  selectedWeek: string | null
  selectedRun?: ObservationRun
  filterOptions?: { platforms: string[]; questions: HistoricalQuestion[] }
  weeks: string[]
  questionsTruncated: boolean
  questions: Question[]
  items: Observation[]
  counts: {
    recordedRows: number
    successfulRows: number
    incompleteRows: number
  }
  nextCursor: string | null
}

export interface ObservationV2 extends Omit<Observation, 'result'> {
  result: Observation['result'] | 'no_overview'
  aioContext?: import('@/lib/pulse/aio-keys').AioContext | null
}
export type ObservationRecord = Observation | ObservationV2
export interface ObservationResponseV2 extends Omit<ObservationResponse, 'schemaVersion' | 'items' | 'counts'> {
  schemaVersion: 2
  items: ObservationV2[]
  counts: ObservationResponse['counts'] & { noOverviewRows: number }
}
export type ObservationList = ObservationResponse | ObservationResponseV2
export type ObservationDetailRecord = Omit<ObservationDetailDto, 'result'> & ObservationV2

export interface PulseSourceRow {
  collection_outcome?: string | null
  aio_context?: unknown
  id: string
  prompt_id: string | null
  question: string
  platform: string
  scan_week: string
  created_at: string | null
  raw_answer: string | null
  brand_mentioned: boolean | null
  has_answer?: boolean
  classification_status?: string|null
  actual_model?: string|null
  collected_at?: string|null
  market?: string|null
}

export interface ObservationDetailDto extends Observation {
  rawAnswer:string|null
  promptSnapshot:{question:string;category:string|null;language:string|null;market:string|null}|null
  brandSnapshot:{name:string;competitors:string[]}|null
  requestedModel:string|null
  collector:string|null
  collectorVersion:string|null
  providerRequestId:string|null
  classification:{status:'classified'|'fallback'|'failed'|'legacy_unknown';method:string|null;version:string|null;
    brandMentioned:boolean|null;sentiment:'positive'|'neutral'|'negative'|'unknown';matchedText:string[]}
  links:{url:string;title?:string|null;kind:'text-link'|'provider-citation'}[]
  providerFinishReason?:string|null
  /** 062: native / web / none; null when the answer predates it. */
  searchEvidence?:import('@/lib/pulse/grounding').SearchEvidence
  grounding?:'native'|'web'|'none'|null
}
export type ObservationDetailRow=PulseSourceRow & {
  matched_name?: string | null;
  snapshot:ObservationDetailDto['promptSnapshot'];brand_snapshot:ObservationDetailDto['brandSnapshot'];
  requested_model:string|null;collector:string|null;collector_version:string|null;provider_request_id:string|null;
  classifier_method:string|null;classifier_version:string|null;sentiment:string|null;matched_text:unknown;
  search_evidence?:unknown;provider_citations?:unknown;provider_finish_reason?:string|null;grounding?:string|null;
}
