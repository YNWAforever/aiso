import 'server-only'
import { db } from '@/lib/db'
import { connection, type Actor } from './store'
import { summarizeRecommendations } from './effectiveness'
import { actionableDrafts } from './recommendations'
import { exceptionSummary } from './exceptions'
import { currentFeedback, rankPolicy } from './calibration'
import { rankingAccuracy } from './accuracy'
import { withDecisionOutcomes } from './ranking-outcomes'
import { allocationResults, allocationOutcomes } from './allocation-results'
import { assessOrder, rankOptions, type Candidate } from './planning'
import type { Measurement, Monitor } from './types'

const iso = (v: string | Date | null) => v ? new Date(v).toISOString() : null

export async function monitor(scope: Actor, canManage: boolean): Promise<Monitor> {
  const { accountId, clientId, actor } = scope
  const { revision, active, manager, expires, policy } = await connection(scope)
  const asOf = new Date().toISOString(), today = asOf.slice(0, 10)
  const lastDue = expires?.slice(0, 10) ?? today
  const empty = { pending: 0, stuck: 0, reconcile: 0, blocked: 0, drafts: 0 }
  if (!active) return { revision, active, canManage: false, manager, policy, today, lastDue, assignees: [], items: [], more: false,
    counts: empty, attention: [], effectiveness: [], ranking: [], exceptions: null, schedule: [], scheduleUntil: null,
    asOf, accuracy: rankingAccuracy([]),rankPolicy:{profile:'standard',version:0},rankHistory:[],rankOptions:[],allocationResults:null }
  const sql = db()
  const [jobs, work, members, observations, drafts, exceptions, feedback, policyRecords, results, slots] = await Promise.all([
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
        (select jsonb_agg(x) from (select ex.artifact_id as "artifactId",ex.state,ex.changed_at as updated,
          ex.job_id as "jobId",ex.occurrence,ex.version as "caseVersion",ex.owner_name as owner,
          target.hours,ex.version=0 and ex.changed_at+target.hours*interval '1 hour'<now() as late,
          case when ex.version=0 and ex.changed_at+target.hours*interval '45 minutes'<=now()
            then ex.changed_at+target.hours*interval '1 hour' end as "respondBy",
          coalesce((select jsonb_agg(audit) from (
            select h.kind,coalesce(nullif(p.display_name,''),left(p.id::text,8)) as actor,h.recorded_at as at
            from weekly_review_exception_events h join profiles p on p.account_id=h.account_id and p.id=h.actor_id
            where h.account_id=${accountId}::uuid and h.client_id=${clientId}::uuid and h.job_id=ex.job_id
              and h.occurrence=ex.occurrence and h.grant_revision=ex.grant_revision
              and enterprise_active_member_role(h.account_id,${actor}::uuid)='manager'
            order by h.version desc limit 5) audit),'[]'::jsonb) as history,
          coalesce(ex.claimed_by=${actor}::uuid,false) as mine
          from weekly_open_exceptions(${accountId}::uuid,${clientId}::uuid,${actor}::uuid) ex
          cross join lateral (select weekly_response_hours(${accountId}::uuid,${clientId}::uuid,
            ex.grant_revision,ex.changed_at) as hours) target
          where ex.grant_revision=${revision}
          order by (ex.claimed_by is null) desc,"respondBy" nulls last,ex.changed_at,ex.job_id limit 10) x) attention
      from visible`,
    sql`
      select w.id,w.revision,w.operation_status,w.due_at::text as due,w.due_at<(now() at time zone 'UTC')::date
        and w.operation_status<>'done' as overdue, coalesce(nullif(p.display_name,''),left(w.owner_id::text,8)) as owner,
        j.id as job_id,j.version,j.artifact_id,j.action,e.facts as baseline,e.recorded_at as created,
        s.recorded_at as started,c.recorded_at as completed,
        w.owner_id,w.owner_id=${actor}::uuid as mine,weekly_work_attention(w.account_id,w.client_id,w.id) as attention,
        history.measurements,history.changes,
        (c.recorded_at at time zone 'UTC')::date < date_trunc('week',now() at time zone 'UTC')::date-7
          and (history.last_week is null or history.last_week < (date_trunc('week',now() at time zone 'UTC')::date-7)::text) as unmeasured,
        ${policy.autoMeasure}::boolean and exists (
          select 1 from weekly_review_outcome_holds h where h.account_id=w.account_id and h.client_id=w.client_id
            and h.work_item_id=w.id and h.policy_version=${policy.version} and h.grant_revision=e.grant_revision
            and exists(select 1 from weekly_next_report(w.account_id,w.client_id,${actor}::uuid,w.id,e.grant_revision,e.decision_version) r
              where r.id=h.report_id)
        ) as held
      from weekly_review_work_events e
      join evidence_work_items w on w.account_id=e.account_id and w.client_id=e.client_id and w.id=e.work_item_id
        and w.source_kind='agent-recommendation' and w.source_id=e.job_id
      join weekly_reviews j on j.account_id=e.account_id and j.client_id=e.client_id and j.id=e.job_id
        and j.content_hash=e.report_hash and j.artifact_id=e.report_id
      join profiles p on p.account_id=w.account_id and p.id=w.owner_id
      left join weekly_review_work_events s on s.account_id=e.account_id and s.client_id=e.client_id and s.job_id=e.job_id and s.kind='started'
      left join weekly_review_work_events c on c.account_id=e.account_id and c.client_id=e.client_id and c.job_id=e.job_id and c.kind='completed'
      left join lateral (
        select max(m.facts->>'start') filter(where m.kind='measured') as last_week,
          jsonb_agg(jsonb_build_object('facts',m.facts,'reportId',m.report_id,'recordedAt',m.recorded_at,
          'automatic',m.automation_version is not null)
          order by m.facts->>'start') filter(where m.kind='measured') as measurements,
          jsonb_agg(jsonb_build_object('kind',m.kind,'actor',coalesce(nullif(a.display_name,''),left(a.id::text,8)),
            'owner',coalesce(nullif(o.display_name,''),left(o.id::text,8)), 'due',m.due_at,
            'previousOwner',coalesce(nullif(prev.display_name,''),left(prev.id::text,8)),
            'previousDue',m.previous_due_at,'recordedAt',m.recorded_at) order by m.work_revision desc)
            filter(where m.kind in ('assigned','escalated','acknowledged')) as changes
        from weekly_review_work_events m
        join profiles a on a.account_id=m.account_id and a.id=m.actor_id
        left join profiles o on o.account_id=m.account_id and o.id=m.owner_id
        left join profiles prev on prev.account_id=m.account_id and prev.id=m.previous_owner_id
        where m.account_id=e.account_id and m.client_id=e.client_id and m.job_id=e.job_id
          and m.work_item_id=w.id and m.grant_revision=e.grant_revision and m.decision_version=e.decision_version
      ) history on true
      where e.account_id=${accountId}::uuid and e.client_id=${clientId}::uuid and e.grant_revision=${revision} and e.kind='created'
        and weekly_work_allowed(w.account_id,w.client_id,${actor}::uuid,e.job_id,e.grant_revision,e.decision_version)
      order by (weekly_work_attention(w.account_id,w.client_id,w.id) in ('overdue','unavailable','requested')) desc nulls last,
        (w.operation_status<>'done') desc,w.updated_at desc,w.id limit 51`,
    manager ? sql`
      select p.id,coalesce(nullif(p.display_name,''),left(p.id::text,8)) as name,
        load.open_count,load.overdue,load.due_soon,load.escalations,load.maximum,load.capacity_version,
        forecast.week_count,forecast.arrivals,forecast.due7,forecast.due14,forecast.due28
      from profiles p join clients c on c.account_id=p.account_id
      cross join lateral weekly_member_load(p.account_id,${actor}::uuid,p.id) load
      cross join lateral weekly_member_forecast(p.account_id,${actor}::uuid,p.id) forecast
      where p.account_id=${accountId}::uuid and c.id=${clientId}::uuid and c.status='active'
        and enterprise_active_member_role(p.account_id,${actor}::uuid)='manager'
        and enterprise_active_member_role(p.account_id,p.id) in ('editor','manager')
      order by load.open_count,load.overdue,load.escalations,load.due_soon,name,p.id` : [],
    sql`
      select j.action,w.id,started.rank_at_start,done.job_id is not null as completed,
        e.facts->'visibility' as baseline,m.first_result,m.latest,m.first_week,m.weeks
      from weekly_review_work_events e
      join weekly_reviews j on j.account_id=e.account_id and j.client_id=e.client_id and j.id=e.job_id
        and j.artifact_id=e.report_id and j.content_hash=e.report_hash
      join evidence_work_items w on w.account_id=e.account_id and w.client_id=e.client_id and w.id=e.work_item_id
        and w.source_id=j.id and w.source_kind='agent-recommendation'
      left join weekly_review_work_events started on started.account_id=e.account_id and started.client_id=e.client_id
        and started.job_id=j.id and started.work_item_id=w.id and started.kind='started'
        and started.grant_revision=e.grant_revision and started.decision_version=e.decision_version
      left join weekly_review_work_events done on done.account_id=e.account_id and done.client_id=e.client_id
        and done.job_id=j.id and done.work_item_id=w.id and done.kind='completed'
        and done.grant_revision=e.grant_revision and done.decision_version=e.decision_version and w.operation_status='done'
      left join lateral (
        select (array_agg(f.facts->'visibility' order by f.recorded_at,f.id))[1] as first_result,
          (array_agg(f.facts->>'start' order by f.recorded_at,f.id))[1] as first_week,
          jsonb_object_agg(f.facts->>'start',f.facts->'visibility') as weeks,
          (array_agg(f.facts->'visibility' order by f.facts->>'start' desc))[1] as latest
        from weekly_review_work_events f where f.account_id=e.account_id and f.client_id=e.client_id
          and f.job_id=e.job_id and f.work_item_id=e.work_item_id and f.kind='measured'
          and f.grant_revision=e.grant_revision and f.decision_version=e.decision_version
          and done.job_id is not null and f.recorded_at>=done.recorded_at
      ) m on true
      where e.account_id=${accountId}::uuid and e.client_id=${clientId}::uuid and e.grant_revision=${revision}
        and e.kind='created' and weekly_work_allowed(e.account_id,e.client_id,${actor}::uuid,e.job_id,e.grant_revision,e.decision_version)
      order by started.recorded_at,w.id`,
    actionableDrafts(scope, revision),
    manager ? exceptionSummary(scope, revision) : null,
    currentFeedback(scope, revision),
    rankPolicy(scope,revision),
    manager ? allocationResults(scope,revision) : null,
    sql`
      select s.owner_id,coalesce(nullif(p.display_name,''),left(p.id::text,8)) as name,s.starts_at,
        s.starts_at+interval '30 minutes'<=now() as elapsed,
        case when s.client_id=${clientId}::uuid then s.work_item_id end as work_id
      from weekly_active_schedule(${accountId}::uuid,${actor}::uuid) s
      join profiles p on p.account_id=${accountId}::uuid and p.id=s.owner_id
      where s.client_id=${clientId}::uuid or (s.starts_at+interval '30 minutes'>now()
        and (s.owner_id=${actor}::uuid or enterprise_active_member_role(p.account_id,${actor}::uuid)='manager'))
      order by s.starts_at,s.owner_id`,
  ])
  const { attention, ...counts } = jobs[0]
  const rankingPolicy=policyRecords.current
  const starts=observations.map(row => ({
    id: row.id, action: row.action, rank: row.rank_at_start, baseline: row.baseline, latest: row.first_result,
    firstWeek:row.first_week, weeks:row.weeks,
  }))
  const accuracy = rankingAccuracy(starts,rankingPolicy.profile,rankingPolicy.version)
  const effectiveness = summarizeRecommendations(observations.filter(row => row.completed).map(row => ({
    action: row.action, baseline: row.baseline, latest: row.latest,
  })))
  const open: Candidate[] = work.slice(0, 50).filter(row => row.operation_status !== 'done').map(row => ({
    jobId: row.job_id, decisionVersion: row.version,
    id: row.id, action: row.action, stage: row.operation_status, date: row.due, overdue: row.overdue,
    escalated: !!row.attention && row.attention !== 'acknowledged', counts: row.baseline.visibility,
  }))
  const schedule = slots.map(row => ({
    ownerId: row.owner_id, name: row.name, workId: row.work_id, start: iso(row.starts_at)!, elapsed: row.elapsed,
  }))
  return {
    asOf, schedule, scheduleUntil: expires, accuracy, effectiveness, exceptions,
    allocationResults:results ? allocationOutcomes(results,starts) : null,
    trialPrevious:policyRecords.history[0]?.kind==='trial' ? policyRecords.history[0].previous : null,
    rankPolicy:rankingPolicy,rankHistory:manager ? withDecisionOutcomes(policyRecords.history,starts) : [],
    rankOptions:manager ? rankOptions([...drafts,...open],effectiveness,feedback,rankingPolicy.profile) : [],
    ranking: assessOrder([...drafts, ...open], effectiveness, feedback,rankingPolicy.profile),
    revision, active, canManage, manager, policy, today, lastDue, assignees: members.map(row => ({
      id: row.id, name: row.name, open: row.open_count, overdue: row.overdue, dueSoon: row.due_soon, escalations: row.escalations,
      limit: row.maximum, capacityVersion: row.capacity_version,
      forecast: { weeks: row.week_count, arrivals: row.arrivals, finishes: [row.due7,row.due14,row.due28] },
    })),
    counts: counts as Monitor['counts'], attention: attention ?? [], more: work.length > 50,
    items: work.slice(0, 50).map(row => {
      const measurements: Measurement[] = row.measurements ?? []
      const latest = measurements.at(-1)
      return {
        id: row.id, version: row.version, revision: row.revision, artifactId: row.artifact_id,
        scheduledAt: schedule.find(slot => slot.workId === row.id)?.start ?? null,
        owner: row.owner, due: row.due, overdue: row.overdue, action: row.action, stage: row.operation_status,
        created: iso(row.created)!, started: iso(row.started), completed: iso(row.completed), measured: latest?.recordedAt ?? null,
        ownerId: row.owner_id, mine: row.mine, attention: row.attention, changes: row.changes ?? [], measurements,
        baseline: row.baseline, followup: latest?.facts ?? null, nextReportId: latest?.reportId ?? null,
        held: row.held === true, unmeasured: row.unmeasured === true,
        reopened: row.changes?.[0]?.kind === 'acknowledged' && row.attention !== 'acknowledged' &&
          !!row.attention && Date.now() - Date.parse(row.changes[0].recordedAt) >= policy.reminderDays * 86400000,
      }
    }),
  }
}
