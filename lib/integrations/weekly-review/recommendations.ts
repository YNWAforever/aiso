import 'server-only'
import { db } from '@/lib/db'
import { inspect } from './policy'
import type { Candidate } from './planning'
import type { Actor } from './store'

/** Revalidate private drafts before surfacing them outside the report. Never return their hash. */
export async function actionableDrafts(scope: Actor, revision: number): Promise<Candidate[]> {
  const sql = db()
  const rows = await sql`
    select j.artifact_id,j.content_hash
    from weekly_reviews j
    where j.account_id=${scope.accountId}::uuid and j.client_id=${scope.clientId}::uuid and j.grant_revision=${revision}
      and j.state='draft' and (j.disposition is null or (j.disposition='accept'
        and weekly_review_approver(j.account_id,j.reviewer_id)))
      and not exists(select 1 from weekly_review_work_events e where e.account_id=j.account_id
        and e.client_id=j.client_id and e.job_id=j.id and e.kind='created')
      and weekly_review_allowed(j.account_id,j.client_id,${scope.actor}::uuid,j.artifact_id,j.content_hash,j.grant_revision)
    order by j.updated_at desc,j.id limit 5`
  const candidates: Candidate[] = []
  for (const row of rows) {
    const { view, job } = await inspect(scope, { artifactId: row.artifact_id, hash: row.content_hash })
    if (!job || view.revision !== revision || !view.proposal || view.workId || view.superseded) continue
    const decision = view.history[0]?.decision
    if (decision && decision !== 'accept') continue
    candidates.push({ id: row.artifact_id, jobId: job.id, decisionVersion: job.version,
      action: view.proposal.action, stage: decision ? 'accepted' : 'review',
      date: view.end, overdue: false, escalated: false, counts: view.facts.visibility })
  }
  return candidates
}
