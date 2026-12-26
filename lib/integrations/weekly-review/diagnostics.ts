import 'server-only'
import { createHash } from 'node:crypto'
import { db } from '@/lib/db'
import { conflict, enterpriseWrite } from '@/lib/enterprise/store'
import { diagnoseFixture, creativeMaxPreview, fixtureExchange, offlineMapping, preflight, protocol, type OfflineExchange } from './creative-max'
import { connection, type Actor } from './store'
import { weeklyEnabled } from './policy'
import type { Connection } from './types'
import { rehearseRecovery, rehearsalSize } from './rehearsal'

// Version the approved, local contract, never a customer request or receipt.
const contract = createHash('sha256').update(JSON.stringify([offlineMapping, protocol, 'guards.v3',rehearsalSize])).digest('hex')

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

export async function diagnosticView(scope: Actor, current: Connection) {
  if (!current.manager) return
  const sql = db()
  const [row] = await sql`
    select status,passed,guards,recovery_passed,checked_at,contract_version=${contract} as matches,
      (select coalesce(jsonb_agg(s order by version desc),'[]'::jsonb) from (
        select r.version,r.recorded_at as "recordedAt",r.passed,r.submissions,r.reads,r.negotiations
        from weekly_review_sandbox_runs r where r.account_id=d.account_id and r.client_id=d.client_id
          and r.grant_revision=d.grant_revision and r.diagnostic_id=d.id and d.contract_version=${contract}
          and weekly_manager_allowed(d.account_id,d.client_id,${scope.actor}::uuid,d.grant_revision)
        order by r.version desc limit 5) s) as runs
    from weekly_review_diagnostics d
    where d.account_id=${scope.accountId}::uuid and d.client_id=${scope.clientId}::uuid
      and d.grant_revision=${current.revision} and enterprise_active_member_role(d.account_id,${scope.actor}::uuid)='manager'
    order by checked_at desc,id desc limit 1`
  if (!row) return
  return { status: row.status, passed: row.passed, total: 4, guards: row.guards, matches: row.matches,
    recoveryPassed: row.recovery_passed, recoveryTotal: rehearsalSize,
    checkedAt: new Date(row.checked_at).toISOString(), runs:row.runs, protocol }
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
