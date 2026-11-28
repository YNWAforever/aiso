import 'server-only'
import {
  aiOverviewConfig,
  fetchAiOverview,
  type AiOverviewConfig,
} from '@/lib/integrations/dataforseo/ai-overview'
import type { ProviderEvidence } from './runs/schema'

/**
 * Google AI Overviews as a Pulse platform.
 *
 * Every other platform is an OpenRouter model, so one call answers the question.
 * An AI Overview has three outcomes and only one of them is an answer:
 *
 *   present      — Google showed an overview; its text is the evidence.
 *   absent       — Google showed no overview for this query and market. This is
 *                  NOT "the brand was not mentioned": there is nothing to mention
 *                  the brand in. Counting it as an answer would dilute share of
 *                  voice with questions the platform never answered.
 *   unavailable  — the request failed. Not an answer either, and retryable.
 *
 * The mapping is kept here, apart from the ledger, so the caller decides how an
 * absence is recorded rather than having it silently become an answer.
 */

/** Runtime key of the platform (see lib/pulse/platforms.ts). */
export { AIO_MODEL, AIO_PLATFORM } from './aio-keys'
import { AIO_MODEL } from './aio-keys'

export type AiOverviewCollection =
  | { kind: 'present'; evidence: ProviderEvidence }
  | { kind: 'absent' }
  | { kind: 'unavailable'; reason: string }

/** The collector's credentials, or null when the account has none. */
export function aiOverviewCollectorConfig(env: Record<string, string | undefined> = process.env): AiOverviewConfig | null {
  return aiOverviewConfig(env)
}

export async function collectAiOverview(
  question: string,
  config: AiOverviewConfig | null,
  fetchImpl: typeof fetch = fetch,
): Promise<AiOverviewCollection> {
  const result = await fetchAiOverview(question, config, fetchImpl)
  if (result.status === 'present') {
    return {
      kind: 'present',
      evidence: {
        answer: result.text,
        // The ledger records what produced this, so a later reader can tell an
        // OpenRouter answer from a SERP-derived one without guessing.
        actualModel: AIO_MODEL,
        requestId: null,
        promptTokens: null,
        completionTokens: null,
        costUsd: null,
        httpStatus: 200,
        grounding: 'native',
        providerCitations: result.references.map(reference => ({ url: reference.url, title: reference.title ?? null })),
      },
    }
  }
  if (result.status === 'absent') return { kind: 'absent' }
  return { kind: 'unavailable', reason: result.code ? `${result.reason}:${result.code}` : result.reason }
}

/**
 * DataForSEO's "we cannot bill this" family — an empty balance, not an outage.
 *
 * Retrying cannot help, so the item is blocked rather than failed: otherwise an
 * exhausted account would burn three attempts per question, then present the week
 * as a provider failure and leave every item looking retryable when somebody tops
 * the balance up.
 */
export function isBalanceError(reason: string): boolean {
  if (/not enough (money|funds|balance)|insufficient (funds|balance)/i.test(reason)) return true
  // 402 Payment Required arrives as `http:402` when the body is never read;
  // 4020x is the task-level family in DataForSEO's own envelope.
  return /(?:^|:)402(?:$|\D)/.test(reason) || /4020\d/.test(reason)
}
