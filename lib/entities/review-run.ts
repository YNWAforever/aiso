import 'server-only'
import { db } from '@/lib/db'
import { isoDate } from '@/lib/iso-date'
import {
  needsIdentityReview,
  type MentionIdentity,
  type RecordedVerdict,
} from '@/lib/pulse/identity-review'
import type { PulseScope } from '@/lib/pulse/runs/schema'

export async function readReviewRun(
  scope: PulseScope,
  requested: string | null,
  observationId: string | null = null,
) {
  const sql = db()
  const runs =
    await sql`select id, scan_week, purpose from pulse_runs where client_id=${scope.clientId}::uuid and account_id=${scope.accountId} and purpose in ('canonical','retest') order by created_at desc, id desc limit 30`
  const runId: string | null = requested ?? runs[0]?.id ?? null
  if (runId && !runs.some((r) => r.id === runId)) throw Error('RUN_NOT_FOUND')
  const [brand] =
    await sql`select coalesce(e.display_name,c.brand_name) as name, coalesce(e.aliases,'[]'::jsonb) as aliases, coalesce(e.revision,0) as revision,c.domain,c.competitors from clients c left join client_entities e on e.client_id=c.id and e.account_id=c.account_id where c.id=${scope.clientId}::uuid and c.account_id=${scope.accountId}`
  if (!brand) throw Error('RUN_NOT_FOUND')
  const identity: MentionIdentity = {
    name: brand.name,
    aliases: brand.aliases,
    revision: brand.revision,
  }
  const rows = runId
    ? await sql`select m.id,a.raw_answer,a.classification,a.classifier_method,i.classification_status from pulse_run_items i join pulse_item_attempts a on a.id=i.accepted_attempt_id and a.item_id=i.id and a.account_id=i.account_id and a.client_id=i.client_id join pulse_metrics m on m.run_item_id=i.id and m.client_id=i.client_id and m.raw_answer=a.raw_answer where i.run_id=${runId}::uuid and i.client_id=${scope.clientId}::uuid and i.account_id=${scope.accountId} and i.status='succeeded' and (${observationId}::uuid is null or m.id=${observationId}::uuid) order by i.id`
    : []
  const answers = rows.map((r) => ({
    id: String(r.id),
    answer: String(r.raw_answer),
    verdict: { method: r.classifier_method, ...r.classification } as RecordedVerdict,
    ready: r.classification_status === 'classified',
  }))
  return {
    runId,
    runs: runs.map((r) => ({
      id: String(r.id),
      week: isoDate(r.scan_week, ''),
      purpose: String(r.purpose),
    })),
    identity,
    domain: brand.domain as string | null,
    competitors: (brand.competitors ?? []) as string[],
    answers,
    affected: answers
      .filter((r) => r.ready && needsIdentityReview(r.answer, r.verdict, identity))
      .map((r) => r.id),
  }
}
