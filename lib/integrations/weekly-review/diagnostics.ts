import 'server-only'
import { createHash } from 'node:crypto'
import { db } from '@/lib/db'
import { conflict, enterpriseWrite } from '@/lib/enterprise/store'
import { diagnoseFixture, creativeMaxPreview, fixtureExchange, offlineMapping, preflight, protocol, type OfflineExchange } from './creative-max'
import { connection, type Actor } from './store'
import { weeklyEnabled } from './policy'
import type { Connection, SandboxVerdict } from './types'
import { rehearseRecovery, rehearsalSize } from './rehearsal'

// Version the approved, local contract, never a customer request or receipt.
const contract = createHash('sha256').update(JSON.stringify([offlineMapping, protocol, 'guards.v3',rehearsalSize])).digest('hex')
export {contract as diagnosticContract}

/** Negative cases run only against the built-in simulator. No request-selectable transport. */
export async function checkGuards() {
  let passed = 0
  const augmented: OfflineExchange = async message => message.method === 'tools/list'
    ? { jsonrpc: '2.0', id: message.id, result: { tools: [...offlineMapping.tools, { name: 'unexpected' }] } }
    : fixtureExchange(message)
  if (await preflight(augmented) === 'catalogue') passed++
  const counts = { present: 0, classified: 1, unknown: 0, included: 1, available: 1 }
  const expanded = { ...counts, notes: 'invalid' }
  const bound = creativeMaxPreview([offlineMapping])
  if (bound) {
    try { await bound.submit(expanded) }
    catch (error) { if (error instanceof Error && error.message === 'INVALID_PROJECTION') passed++ }
  }
  const mismatch: OfflineExchange = async message => message.method === 'tools/call'
    ? { jsonrpc: '2.0', id: 'different', result: { structuredContent: { status: 'accepted', reference: 'invalid' } } }
    : fixtureExchange(message)
  const wrongId = creativeMaxPreview([offlineMapping], mismatch)
  if (wrongId && await wrongId.submit(counts) === null) passed++
  return passed
}

export async function diagnosticView(scope: Actor, current: Connection, includeActivity=false) {
  if (!current.manager) return
  const sql = db()
  const [row] = await sql`
    select status,passed,guards,recovery_passed,checked_at,contract_version=${contract} as matches,
      -- A pilot check includes unresolved jobs even if their original report has since aged out.
      -- Read counts and the evidence versions in the same statement. Never select job contents.
      case when ${includeActivity}::boolean and weekly_manager_allowed(d.account_id,d.client_id,${scope.actor}::uuid,d.grant_revision)
        then (select jsonb_build_object(
          'pending',count(*) filter(where j.state in ('queued','submitting','waiting','reading')),
          'reconcile',count(*) filter(where j.state='reconcile'),
          'blocked',count(*) filter(where j.state in ('held','failed','budget')),
          'drafts',count(*) filter(where j.state='draft' and j.disposition is null))
        from weekly_reviews j where j.account_id=d.account_id and j.client_id=d.client_id
          and j.grant_revision=d.grant_revision) end as activity,
      (select coalesce(jsonb_agg(s order by version desc),'[]'::jsonb) from (
        select r.version,r.recorded_at as "recordedAt",r.passed,r.submissions,r.reads,r.negotiations
        from weekly_review_sandbox_runs r where r.account_id=d.account_id and r.client_id=d.client_id
          and r.grant_revision=d.grant_revision and r.diagnostic_id=d.id and d.contract_version=${contract}
          and weekly_manager_allowed(d.account_id,d.client_id,${scope.actor}::uuid,d.grant_revision)
        order by r.version desc limit 5) s) as runs,
      (select coalesce(jsonb_agg(x order by version desc),'[]'::jsonb) from (
        select h.version,h.decision_version as decision,h.recorded_at as "recordedAt",h.passed,h.checks
        from weekly_review_sandbox_validations h where h.account_id=d.account_id and h.client_id=d.client_id
          and h.grant_revision=d.grant_revision and h.diagnostic_id=d.id and d.contract_version=${contract}
          and weekly_manager_allowed(d.account_id,d.client_id,${scope.actor}::uuid,d.grant_revision)
        order by h.decision_version desc,h.version desc limit 5) x) as validations,
      (select coalesce(jsonb_agg(x order by version desc),'[]'::jsonb) from (
        select v.version,v.run_version as "runVersion",v.decision,v.recorded_at as "recordedAt",
          case when v.decision='accept' then v.packet_id end as "packetId",
          coalesce(nullif(p.display_name,''),left(v.actor_id::text,8)) as reviewer,
          coalesce(enterprise_active_member_role(v.account_id,v.actor_id)='manager' and
            d.checked_at>clock_timestamp()-interval '24 hours' and d.checked_at<=clock_timestamp(),false) as eligible
        from weekly_review_sandbox_decisions v join profiles p on p.id=v.actor_id and p.account_id=v.account_id
        where v.account_id=d.account_id and v.client_id=d.client_id and v.grant_revision=d.grant_revision
          and v.diagnostic_id=d.id and d.contract_version=${contract}
          and weekly_manager_allowed(d.account_id,d.client_id,${scope.actor}::uuid,d.grant_revision)
        order by v.version desc limit 10) x) as decisions
    from weekly_review_diagnostics d
    where d.account_id=${scope.accountId}::uuid and d.client_id=${scope.clientId}::uuid
      and d.grant_revision=${current.revision} and enterprise_active_member_role(d.account_id,${scope.actor}::uuid)='manager'
    order by checked_at desc,id desc limit 1`
  if (!row) return
  const latest=row.decisions[0]
  const validations=latest?.eligible && latest.decision==='accept' && latest.runVersion===row.runs[0]?.version
    ? row.validations.filter((entry:{decision:number})=>entry.decision===latest.version) : []
  return { status: row.status, passed: row.passed, total: 4, guards: row.guards, matches: row.matches,
    validations,...(includeActivity && {activity:row.activity}),
    recoveryPassed: row.recovery_passed, recoveryTotal: rehearsalSize,
    checkedAt: new Date(row.checked_at).toISOString(), runs:row.runs, decisions:row.decisions, protocol }
}

export type SandboxReview = { checkedAt:string; run:number; version:number; decision:SandboxVerdict }

/** Append a local acknowledgement against the exact latest run, never a vendor authorization. */
export async function decideSandbox(scope:Actor,revision:number,review:SandboxReview) {
  const {accountId,clientId,actor}=scope
  const sql=db()
  const rows=await enterpriseWrite(scope,sql`
    with latest as (
      select * from weekly_review_diagnostics where account_id=${accountId}::uuid and client_id=${clientId}::uuid
        and grant_revision=${revision} order by checked_at desc,id desc limit 1
    )
    insert into weekly_review_sandbox_decisions(account_id,client_id,grant_revision,diagnostic_id,
      run_version,version,actor_id,decision)
    select d.account_id,d.client_id,d.grant_revision,d.id,r.last_run,${review.version+1},${actor}::uuid,${review.decision}
    from latest d cross join lateral (
      select max(s.version) as last_run,count(*)=2 and bool_and(s.passed) as repeated
      from (select b.version,b.passed from weekly_review_sandbox_runs b
        where b.account_id=d.account_id and b.client_id=d.client_id and b.grant_revision=d.grant_revision
          and b.diagnostic_id=d.id order by b.version desc limit 2) s
    ) r left join lateral (
      select version,decision,run_version,actor_id from weekly_review_sandbox_decisions v
      where v.account_id=d.account_id and v.client_id=d.client_id and v.grant_revision=d.grant_revision
        and v.diagnostic_id=d.id order by version desc limit 1
    ) prior on true
    where weekly_manager_allowed(d.account_id,d.client_id,${actor}::uuid,d.grant_revision)
      and d.status='ready' and d.contract_version=${contract} and d.passed=4 and d.guards=3
      and d.recovery_passed=${rehearsalSize} and date_trunc('milliseconds',d.checked_at)=${review.checkedAt}::timestamptz
      and d.checked_at>clock_timestamp()-interval '24 hours' and d.checked_at<=clock_timestamp()
      and r.last_run=${review.run} and (${review.decision}::text='return' or r.repeated)
      and coalesce(prior.version,0)=${review.version}
      and (prior.run_version is distinct from r.last_run or prior.decision is distinct from ${review.decision}
        or enterprise_active_member_role(d.account_id,prior.actor_id) is distinct from 'manager')
    on conflict do nothing returning version`)
  if (!rows.length) conflict()
}

/** Serialize the counter with grant and diagnostic changes. Only bounded aggregate fields are persisted. */
export async function recordSandbox(scope:Actor,revision:number,checkedAt:string,version:number,
  result:NonNullable<Connection['sandbox']>) {
  const {accountId,clientId,actor}=scope
  const sql=db()
  const rows=await enterpriseWrite(scope,sql`
    with latest as (
      select * from weekly_review_diagnostics where account_id=${accountId}::uuid and client_id=${clientId}::uuid
        and grant_revision=${revision} order by checked_at desc,id desc limit 1
    )
    insert into weekly_review_sandbox_runs(account_id,client_id,grant_revision,diagnostic_id,actor_id,
      version,passed,submissions,reads,negotiations)
    select d.account_id,d.client_id,d.grant_revision,d.id,${actor}::uuid,${version+1},
      ${result.passed},${result.submissions},${result.reads},${result.negotiations}
    from latest d where d.status='ready' and d.contract_version=${contract} and d.passed=4 and d.guards=3
      and d.recovery_passed=${rehearsalSize} and date_trunc('milliseconds',d.checked_at)=${checkedAt}::timestamptz
      and d.checked_at>clock_timestamp()-interval '24 hours' and d.checked_at<=clock_timestamp()
      and weekly_manager_allowed(d.account_id,d.client_id,${actor}::uuid,d.grant_revision)
      and coalesce((select max(r.version) from weekly_review_sandbox_runs r where r.account_id=d.account_id
        and r.client_id=d.client_id and r.grant_revision=d.grant_revision and r.diagnostic_id=d.id),0)=${version}
    on conflict do nothing returning version`)
  if (!rows.length) conflict()
}

/** Recheck the accepted packet, its reviewer, the latest run and the validation counter under the account lock. */
export async function recordValidation(scope:Actor,revision:number,checkedAt:string,
  binding:import('./onboarding').PacketBinding,version:number,
  result:Awaited<ReturnType<typeof import('./validation').validateSandbox>>) {
  const {accountId,clientId,actor}=scope
  const sql=db()
  const rows=await enterpriseWrite(scope,sql`
    with latest as (
      select * from weekly_review_diagnostics where account_id=${accountId}::uuid and client_id=${clientId}::uuid
        and grant_revision=${revision} order by checked_at desc,id desc limit 1
    )
    insert into weekly_review_sandbox_validations(account_id,client_id,grant_revision,diagnostic_id,
      decision_version,version,actor_id,passed,checks)
    select d.account_id,d.client_id,d.grant_revision,d.id,v.version,${version+1},${actor}::uuid,
      ${result.passed},${JSON.stringify(result.checks)}::jsonb
    from latest d cross join lateral (
      select * from weekly_review_sandbox_decisions a where a.account_id=d.account_id and a.client_id=d.client_id
        and a.grant_revision=d.grant_revision and a.diagnostic_id=d.id order by a.version desc limit 1
    ) v
    where weekly_manager_allowed(d.account_id,d.client_id,${actor}::uuid,d.grant_revision)
      and d.status='ready' and d.contract_version=${contract} and d.passed=4 and d.guards=3
      and d.recovery_passed=${rehearsalSize} and date_trunc('milliseconds',d.checked_at)=${checkedAt}::timestamptz
      and d.checked_at<=clock_timestamp() and clock_timestamp()<${binding.validUntil}::timestamptz
      and enterprise_active_member_role(d.account_id,v.actor_id)='manager'
      and v.decision='accept' and v.version=${binding.reviewVersion} and v.packet_id=${binding.packet}::uuid
      and v.run_version=${binding.runVersion} and v.run_version=(
        select max(r.version) from weekly_review_sandbox_runs r where r.account_id=d.account_id
          and r.client_id=d.client_id and r.grant_revision=d.grant_revision and r.diagnostic_id=d.id)
      and coalesce((select max(h.version) from weekly_review_sandbox_validations h where h.account_id=d.account_id
        and h.client_id=d.client_id and h.grant_revision=d.grant_revision and h.diagnostic_id=d.id
        and h.decision_version=v.version),0)=${version}
    on conflict do nothing returning version`)
  if (!rows.length) conflict()
}

export async function recordDiagnostic(scope: Actor) {
  const { revision, manager } = await connection(scope)
  if (!manager) return conflict()
  const result = await diagnoseFixture()
  const guards = await checkGuards()
  const recovery = await rehearseRecovery()
  const status = result.status === 'ready' && (guards !== 3 || recovery.passed !== rehearsalSize) ? 'guard' : result.status
  if (!weeklyEnabled()) return conflict()
  const sql = db()
  const rows = await enterpriseWrite(scope, sql`
    insert into weekly_review_diagnostics(account_id,client_id,actor_id,grant_revision,contract_version,status,passed,guards,recovery_passed)
    select c.account_id,c.id,${scope.actor}::uuid,${revision},${contract},${status},${result.passed},${guards},${recovery.passed}
    from clients c left join weekly_review_grants g on g.account_id=c.account_id and g.client_id=c.id
    where c.account_id=${scope.accountId}::uuid and c.id=${scope.clientId}::uuid and c.status='active'
      and coalesce(g.revision,0)=${revision} and enterprise_active_member_role(c.account_id,${scope.actor}::uuid)='manager'
    returning id`)
  if (!rows.length) return conflict()
}
