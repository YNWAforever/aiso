import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import { db } from '@/lib/db'
import { readReviewRun } from '@/lib/entities/review-run'
import { analyseAnswer } from '../analysis'
import { ANALYSIS_VERSION } from '../analysis-fallback'
import { mergeCompetitorRefs } from '@/lib/competitors/schema'
import { computeWeeklySummary } from '../summary'
import type { PulseScope } from './schema'
import { pulseExecutionGate } from '@/lib/pulse/pilot/gate'

/** One owner-confirmed observation per call. A lost response can replay the projection. */
export async function reassessIdentity(
  scope: PulseScope,
  runId: string,
  observationId: string,
  revision: number,
  classify = analyseAnswer,
) {
  const gate = pulseExecutionGate()
  if (gate.state === 'blocked') throw new Error(gate.code)
  if (gate.state === 'pilot') throw new Error('PULSE_PILOT_SCOPE_DENIED')
  const sql = db(),
    review = await readReviewRun(scope, runId, observationId),
    { identity } = review
  if (identity.revision !== revision || !revision) throw Error('IDENTITY_CHANGED')
  const run = review.runs.find((r) => r.id === runId)!
  async function summarize() {
    if (run.purpose === 'canonical')
      await computeWeeklySummary(sql, { accountId: scope.accountId, clientId: scope.clientId, scanWeek: run.week })
  }
  if (!review.answers.length) throw Error('RUN_NOT_FOUND')
  if (!review.affected.includes(observationId)) {
    await summarize()
    return 'unchanged'
  }
  const observed = review.answers.find((a) => a.id === observationId)!
  const hash = createHash('sha256').update(observed.answer).digest('hex')
  const key = createHash('sha256')
    .update(JSON.stringify([hash, identity, ANALYSIS_VERSION]))
    .digest('hex')
  const token = randomUUID()
  const [claim] =
    await sql`insert into pulse_legacy_classification_attempts(account_id,client_id,observation_id,intent_key,answer_hash,context,lease_token,lease_until)
    select i.account_id,i.client_id,m.id,${key},${hash},jsonb_build_object('basis','identity-review','identity',${JSON.stringify(identity)}::jsonb,'version',${ANALYSIS_VERSION}::text,'previous',a.classification,'attemptId',a.id),${token}::uuid,now()+interval '45 seconds'
    from pulse_metrics m join pulse_run_items i on i.id=m.run_item_id and i.client_id=m.client_id join pulse_item_attempts a on a.id=i.accepted_attempt_id and a.item_id=i.id and a.account_id=i.account_id and a.client_id=i.client_id join client_entities e on e.client_id=i.client_id and e.account_id=i.account_id
    where m.id=${observationId}::uuid and i.account_id=${scope.accountId} and i.client_id=${scope.clientId}::uuid and i.run_id=${runId}::uuid and i.status='succeeded' and i.classification_status='classified' and m.raw_answer=a.raw_answer and a.raw_answer=${observed.answer} and e.revision=${revision}
    on conflict(account_id,observation_id,intent_key) do nothing returning id`
  if (!claim) return 'alreadyRequested'
  const [context] =
    await sql`select manifest->'brand' as brand from pulse_runs where id=${runId}::uuid and client_id=${scope.clientId}::uuid and account_id=${scope.accountId}`
  const competitors = mergeCompetitorRefs(context.brand.competitors, context.brand.competitorRefs ?? [])
  const result = await classify({
    answer: observed.answer,
    brandName: identity.name,
    brandAliases: identity.aliases,
    competitors,
  })
  const serialized = JSON.stringify({ ...result, identity })
  const [, , committed] = await sql.transaction([
    sql`select revision from client_entities where account_id=${scope.accountId} and client_id=${scope.clientId}::uuid for share`,
    sql`select id from pulse_run_items where account_id=${scope.accountId} and client_id=${scope.clientId}::uuid and run_id=${runId}::uuid and id=(select run_item_id from pulse_metrics where client_id=${scope.clientId}::uuid and id=${observationId}::uuid) for update`,
    sql`with eligible as (select i.id,a.id as attempt,m.id as observation from pulse_metrics m join pulse_run_items i on i.id=m.run_item_id and i.client_id=m.client_id join pulse_item_attempts a on a.id=i.accepted_attempt_id and a.item_id=i.id and a.client_id=i.client_id and a.account_id=i.account_id join client_entities e on e.client_id=i.client_id and e.account_id=i.account_id join pulse_legacy_classification_attempts j on j.observation_id=m.id and j.account_id=i.account_id and j.client_id=i.client_id
      where i.account_id=${scope.accountId} and i.client_id=${scope.clientId}::uuid and i.run_id=${runId}::uuid and m.id=${observationId}::uuid and i.status='succeeded' and i.classification_status='classified' and j.id=${claim.id} and j.status='started' and j.lease_token=${token}::uuid and j.lease_until>now() and e.revision=${revision} and a.classification=j.context->'previous' and a.id::text=j.context->>'attemptId' and a.raw_answer=m.raw_answer and a.raw_answer=${observed.answer}
      and ${result.classificationStatus === 'classified' || result.diagnosticReason === 'brand_identity_uncertain'}),
    attempt as (update pulse_item_attempts a set classification=${serialized}::jsonb,classifier_version=${result.version},classifier_method=${result.method} from eligible x where a.id=x.attempt returning a.id),
    metric as (update pulse_metrics m set brand_mentioned=${result.brandMentioned},mention_position=${result.mentionPosition},matched_text=${JSON.stringify(result.matchedText)}::jsonb,sentiment=${result.sentiment},competitors_mentioned=${result.competitorsMentioned}::text[],classifier_method=${result.method},classifier_version=${result.version},classification_status=${result.classificationStatus} from eligible x where m.id=x.observation and x.attempt in(select id from attempt) returning m.id),
    item as (update pulse_run_items i set classification_status=${result.classificationStatus},classification_next_at=case when ${result.diagnosticReason === 'brand_identity_uncertain'} then 'infinity'::timestamptz else classification_next_at end,updated_at=now() from eligible x where i.id=x.id and x.observation in(select id from metric) returning i.id)
    update pulse_legacy_classification_attempts set status=case when exists(select 1 from item) then ${result.classificationStatus} else 'failed' end,analysis=${serialized}::jsonb,usage=${JSON.stringify(result.providerUsage ?? null)}::jsonb,finished_at=now() where id=${claim.id} and account_id=${scope.accountId} and client_id=${scope.clientId}::uuid and lease_token=${token}::uuid returning status`,
  ])
  if (!committed[0] || committed[0].status === 'failed') throw Error('REVIEW_FAILED')
  await summarize()
  return result.diagnosticReason === 'brand_identity_uncertain' ? 'uncertain' : 'reassessed'
}
