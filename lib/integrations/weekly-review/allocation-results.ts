import 'server-only'
import { db } from '@/lib/db'
import type { Actor } from './store'

export type AllocationResults = {
  total:number; onTime:number; late:number; overdue:number; pending:number; reassigned:number
  elapsed:number; started:number; replanned:number
}

/** Only simultaneous owner changes and time reservations count. Ordinary bookings are not transfers. */
export async function allocationResults(scope:Actor,revision:number):Promise<AllocationResults> {
  const {accountId,clientId,actor}=scope
  const sql=db()
  const [row]=await sql`
    with moves as (
      select a.due_at,s.starts_at+interval '30 minutes' as ends,
        (m.finished at time zone 'UTC')::date as completed,m.started,m.reassigned,
        least(m.reassigned,(
          select min(b.recorded_at) from weekly_review_schedule_events b
          where b.account_id=a.account_id and b.client_id=a.client_id and b.work_item_id=a.work_item_id
            and b.grant_revision=a.grant_revision and b.decision_version=a.decision_version
            and b.work_revision>a.work_revision
        ),m.shortened) as changed
      from weekly_review_work_events a join weekly_review_schedule_events s
        on s.account_id=a.account_id and s.client_id=a.client_id and s.work_item_id=a.work_item_id
          and s.job_id=a.job_id and s.work_revision=a.work_revision and a.owner_id=s.owner_id
          and s.grant_revision=a.grant_revision and s.decision_version=a.decision_version
      cross join lateral (
        select min(e.recorded_at) filter(where e.kind='started') as started,
          min(e.recorded_at) filter(where e.kind='completed') as finished,
          min(e.recorded_at) filter(where e.kind='assigned' and e.owner_id<>e.previous_owner_id) as reassigned,
          min(e.recorded_at) filter(where e.kind='assigned' and e.due_at<(s.starts_at at time zone 'UTC')::date) as shortened
        from weekly_review_work_events e where e.account_id=a.account_id and e.client_id=a.client_id
          and e.work_item_id=a.work_item_id and e.job_id=a.job_id and e.grant_revision=a.grant_revision
          and e.decision_version=a.decision_version and e.work_revision>a.work_revision
      ) m
      where a.account_id=${accountId}::uuid and a.client_id=${clientId}::uuid and a.grant_revision=${revision}
        and a.kind='assigned' and a.owner_id<>a.previous_owner_id and s.starts_at is not null
        and weekly_manager_allowed(a.account_id,a.client_id,${actor}::uuid,a.grant_revision)
        and weekly_work_allowed(a.account_id,a.client_id,${actor}::uuid,a.job_id,a.grant_revision,a.decision_version)
    )
    select count(*)::int as total,
      count(*) filter(where reassigned is null and completed<=due_at)::int as "onTime",
      count(*) filter(where reassigned is null and completed>due_at)::int as late,
      count(*) filter(where reassigned is null and completed is null and due_at<(now() at time zone 'UTC')::date)::int as overdue,
      count(*) filter(where reassigned is null and completed is null and due_at>=(now() at time zone 'UTC')::date)::int as pending,
      count(reassigned)::int as reassigned,
      count(*) filter(where ends<=now() and (changed is null or changed>=ends))::int as elapsed,
      count(*) filter(where ends<=now() and (changed is null or changed>=ends) and started<=ends)::int as started,
      count(*) filter(where changed<ends)::int as replanned
    from moves`
  return row as AllocationResults
}
