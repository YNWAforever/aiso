import 'server-only'
import { db } from '@/lib/db'
import { weeklyEnabled } from './policy'
import { healthDirection } from './effectiveness'
import type { CustomerRow, Customers } from './types'

/** One account-scoped query. Inactive grants disclose connection health only. */
export async function customerPage(accountId: string, actorId: string, page: number): Promise<Customers> {
  const sql = db()
  const rows = await sql`
    select o.*,history.points,(date_trunc('week',now() at time zone 'UTC')::date-7)::text previous_week
    from weekly_customer_health(${accountId}::uuid) o
    left join lateral (
      select jsonb_agg(jsonb_build_object('week',p.week_start,'health',p.health,'open',p.open_count,
        'overdue',p.overdue,'escalations',p.escalations,'exceptions',p.exceptions,
        'unmeasured',p.unmeasured,'blocked',p.blocked) order by p.week_start) as points
      from (select week_start,health,open_count,overdue,escalations,exceptions,unmeasured,blocked
        from weekly_review_health_history where account_id=${accountId}::uuid and client_id=o.id
          and grant_revision=o.grant_revision and o.state in ('active','expiring')
          and week_start<date_trunc('week',now() at time zone 'UTC')::date
        order by week_start desc limit 8) p
    ) history on true
    where enterprise_active_member_role(${accountId}::uuid,${actorId}::uuid)='manager'
    order by (o.health='attention') desc,o.escalations desc,o.exceptions desc,o.blocked desc,o.overdue desc,
      (o.health='watch') desc,o.awaiting desc,o.name,o.id
    limit 51 offset ${page * 50}`
  return {
    more: rows.length > 50,
    rows: rows.slice(0, 50).map((row): CustomerRow => ({
      history: row.points ?? [],
      direction: healthDirection({ health: row.health, history: row.points ?? [] }, row.previous_week),
      health: row.health, unmeasured: row.unmeasured, dueSoon: row.due_soon, blocked: row.blocked,
      automation: !!row.automated && ['active','expiring'].includes(row.state),
      clientId: row.id, name: row.name, state: row.state, open: row.open_count, overdue: row.overdue,
      expiry: row.expires_at ? new Date(row.expires_at).toISOString() : null,
      escalations: row.escalations, awaiting: row.awaiting, exceptions: row.exceptions, measured: row.measured,
      lastMeasurement: row.last_measurement ? new Date(row.last_measurement).toISOString() : null,
    })),
  }
}

/** First observation per UTC week wins, also when the sweep and a manager race. */
export async function captureHealth(accounts: string[], actor: string | null = null) {
  if (!weeklyEnabled() || !accounts.length) return 0
  const sql = db()
  const rows = await sql`
    insert into weekly_review_health_history(account_id,client_id,grant_revision,week_start,
      health,open_count,overdue,escalations,exceptions,unmeasured,blocked,actor_id,automatic)
    select a.account_id,o.id,o.grant_revision,date_trunc('week',now() at time zone 'UTC')::date,
      o.health,o.open_count,o.overdue,o.escalations,o.exceptions,o.unmeasured,o.blocked,
      coalesce(${actor}::uuid,o.owner_id),${actor === null}
    from (select distinct unnest(${accounts}::uuid[]) as account_id) a
    cross join lateral weekly_customer_health(a.account_id) o
    where a.account_id=any(${accounts}::uuid[]) and o.state in ('active','expiring')
      and enterprise_active_member_role(a.account_id,coalesce(${actor}::uuid,o.owner_id))='manager'
    on conflict do nothing returning client_id`
  return rows.length
}
