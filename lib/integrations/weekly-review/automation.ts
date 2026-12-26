import 'server-only'
import { db } from '@/lib/db'
import { conflict, enterpriseWrite } from '@/lib/enterprise/store'
import { OutcomeError } from '@/lib/outcome-integrations/input'
import type { OutcomeScope } from '@/lib/outcome-integrations/store'
import type { Actor } from './store'
import type { ReviewPolicy } from './types'
import { weeklyEnabled } from './policy'
import { advanceWork } from './work'

export async function savePolicy(scope: Actor, revision: number, policy: ReviewPolicy) {
  const { accountId, clientId, actor } = scope
  const sql = db()
  const rows = await enterpriseWrite(scope, sql`
    insert into weekly_review_policy_events(account_id,client_id,grant_revision,version,actor_id,auto_measure,reminder_days)
    select g.account_id,g.client_id,g.revision,${policy.version + 1},${actor}::uuid,${policy.autoMeasure},${policy.reminderDays}
    from weekly_review_grants g join clients c on c.account_id=g.account_id and c.id=g.client_id
    left join weekly_review_policy p on p.account_id=g.account_id and p.client_id=g.client_id
    where g.account_id=${accountId}::uuid and g.client_id=${clientId}::uuid and g.enabled and g.revision=${revision}
      and c.status='active' and g.domain=c.domain and g.expires_at>clock_timestamp()
      and enterprise_active_member_role(g.account_id,g.owner_id)='manager'
      and enterprise_active_member_role(g.account_id,${actor}::uuid)='manager'
      and coalesce(p.version,0)=${policy.version}
    on conflict do nothing returning version`)
  if (!rows.length) conflict()
}

type Target = { accounts: string[]; approval?: { clientId: string; artifactId: string } }

/** A notification is only a wake-up. Re-select the authorized report and work
 * from PostgreSQL. Both the sweep and callback share the manual measurement path. */
export async function collectOutcomes(target: Target, deadline = Date.now() + 45000) {
  const totals = { recorded: 0, held: 0, skipped: 0, failed: 0, deferred: 0 }
  if (!weeklyEnabled() || !target.accounts.length || Date.now() >= deadline) return totals
  const sql = db()
  const due = await sql`
    select w.account_id,w.client_id,w.id,w.revision,g.domain,p.grant_revision,p.version as policy_version,
      p.actor_id,e.decision_version,r.id as report_id
    from weekly_review_policy p join weekly_review_grants g on g.account_id=p.account_id and g.client_id=p.client_id
    join weekly_review_work_events e on e.account_id=p.account_id and e.client_id=p.client_id
      and e.grant_revision=p.grant_revision and e.kind='completed'
    join evidence_work_items w on w.account_id=e.account_id and w.client_id=e.client_id
      and w.id=e.work_item_id and w.source_id=e.job_id and w.operation_status='done'
    cross join lateral weekly_next_report(w.account_id,w.client_id,p.actor_id,w.id,p.grant_revision,e.decision_version) r
    left join weekly_review_outcome_holds h on h.account_id=w.account_id and h.client_id=w.client_id
      and h.work_item_id=w.id and h.report_id=r.id and h.policy_version=p.version and h.grant_revision=p.grant_revision
    where p.account_id=any(${target.accounts}::uuid[]) and p.auto_measure
      and (${!target.approval} or (p.client_id=${target.approval?.clientId ?? null}::uuid
        and r.id=${target.approval?.artifactId ?? null}::uuid))
      and (h.retry_at is null or h.retry_at<=now())
    order by h.retry_at nulls first,e.recorded_at,w.id limit 21`
  for (const [index, row] of due.entries()) {
    if (!weeklyEnabled() || index === 20 || Date.now() + 3000 >= deadline) {
      totals.deferred = due.length - index
      break
    }
    const actor = { accountId: row.account_id, clientId: row.client_id, actor: row.actor_id, domain: row.domain }
    try {
      await advanceWork(actor, { op: 'measureWork', workId: row.id, expectedRevision: row.revision,
        revision: row.grant_revision, version: row.decision_version },
      { version: row.policy_version, reportId: row.report_id })
      totals.recorded++
    } catch (error) {
      if (error instanceof OutcomeError && error.code === 'ENTERPRISE_CONFLICT') {
        totals.skipped++
        continue
      }
      if (error instanceof OutcomeError && error.code === 'FOLLOWUP_NOT_READY') totals.held++
      else totals.failed++
      if (!weeklyEnabled()) break
      // Back off a blocked release so it cannot starve other work. No raw errors are stored.
      try {
        await sql`
          insert into weekly_review_outcome_holds(account_id,client_id,work_item_id,report_id,policy_version,grant_revision,retry_at)
          select p.account_id,p.client_id,${row.id}::uuid,${row.report_id}::uuid,p.version,p.grant_revision,now()+interval '15 minutes'
          from weekly_review_policy p where p.account_id=${actor.accountId}::uuid and p.client_id=${actor.clientId}::uuid
            and p.grant_revision=${row.grant_revision} and p.version=${row.policy_version} and p.auto_measure
          on conflict(account_id,client_id,work_item_id) do update set report_id=excluded.report_id,
            first_held_at=case when weekly_review_outcome_holds.report_id=excluded.report_id
              and weekly_review_outcome_holds.grant_revision=excluded.grant_revision
              and weekly_review_outcome_holds.policy_version=excluded.policy_version
              then weekly_review_outcome_holds.first_held_at else excluded.first_held_at end,
            policy_version=excluded.policy_version,grant_revision=excluded.grant_revision,retry_at=excluded.retry_at`
      } catch { totals.failed++ }
    }
  }
  return totals
}

export async function onApproval(scope: OutcomeScope, artifactId: string) {
  try {
    const result = await collectOutcomes({ accounts: [scope.accountId], approval: { clientId: scope.clientId, artifactId } },
      Date.now()+20000)
    if (result.failed) console.error({ event: 'weekly_measurement_failed', count: result.failed })
  } catch { console.error({ event: 'weekly_measurement_unavailable' }) }
}
