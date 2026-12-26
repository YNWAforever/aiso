import 'server-only'
import { db } from '@/lib/db'
import { weeklyEnabled } from './policy'
import { healthDirection } from './effectiveness'
import { conflict, enterpriseWrite } from '@/lib/enterprise/store'
import type { Actor } from './store'
import type { CustomerRow, Customers } from './types'

/** One account-scoped query. Inactive grants disclose connection health only. */
export async function customerPage(accountId: string, actorId: string, page: number): Promise<Customers> {
  const sql = db()
  const rows = await sql`
    select o.*,history.points,(date_trunc('week',now() at time zone 'UTC')::date-7)::text previous_week,
      recovery.record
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
    left join lateral (
      select jsonb_build_object('version',r.version,'episode',r.episode,'state',r.kind,'lastCheck',r.recorded_at,
        'owner',coalesce(nullif(p.display_name,''),left(p.id::text,8)),'initial',first.health,'started',first.recorded_at,
        'lastHealth',r.health,
        'due',least((r.recorded_at at time zone 'UTC')::date+7,(o.expires_at at time zone 'UTC')::date),
        'overdue',r.kind<>'recovered' and (r.recorded_at at time zone 'UTC')::date+7<(now() at time zone 'UTC')::date)
        as record
      from weekly_review_recovery_events r join weekly_review_recovery_events first
        on first.account_id=r.account_id and first.client_id=r.client_id and first.grant_revision=r.grant_revision
          and first.version=r.episode and first.kind='started'
      join profiles p on p.id=first.actor_id and p.account_id=first.account_id
      where r.account_id=${accountId}::uuid and r.client_id=o.id and r.grant_revision=o.grant_revision
        and o.state in ('active','expiring')
      order by r.version desc limit 1
    ) recovery on true
    where enterprise_active_member_role(${accountId}::uuid,${actorId}::uuid)='manager'
    order by coalesce(recovery.record->>'overdue'='true',false) desc,
      (o.health='attention') desc,o.escalations desc,o.exceptions desc,o.blocked desc,o.overdue desc,
      (o.health='watch') desc,o.awaiting desc,o.name,o.id
    limit 51 offset ${page * 50}`
  return {
    more: rows.length > 50,
    rows: rows.slice(0, 50).map((row): CustomerRow => ({
      history: row.points ?? [], recovery: row.record ?? null, revision: row.grant_revision,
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

/** Manager checks are observations. The client cannot supply a health label or declare success. */
export async function reviewRecovery(scope: Actor, revision: number, version: number, start: boolean) {
  const { accountId, clientId, actor } = scope
  const sql = db()
  const rows = await enterpriseWrite(scope, sql`
    insert into weekly_review_recovery_events(account_id,client_id,grant_revision,version,episode,kind,
      actor_id,health,overdue,escalations,exceptions,blocked,unmeasured,awaiting,due_soon)
    select ${accountId}::uuid,o.id,o.grant_revision,${version+1},
      case when ${start} then ${version+1}::int else r.episode end,
      case when ${start} then 'started' when o.health='clear' then 'recovered' else 'checked' end,
      ${actor}::uuid,o.health,o.overdue,o.escalations,o.exceptions,o.blocked,o.unmeasured,o.awaiting,o.due_soon
    from weekly_customer_health(${accountId}::uuid) o
    left join lateral (
      select * from weekly_review_recovery_events prior where prior.account_id=${accountId}::uuid
        and prior.client_id=o.id and prior.grant_revision=o.grant_revision order by prior.version desc limit 1
    ) r on true
    where o.id=${clientId}::uuid and o.grant_revision=${revision} and o.state in ('active','expiring')
      and enterprise_active_member_role(${accountId}::uuid,${actor}::uuid)='manager'
      and coalesce(r.version,0)=${version}
      and case when ${start} then o.health in ('attention','watch') and (r.kind is null or r.kind='recovered')
        else r.kind in ('started','checked') and (
          (r.recorded_at at time zone 'UTC')::date<(now() at time zone 'UTC')::date
          or (r.health,r.overdue,r.escalations,r.exceptions,r.blocked,r.unmeasured,r.awaiting,r.due_soon)
            is distinct from (o.health,o.overdue,o.escalations,o.exceptions,o.blocked,o.unmeasured,o.awaiting,o.due_soon))
        end
    on conflict do nothing returning version,kind`)
  if (!rows.length) conflict()
  return { version: rows[0].version, state: rows[0].kind }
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
