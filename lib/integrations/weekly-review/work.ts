import 'server-only'
import { db } from '@/lib/db'
import { conflict, enterpriseWrite } from '@/lib/enterprise/store'
import { opportunityKey } from '@/lib/opportunities/fingerprint'
import { OutcomeError } from '@/lib/outcome-integrations/input'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import { inspect } from './policy'
import type { Actor, Job, Key } from './store'
import type { Review, WeeklySnapshot, WorkCommand } from './types'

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
      select j.*, (g.expires_at at time zone 'UTC')::date as expires from weekly_reviews j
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
      from eligible on conflict(account_id,client_id,opportunity_key) do nothing returning *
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
      and e.decision_version=j.version and e.kind='created'`)
  if (!rows.length) conflict()
}

async function followup(scope: Actor, cmd: WorkCommand) {
  const sql = db()
  // Pick the first approved, still-releasable full week entirely after completion.
  // Only the server selects a comparison. Rebinding the search source breaks continuity.
  const [row] = await sql`
    select a.id,a.content_hash from weekly_review_work_events e
    join weekly_reviews j on j.account_id=e.account_id and j.client_id=e.client_id and j.id=e.job_id
    join enterprise_artifacts base on base.account_id=j.account_id and base.client_id=j.client_id
      and base.id=j.artifact_id and base.content_hash=j.content_hash
    join search_console_bindings b on b.account_id=j.account_id and b.client_id=j.client_id
      and b.bound_at <= (base.payload->>'generatedAt')::timestamptz
    join enterprise_artifacts a on a.account_id=e.account_id and a.client_id=e.client_id
      and a.kind='executive_report' and a.id<>base.id
    where e.account_id=${scope.accountId}::uuid and e.client_id=${scope.clientId}::uuid and e.work_item_id=${cmd.workId}::uuid
      and e.kind='completed' and e.decision_version=${cmd.version} and e.grant_revision=${cmd.revision}
      and weekly_work_allowed(e.account_id,e.client_id,${scope.actor}::uuid,j.id,e.grant_revision,e.decision_version)
      and weekly_review_allowed(a.account_id,a.client_id,${scope.actor}::uuid,a.id,a.content_hash,e.grant_revision)
      and (a.payload->'window'->>'start')::date > (e.recorded_at at time zone 'UTC')::date
      and a.payload->'window'->>'start' > base.payload->'window'->>'end'
      and not exists(select 1 from weekly_review_work_events prior where prior.account_id=e.account_id
        and prior.client_id=e.client_id and prior.work_item_id=e.work_item_id and prior.kind='measured'
        and prior.facts->>'start'=a.payload->'window'->>'start')
      and (a.payload->'window'->>'end')::date - (a.payload->'window'->>'start')::date=6
      and not exists(select 1 from weekly_reviews prior where prior.account_id=a.account_id and prior.client_id=a.client_id
        and prior.artifact_id=a.id and prior.content_hash=a.content_hash and prior.grant_revision<>e.grant_revision)
    order by a.payload->'window'->>'start',a.created_at desc,a.id desc limit 1`
  if (!row) throw new OutcomeError('FOLLOWUP_NOT_READY', 409)
  const release = { artifactId: String(row.id), hash: String(row.content_hash) }
  const result = await inspect(scope, release)
  if (!result.key || result.key.revision !== cmd.revision) throw new OutcomeError('FOLLOWUP_NOT_READY', 409)
  return { ...release, facts: snapshot(result.view) }
}

export async function advanceWork(scope: Actor, cmd: WorkCommand) {
  const { accountId, clientId, actor } = scope
  const { op, workId, expectedRevision, revision, version } = cmd
  const measured = op === 'measureWork' ? await followup(scope, cmd) : null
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
        and e.work_item_id=w.id and e.kind='created' and e.grant_revision=${revision} and e.decision_version=${version}
        and (enterprise_active_member_role(w.account_id,${actor}::uuid)='manager'
          or (enterprise_active_member_role(w.account_id,${actor}::uuid)='editor' and w.owner_id=${actor}::uuid))
        and weekly_work_allowed(w.account_id,w.client_id,${actor}::uuid,w.source_id,e.grant_revision,e.decision_version)
        and not exists(select 1 from weekly_review_work_events prior where prior.account_id=w.account_id
          and prior.client_id=w.client_id and prior.work_item_id=w.id and prior.kind=${event}
          and (prior.kind<>'measured' or prior.facts->>'start'=${measured?.facts.start ?? null}))
        and (${!measured}::boolean or weekly_review_allowed(w.account_id,w.client_id,${actor}::uuid,
          ${measured?.artifactId ?? null}::uuid,${measured?.hash ?? null},e.grant_revision))
      returning w.*
    )
    insert into weekly_review_work_events(account_id,client_id,job_id,work_item_id,grant_revision,decision_version,
      actor_id,kind,work_revision,report_id,report_hash,facts)
    select account_id,client_id,source_id,id,${revision},${version},updated_by,${event},revision,
      ${measured?.artifactId ?? null}::uuid,${measured?.hash ?? null},
      ${measured ? JSON.stringify(measured.facts) : null}::jsonb from updated returning work_item_id`)
  if (!rows.length) conflict()
}
