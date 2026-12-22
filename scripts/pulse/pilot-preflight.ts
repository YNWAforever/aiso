/**
 * Read-only Phase 8 monitoring pilot preflight.
 *
 * Usage:
 *   npm run pulse:pilot:preflight
 *   npm run pulse:pilot:preflight -- --json
 *
 * Exit 0: READY (pilot configured, inside window, not paused, two brands
 * with eight valid active monitor questions each, dedicated key present and
 * enough budget slots remain).
 * Exit 2: NOT READY with closed blocker codes.
 * Exit 1: invalid usage, unreadable database, or the script could not run.
 *
 * SELECT-only. Never logs the provider key, connection string, prompt text
 * or customer data. The provider-side key spend limit cannot be checked here
 * and is reported as the attestation note provider_key_cap_unverified.
 */
import { neon } from '@neondatabase/serverless'
// @ts-expect-error -- plain node resolves the explicit .ts extension
import { parsePilotConfig } from '../../lib/pulse/pilot/contract.ts'
// @ts-expect-error -- plain node resolves the explicit .ts extension
import { pilotBudgetPosition } from '../../lib/pulse/pilot/math.ts'
// @ts-expect-error -- plain node resolves the explicit .ts extension
import { evaluatePilotReadiness, type PilotCohortTarget } from '../../lib/pulse/pilot/readiness.ts'

const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: node scripts/pulse/pilot-preflight.ts [--json]')
  process.exit(0)
}
const unknown = args.filter(arg => arg !== '--json')
if (unknown.length) {
  console.error('Invalid argument. Usage: node scripts/pulse/pilot-preflight.ts [--json]')
  process.exit(1)
}
const json = args.includes('--json')
const env = process.env
const now = Date.now()
const parsed = parsePilotConfig(env)

function safeMicros(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(String(value ?? '0'))
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('invalid budget value')
  return n
}

async function main(): Promise<number> {
  let targets: PilotCohortTarget[] | undefined
  let budget: ReturnType<typeof pilotBudgetPosition> | undefined
  let dbError = false

  if (parsed.ok) {
    if (!env.DATABASE_URL) {
      console.error('DATABASE_URL is required to verify the pilot cohort and budget')
      return 1
    }
    try {
      const sql = neon(env.DATABASE_URL)
      const ids = [...parsed.config.clientIds]
      const rows = await sql`
        select c.id::text as client_id, c.status as client_status,
          case when a.override_plan in ('basic','pro','enterprise','partner')
              and (a.override_expires_at is null or a.override_expires_at > now()) then true
            when a.status in ('past_due','cancelled') then false
            when a.plan in ('basic','pro','enterprise')
              and ((a.status='active' and length(a.stripe_subscription_id) > 0)
                or a.trial_ends_at > now()
                or (a.status='trialing' and length(a.stripe_subscription_id) > 0)) then true
            else false end as gemini_entitled,
          (select count(*)::int from prompt_bank pb
            where pb.client_id = c.id and pb.is_active and pb.purpose = 'monitor') as monitor_count,
          (select count(*)::int from prompt_bank pb
            where pb.client_id = c.id and pb.is_active and pb.purpose = 'monitor'
              and (coalesce(char_length(btrim(pb.question)),0) = 0
                or char_length(pb.question) > 4000)) as invalid_count
        from clients c join accounts a on a.id = c.account_id
        where c.id = any(${ids}::uuid[])`
      const byId = new Map(rows.map(row => [String(row.client_id).toLowerCase(), row]))
      targets = ids.map(clientId => {
        const row = byId.get(clientId)
        return row
          ? {
              clientId,
              exists: true,
              active: row.client_status === 'active',
              geminiEntitled: row.gemini_entitled === true,
              activeMonitorQuestions: Number(row.monitor_count ?? 0),
              invalidQuestions: Number(row.invalid_count ?? 0),
            }
          : { clientId, exists: false, active: false, geminiEntitled: false, activeMonitorQuestions: 0, invalidQuestions: 0 }
      })

      const [totals] = await sql`
        select
          (select count(*)::int from pulse_item_attempts a
            where a.client_id = any(${ids}::uuid[]) and a.started_at >= ${parsed.config.startAt}::timestamptz
              and a.account_id = (select c.account_id from clients c where c.id = a.client_id)) as collection_attempts,
          (select coalesce(sum(case when a.cost_usd is not null and a.cost_usd > 0
              then ceil(a.cost_usd * 1000000)::bigint else 0::bigint end), 0)::text
            from pulse_item_attempts a
            where a.client_id = any(${ids}::uuid[]) and a.started_at >= ${parsed.config.startAt}::timestamptz
              and a.account_id = (select c.account_id from clients c where c.id = a.client_id)) as collection_known_micros,
          (select coalesce(sum(case when a.cost_usd is not null and a.cost_usd > 0
              then 0::bigint else 300000::bigint end), 0)::text
            from pulse_item_attempts a
            where a.client_id = any(${ids}::uuid[]) and a.started_at >= ${parsed.config.startAt}::timestamptz
              and a.account_id = (select c.account_id from clients c where c.id = a.client_id)) as collection_held_micros,
          (select count(*)::int from pulse_classification_attempts ca
            where ca.client_id = any(${ids}::uuid[]) and ca.started_at >= ${parsed.config.startAt}::timestamptz
              and ca.account_id = (select c.account_id from clients c where c.id = ca.client_id)) as classification_attempts,
          (select coalesce(sum(case
              when jsonb_typeof(ca.usage->'costUsd') = 'number'
                then case when (ca.usage->>'costUsd')::numeric > 0
                  then ceil((ca.usage->>'costUsd')::numeric * 1000000)::bigint
                  else 0::bigint end
              else 0::bigint end), 0)::text
            from pulse_classification_attempts ca
            where ca.client_id = any(${ids}::uuid[]) and ca.started_at >= ${parsed.config.startAt}::timestamptz
              and ca.account_id = (select c.account_id from clients c where c.id = ca.client_id)) as classification_known_micros,
          (select coalesce(sum(case
              when jsonb_typeof(ca.usage->'costUsd') = 'number' and (ca.usage->>'costUsd')::numeric > 0
                then 0::bigint else 50000::bigint end), 0)::text
            from pulse_classification_attempts ca
            where ca.client_id = any(${ids}::uuid[]) and ca.started_at >= ${parsed.config.startAt}::timestamptz
              and ca.account_id = (select c.account_id from clients c where c.id = ca.client_id)) as classification_held_micros`
      budget = pilotBudgetPosition({
        collectionAttempts: safeMicros(totals?.collection_attempts),
        classificationAttempts: safeMicros(totals?.classification_attempts),
        collectionKnownMicros: safeMicros(totals?.collection_known_micros),
        collectionHeldMicros: safeMicros(totals?.collection_held_micros),
        classificationKnownMicros: safeMicros(totals?.classification_known_micros),
        classificationHeldMicros: safeMicros(totals?.classification_held_micros),
      })
    } catch {
      dbError = true
    }
  }

  if (dbError) {
    console.error(JSON.stringify({ error: 'database_unavailable' }))
    return 1
  }

  const result = evaluatePilotReadiness({ env, now, targets, budget, dbError })
  if (json) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    console.log(result.ready ? 'READY' : 'NOT READY')
    if (result.blockers.length) console.log(`blockers: ${result.blockers.join(', ')}`)
    if (result.notes.length) console.log(`notes: ${result.notes.join(', ')}`)
    if (result.budget) {
      console.log(`budget: committed $${result.budget.committedUsd.toFixed(4)} of $${result.budget.budgetUsd.toFixed(2)}, remaining $${result.budget.remainingUsd.toFixed(4)}`)
    }
  }
  return result.ready ? 0 : 2
}

main().then(code => { process.exitCode = code }).catch(() => {
  console.error(JSON.stringify({ error: 'preflight_failed' }))
  process.exitCode = 1
})
