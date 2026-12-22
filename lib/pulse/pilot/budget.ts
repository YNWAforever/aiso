import 'server-only'
import { db } from '@/lib/db'
import {
  PILOT_CLASSIFICATION_CEILING_MICROS,
  PILOT_COLLECTION_CEILING_MICROS,
} from './contract'
import type { PulsePilotGate } from './gate'
import { pilotBudgetPosition, type PilotBudgetPosition } from './math'

type Sql = ReturnType<typeof db>

export { pilotBudgetPosition, type PilotBudgetPosition, type PilotBudgetTotals } from './math'

function safeMicros(value: unknown, label: string): number {
  const parsed = typeof value === 'number' ? value : Number(String(value ?? '0'))
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(`Invalid pilot budget ${label}`)
  return parsed
}

/**
 * Read-only budget position using the same per-attempt rule as the atomic
 * claim queries: positive reported cost rounded up to whole micro-USD,
 * otherwise the conservative call ceiling. Used by due checks and preflight;
 * admission itself is always recomputed inside the claiming transaction.
 */
export async function readPilotBudget(
  sql: Sql,
  pilot: Pick<PulsePilotGate, 'clientIds' | 'startAt'>,
): Promise<PilotBudgetPosition> {
  const ids = [...pilot.clientIds].map(id => id.toLowerCase())
  const [row] = await sql`select
    (select count(*)::int from pulse_item_attempts a
      where a.client_id = any(${ids}::uuid[]) and a.started_at >= ${pilot.startAt}::timestamptz
        and a.account_id = (select c.account_id from clients c where c.id = a.client_id)) as collection_attempts,
    (select coalesce(sum(case when a.cost_usd is not null and a.cost_usd > 0
        then ceil(a.cost_usd * 1000000)::bigint else 0::bigint end), 0)::text
      from pulse_item_attempts a
      where a.client_id = any(${ids}::uuid[]) and a.started_at >= ${pilot.startAt}::timestamptz
        and a.account_id = (select c.account_id from clients c where c.id = a.client_id)) as collection_known_micros,
    (select coalesce(sum(case when a.cost_usd is not null and a.cost_usd > 0
        then 0::bigint else ${PILOT_COLLECTION_CEILING_MICROS}::bigint end), 0)::text
      from pulse_item_attempts a
      where a.client_id = any(${ids}::uuid[]) and a.started_at >= ${pilot.startAt}::timestamptz
        and a.account_id = (select c.account_id from clients c where c.id = a.client_id)) as collection_held_micros,
    (select count(*)::int from pulse_classification_attempts ca
      where ca.client_id = any(${ids}::uuid[]) and ca.started_at >= ${pilot.startAt}::timestamptz
        and ca.account_id = (select c.account_id from clients c where c.id = ca.client_id)) as classification_attempts,
    (select coalesce(sum(case
        when jsonb_typeof(ca.usage->'costUsd') = 'number'
          then case when (ca.usage->>'costUsd')::numeric > 0
            then ceil((ca.usage->>'costUsd')::numeric * 1000000)::bigint
            else 0::bigint end
        else 0::bigint end), 0)::text
      from pulse_classification_attempts ca
      where ca.client_id = any(${ids}::uuid[]) and ca.started_at >= ${pilot.startAt}::timestamptz
        and ca.account_id = (select c.account_id from clients c where c.id = ca.client_id)) as classification_known_micros,
    (select coalesce(sum(case
        when jsonb_typeof(ca.usage->'costUsd') = 'number' and (ca.usage->>'costUsd')::numeric > 0
          then 0::bigint
        else ${PILOT_CLASSIFICATION_CEILING_MICROS}::bigint end), 0)::text
      from pulse_classification_attempts ca
      where ca.client_id = any(${ids}::uuid[]) and ca.started_at >= ${pilot.startAt}::timestamptz
        and ca.account_id = (select c.account_id from clients c where c.id = ca.client_id)) as classification_held_micros
  ` as Array<Record<string, unknown>>
  return pilotBudgetPosition({
    collectionAttempts: safeMicros(row?.collection_attempts, 'collection_attempts'),
    classificationAttempts: safeMicros(row?.classification_attempts, 'classification_attempts'),
    collectionKnownMicros: safeMicros(row?.collection_known_micros, 'collection_known_micros'),
    collectionHeldMicros: safeMicros(row?.collection_held_micros, 'collection_held_micros'),
    classificationKnownMicros: safeMicros(row?.classification_known_micros, 'classification_known_micros'),
    classificationHeldMicros: safeMicros(row?.classification_held_micros, 'classification_held_micros'),
  })
}
