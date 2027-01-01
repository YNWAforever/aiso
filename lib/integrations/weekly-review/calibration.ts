import 'server-only'
import { db } from '@/lib/db'
import { conflict, enterpriseWrite } from '@/lib/enterprise/store'
import type { Actor } from './store'
import type { Feedback, Vote, RankPolicy, RankProfile } from './planning'

type TrialResult=import('./accuracy').Accuracy['trial']
type TrialReason=import('./accuracy').TrialReason
export type PolicyRecord = RankPolicy & { recordedAt:string|null; manager:string|null
  reason?:TrialReason
  outcomes?:import('./ranking-outcomes').DecisionOutcomes
  result?:TrialResult; kind:'manual'|'trial'|'keep'|'restore'; previous:RankProfile|null; reviewAt:string|null }
export async function rankPolicy(scope:Actor,revision:number) {
  const sql=db()
  const rows=await sql`
    select p.profile,p.version,p.recorded_at,p.change_kind,p.previous_profile,p.review_at,p.trial_result,p.trial_reason,
      coalesce(nullif(m.display_name,''),left(m.id::text,8)) as manager
    from weekly_review_rank_policies p left join profiles m on m.account_id=p.account_id and m.id=p.actor_id
      and enterprise_active_member_role(p.account_id,${scope.actor}::uuid)='manager'
    where p.account_id=${scope.accountId}::uuid and p.client_id=${scope.clientId}::uuid and p.grant_revision=${revision}
      and enterprise_active_member_role(p.account_id,${scope.actor}::uuid) is not null
    order by p.version desc limit 10`
  const history:PolicyRecord[]=rows.map(r=>({profile:r.profile,version:r.version,
    ...(r.trial_reason && {reason:r.trial_reason}),
    recordedAt:new Date(r.recorded_at).toISOString(),manager:r.manager,kind:r.change_kind,
    ...(r.trial_result && {result:r.trial_result}),previous:r.previous_profile,reviewAt:r.review_at ? new Date(r.review_at).toISOString() : null}))
  if (history.length<10) history.push({profile:'standard',version:0,recordedAt:null,manager:null,
    kind:'manual',previous:null,reviewAt:null})
  const {profile,version}=history[0]
  return {current:{profile,version},history}
}

export async function setRankPolicy(scope:Actor,revision:number,version:number,profile:RankProfile,days=0) {
  const {accountId,clientId,actor}=scope
  const sql=db()
  const rows=await enterpriseWrite(scope,sql`
    insert into weekly_review_rank_policies(account_id,client_id,grant_revision,version,actor_id,profile,
      change_kind,previous_profile,review_at)
    select g.account_id,g.client_id,g.revision,${version+1},${actor}::uuid,${profile},
      ${days?'trial':'manual'},case when ${days>0} then coalesce(prior.profile,'standard') end,
      case when ${days>0} then statement_timestamp()+${days}*interval '24 hours' end
    from weekly_review_grants g left join lateral (
      select profile,version from weekly_review_rank_policies p where p.account_id=g.account_id
        and p.client_id=g.client_id and p.grant_revision=g.revision order by version desc limit 1
    ) prior on true
    where g.account_id=${accountId}::uuid and g.client_id=${clientId}::uuid and g.revision=${revision}
      and weekly_manager_allowed(g.account_id,g.client_id,${actor}::uuid,g.revision)
      and coalesce(prior.version,0)=${version} and coalesce(prior.profile,'standard')<>${profile}
      and g.expires_at>statement_timestamp()+${days}*interval '24 hours'
    on conflict do nothing returning version`)
  if (!rows.length) conflict()
}

export async function finishRankTrial(scope:Actor,revision:number,version:number,decision:'keep'|'restore',result:TrialResult,reason?:TrialReason) {
  const {accountId,clientId,actor}=scope
  const sql=db()
  const rows=await enterpriseWrite(scope,sql`
    insert into weekly_review_rank_policies(account_id,client_id,grant_revision,version,actor_id,profile,change_kind,trial_result,trial_reason)
    select p.account_id,p.client_id,p.grant_revision,p.version+1,${actor}::uuid,
      case when ${decision==='keep'} then p.profile else p.previous_profile end,${decision},${JSON.stringify(result)}::jsonb,${reason ?? null}
    from (select * from weekly_review_rank_policies where account_id=${accountId}::uuid and client_id=${clientId}::uuid
      and grant_revision=${revision} order by version desc limit 1) p
    where p.change_kind='trial' and p.version=${version}
      and weekly_manager_allowed(p.account_id,p.client_id,${actor}::uuid,p.grant_revision)
    on conflict do nothing returning version`)
  if (!rows.length) conflict()
}

export async function currentFeedback(scope: Actor, revision: number) {
  const sql = db()
  const rows = await sql`
    with latest as (
      select distinct on (e.job_id,e.actor_id) e.job_id,e.actor_id,e.vote,e.version
      from weekly_review_rank_events e join weekly_reviews j on j.account_id=e.account_id and j.client_id=e.client_id
        and j.id=e.job_id and j.grant_revision=e.grant_revision and j.version=e.decision_version
      where e.account_id=${scope.accountId}::uuid and e.client_id=${scope.clientId}::uuid and e.grant_revision=${revision}
        and enterprise_active_member_role(e.account_id,e.actor_id) in ('editor','manager')
        and enterprise_active_member_role(e.account_id,${scope.actor}::uuid) is not null
      order by e.job_id,e.actor_id,e.version desc
    )
    select job_id,count(*)::int as votes,
      sum(case vote when 'raise' then 1 when 'lower' then -1 else 0 end)::int as net,
      max(vote) filter(where actor_id=${scope.actor}::uuid) as mine,
      coalesce(max(version) filter(where actor_id=${scope.actor}::uuid),0) as version
    from latest group by job_id`
  return new Map<string,Feedback>(rows.map(row => [row.job_id, {
    votes: row.votes, net: row.net, mine: row.mine, version: row.version,
  }]))
}

export async function recordFeedback(scope: Actor, revision: number, jobId: string, decision: number,
  expected: number, vote: Vote) {
  const { accountId, clientId, actor } = scope
  const sql = db()
  const rows = await enterpriseWrite(scope, sql`
    insert into weekly_review_rank_events(account_id,client_id,job_id,grant_revision,decision_version,actor_id,version,vote)
    select j.account_id,j.client_id,j.id,j.grant_revision,j.version,${actor}::uuid,${expected+1},${vote}
    from weekly_reviews j
    left join weekly_review_work_events e on e.account_id=j.account_id and e.client_id=j.client_id
      and e.job_id=j.id and e.kind='created'
    left join evidence_work_items w on w.account_id=e.account_id and w.client_id=e.client_id
      and w.id=e.work_item_id and w.source_id=j.id
    left join lateral (
      select f.version,f.vote from weekly_review_rank_events f where f.account_id=j.account_id
        and f.client_id=j.client_id and f.job_id=j.id and f.grant_revision=j.grant_revision
        and f.decision_version=j.version and f.actor_id=${actor}::uuid order by version desc limit 1
    ) prior on true
    where j.account_id=${accountId}::uuid and j.client_id=${clientId}::uuid and j.id=${jobId}::uuid
      and j.state='draft' and j.grant_revision=${revision} and j.version=${decision}
      and coalesce(prior.version,0)=${expected} and prior.vote is distinct from ${vote}
      and enterprise_active_member_role(j.account_id,${actor}::uuid) in ('editor','manager')
      and case when e.job_id is null then (j.disposition is null or
        (j.disposition='accept' and weekly_review_approver(j.account_id,j.reviewer_id)))
        and weekly_review_allowed(j.account_id,j.client_id,${actor}::uuid,j.artifact_id,j.content_hash,j.grant_revision)
      else w.operation_status<>'done' and weekly_work_allowed(j.account_id,j.client_id,${actor}::uuid,j.id,
        e.grant_revision,e.decision_version) end
    on conflict do nothing returning version`)
  if (!rows.length) conflict()
}
