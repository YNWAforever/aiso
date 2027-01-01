import 'server-only'
import {db} from '@/lib/db'
import {conflict,enterpriseWrite} from '@/lib/enterprise/store'
import {OutcomeError} from '@/lib/outcome-integrations/input'
import {diagnosticContract} from './diagnostics'
import type {Actor} from './store'

export type PilotOperation='take'|'release'|'renew'
export type PilotReminder={
  clientId:string;name:string;revision:number;version:number;reviewUntil:string;open:number;mine:boolean;carried:boolean
  task:'assign'|'review'|'reassign'|'recheck'|'correct'|'renew'|'watch'
  urgency:'expired'|'soon'|'later'
  operationVersion:number;escalation:'none'|'unowned'|'owned';renewing:boolean
  coverage:'covered'|'single'|'lost'|'unassigned'|'closed';standby:boolean
  canTake:boolean;canRelease:boolean;canRenew:boolean
}
export type PilotInbox={rows:PilotReminder[];more:boolean;checkedAt:string;summary:{
  total:number;overdue:number;unowned:number;renewing:number;checked:number;open:number;soon:number;covered:number;exposed:number
}}

// Count the entire visible queue before paging. The summary and rows share one database snapshot.
export async function pilotReminders(accountId:string,actor:string,page:number,mine:boolean):Promise<PilotInbox>{
  const sql=db()
  const size=20
  const [inbox]=await sql`
    with coverage as (
      select q.*,case
        when q.task not in ('assign','reassign','review','recheck') then 'closed'
        when q.task='assign' then 'unassigned'
        when q.task='reassign' then 'lost'
        when standby.backup_id is null then 'single'
        when standby.active then 'covered' else 'lost' end as cover,
        coalesce(q.task in ('reassign','review','recheck') and standby.active
          and standby.backup_id=${actor}::uuid,false) as is_backup
      from weekly_pilot_queue(${accountId}::uuid,${actor}::uuid,${diagnosticContract}) q
      left join lateral (
        select t.backup_id,r.revision=t.backup_role_revision and
          enterprise_active_member_role(t.account_id,t.backup_id)='manager' as active
        from weekly_review_pilot_assignments t
        left join enterprise_roles r on r.account_id=t.account_id and r.profile_id=t.backup_id
        where t.account_id=${accountId}::uuid and t.client_id=q.client_id and t.grant_revision=q.revision
          and t.history_version=q.version order by t.version desc limit 1
      ) standby on true
    ), visible as (
      select client_id as "clientId",name,revision,version,
        to_char(deadline at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "reviewUntil",
        task,urgency,issues as open,carried,mine,cover as coverage,is_backup as standby,
        operation_version as "operationVersion",escalation,renewing,
        can_take as "canTake",can_release as "canRelease",can_renew as "canRenew"
      from coverage where not ${mine}::boolean or mine or is_backup
    ), ordered as (
      select * from visible order by case urgency when 'expired' then 0 when 'soon' then 1 else 2 end,
        (escalation='unowned') desc,mine desc,open desc,"reviewUntil","clientId"
      limit ${size} offset ${page*size}
    )
    select coalesce((select jsonb_agg(o) from ordered o),'[]'::jsonb) as rows,
      count(*)>${(page+1)*size} as more,statement_timestamp() as "checkedAt",
      jsonb_build_object('total',count(*),'overdue',count(*) filter(where urgency='expired'),
        'unowned',count(*) filter(where escalation='unowned'),'renewing',count(*) filter(where renewing),
        'checked',count(*) filter(where task='watch'),'open',coalesce(sum(open),0),
        'covered',count(*) filter(where coverage='covered'),
        'exposed',count(*) filter(where coverage in ('single','lost','unassigned')),
        'soon',count(*) filter(where urgency='soon')) as summary from visible`
  return inbox as PilotInbox
}

// The lock protects the read of the current grant, entry, action counter, owner role and deadline.
// This operation never extends a deadline, grants access, runs a provider or sends a notification.
export async function managePilot(scope:Actor,revision:number,version:number,expected:number,kind:unknown){
  if(kind!=='take' && kind!=='release' && kind!=='renew') throw new OutcomeError('INVALID_WEEKLY_INPUT')
  const {accountId,clientId,actor}=scope
  const sql=db()
  const rows=await enterpriseWrite(scope,sql`
    insert into weekly_review_pilot_operations(account_id,client_id,grant_revision,history_version,
      version,kind,actor_id,actor_role_revision)
    select r.account_id,q.client_id,q.revision,q.version,${expected+1},${kind},r.profile_id,r.revision
    from weekly_pilot_queue(${accountId}::uuid,${actor}::uuid,${diagnosticContract}) q
    join enterprise_roles r on r.account_id=${accountId}::uuid and r.profile_id=${actor}::uuid and r.role='manager'
    where q.client_id=${clientId}::uuid and q.revision=${revision} and q.version=${version}
      and q.operation_version=${expected} and case ${kind}::text
        when 'take' then q.can_take when 'release' then q.can_release when 'renew' then q.can_renew else false end
    on conflict do nothing returning version`)
  if(!rows.length) conflict()
  return {version:expected+1,kind,humanSignoff:'pending',pilot:'hold',liveRelease:'blocked',externalSpend:0}
}
