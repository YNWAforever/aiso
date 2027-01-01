import 'server-only'
import {db} from '@/lib/db'
import {conflict,enterpriseWrite} from '@/lib/enterprise/store'
import {object,OutcomeError,uuid} from '@/lib/outcome-integrations/input'
import type {Actor} from './store'
import type {CompatibilityBinding} from './compatibility'
import {followUps,reviewFindings,type Finding,type PilotChoice,type PilotEntry,type PilotReviewer,type Recheck} from './pilot-governance'
import {pilotGates} from './pilot'
import {diagnosticContract} from './diagnostics'
import {rehearsalSize} from './rehearsal'

export function parsePilotChoice(value:unknown):PilotChoice {
  const {source,contractRevision,actions,reviewUntil,renewalVersion}=object(value,['source','contractRevision','actions','reviewUntil','renewalVersion'])
  if((source!=='fixture' && source!=='sanitised') || typeof contractRevision!=='number' ||
    !Number.isSafeInteger(contractRevision) || contractRevision<1 || !Array.isArray(actions) ||
    actions.length!==pilotGates.length || !actions.every(item=>followUps.includes(item))){
    throw new OutcomeError('INVALID_WEEKLY_INPUT')
  }
  if(reviewUntil!==undefined && (typeof reviewUntil!=='string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(reviewUntil) ||
    !Number.isFinite(Date.parse(reviewUntil)) || new Date(reviewUntil).toISOString()!==reviewUntil)){
    throw new OutcomeError('INVALID_WEEKLY_INPUT')
  }
  return {source,contractRevision,actions,...(typeof reviewUntil==='string' && {reviewUntil}),
    ...(renewalVersion!==undefined && {renewalVersion:counter(renewalVersion)})}
}

function counter(value:unknown){
  if(typeof value!=='number' || !Number.isInteger(value) || value<0 || value>=2147483647) throw new OutcomeError('INVALID_WEEKLY_INPUT')
  return value
}

export function parseAssignment(value:unknown){
  const body=object(value,['assignee','backup','assignmentVersion'])
  const assignee=body.assignee===null?null:uuid(body.assignee)
  const backup=body.backup==null?null:uuid(body.backup)
  if(backup && (!assignee || backup===assignee)) throw new OutcomeError('INVALID_WEEKLY_INPUT')
  return {assignee,backup,assignmentVersion:counter(body.assignmentVersion)}
}

export function parseFindings(value:unknown):{findings:Finding[];recheck?:Recheck;assignmentVersion:number}{
  const {findings,recheck,assignmentVersion:versionSeen}=object(value,['findings','recheck','assignmentVersion'])
  const assignmentVersion=counter(versionSeen===undefined?0:versionSeen)
  if(!Array.isArray(findings) || findings.length!==pilotGates.length ||
    !findings.every(item=>reviewFindings.includes(item))) throw new OutcomeError('INVALID_WEEKLY_INPUT')
  if(recheck===undefined) return {findings,assignmentVersion}
  const {version,indices}=object(recheck,['version','indices'])
  if(typeof version!=='number' || !Number.isInteger(version) || version<1 || version>=2147483647 ||
    !Array.isArray(indices) || !indices.length || indices.length>pilotGates.length ||
    !indices.every((i,j)=>Number.isInteger(i) && i>=0 && i<pilotGates.length && (!j || i>indices[j-1]))){
    throw new OutcomeError('INVALID_WEEKLY_INPUT')
  }
  return {findings,recheck:{version,indices},assignmentVersion}
}

export async function pilotReviewers(scope:Actor,revision:number):Promise<PilotReviewer[]>{
  const sql=db()
  const rows=await sql`
    with load as (
      select assigned,count(*)::int as assigned_count,count(*) filter(where urgency='soon')::int as urgent,
        bool_or(client_id=${scope.clientId}::uuid) as current
      from weekly_pilot_queue(${scope.accountId}::uuid,${scope.actor}::uuid,${diagnosticContract})
      where assigned is not null group by assigned
    )
    select p.id,coalesce(nullif(trim(p.display_name),''),left(p.id::text,8)) as name,
      coalesce(l.assigned_count,0) as assigned,coalesce(l.urgent,0) as urgent,coalesce(l.current,false) as current,
      m.open_count as work,m.maximum,coalesce(m.open_count+coalesce(l.assigned_count,0)>=m.maximum,false) as full
    from profiles p join enterprise_roles r on r.account_id=p.account_id and r.profile_id=p.id
    cross join lateral weekly_member_load(p.account_id,${scope.actor}::uuid,p.id) m
    left join load l on l.assigned=p.id
    where p.account_id=${scope.accountId}::uuid and p.id<>${scope.actor}::uuid and r.role='manager'
      and enterprise_active_member_role(p.account_id,p.id)='manager'
      and weekly_manager_allowed(p.account_id,${scope.clientId}::uuid,${scope.actor}::uuid,${revision})
    order by (m.open_count+coalesce(l.assigned_count,0)),urgent,assigned,name,p.id`
  // Capacity informs the suggestion. The author retains the existing manual decision.
  const suggested=rows.find(row=>!row.full && !row.current)
  return rows.map(row=>({...row,suggested:row===suggested})) as PilotReviewer[]
}

export async function pilotHistory(scope:Actor,revision:number,binding:CompatibilityBinding,pairCheck:string|null):Promise<PilotEntry[]>{
  const sql=db()
  const rows=await sql`
    select p.version,p.recorded_at as "recordedAt",p.declared_source as source,
      p.renewed_from as "renewedFrom",
      renewal.version is not null as renewing,renewal.version as "renewalVersion",
      case when renewal.version is null then null when renewal.active is not true then 'vacant'
        when renewal.actor_id=${scope.actor}::uuid then 'mine' else 'other' end as "renewalOwner",
      least(p.review_until,d.checked_at+interval '24 hours',g.expires_at) as "reviewUntil",
      p.contract_revision::double precision as "contractRevision",to_jsonb(p.actions) as actions,
      (v.packet_id=${binding.packet}::uuid and p.validation_version=${binding.validationVersion}) as current,
      p.actor_id=${scope.actor}::uuid as authored,
      case when p.pair_check is null then 'unbound' when ${pairCheck}::text is null then 'required'
        when p.pair_check=${pairCheck}::text then 'matched' else 'different' end as pair,
      case when not (prior.findings <@ array['clear']::text[]) then
        jsonb_build_object('version',prior.history_version,'findings',prior.findings) ||
        case when prior.carried then '{"carried":true}'::jsonb else '{}'::jsonb end end as prior,
      case when task.version is not null then jsonb_build_object(
        'version',task.version,'recordedAt',task.recorded_at,'mine',coalesce(task.reviewer_id=${scope.actor}::uuid,false),
        'state',case when task.reviewer_id is null then 'released' when task.active then 'assigned' else 'inactive' end,
        'name',case when task.active then task.name end,
        'backup',case when task.backup_id is not null then jsonb_build_object(
          'active',task.backup_active,'mine',task.backup_active and task.backup_id=${scope.actor}::uuid,
          'name',case when task.backup_active then task.backup_name end) end) end as assignment,
      coalesce(enterprise_active_member_role(p.account_id,p.actor_id)='manager',false) as "authorActive",
      case when r.history_version is not null then jsonb_build_object(
        'recordedAt',r.recorded_at,'findings',r.findings,'recheckOf',r.recheck_of,
        'active',coalesce(enterprise_active_member_role(r.account_id,r.author_id)='manager'
          and enterprise_active_member_role(r.account_id,r.reviewer_id)='manager'
          and a.revision=r.author_role_revision and b.revision=r.reviewer_role_revision,false))
      end as review
    from weekly_review_pilot_history p join weekly_review_sandbox_decisions v
      on v.account_id=p.account_id and v.client_id=p.client_id and v.grant_revision=p.grant_revision
      and v.diagnostic_id=p.diagnostic_id and v.version=p.decision_version
    join weekly_review_diagnostics d on d.account_id=p.account_id and d.client_id=p.client_id
      and d.grant_revision=p.grant_revision and d.id=p.diagnostic_id
    join weekly_review_grants g on g.account_id=p.account_id and g.client_id=p.client_id and g.revision=p.grant_revision
    left join lateral (
      select o.version,o.actor_id,er.revision=o.actor_role_revision and
        enterprise_active_member_role(o.account_id,o.actor_id)='manager' as active
      from weekly_review_pilot_operations o
      left join enterprise_roles er on er.account_id=o.account_id and er.profile_id=o.actor_id
      where o.account_id=p.account_id and o.client_id=p.client_id and o.grant_revision=p.grant_revision
        and o.history_version=p.version and o.kind='renew' order by o.version desc limit 1
    ) renewal on true
    left join lateral (
      select t.version,t.recorded_at,t.reviewer_id,coalesce(nullif(trim(person.display_name),''),left(person.id::text,8)) as name,
        t.backup_id,coalesce(nullif(trim(backup.display_name),''),left(backup.id::text,8)) as backup_name,
        coalesce(br.revision=t.backup_role_revision and enterprise_active_member_role(t.account_id,t.backup_id)='manager',false) as backup_active,
        er.revision=t.reviewer_role_revision and enterprise_active_member_role(t.account_id,t.reviewer_id)='manager' as active
      from weekly_review_pilot_assignments t
      left join profiles person on person.account_id=t.account_id and person.id=t.reviewer_id
      left join enterprise_roles er on er.account_id=t.account_id and er.profile_id=t.reviewer_id
      left join profiles backup on backup.account_id=t.account_id and backup.id=t.backup_id
      left join enterprise_roles br on br.account_id=t.account_id and br.profile_id=t.backup_id
      where t.account_id=p.account_id and t.client_id=p.client_id and t.grant_revision=p.grant_revision
        and t.history_version=p.version order by t.version desc limit 1
    ) task on true
    left join weekly_review_pilot_reviews r on r.account_id=p.account_id and r.client_id=p.client_id
      and r.grant_revision=p.grant_revision and r.history_version=p.version
    left join enterprise_roles a on a.account_id=r.account_id and a.profile_id=r.author_id
    left join enterprise_roles b on b.account_id=r.account_id and b.profile_id=r.reviewer_id
    -- A long succession of edits cannot hide a returned finding beyond the ten-row display limit.
    left join lateral (
      select q.history_version,q.findings,
        (prev.diagnostic_id,prev.decision_version,prev.validation_version)<>
        (p.diagnostic_id,p.decision_version,p.validation_version) as carried
      from weekly_review_pilot_reviews q
      join weekly_review_pilot_history prev on prev.account_id=q.account_id and prev.client_id=q.client_id
        and prev.grant_revision=q.grant_revision and prev.version=q.history_version
      where q.account_id=p.account_id and q.client_id=p.client_id and q.grant_revision=p.grant_revision
        and q.history_version<p.version
      order by q.history_version desc limit 1
    ) prior on true
    where p.account_id=${scope.accountId}::uuid and p.client_id=${scope.clientId}::uuid
      and p.grant_revision=${revision} and weekly_manager_allowed(p.account_id,p.client_id,${scope.actor}::uuid,p.grant_revision)
    order by p.version desc limit 10`
  return rows as PilotEntry[]
}

// Match the exact decision and current validation again after acquiring the enterprise account lock.
// A saved row records the manager's follow-up choices only. It never vouches for local files.
export type PilotWrite={expected:number} & ({choice:PilotChoice}|ReturnType<typeof parseFindings>|ReturnType<typeof parseAssignment>)
export async function appendPilotHistory(scope:Actor,revision:number,binding:CompatibilityBinding,
  checkedAt:string,write:PilotWrite,pairCheck:string|null){
  const {expected}=write
  const choice='choice' in write?write.choice:null
  const findings='findings' in write?write.findings:null
  const recheck='findings' in write?write.recheck:undefined
  const assignment='assignee' in write?write:null
  const seen='assignmentVersion' in write?write.assignmentVersion:0
  const {accountId,clientId,actor}=scope
  const sql=db()
  const rows=await enterpriseWrite(scope,sql`
    with latest as (
      select id,account_id,client_id,grant_revision,checked_at,contract_version,status,passed,guards,recovery_passed
      from weekly_review_diagnostics where account_id=${accountId}::uuid and client_id=${clientId}::uuid
        and grant_revision=${revision} order by checked_at desc,id desc limit 1
    ), previous as (
      select version,diagnostic_id,decision_version,validation_version,declared_source,contract_revision,actions,actor_id,pair_check,review_until
      from weekly_review_pilot_history where account_id=${accountId}::uuid and client_id=${clientId}::uuid
        and grant_revision=${revision}
    ), submitted as (
      select array(select jsonb_array_elements_text(${JSON.stringify(choice?.actions??findings??[])}::jsonb)) as values
    ), eligible as (
    select d.account_id,d.client_id,d.grant_revision,d.id,v.version as decision,h.version as validation
    from latest d cross join lateral (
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
    ), renewal as (
      select p.*,o.version as operation_version,o.actor_id as owner_id,o.actor_role_revision
      from previous p join weekly_review_pilot_operations o on o.account_id=${accountId}::uuid
        and o.client_id=${clientId}::uuid and o.grant_revision=${revision} and o.history_version=p.version
      where p.version=${expected} and o.kind='renew' order by o.version desc limit 1
    ), latest_assignment as (
      select t.version,t.reviewer_id,t.reviewer_role_revision,t.backup_id,t.backup_role_revision from weekly_review_pilot_assignments t
      where t.account_id=${accountId}::uuid and t.client_id=${clientId}::uuid and t.grant_revision=${revision}
        and t.history_version=${expected} order by t.version desc limit 1
    ), last_review as (
      select r.history_version,r.findings from eligible e join weekly_review_pilot_reviews r
        on r.account_id=e.account_id and r.client_id=e.client_id and r.grant_revision=e.grant_revision
      where r.history_version<${expected} order by r.history_version desc limit 1
    ), required as (
      select history_version,array(select i-1 from generate_series(1,6) i where findings[i]<>'clear' order by i) as indices
      from last_review where not (findings <@ array['clear']::text[])
    ), deadline as (
      select least(${binding.validUntil}::timestamptz,${choice?.reviewUntil??null}::timestamptz,
        (select min(p.review_until) from previous p where p.diagnostic_id=e.id
          and p.decision_version=e.decision and p.validation_version=e.validation
          and p.pair_check=${pairCheck}::text)) as until from eligible e
    ), saved as (
      insert into weekly_review_pilot_history(account_id,client_id,grant_revision,diagnostic_id,decision_version,
        validation_version,actor_id,version,contract_revision,declared_source,actions,pair_check,review_until,renewed_from,renewal_operation_version)
      select e.account_id,e.client_id,e.grant_revision,e.id,e.decision,e.validation,${actor}::uuid,
        ${expected+1},${choice?.contractRevision??null}::bigint,${choice?.source??null}::text,s.values,${pairCheck}::text,deadline.until,
        (select version from renewal),(select operation_version from renewal)
      from eligible e cross join submitted s cross join deadline
      where ${!!choice}::boolean and deadline.until>clock_timestamp()
        and (select operation_version from renewal) is not distinct from ${choice?.renewalVersion??null}::int
        and not exists(select 1 from renewal r where r.owner_id<>${actor}::uuid or not exists(
          select 1 from enterprise_roles er where er.account_id=e.account_id and er.profile_id=r.owner_id
            and er.role='manager' and er.revision=r.actor_role_revision))
        and not exists(select 1 from renewal r where
          (r.diagnostic_id,r.decision_version,r.validation_version)=(e.id,e.decision,e.validation)
          or ${pairCheck}::text is null or r.pair_check=${pairCheck}::text)
        and not exists(
        select 1 from previous p where p.diagnostic_id=e.id and p.decision_version=e.decision
        and p.validation_version=e.validation and p.declared_source=${choice?.source??null}::text
        and (p.contract_revision>${choice?.contractRevision??null}::bigint or
          (p.contract_revision=${choice?.contractRevision??null}::bigint and p.pair_check is not null
            and p.pair_check is distinct from ${pairCheck}::text) or
          (p.version=${expected} and p.contract_revision=${choice?.contractRevision??null}::bigint and p.actions=s.values
          and p.pair_check is not distinct from ${pairCheck}::text
          and enterprise_active_member_role(e.account_id,p.actor_id)='manager'
          and not exists(
            select 1 from weekly_review_pilot_reviews r
            left join enterprise_roles a on a.account_id=r.account_id and a.profile_id=r.author_id
            left join enterprise_roles b on b.account_id=r.account_id and b.profile_id=r.reviewer_id
            where r.account_id=e.account_id and r.client_id=e.client_id and r.grant_revision=e.grant_revision
              and r.history_version=p.version and (not (r.findings <@ array['clear']::text[])
                or a.revision is distinct from r.author_role_revision or b.revision is distinct from r.reviewer_role_revision
                or enterprise_active_member_role(r.account_id,r.reviewer_id) is distinct from 'manager')))))
      on conflict do nothing returning version
    ), assigned as (
      insert into weekly_review_pilot_assignments(account_id,client_id,grant_revision,history_version,version,
        author_id,reviewer_id,reviewer_role_revision,backup_id,backup_role_revision)
      select e.account_id,e.client_id,e.grant_revision,p.version,${seen+1},p.actor_id,target.profile_id,target.revision,
        backup.profile_id,backup.revision
      from eligible e join previous p on p.version=${expected}
      left join latest_assignment t on true
      left join enterprise_roles target on target.account_id=e.account_id and target.profile_id=${assignment?.assignee??null}::uuid
      left join enterprise_roles backup on backup.account_id=e.account_id and backup.profile_id=${assignment?.backup??null}::uuid
      where ${!!assignment}::boolean and p.actor_id=${actor}::uuid and p.diagnostic_id=e.id
        and not exists(select 1 from renewal)
        and p.decision_version=e.decision and p.validation_version=e.validation
        and p.pair_check=${pairCheck}::text and (p.review_until is null or p.review_until>clock_timestamp())
        and coalesce(t.version,0)=${seen}
        and (${assignment?.backup??null}::uuid is null or (backup.profile_id<>p.actor_id and backup.profile_id<>target.profile_id
          and enterprise_active_member_role(e.account_id,backup.profile_id)='manager'))
        and not exists(select 1 from weekly_review_pilot_reviews r where r.account_id=e.account_id
          and r.client_id=e.client_id and r.grant_revision=e.grant_revision and r.history_version=p.version)
        and ((${assignment?.assignee??null}::uuid is null and t.reviewer_id is not null) or
          (target.profile_id<>p.actor_id and enterprise_active_member_role(e.account_id,target.profile_id)='manager'
            and (t.reviewer_id is distinct from target.profile_id or t.reviewer_role_revision is distinct from target.revision
              or t.backup_id is distinct from backup.profile_id or t.backup_role_revision is distinct from backup.revision)))
      on conflict do nothing returning history_version as version
    ), reviewed as (
      insert into weekly_review_pilot_reviews(account_id,client_id,grant_revision,history_version,
        author_id,reviewer_id,author_role_revision,reviewer_role_revision,findings,recheck_of,assignment_version)
      select e.account_id,e.client_id,e.grant_revision,p.version,p.actor_id,${actor}::uuid,a.revision,b.revision,s.values,req.history_version,t.version
      from eligible e cross join submitted s join previous p on p.version=${expected}
      join enterprise_roles a on a.account_id=${accountId}::uuid and a.profile_id=p.actor_id and a.role='manager'
      join enterprise_roles b on b.account_id=${accountId}::uuid and b.profile_id=${actor}::uuid and b.role='manager'
      left join required req on true
      left join latest_assignment t on true
      where ${!!findings}::boolean and p.actor_id<>${actor}::uuid and p.diagnostic_id=e.id
        and not exists(select 1 from renewal)
        and coalesce(t.version,0)=${seen}
        and (t.reviewer_id is null or (t.reviewer_id=${actor}::uuid and t.reviewer_role_revision=b.revision))
        and (p.review_until is null or p.review_until>clock_timestamp())
        and p.pair_check=${pairCheck}::text
        and req.history_version is not distinct from ${recheck?.version??null}::integer
        and coalesce(to_jsonb(req.indices),'[]'::jsonb)=${JSON.stringify(recheck?.indices??[])}::jsonb
        and p.decision_version=e.decision and p.validation_version=e.validation
        and enterprise_active_member_role(e.account_id,p.actor_id)='manager'
        and not exists(select 1 from generate_series(1,6) i where p.actions[i]<>'request' and s.values[i]='clear')
      on conflict do nothing returning history_version as version
    )
    select version from saved union all select version from reviewed union all select version from assigned`)
  if(!rows.length) conflict()
}
