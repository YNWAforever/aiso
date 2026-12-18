import 'server-only'
import { db } from '@/lib/db'
import type { PulseScope } from './schema'

/**
 * A valid recheck has one immutable header bound to the run's tenant and ISO
 * week plus a matching reservation for the same run/tenant/week and units.
 * Reserved units must cover the manifest items and every actual run item, so
 * no unreserved recheck can be inventoried, claimed, classified, unblocked or
 * continued through a normal or direct entry. Ordinary runs never call this.
 */
export async function hasReservedRecheckRun(scope: PulseScope, runId: string): Promise<boolean> {
  const [row] = await db()`select exists(
    select 1 from work_item_answer_rechecks h
    join pulse_runs r on r.id=h.run_id and r.account_id=h.account_id and r.client_id=h.client_id
      and r.scan_week=h.scan_week and r.purpose='recheck'
    join pulse_run_reservations z on z.run_id=h.run_id and z.account_id=h.account_id and z.client_id=h.client_id
      and z.scan_week=h.scan_week and z.reserved_units=h.reserved_units
    where h.run_id=${runId}::uuid and h.account_id=${scope.accountId} and h.client_id=${scope.clientId}::uuid
      and h.reserved_units>0 and z.reserved_units>0
      and case when jsonb_typeof(r.manifest->'items')='array'
        then jsonb_array_length(r.manifest->'items')<=h.reserved_units else false end
      and (select count(*) from pulse_run_items i
        where i.run_id=r.id and i.account_id=r.account_id and i.client_id=r.client_id) between 1 and h.reserved_units
  ) as reserved`
  return row?.reserved === true
}
