import 'server-only'
import { db } from '@/lib/db'
import type { Actor } from './store'
import { evaluateRecommendation, type Evaluation, type Result } from './effectiveness'

type TransferStats = {
  total:number; onTime:number; late:number; overdue:number; pending:number; reassigned:number
  elapsed:number; started:number; replanned:number
  turnaroundMinutes:number|null
}
type StrategyStats=TransferStats & {strategy:'spread'|'compact'|'earliest'|'legacy';grouped:number}
type History=TransferStats & {owners:(TransferStats & {id:string;name:string})[]
  strategies:(StrategyStats & {completedIds:string[]})[]}
export type AllocationResults=Omit<History,'strategies'> & {
  strategies:(StrategyStats & {outcomes:Record<Result,number>})[]
}

/** First eligible result after completion. A subsequent transfer ends attribution to the earlier owner. */
export function allocationOutcomes(history:History,observations:(Evaluation & {id:string})[]):AllocationResults {
  const byWork=new Map(observations.map(row=>[row.id,row]))
  return {...history,strategies:history.strategies.map(({completedIds,...stats})=>{
    const outcomes={higher:0,lower:0,unchanged:0,pending:0,insufficient:0}
    for (const id of completedIds) {
      const row=byWork.get(id)
      outcomes[row?evaluateRecommendation(row):'insufficient']++
    }
    return {...stats,outcomes}
  })}
}

/** Only simultaneous owner changes and time reservations count. Ordinary bookings are not transfers. */
export async function allocationResults(scope:Actor,revision:number):Promise<History> {
  const {accountId,clientId,actor}=scope
  const sql=db()
  const [row]=await sql`
    with moves as (
      select a.owner_id,a.due_at,s.starts_at+interval '30 minutes' as ends,
        a.work_item_id,coalesce(s.allocation_strategy,'legacy') as strategy,s.allocation_size,
        extract(epoch from m.finished-a.recorded_at)/60 as minutes,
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
    ), stats as (
    select owner_id,strategy,count(*)::int as total,
      count(*) filter(where allocation_size>1)::int as grouped,
      coalesce(jsonb_agg(work_item_id) filter(where reassigned is null and completed is not null),'[]'::jsonb) as "completedIds",
      count(*) filter(where reassigned is null and completed<=due_at)::int as "onTime",
      count(*) filter(where reassigned is null and completed>due_at)::int as late,
      count(*) filter(where reassigned is null and completed is null and due_at<(now() at time zone 'UTC')::date)::int as overdue,
      count(*) filter(where reassigned is null and completed is null and due_at>=(now() at time zone 'UTC')::date)::int as pending,
      count(reassigned)::int as reassigned,
      count(*) filter(where ends<=now() and (changed is null or changed>=ends))::int as elapsed,
      count(*) filter(where ends<=now() and (changed is null or changed>=ends) and started<=ends)::int as started,
      count(*) filter(where changed<ends)::int as replanned,
      round(percentile_cont(0.5) within group(order by minutes)
        filter(where reassigned is null and minutes>=0))::int as "turnaroundMinutes"
    from moves group by grouping sets ((),(owner_id),(strategy))
    )
    select (to_jsonb(t)-'owner_id'-'strategy'-'grouped'-'completedIds') as totals,
      (select coalesce(jsonb_agg(to_jsonb(v)-'owner_id' order by v.strategy),'[]'::jsonb)
        from stats v where v.strategy is not null) as strategies,
      (select coalesce(jsonb_agg(
      (to_jsonb(s)-'owner_id'-'strategy'-'grouped'-'completedIds') || jsonb_build_object('id',s.owner_id,'name',coalesce(nullif(p.display_name,''),left(p.id::text,8)))
      order by s.overdue desc,s.late desc,s.total desc,s.owner_id),'[]'::jsonb)
      from stats s join profiles p on p.id=s.owner_id and p.account_id=${accountId}::uuid
      where s.owner_id is not null) as owners
    from stats t where t.owner_id is null and t.strategy is null`
  return {...row.totals,owners:row.owners,strategies:row.strategies}
}
