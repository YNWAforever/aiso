import 'server-only'
import { callOpenRouterWithEvidence, OpenRouterRateLimit } from '@/lib/openrouter'
import { pulseManifestFor } from '@/lib/pulse/manifest'
import { computeWeeklySummary } from '@/lib/pulse/summary'
import { db } from '@/lib/db'
import { claimDueItems, commitAttempt, createOrResumeRun, readRunCoverage } from './store'
import {classifySavedAnswers} from './classification'
import { readPulseTarget } from './queue'
import { hasReservedRecheckRun } from './recheck-guard'
import type { LeasedItem, ProviderEvidence, PulseScope } from './schema'
import { promptCollectionMessages,isPromptLanguage,isPromptMarket } from '@/lib/prompts/context'
import { groundingFor, reserveWebSearches } from '@/lib/pulse/grounding'
import { pulseAnswerMaxTokens } from '@/lib/pulse/limits'
import { aioErrorCodes, aioRetryable } from './collection-reason'
import { aioContextFor, isSupportedAioContext, currentPulseModel, LEGACY_AIO_MODEL } from '../aio-keys'
import { AIO_MODEL, AIO_PLATFORM, aiOverviewCollectorConfig, collectAiOverview } from '@/lib/pulse/aio'
import { claimOutreachSearchSlot, isOutreachEntitled, SearchAllowanceExhausted } from '@/lib/outreach/allowance'
import { isFeatureEnabled } from '@/lib/flags'
import { pilotAllowsClient, pulseExecutionGate } from '@/lib/pulse/pilot/gate'
import { PILOT_MODEL, PILOT_PLATFORM } from '@/lib/pulse/pilot/contract'

export type CollectAnswer = (item: LeasedItem, signal: AbortSignal) => Promise<ProviderEvidence>
// The real collectors, so a missing API key blocks rather than fails them. A
// Set, not identity with one function: each chunk builds its own collector
// carrying that chunk's web-search allowance.
const defaultCollectors = new WeakSet<CollectAnswer>()
function collectWith(webSearchAllowed: boolean): CollectAnswer {
  const collector: CollectAnswer = async (item, signal) => {
    const grounding = groundingFor(item.platform, webSearchAllowed)
    const evidence = await callOpenRouterWithEvidence({ label:'pulse.platform',model:item.model,
      messages:promptCollectionMessages(item.snapshot),...(item.snapshot.contextVersion==='2026-10-26.v1'?{temperature:0.2}:{}),maxTokens:pulseAnswerMaxTokens(item.platform),signal,webSearch:grounding === 'web' })
    return { ...evidence, grounding }
  }
  defaultCollectors.add(collector)
  return collector
}
const collect = collectWith(false)

/**
 * Buying questions are always answered with search: natively on Perplexity and
 * Google AI Overviews, and with a requested web search everywhere else. Never
 * unsearched. Each requested search first claims a slot of the brand's weekly
 * outreach allowance (`outreach_search_slots`, one atomic upsert); with none left
 * it throws SearchAllowanceExhausted before any provider call, so neither retries
 * nor overlapping consumers can pass the ceiling. Native platforms never claim.
 */
const collectOutreach: CollectAnswer = async (item, signal) => {
  const grounding = groundingFor(item.platform, true)
  if (grounding === 'web') {
    if (!(await claimOutreachSearchSlot(db(), item.accountId, item.clientId, item.scanWeek))) throw new SearchAllowanceExhausted()
  }
  const evidence = await callOpenRouterWithEvidence({ label:'pulse.platform',model:item.model,
    messages:promptCollectionMessages(item.snapshot),maxTokens:pulseAnswerMaxTokens(item.platform),signal,webSearch:grounding === 'web' })
  return { ...evidence, grounding }
}
defaultCollectors.add(collectOutreach)
/** A failed requested web search may still have cost money, so it is recorded as one. */
const webSearchReceipt = { actualModel:null,requestId:null,promptTokens:null,completionTokens:null,costUsd:null,httpStatus:null,grounding:'web' as const }

/**
 * Recheck collection replays the baseline's frozen grounding and collector
 * policy. Unknown, missing or contradictory provenance blocks safely; the
 * baseline requested model is exact and never remapped through the legacy
 * Google collector alias or substituted.
 */
function readRecheckProvenance(value: unknown, item: LeasedItem): { grounding: 'none' | 'native' | 'web' } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const grounding = raw.grounding
  if (grounding !== 'none' && grounding !== 'native' && grounding !== 'web') return null
  if (typeof raw.collector !== 'string' || !raw.collector.trim()) return null
  if (typeof raw.collectorVersion !== 'string' || !raw.collectorVersion.trim()) return null
  if (typeof raw.classifierVersion !== 'string' || !raw.classifierVersion.trim()) return null
  const search = raw.searchEvidence
  if (!search || typeof search !== 'object' || Array.isArray(search)) return null
  const evidence = search as Record<string, unknown>
  if (evidence.requested !== grounding) return null
  if (evidence.execution !== 'confirmed' && evidence.execution !== 'unknown') return null
  const basis = evidence.basis
  if (basis !== 'provider-search-event' && basis !== 'request-only' && basis !== 'legacy') return null
  if (evidence.execution === 'confirmed' && (basis !== 'provider-search-event' || grounding === 'none')) return null
  if (evidence.execution === 'unknown' && basis === 'provider-search-event') return null
  for (const key of ['requestedModel', 'modelId', 'baselineRequestedModel'] as const) {
    if (Object.hasOwn(raw, key) && raw[key] !== undefined && raw[key] !== item.model) return null
  }
  if (!item.platform.trim() || !item.model.trim()) return null
  if (item.model === LEGACY_AIO_MODEL || currentPulseModel(item.model) !== item.model) return null
  if (item.platform === AIO_PLATFORM) {
    if (item.model !== AIO_MODEL || raw.collector !== 'serpapi' || grounding !== 'native') return null
  } else {
    if (item.model === AIO_MODEL || raw.collector !== 'openrouter_api') return null
    const native = groundingFor(item.platform, false) === 'native'
    if (native ? grounding !== 'native' : grounding === 'native') return null
  }
  return { grounding }
}

/**
 * One Google AI Overview item: three outcomes, only one of which is an answer.
 * `absent` is committed as its own terminal status rather than as a failure or an
 * empty answer, so coverage can report the platform gap without polluting share of
 * voice or inviting retries Google will answer the same way.
 */
async function processAiOverviewItem(item: LeasedItem, deadlineAt: number) {
  const context = item.snapshot.aioContext === undefined ? aioContextFor(item.snapshot) : item.snapshot.aioContext
  if (!isSupportedAioContext(context)) {
    return commitAttempt(item,{kind:'blocked',errorCode:'AIO_CONTEXT_UNSUPPORTED'})
  }
  const config = aiOverviewCollectorConfig()
  if (!config) return commitAttempt(item,{kind:'blocked',errorCode:'PROVIDER_NOT_CONFIGURED'})
  const remaining = deadlineAt - Date.now() - 5_000
  if (remaining <= 0) return commitAttempt(item,{kind:'failed',errorCode:'TIME_BUDGET_EXHAUSTED'})
  const result = await collectAiOverview(item.snapshot.question,{...config,...context},fetch,AbortSignal.timeout(Math.min(30_000,remaining)))
  if (result.kind === 'present') return commitAttempt(item,{kind:'succeeded',evidence:result.evidence})
  if (result.kind === 'absent') return commitAttempt(item,{kind:'absent',receipt:result.receipt})
  return commitAttempt(item,{kind:aioRetryable(result.reason)?'failed':'blocked',errorCode:aioErrorCodes[result.reason],receipt:result.receipt,
    retryAt:result.retryAt})
}

export async function processLeasedItem(item: LeasedItem, deadlineAt: number, injectedCollector?: CollectAnswer) {
  const gate = pulseExecutionGate()
  if (gate.state === 'blocked') return commitAttempt(item, { kind: 'blocked', errorCode: gate.code })
  const pilot = gate.state === 'pilot'
  if (pilot && (!pilotAllowsClient(gate, item.clientId) || item.runPurpose !== 'canonical'
    || item.platform !== PILOT_PLATFORM || currentPulseModel(item.model) !== PILOT_MODEL)) {
    return commitAttempt(item, { kind: 'blocked', errorCode: 'PULSE_PILOT_SCOPE_DENIED' })
  }
  const outreach = item.runPurpose === 'outreach'
  const recheck = item.runPurpose === 'recheck'
  let collector = injectedCollector ?? collect
  // The flag gates every outreach spend; blocked this way, the item is re-queued if it returns.
  if (outreach && !isFeatureEnabled('citation_outreach')) return commitAttempt(item,{kind:'blocked',errorCode:'PLAN_HAS_NO_PLATFORMS'})
  // An unreserved recheck direct entry is left untouched. A valid acquired
  // lease for a reserved run may settle recoverably when the live flag turns
  // off: no provider egress, and unblock can requeue it after re-enable.
  if (recheck) {
    if (!(await hasReservedRecheckRun(item, item.runId))) return 'skipped'
    if (!isFeatureEnabled('pulse_answer_recheck')) return commitAttempt(item,{kind:'blocked',errorCode:'PLAN_HAS_NO_PLATFORMS'})
  }
  let recheckGrounding: 'none' | 'native' | 'web' | null = null
  if (recheck) {
    const provenance = readRecheckProvenance(item.recheck?.baselineProvenance, item)
    if (!provenance) return commitAttempt(item,{kind:'blocked',errorCode:'PULSE_CONTEXT_UNCONFIRMED'})
    // A baseline collected with requested web search needs the existing Pulse
    // grounding feature before provider egress; never silently switch mode.
    if (provenance.grounding === 'web' && !isFeatureEnabled('pulse_grounding')) return commitAttempt(item,{kind:'blocked',errorCode:'PULSE_CONTEXT_UNCONFIRMED'})
    recheckGrounding = provenance.grounding
  }
  // Google AI Overviews have no OpenRouter model: they are their own collector with
  // their own three outcomes, so they never reach the provider path below.
  if (recheck ? item.model === AIO_MODEL : currentPulseModel(item.model) === AIO_MODEL) return processAiOverviewItem(item, deadlineAt)
  // An outreach item always uses the searched-only collector, whatever the caller passed.
  if (outreach) collector = collectOutreach
  else if (recheck && defaultCollectors.has(collector)) collector = collectWith(recheckGrounding === 'web')
  // A pilot answer is never searched, even when the grounding flag is on.
  if (pilot && defaultCollectors.has(collector)) collector = collect
  if (!injectedCollector && !pilot && !outreach && !recheck && isFeatureEnabled('pulse_grounding') && groundingFor(item.platform, true) === 'web') {
    const reserved = await reserveWebSearches(db(), {
      accountId: item.accountId, scanWeek: item.scanWeek, count: 1, source: 'pulse', reservationId: item.attemptId,
    })
    collector = collectWith(reserved.allowed)
  }
  const requestedWebSearch = (outreach && groundingFor(item.platform, true) === 'web') || (recheck && recheckGrounding === 'web')
  if(!isPromptLanguage(item.snapshot.language)||!isPromptMarket(item.snapshot.market))return commitAttempt(item,{kind:'blocked',errorCode:'PULSE_CONTEXT_UNCONFIRMED'})
  let evidence: ProviderEvidence
  if (!pilot && !process.env.OPENROUTER_API_KEY && defaultCollectors.has(collector)) {
    return await commitAttempt(item,{kind:'blocked',errorCode:'PROVIDER_NOT_CONFIGURED'})
  }
  const remaining = deadlineAt - Date.now() - 5_000
  if (remaining <= 0) return await commitAttempt(item,{kind:'failed',errorCode:'TIME_BUDGET_EXHAUSTED'})
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(new DOMException('Provider deadline','TimeoutError')),Math.min(30_000,remaining))
  let abort:()=>void=()=>{}
  try {
    const cancelled=new Promise<never>((_,reject)=>{abort=()=>reject(controller.signal.reason);controller.signal.addEventListener('abort',abort,{once:true})})
    evidence = await Promise.race([collector(item,controller.signal),cancelled])
  } catch (error) {
    if (error instanceof SearchAllowanceExhausted) return commitAttempt(item,{kind:'blocked',errorCode:'SEARCH_ALLOWANCE_EXHAUSTED'})
    if (error instanceof OpenRouterRateLimit) return commitAttempt(item, { kind: 'failed', errorCode: 'PROVIDER_RATE_LIMITED', httpStatus: 429, retryAt: error.retryAt })
    const timeout = error instanceof Error && /timeout|abort/i.test(error.name)
    return await commitAttempt(item,{kind:'failed',errorCode:timeout ? 'PROVIDER_TIMEOUT_OUTCOME_UNKNOWN' : 'PROVIDER_FAILED_OUTCOME_UNKNOWN',
      ...(requestedWebSearch?{receipt:webSearchReceipt}:{})})
  } finally {
    clearTimeout(timer);controller.signal.removeEventListener('abort',abort)
  }
  const committed = await commitAttempt(item,{kind:'succeeded',evidence})
  if (committed !== 'committed') return committed
  return committed
}

export async function runPulseChunk(scope: PulseScope, options: { scanWeek:string; platforms:string[]; limit:number; deadlineAt:number;runId?:string }, collector?: CollectAnswer) {
  const gate = pulseExecutionGate()
  if (gate.state === 'blocked') throw new Error(gate.code)
  const pilot = gate.state === 'pilot'
  if (pilot && !pilotAllowsClient(gate, scope.clientId)) throw new Error('PULSE_PILOT_SCOPE_DENIED')
  const target = await readPulseTarget(scope.clientId)
  if (!target || target.accountId !== scope.accountId) throw new Error('Run scope unavailable')
  let platforms = options.platforms.filter(platform => target.allowedPlatforms.includes(platform))
  if (pilot) platforms = platforms.filter(platform => platform === PILOT_PLATFORM)
  const manifest = pulseManifestFor(platforms)
  if (!manifest.length) throw new Error('Run scope unavailable')
  const allowedModels = new Set(manifest.map(variant => variant.model))
  const run = await createOrResumeRun(scope,{scanWeek:options.scanWeek,manifest,...(options.runId?{intent:{kind:'repair' as const,sourceRunId:options.runId,intentKey:'repair:'+options.runId}}:{})})
  if (!run) throw new Error('Run scope unavailable')
  const purpose = run.purpose ?? 'canonical'
  if (pilot && purpose !== 'canonical') throw new Error('PULSE_PILOT_SCOPE_DENIED')
  if (purpose === 'recheck' && !isFeatureEnabled('pulse_answer_recheck')) throw new Error('Run scope unavailable')
  if (purpose === 'recheck' && !(await hasReservedRecheckRun(scope, run.id))) throw new Error('Run scope unavailable')
  const items = await claimDueItems(scope,run.id,{owner:`http:${crypto.randomUUID()}`,leaseUntil:new Date(options.deadlineAt),limit:Math.min(5,Math.max(1,options.limit))})
  // Resumed manifests are immutable and can still include a previous plan's models.
  const results = await Promise.allSettled(items.map(async item => {
    const live=await readPulseTarget(scope.clientId)
    if(pilot){
      const allowed=live?.accountId===scope.accountId&&live.allowedPlatforms.includes(PILOT_PLATFORM)
        &&item.platform===PILOT_PLATFORM&&currentPulseModel(item.model)===PILOT_MODEL
      return allowed?processLeasedItem(item,options.deadlineAt,collector):commitAttempt(item,{kind:'blocked',errorCode:'PULSE_PILOT_SCOPE_DENIED'})
    }
    if(item.runPurpose==='recheck'){
      // Exact baseline platform/model pair: no legacy Google remap or substitute.
      const allowed=live?.accountId===scope.accountId&&isFeatureEnabled('pulse_answer_recheck')&&live.allowedPlatforms.includes(item.platform)
        &&pulseManifestFor(live.allowedPlatforms).some(v=>v.platform===item.platform&&v.model===item.model)
      return allowed?processLeasedItem(item,options.deadlineAt,collector):commitAttempt(item,{kind:'blocked',errorCode:'PLAN_HAS_NO_PLATFORMS'})
    }
    const allowed=live?.accountId===scope.accountId&&(item.runPurpose!=='outreach'||isOutreachEntitled(live))&&allowedModels.has(currentPulseModel(item.model))&&pulseManifestFor(live.allowedPlatforms).some(v=>v.model===currentPulseModel(item.model))
    return allowed?processLeasedItem(item,options.deadlineAt,collector):commitAttempt(item,{kind:'blocked',errorCode:'PLAN_HAS_NO_PLATFORMS'})
  }))
  const live=await readPulseTarget(scope.clientId)
  if(live?.accountId===scope.accountId&&live.allowedPlatforms.length&&(purpose!=='recheck'||isFeatureEnabled('pulse_answer_recheck')))await classifySavedAnswers(scope,run.id,options.deadlineAt)
  const coverage = await readRunCoverage(scope,run.id)
  let summary = null
  if (purpose === 'canonical' && coverage.status === 'completed'&&coverage.succeeded>0) summary = await computeWeeklySummary(db(),{accountId:scope.accountId,clientId:scope.clientId,scanWeek:run.scanWeek})
  return { pulseRunId:run.id,scanWeek:run.scanWeek,coverage,processed:results.filter(r => r.status === 'fulfilled' && r.value === 'committed').length,
    nextCursor:coverage.pending > 0 ? 0 : null,citations:0,platforms:platforms.length,summary,
    outcome:results.some(r => r.status === 'rejected') || coverage.classified < coverage.succeeded ? 'partial' : coverage.status }
}
