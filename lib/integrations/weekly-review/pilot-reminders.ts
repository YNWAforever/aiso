import 'server-only'
import {db} from '@/lib/db'
import {diagnosticContract} from './diagnostics'

export type PilotReminder={
  clientId:string;name:string;version:number;reviewUntil:string;open:number;mine:boolean;carried:boolean
  task:'assign'|'review'|'reassign'|'recheck'|'correct'|'renew'|'watch'
  urgency:'expired'|'soon'|'later'
}
export type PilotInbox={rows:PilotReminder[];more:boolean;checkedAt:string}

// One item per active brand. A cleared review remains on the expiry watch until the grant changes.
// This view is read-only and does not return the underlying evidence, findings or reviewer identities.
export async function pilotReminders(accountId:string,actor:string,page:number,mine:boolean):Promise<PilotInbox>{
  const sql=db()
  const size=20
  const rows=await sql`
    with latest as (
      select g.account_id,g.client_id,g.revision,c.brand_name as name,p.version,p.actor_id,
        p.diagnostic_id,p.decision_version,p.validation_version,p.pair_check is not null as bound,
        least(g.expires_at,p.review_until,diag.checked_at+interval '24 hours') as deadline,
        diag.contract_version=${diagnosticContract} and diag.status='ready'
          and enterprise_active_member_role(g.account_id,p.actor_id)='manager'
          and enterprise_active_member_role(g.account_id,v.actor_id)='manager'
          and v.decision='accept' and valid.passed
          and diag.id=(select d.id from weekly_review_diagnostics d where d.account_id=g.account_id
            and d.client_id=g.client_id and d.grant_revision=g.revision order by d.checked_at desc,d.id desc limit 1)
          and v.run_version=(select max(run.version) from weekly_review_sandbox_runs run where run.account_id=g.account_id
            and run.client_id=g.client_id and run.grant_revision=g.revision and run.diagnostic_id=diag.id)
          and v.version=(select max(dec.version) from weekly_review_sandbox_decisions dec where dec.account_id=g.account_id
            and dec.client_id=g.client_id and dec.grant_revision=g.revision and dec.diagnostic_id=diag.id)
          and valid.version=(select max(z.version) from weekly_review_sandbox_validations z where z.account_id=g.account_id
            and z.client_id=g.client_id and z.grant_revision=g.revision and z.diagnostic_id=diag.id
            and z.decision_version=v.version) as fresh
      from weekly_review_grants g join clients c on c.account_id=g.account_id and c.id=g.client_id
      cross join lateral (
        select version,actor_id,diagnostic_id,decision_version,validation_version,pair_check,review_until
        from weekly_review_pilot_history h where h.account_id=g.account_id and h.client_id=g.client_id
          and h.grant_revision=g.revision order by version desc limit 1
      ) p
      join weekly_review_diagnostics diag on diag.account_id=g.account_id and diag.client_id=g.client_id
        and diag.grant_revision=g.revision and diag.id=p.diagnostic_id
      join weekly_review_sandbox_decisions v on v.account_id=g.account_id and v.client_id=g.client_id
        and v.grant_revision=g.revision and v.diagnostic_id=diag.id and v.version=p.decision_version
      join weekly_review_sandbox_validations valid on valid.account_id=g.account_id and valid.client_id=g.client_id
        and valid.grant_revision=g.revision and valid.diagnostic_id=diag.id and valid.decision_version=v.version
        and valid.version=p.validation_version
      where g.account_id=${accountId}::uuid and weekly_manager_allowed(g.account_id,g.client_id,${actor}::uuid,g.revision)
    ), work as (
      select l.*,t.reviewer_id as assigned,r.history_version as reviewed,coalesce(r.issues,0) as issues,
        coalesce(r.issues>0 and (l.fresh is not true or r.carried),false) as carried,
        case when l.deadline<=statement_timestamp() then 'expired'
          when l.deadline<=statement_timestamp()+interval '4 hours' then 'soon' else 'later' end as urgency,
        case when l.fresh is not true or not l.bound or l.deadline<=statement_timestamp() then 'renew'
          when r.history_version=l.version and r.active is not true then 'renew'
          when r.history_version=l.version then case when r.issues>0 then 'correct' else 'watch' end
          when t.reviewer_id is null then 'assign'
          when t.active is not true then 'reassign'
          when r.issues>0 then 'recheck' else 'review' end as task
      from latest l
      left join lateral (
        select s.reviewer_id,er.revision=s.reviewer_role_revision
          and enterprise_active_member_role(s.account_id,s.reviewer_id)='manager' as active
        from weekly_review_pilot_assignments s left join enterprise_roles er
          on er.account_id=s.account_id and er.profile_id=s.reviewer_id
        where s.account_id=l.account_id and s.client_id=l.client_id and s.grant_revision=l.revision
          and s.history_version=l.version order by s.version desc limit 1
      ) t on true
      left join lateral (
        select q.history_version,cardinality(array_remove(q.findings,'clear')) as issues,
          (h.diagnostic_id,h.decision_version,h.validation_version)<>
            (l.diagnostic_id,l.decision_version,l.validation_version) as carried,
          a.revision=q.author_role_revision and b.revision=q.reviewer_role_revision
            and enterprise_active_member_role(q.account_id,q.reviewer_id)='manager' as active
        from weekly_review_pilot_reviews q join weekly_review_pilot_history h
          on h.account_id=q.account_id and h.client_id=q.client_id and h.grant_revision=q.grant_revision and h.version=q.history_version
        left join enterprise_roles a on a.account_id=q.account_id and a.profile_id=q.author_id
        left join enterprise_roles b on b.account_id=q.account_id and b.profile_id=q.reviewer_id
        where q.account_id=l.account_id and q.client_id=l.client_id and q.grant_revision=l.revision
        order by q.history_version desc limit 1
      ) r on true
    ), inbox as (
      select client_id as "clientId",name,version,deadline as "reviewUntil",task,urgency,issues as open,carried,
        case when task in ('review','recheck') then assigned=${actor}::uuid else actor_id=${actor}::uuid end as mine
      from work
    )
    select * from inbox where not ${mine}::boolean or mine
    order by case urgency when 'expired' then 0 when 'soon' then 1 else 2 end,
      mine desc,open desc,"reviewUntil","clientId" limit ${size+1} offset ${size*page}`
  return {rows:rows.slice(0,size) as PilotReminder[],more:rows.length>size,checkedAt:new Date().toISOString()}
}
