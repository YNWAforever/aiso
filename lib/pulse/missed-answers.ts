import type { db } from '@/lib/db'

type Sql = ReturnType<typeof db>

/**
 * The brand's most recent answers that did not name it, for the dashboard's
 * Monitor step. Canonical-run answers and legacy rows only: a retest or an
 * outreach (buying-question) run is not the brand's weekly sample, so it must
 * not add to this list.
 */
export async function readMissedAnswers(sql: Sql, accountId: string, clientId: string) {
  return sql`select m.platform, m.question, m.competitors_mentioned, m.scan_week
    from pulse_metrics m join clients c on c.id = m.client_id and c.account_id = ${accountId}
    where m.client_id = ${clientId} and m.brand_mentioned = false
      and (m.run_item_id is null or exists(select 1 from pulse_run_items i join pulse_runs r
        on r.id = i.run_id and r.account_id = i.account_id and r.client_id = i.client_id
        where i.id = m.run_item_id and i.account_id = c.account_id and i.client_id = c.id and r.purpose = 'canonical'))
    order by m.scan_week desc limit 50`
}
