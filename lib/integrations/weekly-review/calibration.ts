import 'server-only'
import { db } from '@/lib/db'
import { conflict, enterpriseWrite } from '@/lib/enterprise/store'
import type { Actor } from './store'
import type { Feedback, Vote, RankPolicy, RankProfile } from './planning'

export async function rankPolicy(scope:Actor,revision:number): Promise<RankPolicy> {
  const sql=db()
  const [row]=await sql`
    select profile,version from weekly_review_rank_policies
    where account_id=${scope.accountId}::uuid and client_id=${scope.clientId}::uuid and grant_revision=${revision}
      and enterprise_active_member_role(account_id,${scope.actor}::uuid) is not null
    order by version desc limit 1`
  return {profile:row?.profile ?? 'standard',version:row?.version ?? 0}
}

export async function setRankPolicy(scope:Actor,revision:number,version:number,profile:RankProfile) {
  const {accountId,clientId,actor}=scope
  const sql=db()
  const rows=await enterpriseWrite(scope,sql`
    insert into weekly_review_rank_policies(account_id,client_id,grant_revision,version,actor_id,profile)
    select g.account_id,g.client_id,g.revision,${version+1},${actor}::uuid,${profile}
    from weekly_review_grants g left join lateral (
      select profile,version from weekly_review_rank_policies p where p.account_id=g.account_id
        and p.client_id=g.client_id and p.grant_revision=g.revision order by version desc limit 1
    ) prior on true
    where g.account_id=${accountId}::uuid and g.client_id=${clientId}::uuid and g.revision=${revision}
      and weekly_manager_allowed(g.account_id,g.client_id,${actor}::uuid,g.revision)
      and coalesce(prior.version,0)=${version} and coalesce(prior.profile,'standard')<>${profile}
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
