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
  canTake:boolean;canRelease:boolean;canRenew:boolean
}
export type PilotInbox={rows:PilotReminder[];more:boolean;checkedAt:string;summary:{
  total:number;overdue:number;unowned:number;renewing:number;checked:number;open:number;soon:number
}}

// Count the entire visible queue before paging. The summary and rows share one database snapshot.
export async function pilotReminders(accountId:string,actor:string,page:number,mine:boolean):Promise<PilotInbox>{
  const sql=db()
  const size=20
  const [inbox]=await sql`
    with visible as (
      select client_id as "clientId",name,revision,version,
        to_char(deadline at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "reviewUntil",
        task,urgency,issues as open,carried,mine,operation_version as "operationVersion",escalation,renewing,
        can_take as "canTake",can_release as "canRelease",can_renew as "canRenew"
      from weekly_pilot_queue(${accountId}::uuid,${actor}::uuid,${diagnosticContract})
      where not ${mine}::boolean or mine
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
