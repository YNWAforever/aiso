import 'server-only'
import { db } from '@/lib/db'
import type { CustomerRow, Customers } from './types'

/** One account-scoped query. Inactive grants disclose connection health only. */
export async function customerPage(accountId: string, actorId: string, page: number): Promise<Customers> {
  const sql = db()
  const rows = await sql`
    with owned as (
      select c.account_id,c.id,coalesce(nullif(c.brand_name,''),c.domain) as name,g.revision,g.expires_at,
        coalesce(policy.auto_measure,false) as automated,policy.version as policy_version,
        case when g.client_id is null then 'disconnected'
          when not g.enabled then 'inactive'
          when g.expires_at<=now() then 'expired'
          when c.domain is distinct from g.domain or
            enterprise_active_member_role(c.account_id,g.owner_id) is distinct from 'manager' then 'inactive'
          when g.expires_at<=now()+interval '7 days' then 'expiring' else 'active' end as state
      from clients c left join weekly_review_grants g on g.account_id=c.account_id and g.client_id=c.id
      left join weekly_review_policy policy on policy.account_id=c.account_id and policy.client_id=c.id
      where c.account_id=${accountId}::uuid and c.status='active'
        and enterprise_active_member_role(c.account_id,${actorId}::uuid)='manager'
    )
    select o.id,o.name,o.state,o.expires_at,o.automated,w.*,j.*,
      case
        when o.state in ('expired','inactive') or w.escalations+w.overdue+j.exceptions+w.blocked>0 then 'attention'
        when o.state='expiring' or w.due_soon+w.unmeasured+j.awaiting>0 then 'watch'
        when o.state='disconnected' then 'setup'
        when w.open_count+w.measured+j.recent=0 then 'quiet'
        else 'clear' end as health
    from owned o
    cross join lateral (
      select count(*) filter(where i.operation_status<>'done')::int as open_count,
        count(*) filter(where i.operation_status<>'done' and i.due_at between (now() at time zone 'UTC')::date
          and (now() at time zone 'UTC')::date+2)::int as due_soon,
        count(*) filter(where (done.recorded_at at time zone 'UTC')::date < date_trunc('week',now() at time zone 'UTC')::date-7
          and (latest.last_week is null or latest.last_week < (date_trunc('week',now() at time zone 'UTC')::date-7)::text))::int unmeasured,
        count(*) filter(where h.work_item_id is not null and o.automated and exists (
          select 1 from weekly_next_report(i.account_id,i.client_id,${actorId}::uuid,i.id,e.grant_revision,e.decision_version) next
          where next.id=h.report_id))::int blocked,
        count(*) filter(where i.operation_status<>'done' and i.due_at<(now() at time zone 'UTC')::date)::int as overdue,
        count(*) filter(where weekly_work_attention(i.account_id,i.client_id,i.id)
          in ('requested','overdue','unavailable'))::int as escalations,
        count(*) filter(where latest.measured is not null)::int as measured,max(latest.measured) as last_measurement
      from weekly_review_work_events e join evidence_work_items i
        on i.account_id=e.account_id and i.client_id=e.client_id and i.id=e.work_item_id and i.source_id=e.job_id
      left join weekly_review_work_events done on done.account_id=e.account_id and done.client_id=e.client_id
        and done.work_item_id=e.work_item_id and done.job_id=e.job_id and done.kind='completed'
      left join weekly_review_outcome_holds h on h.account_id=i.account_id and h.client_id=i.client_id
        and h.work_item_id=i.id and h.grant_revision=e.grant_revision and h.policy_version=o.policy_version
      left join lateral (
        select max(m.recorded_at) as measured,max(m.facts->>'start') as last_week from weekly_review_work_events m
        where m.account_id=e.account_id and m.client_id=e.client_id and m.work_item_id=e.work_item_id
          and m.job_id=e.job_id and m.kind='measured'
      ) latest on true
      where e.account_id=o.account_id and e.client_id=o.id and e.kind='created' and e.grant_revision=o.revision
        and weekly_work_allowed(e.account_id,e.client_id,${actorId}::uuid,e.job_id,e.grant_revision,e.decision_version)
    ) w
    cross join lateral (
      select count(*)::int recent,count(*) filter(where r.state='draft' and r.disposition is null)::int as awaiting,
        count(*) filter(where r.state in ('reconcile','held','failed','budget')
          or (r.state in ('reading','submitting') and r.lease_until<=now())
          or (r.state in ('waiting','queued') and r.updated_at<now()-interval '2 minutes'))::int as exceptions
      from weekly_reviews r where r.account_id=o.account_id and r.client_id=o.id and r.grant_revision=o.revision
        and weekly_review_allowed(r.account_id,r.client_id,${actorId}::uuid,r.artifact_id,r.content_hash,r.grant_revision)
    ) j
    order by (o.state in ('expired','inactive') or w.escalations+w.overdue+j.exceptions+w.blocked>0) desc,
      w.escalations desc,j.exceptions desc,w.blocked desc,w.overdue desc,
      (o.state='expiring' or w.due_soon+w.unmeasured+j.awaiting>0) desc,j.awaiting desc,o.name,o.id
    limit 51 offset ${page * 50}`
  return {
    more: rows.length > 50,
    rows: rows.slice(0, 50).map((row): CustomerRow => ({
      health: row.health, unmeasured: row.unmeasured, dueSoon: row.due_soon, blocked: row.blocked,
      automation: !!row.automated && ['active','expiring'].includes(row.state),
      clientId: row.id, name: row.name, state: row.state, open: row.open_count, overdue: row.overdue,
      expiry: row.expires_at ? new Date(row.expires_at).toISOString() : null,
      escalations: row.escalations, awaiting: row.awaiting, exceptions: row.exceptions, measured: row.measured,
      lastMeasurement: row.last_measurement ? new Date(row.last_measurement).toISOString() : null,
    })),
  }
}
