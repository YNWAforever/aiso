import 'server-only'
import { db } from '@/lib/db'
import { connection, type Actor } from './store'
import type { Monitor } from './types'

const iso = (v: string | Date | null) => v ? new Date(v).toISOString() : null

export async function monitor(scope: Actor, canManage: boolean): Promise<Monitor> {
  const { accountId, clientId, actor } = scope
  const { revision, active } = await connection(scope)
  const empty = { pending: 0, stuck: 0, reconcile: 0, blocked: 0, drafts: 0 }
  if (!active) return { revision, canManage: false, items: [], more: false, counts: empty, attention: [] }
  const sql = db()
  const [jobs, work] = await Promise.all([
    sql`
      with visible as (
        select j.artifact_id,j.state,j.updated_at,j.disposition,
          (j.state in ('submitting','reading') and j.lease_until<=clock_timestamp())
          or (j.state in ('waiting','queued') and j.updated_at<clock_timestamp()-interval '2 minutes') as stuck
        from weekly_reviews j
        where j.account_id=${accountId}::uuid and j.client_id=${clientId}::uuid and j.grant_revision=${revision}
          and weekly_review_allowed(j.account_id,j.client_id,${actor}::uuid,j.artifact_id,j.content_hash,j.grant_revision)
      )
      select count(*) filter(where state in ('queued','submitting','waiting','reading'))::int pending,
        count(*) filter(where stuck)::int stuck,count(*) filter(where state='reconcile')::int reconcile,
        count(*) filter(where state in ('held','failed','budget'))::int blocked,
        count(*) filter(where state='draft' and disposition is null)::int drafts,
        (select jsonb_agg(x) from (select artifact_id as "artifactId",state,updated_at as updated from visible
          where state in ('reconcile','held','failed','budget') or stuck order by updated_at desc,artifact_id limit 10) x) attention
      from visible`,
    sql`
      select w.id,w.revision,w.operation_status,w.due_at::text as due,w.due_at<(now() at time zone 'UTC')::date
        and w.operation_status<>'done' as overdue, coalesce(nullif(p.display_name,''),left(w.owner_id::text,8)) as owner,
        j.version,j.artifact_id,j.action,e.facts as baseline,e.recorded_at as created,
        s.recorded_at as started,c.recorded_at as completed,m.recorded_at as measured,
        m.facts as followup,m.report_id as next_report_id
      from weekly_review_work_events e
      join evidence_work_items w on w.account_id=e.account_id and w.client_id=e.client_id and w.id=e.work_item_id
        and w.source_kind='agent-recommendation' and w.source_id=e.job_id
      join weekly_reviews j on j.account_id=e.account_id and j.client_id=e.client_id and j.id=e.job_id
        and j.content_hash=e.report_hash and j.artifact_id=e.report_id
      join profiles p on p.account_id=w.account_id and p.id=w.owner_id
      left join weekly_review_work_events s on s.account_id=e.account_id and s.client_id=e.client_id and s.job_id=e.job_id and s.kind='started'
      left join weekly_review_work_events c on c.account_id=e.account_id and c.client_id=e.client_id and c.job_id=e.job_id and c.kind='completed'
      left join weekly_review_work_events m on m.account_id=e.account_id and m.client_id=e.client_id and m.job_id=e.job_id and m.kind='measured'
      where e.account_id=${accountId}::uuid and e.client_id=${clientId}::uuid and e.grant_revision=${revision} and e.kind='created'
        and weekly_work_allowed(w.account_id,w.client_id,${actor}::uuid,e.job_id,e.grant_revision,e.decision_version)
      order by w.updated_at desc,w.id limit 51`,
  ])
  const { attention, ...counts } = jobs[0]
  return {
    revision, canManage, counts: counts as Monitor['counts'], attention: attention ?? [], more: work.length > 50,
    items: work.slice(0, 50).map(row => ({
      id: row.id, version: row.version, revision: row.revision, artifactId: row.artifact_id,
      owner: row.owner, due: row.due, overdue: row.overdue, action: row.action, stage: row.operation_status,
      created: iso(row.created)!, started: iso(row.started), completed: iso(row.completed), measured: iso(row.measured),
      baseline: row.baseline, followup: row.followup, nextReportId: row.next_report_id,
    })),
  }
}
