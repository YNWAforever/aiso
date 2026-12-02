import type { IndustryCode } from '@/lib/types'
import { isPromptLanguage, isPromptMarket, type PromptLanguage } from '@/lib/prompts/context'
import { nameRelationships, type NameSuggestion } from '@/lib/entities/name-suggestions'
import { readIndustry } from './industry'
/** The member can add more by hand; a suggestion list longer than this is noise. */
export const MAX_SUGGESTED_COMPETITORS = 5
/** Browser-safe contract. A suggestion is not an approved source or a saved brand. */
export type BrandDraftEvidence = { field: 'brandName' | 'description' | 'industry'; quote: string }
/**
 * A competitor the model proposed. Never evidence: the member confirms each one,
 * and the domain is only a proposal until the browser's live check resolves it.
 */
export type BrandDraftCompetitor = { name: string; domain: string | null }
export type BrandDraft = {
  brandName: string; domain: string; description: string; industry: IndustryCode | null;
  names?: NameSuggestion[];
  evidence?: BrandDraftEvidence[]; competitors?: BrandDraftCompetitor[]; reviewRequired?: boolean;
  language: PromptLanguage; market: string; sourceUrl: string; fetchedAt: string;
}

/** This is a private review in progress. Only applying it updates the wizard fields. */
export type BrandReview = {
  requestUrl: string
  draft: BrandDraft
  selectedNames: string[]
  excludedCompetitors: string[]
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max
}

/** Read the same bounded data from the assistant response or a recovered tab draft. */
export function readBrandReview(value: unknown): BrandReview | null {
  if (!record(value) || !text(value.requestUrl, 2048) || !record(value.draft)) return null
  const draft = value.draft
  if (!isPromptLanguage(draft.language) || !isPromptMarket(draft.market)
    || !text(draft.brandName, 160) || !text(draft.description, 4000) || !text(draft.domain, 255) || !draft.domain
    || !text(draft.sourceUrl, 8192) || !text(draft.fetchedAt, 64)) return null

  const evidence = (Array.isArray(draft.evidence) ? draft.evidence : []).filter((item): item is BrandDraftEvidence =>
    record(item) && ['brandName', 'description', 'industry'].some(field => field === item.field) && text(item.quote, 240) && !!item.quote).slice(0, 6)
  const names = (Array.isArray(draft.names) ? draft.names : []).filter((item): item is NameSuggestion =>
    record(item) && text(item.name, 240) && !!item.name.trim() && text(item.quote, 240) && !!item.quote
    && nameRelationships.some(relationship => relationship === item.relationship)).slice(0, 5)
  const competitors = (Array.isArray(draft.competitors) ? draft.competitors : []).filter((item): item is BrandDraftCompetitor =>
    record(item) && text(item.name, 120) && !!item.name.trim() && (item.domain === null || text(item.domain, 255))).slice(0, MAX_SUGGESTED_COMPETITORS)
  const selected = Array.isArray(value.selectedNames) ? value.selectedNames : []
  const excluded = Array.isArray(value.excludedCompetitors) ? value.excludedCompetitors : []
  return {
    requestUrl: value.requestUrl,
    draft: { brandName: draft.brandName, description: draft.description, domain: draft.domain,
      industry: readIndustry(typeof draft.industry === 'string' ? draft.industry : null), language: draft.language,
      market: draft.market, sourceUrl: draft.sourceUrl, fetchedAt: draft.fetchedAt, reviewRequired: draft.reviewRequired === true,
      evidence, names, competitors },
    selectedNames: names.map(item => item.name).filter(name => selected.includes(name)),
    excludedCompetitors: competitors.map(item => item.name).filter(name => excluded.includes(name)),
  }
}
