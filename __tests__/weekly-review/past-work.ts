import { randomUUID } from 'node:crypto'
import { ids } from '../enterprise/fixture'
import { period, scope, session } from './fixture'
import { decideEnterpriseArtifact, saveEnterpriseArtifact } from '@/lib/enterprise/store'

/** Seed a completed historical item, without relaxing the 72-hour gate on new work. */
export async function pastWork(revision: number, history: boolean | 'legacy' = false) {
  const pg = session.pg!
  const day = (n: number) => new Date(Date.parse(period.start) + n * 86400000).toISOString().slice(0, 10)
  const shift = history ? 14 : 0
  const facts = {
    start: day(-14-shift), end: day(-8-shift), clicks: 420, impressions: 10700, sessions: 1100, conversions: 32,
    visibility: { present: 15, classified: 30, unknown: 2, included: 32, available: 32 },
  }
  const baseline = await saveEnterpriseArtifact(scope, ids.manager, 'executive_report', {
    version: 'executive-report.v1', locale: 'en', generatedAt: day(-6-shift) + 'T00:00:00Z',
    client: { domain: 'example.com' }, window: { start: facts.start, end: facts.end },
    visibility: { observations: 32, availableObservations: 32, classified: 30, unknown: 2, answerPresence: 0.5 },
  })
  await decideEnterpriseArtifact(scope, ids.admin, { artifactId: baseline.id, decision: 'approved',
    reason: 'Previously approved', requestId: randomUUID() })
  await pg.exec('reset role')
  await pg.query('update search_console_bindings set bound_at=$1 where account_id=$2', [day(-30), ids.account])
  await pg.exec('set role aeo_app')
  const job = randomUUID(), workId = randomUUID()
  await pg.query(`insert into weekly_reviews(id,account_id,client_id,artifact_id,content_hash,grant_revision,requested_by,
    state,attempt,action,version,disposition,reviewer_id,reviewed_at)
    values($1,$2,$3,$4,$5,$6,$7,'draft',0,'REVIEW_UNMENTIONED_ANSWERS',2,'accept',$8,$9)`,
    [job, ids.account, ids.client, baseline.id, baseline.content_hash, revision, ids.manager, ids.admin, day(-5-shift)])
  await pg.query(`insert into weekly_review_events(account_id,client_id,job_id,actor_id,grant_revision,transition,reason,version)
    values($1,$2,$3,$4,$5,'accept','human_review',2)`, [ids.account, ids.client, job, ids.admin, revision])
  await pg.query(`insert into evidence_work_items(id,account_id,client_id,opportunity_key,source_kind,source_id,rule_version,
    evidence_fingerprint,evidence_snapshot,title,action,locale,owner_id,due_at,operation_status,revision)
    values ($1,$2,$3,$4,'agent-recommendation',$5,'stored-recommendation.v1',$6,'{"kind":"weekly-review"}',
      'Weekly review','Review omissions','en',$7,$8,'done',3)`,
    [workId, ids.account, ids.client, 'stored-recommendation.v1:agent-recommendation:' + job + ':', job,
      baseline.content_hash, ids.manager, day(-1-shift)])
  for (const [kind, offset] of [['created', -5], ['started', -4], ['completed', -3]] as const) {
    const initial = kind === 'created'
    await pg.query(`insert into weekly_review_work_events(account_id,client_id,job_id,work_item_id,grant_revision,
      decision_version,actor_id,kind,report_id,report_hash,recorded_at,facts)
      values($1,$2,$3,$4,$5,2,$6,$7,$8,$9,$10,$11)`, [ids.account, ids.client, job, workId, revision, ids.manager,
      kind, initial ? baseline.id : null, initial ? baseline.content_hash : null, day(offset-shift), initial ? JSON.stringify(facts) : null])
  }
  if (history) {
    // Exercise pre-existing measurements rather than changing the live 72-hour policy.
    const weeks = [[-14, 16, 34], [-7, 14, 31]]
    for (const [offset, present, conversions] of history === 'legacy' ? weeks.slice(0, 1) : weeks) {
      const week = { ...facts, start: day(offset), end: day(offset+6), conversions,
        clicks: offset === -14 ? 455 : 438, sessions: offset === -14 ? 1150 : 1120,
        visibility: { ...facts.visibility, present } }
      const later = await saveEnterpriseArtifact(scope, ids.manager, 'executive_report', {
        version: 'executive-report.v1', locale: 'en', client: { domain: 'example.com' },
        generatedAt: day(offset + 7) + 'T00:00:00Z', window: { start: week.start, end: week.end },
      })
      await decideEnterpriseArtifact(scope, ids.admin, { artifactId: later.id, decision: 'approved',
        reason: 'Historical comparison', requestId: randomUUID() })
      await pg.query(`insert into weekly_review_work_events(account_id,client_id,job_id,work_item_id,grant_revision,
        decision_version,actor_id,kind,report_id,report_hash,recorded_at,facts)
        values ($1,$2,$3,$4,$5,2,$6,'measured',$7,$8,$9,$10)`,
        [ids.account, ids.client, job, workId, revision, ids.manager, later.id, later.content_hash,
          day(offset + 7), JSON.stringify(week)])
    }
  }
  return workId
}
