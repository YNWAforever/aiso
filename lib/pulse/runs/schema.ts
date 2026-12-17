export type PulseScope = { accountId: string; clientId: string }
export type ModelVariant = { platform: string; model: string }
export type PulseIntent={intentKey:string;kind:'initial'|'repair'|'retest';sourceRunId?:string}
/** canonical: the weekly brand-number run. retest: an exact-manifest re-run. outreach: buying questions, read by no brand number. recheck: an owner-confirmed answer recheck, read by no brand number. */
export type PulseRunPurpose = 'canonical' | 'retest' | 'outreach' | 'recheck'
/** Customer monitoring runs only. A recheck never appears in monitor views, lists or budgets. */
export type MonitoringRunPurpose = 'canonical' | 'retest'
export type PulseRun = {id:string;scanWeek:string;manifest:Record<string,unknown>;purpose?:PulseRunPurpose}
export type RunCoverage = { expected: number; succeeded: number; failed: number; pending: number; blocked: number;
  /** Items the platform answered no question for (no Google AI Overview). Optional so older callers stay valid; coverageFromCounts always returns a number. */
  absent?: number; classified: number;
  /** Succeeded items whose classification ran out of attempts (failed, 3 tries). Only outreach treats them as settled (ruling R4). */
  classificationExhausted?: number; mentioned: number; status: 'queued' | 'running' | 'partial' | 'completed' | 'failed' | 'blocked'; coverage: number | null; mentionRate: number | null }
/** Frozen baseline provenance pinned by the recheck subject to this exact run item. */
export type RecheckLeaseMetadata = { baselineProvenance: unknown }
export type LeasedItem = PulseScope & { id: string; runId: string; scanWeek: string; token: string; fence: number; attempt: number; attemptId: string; platform: string; model: string; runPurpose?: PulseRunPurpose; recheck?: RecheckLeaseMetadata; snapshot: { question: string; language: string | null; market: string | null; category: string | null; contextVersion?: string; aioContext?: import('../aio-keys').AioContext | null; monitoring?: Record<string,unknown> }; brand: { name: string; competitors: string[]; industry: string | null } }
export type ProviderEvidence = { answer: string; actualModel: string | null; requestId: string | null; promptTokens: number | null; completionTokens: number | null; costUsd: number | null; httpStatus: number | null;
  providerCitations?: import('@/lib/pulse/provider-citations').ProviderCitation[] | null; providerFinishReason?: string | null
  /** 062: how the answer was produced. Absent for collectors that do not say. */
  grounding?: import('@/lib/pulse/grounding').Grounding | null; searchEvidence?:import('@/lib/pulse/grounding').SearchEvidence|null }
export type AttemptOutput = { kind: 'succeeded'; evidence: ProviderEvidence }
  // The platform answered no such question (Google showed no AI Overview). Terminal:
  // there is nothing to retry, and it is not an answer to classify.
  | { kind: 'absent'; receipt?: Omit<ProviderEvidence,'answer'> }
  | { kind: 'failed' | 'blocked'; errorCode: string; httpStatus?: number | null; retryAt?: Date; receipt?: Omit<ProviderEvidence,'answer'> }
export function coverageFromCounts(raw: Omit<RunCoverage, 'status' | 'coverage' | 'mentionRate'>): RunCoverage {
  const counts = { ...raw, absent: raw.absent ?? 0 }
  const { expected, succeeded, failed, pending, blocked, absent, classified, mentioned } = counts
  if ([expected,succeeded,failed,pending,blocked,absent,classified,mentioned].some(n => !Number.isSafeInteger(n) || n < 0)
    || expected !== succeeded + failed + pending + blocked + absent || classified > succeeded || mentioned > classified) throw new Error('Invalid Pulse coverage')
  // An absent item is finished, not answered: it counts towards completion but not
  // towards coverage, and it never carries a classification.
  const settled = succeeded + absent
  const status = expected > 0 && settled === expected && classified === succeeded ? 'completed'
    : expected > 0 && blocked === expected ? 'blocked'
    : expected > 0 && failed === expected ? 'failed' : succeeded || failed || blocked || absent ? 'partial' : pending ? 'queued' : 'blocked'
  return { ...counts, status, coverage: expected ? succeeded / expected : null, mentionRate: classified ? mentioned / classified : null }
}
