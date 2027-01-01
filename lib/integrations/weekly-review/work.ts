import 'server-only'
import { db } from '@/lib/db'
import { conflict, enterpriseWrite } from '@/lib/enterprise/store'
import { opportunityKey } from '@/lib/opportunities/fingerprint'
import { OutcomeError } from '@/lib/outcome-integrations/input'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import { inspect, weeklyEnabled } from './policy'
import type { Actor, Job, Key } from './store'
import type { Review, WeeklySnapshot, WorkCommand } from './types'
import type { StartRank } from './accuracy'

type Ready = Extract<Review, { hold: null }>
const snapshot = (view: Ready): WeeklySnapshot => ({ start: view.start, end: view.end, ...view.facts })

/** Only this server-side path can turn an accepted private decision into stored recommendation work. */
export async function createWork(key: Key, job: Job, view: Ready, version: number) {
  if (!view.proposal || view.history[0]?.decision !== 'accept' || version !== job.version || view.superseded) {
    return conflict()
  }
  const { accountId, clientId, actor, revision, hash, artifactId } = key
  const source = { kind: 'agent-recommendation', id: job.id } as const
  const rule = 'stored-recommendation.v1'
  const opportunity = opportunityKey(rule, source)
  const locale = job.locale === 'zh-HK' ? 'zh-HK' : 'en'
  const copy = (locale === 'en' ? en : zh).weeklyReview
  const evidence = JSON.stringify({ kind: 'weekly-review', schemaVersion: 1, source, version })
  const sql = db()
  const rows = await enterpriseWrite(key, sql`
    with eligible as (
      select j.*, (g.expires_at at time zone 'UTC')::date as expires,
        (capacity.maximum is null or capacity.open_count<capacity.maximum) as has_room
      from weekly_reviews j cross join lateral weekly_member_load(j.account_id,${actor}::uuid,${actor}::uuid) capacity
      join weekly_review_grants g on g.account_id=j.account_id and g.client_id=j.client_id and g.revision=j.grant_revision
      where j.account_id=${accountId}::uuid and j.client_id=${clientId}::uuid and j.id=${job.id}::uuid
        and j.artifact_id=${artifactId}::uuid and j.content_hash=${hash} and j.action=${view.proposal.action}
        and enterprise_active_member_role(j.account_id,${actor}::uuid) in ('editor','manager')
        and weekly_review_allowed(j.account_id,j.client_id,${actor}::uuid,j.artifact_id,j.content_hash,${revision})
        and weekly_work_allowed(j.account_id,j.client_id,${actor}::uuid,j.id,${revision},${version})
    ), item as (
      insert into evidence_work_items(account_id,client_id,opportunity_key,source_kind,source_id,rule_version,
        evidence_fingerprint,evidence_snapshot,title,action,locale,created_by,updated_by,owner_id,due_at,acceptance_criteria)
      select account_id,client_id,${opportunity},'agent-recommendation',id,${rule},content_hash,${evidence}::jsonb,
        ${copy.workTitle},${copy.workAction[view.proposal.action]},${locale},${actor}::uuid,${actor}::uuid,${actor}::uuid,
        least((clock_timestamp() at time zone 'UTC')::date+7,expires),${copy.workCriteria}
      from eligible where has_room on conflict(account_id,client_id,opportunity_key) do nothing returning *
    ), source as (
      insert into work_item_sources(account_id,client_id,work_item_id,opportunity_key,source_kind,source_id,rule_version,
        evidence_fingerprint,evidence_snapshot,attached_by)
      select account_id,client_id,id,opportunity_key,source_kind,source_id,rule_version,
        evidence_fingerprint,evidence_snapshot,created_by from item returning *
    ), recorded as (
      insert into weekly_review_work_events(account_id,client_id,job_id,work_item_id,grant_revision,decision_version,
        actor_id,kind,report_id,report_hash,facts)
      select account_id,client_id,source_id,work_item_id,${revision},${version},attached_by,'created',
        ${artifactId}::uuid,evidence_fingerprint,${JSON.stringify(snapshot(view))}::jsonb from source
      returning work_item_id
    )
    select work_item_id from recorded union all
    select e.work_item_id from eligible j join weekly_review_work_events e
      on e.account_id=j.account_id and e.client_id=j.client_id and e.job_id=j.id
      and e.decision_version=j.version and e.kind='created'
    union all select null::uuid from eligible where not has_room`)
  if (!rows.length) conflict()
  if (!rows[0].work_item_id) throw new OutcomeError('WEEKLY_CAPACITY_REACHED', 409)
}

async function followup(scope: Actor, cmd: WorkCommand) {
  const sql = db()
  // Pick the first approved, still-releasable full week entirely after completion.
  // Only the server selects a comparison. Rebinding the search source breaks continuity.
  const [row] = await sql`
    select id,content_hash from weekly_next_report(${scope.accountId}::uuid,${scope.clientId}::uuid,
      ${scope.actor}::uuid,${cmd.workId}::uuid,${cmd.revision},${cmd.version})`
  if (!row) throw new OutcomeError('FOLLOWUP_NOT_READY', 409)
  const release = { artifactId: String(row.id), hash: String(row.content_hash) }
  const result = await inspect(scope, release)
  if (!result.key || result.key.revision !== cmd.revision) throw new OutcomeError('FOLLOWUP_NOT_READY', 409)
  return { ...release, facts: snapshot(result.view) }
}

export async function advanceWork(scope: Actor, cmd: WorkCommand, automation?: { version: number; reportId: string },
  rank: StartRank | null = null) {
  const { accountId, clientId, actor } = scope
  const { op, workId, expectedRevision, revision, version } = cmd
  const measured = op === 'measureWork' ? await followup(scope, cmd) : null
  if (!weeklyEnabled() || (automation && measured?.artifactId !== automation.reportId)) return conflict()
  const [from, to, event] = op === 'startWork' ? ['todo','in_progress','started'] :
    op === 'completeWork' ? ['in_progress','done','completed'] : ['done','done','measured']
  const sql = db()
  const rows = await enterpriseWrite(scope, sql`
    with updated as (
      update evidence_work_items w set operation_status=${to}, revision=w.revision+1,
        updated_by=${actor}::uuid,updated_at=clock_timestamp()
      from weekly_review_work_events e
      where w.account_id=${accountId}::uuid and w.client_id=${clientId}::uuid and w.id=${workId}::uuid
        and w.source_kind='agent-recommendation' and w.source_id=e.job_id and w.revision=${expectedRevision}
        and w.operation_status=${from} and e.account_id=w.account_id and e.client_id=w.client_id
        and (${!rank?.policy}::boolean or coalesce((select max(p.version) from weekly_review_rank_policies p
          where p.account_id=w.account_id and p.client_id=w.client_id and p.grant_revision=${revision}),0)=${rank?.policy?.version ?? 0})
        and e.work_item_id=w.id and e.kind='created' and e.grant_revision=${revision} and e.decision_version=${version}
        and (enterprise_active_member_role(w.account_id,${actor}::uuid)='manager'
          or (enterprise_active_member_role(w.account_id,${actor}::uuid)='editor' and w.owner_id=${actor}::uuid))
        and weekly_work_allowed(w.account_id,w.client_id,${actor}::uuid,w.source_id,e.grant_revision,e.decision_version)
        and not exists(select 1 from weekly_review_work_events prior where prior.account_id=w.account_id
          and prior.client_id=w.client_id and prior.work_item_id=w.id and prior.kind=${event}
          and (prior.kind<>'measured' or prior.facts->>'start'=${measured?.facts.start ?? null}))
        and (${!automation}::boolean or exists(select 1 from weekly_review_policy p
          where p.account_id=w.account_id and p.client_id=w.client_id and p.grant_revision=e.grant_revision
            and p.auto_measure and p.actor_id=${actor}::uuid and p.version=${automation?.version ?? null}::int))
        and (${!measured}::boolean or exists(select 1 from weekly_next_report(w.account_id,w.client_id,
          ${actor}::uuid,w.id,e.grant_revision,e.decision_version) candidate
          where candidate.id=${measured?.artifactId ?? null}::uuid and candidate.content_hash=${measured?.hash ?? null}))
      returning w.*
    )
    insert into weekly_review_work_events(account_id,client_id,job_id,work_item_id,grant_revision,decision_version,
      actor_id,kind,work_revision,report_id,report_hash,facts,automation_version,rank_at_start)
    select account_id,client_id,source_id,id,${revision},${version},updated_by,${event},revision,
      ${measured?.artifactId ?? null}::uuid,${measured?.hash ?? null},
      ${measured ? JSON.stringify(measured.facts) : null}::jsonb,${automation?.version ?? null}::int,
      ${rank ? JSON.stringify(rank) : null}::jsonb from updated returning work_item_id`)
  if (!rows.length) conflict()
}
