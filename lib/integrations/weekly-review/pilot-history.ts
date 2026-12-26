import 'server-only'
import {db} from '@/lib/db'
import {conflict,enterpriseWrite} from '@/lib/enterprise/store'
import {object,OutcomeError} from '@/lib/outcome-integrations/input'
import type {Actor} from './store'
import type {CompatibilityBinding} from './compatibility'
import {followUps,type PilotChoice,type PilotEntry} from './pilot-governance'
import {pilotGates} from './pilot'
import {diagnosticContract} from './diagnostics'
import {rehearsalSize} from './rehearsal'

export function parsePilotChoice(value:unknown):PilotChoice {
  const {source,contractRevision,actions}=object(value,['source','contractRevision','actions'])
  if((source!=='fixture' && source!=='sanitised') || typeof contractRevision!=='number' ||
    !Number.isSafeInteger(contractRevision) || contractRevision<1 || !Array.isArray(actions) ||
    actions.length!==pilotGates.length || !actions.every(item=>followUps.includes(item))){
    throw new OutcomeError('INVALID_WEEKLY_INPUT')
  }
  return {source,contractRevision,actions}
}

export async function pilotHistory(scope:Actor,revision:number,binding:CompatibilityBinding):Promise<PilotEntry[]>{
  const sql=db()
  const rows=await sql`
    select p.version,p.recorded_at as "recordedAt",p.declared_source as source,
      p.contract_revision::double precision as "contractRevision",to_jsonb(p.actions) as actions,
      (v.packet_id=${binding.packet}::uuid and p.validation_version=${binding.validationVersion}) as current
    from weekly_review_pilot_history p join weekly_review_sandbox_decisions v
      on v.account_id=p.account_id and v.client_id=p.client_id and v.grant_revision=p.grant_revision
      and v.diagnostic_id=p.diagnostic_id and v.version=p.decision_version
    where p.account_id=${scope.accountId}::uuid and p.client_id=${scope.clientId}::uuid
      and p.grant_revision=${revision} and weekly_manager_allowed(p.account_id,p.client_id,${scope.actor}::uuid,p.grant_revision)
    order by p.version desc limit 10`
  return rows as PilotEntry[]
}

// Match the exact decision and current validation again after acquiring the enterprise account lock.
// A saved row records the manager's follow-up choices only. It never vouches for local files.
export async function appendPilotHistory(scope:Actor,revision:number,binding:CompatibilityBinding,
  checkedAt:string,expected:number,choice:PilotChoice){
  const {accountId,clientId,actor}=scope
  const sql=db()
  const rows=await enterpriseWrite(scope,sql`
    with latest as (
      select id,account_id,client_id,grant_revision,checked_at,contract_version,status,passed,guards,recovery_passed
      from weekly_review_diagnostics where account_id=${accountId}::uuid and client_id=${clientId}::uuid
        and grant_revision=${revision} order by checked_at desc,id desc limit 1
    ), previous as (
      select version,diagnostic_id,decision_version,validation_version,declared_source,contract_revision,actions
      from weekly_review_pilot_history where account_id=${accountId}::uuid and client_id=${clientId}::uuid
        and grant_revision=${revision}
    ), submitted as (
      select array(select jsonb_array_elements_text(${JSON.stringify(choice.actions)}::jsonb)) as actions
    )
    insert into weekly_review_pilot_history(account_id,client_id,grant_revision,diagnostic_id,decision_version,
      validation_version,actor_id,version,contract_revision,declared_source,actions)
    select d.account_id,d.client_id,d.grant_revision,d.id,v.version,h.version,${actor}::uuid,
      ${expected+1},${choice.contractRevision}::bigint,${choice.source},s.actions
    from latest d cross join submitted s cross join lateral (
      select a.actor_id,a.version,a.packet_id,a.decision,a.run_version from weekly_review_sandbox_decisions a
      where a.account_id=d.account_id and a.client_id=d.client_id and a.grant_revision=d.grant_revision
        and a.diagnostic_id=d.id order by a.version desc limit 1
    ) v cross join lateral (
      select t.version,t.passed from weekly_review_sandbox_validations t
      where t.account_id=d.account_id and t.client_id=d.client_id and t.grant_revision=d.grant_revision
        and t.diagnostic_id=d.id and t.decision_version=v.version order by t.version desc limit 1
    ) h
    where weekly_manager_allowed(d.account_id,d.client_id,${actor}::uuid,d.grant_revision)
      and d.status='ready' and d.contract_version=${diagnosticContract} and d.passed=4 and d.guards=3
      and d.recovery_passed=${rehearsalSize} and date_trunc('milliseconds',d.checked_at)=${checkedAt}::timestamptz
      and d.checked_at<=clock_timestamp() and clock_timestamp()<${binding.validUntil}::timestamptz
      and enterprise_active_member_role(d.account_id,v.actor_id)='manager'
      and v.decision='accept' and v.version=${binding.reviewVersion} and v.packet_id=${binding.packet}::uuid
      and h.passed and h.version=${binding.validationVersion} and v.run_version=${binding.runVersion}
      and (select count(*)=2 and bool_and(r.passed) and max(r.version)=v.run_version from (
        select b.version,b.passed from weekly_review_sandbox_runs b where b.account_id=d.account_id
          and b.client_id=d.client_id and b.grant_revision=d.grant_revision and b.diagnostic_id=d.id
        order by b.version desc limit 2) r)
      and not exists(select 1 from weekly_reviews j where j.account_id=d.account_id and j.client_id=d.client_id
        and j.grant_revision=d.grant_revision and (j.state in ('queued','waiting','reading','submitting','reconcile','held','failed','budget')
          or (j.state='draft' and j.disposition is null)))
      and coalesce((select max(version) from previous),0)=${expected}
      and not exists(select 1 from previous p where p.diagnostic_id=d.id and p.decision_version=v.version
        and p.validation_version=h.version and p.declared_source=${choice.source}
        and (p.contract_revision>${choice.contractRevision}::bigint or
          (p.version=${expected} and p.contract_revision=${choice.contractRevision}::bigint and p.actions=s.actions)))
    on conflict do nothing returning version`)
  if(!rows.length) conflict()
}
