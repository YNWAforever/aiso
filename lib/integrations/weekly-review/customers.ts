import 'server-only'
import { db } from '@/lib/db'
import { weeklyEnabled } from './policy'
import { healthDirection } from './effectiveness'
import { conflict, enterpriseWrite } from '@/lib/enterprise/store'
import type { Actor } from './store'
import type { CustomerRow, Customers, RecoveryGroup, RecoveryActionEvent } from './types'
import { recommendRecovery } from './recovery-advice'

/** One account-scoped query. Inactive grants disclose connection health only. */
export async function customerPage(accountId: string, actorId: string, page: number, group: RecoveryGroup = 'all',
  onlyClient:string|null=null): Promise<Customers> {
  const sql = db()
  const result = await sql`
    with portfolio as materialized (
    select o.*,history.points,actions.events,(date_trunc('week',now() at time zone 'UTC')::date-7)::text previous_week,
      recovery.record,case
        when recovery.record->>'state' in ('started','checked') then
          case when (recovery.record->>'due')::date <= (now() at time zone 'UTC')::date then 'due' else 'active' end
        when o.state in ('active','expiring') and o.health in ('watch','attention') then 'start'
        when recovery.record->>'state'='recovered' then 'recovered' else 'all' end as bucket
    from weekly_customer_health(${accountId}::uuid) o
    left join lateral (
      select jsonb_agg(x order by x.version desc) as events from (
        select a.version,a.start_version as "startVersion",a.kind,a.step,a.recorded_at as at,
          a.health,a.signal_count as count,b.signal_count as initial,
          coalesce(nullif(p.display_name,''),left(p.id::text,8)) as actor,
          (a.actor_id=${actorId}::uuid or enterprise_active_member_role(a.account_id,a.actor_id)
            is distinct from 'manager') as "canClose"
        from weekly_review_recovery_actions a join weekly_review_recovery_actions b
          on b.account_id=a.account_id and b.client_id=a.client_id and b.grant_revision=a.grant_revision
            and b.version=a.start_version and b.kind='begin'
        join profiles p on p.account_id=a.account_id and p.id=a.actor_id
        where a.account_id=${accountId}::uuid and a.client_id=o.id and a.grant_revision=o.grant_revision
          and o.state in ('active','expiring')
        order by a.version desc limit 10
      ) x
    ) actions on true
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
        'checks',r.version-r.episode,
        'elapsedMinutes',floor(extract(epoch from coalesce(case when r.kind='recovered' then r.recorded_at end,now())
          -first.recorded_at)/60)::int,
        'signals',jsonb_build_object('overdue',jsonb_build_array(first.overdue,r.overdue),
          'escalations',jsonb_build_array(first.escalations,r.escalations),'exceptions',jsonb_build_array(first.exceptions,r.exceptions),
          'blocked',jsonb_build_array(first.blocked,r.blocked),'unmeasured',jsonb_build_array(first.unmeasured,r.unmeasured),
          'awaiting',jsonb_build_array(first.awaiting,r.awaiting),'dueSoon',jsonb_build_array(first.due_soon,r.due_soon)),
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
      and (${onlyClient}::uuid is null or o.id=${onlyClient}::uuid)
    ), periods as (
      select e.client_id,e.grant_revision,e.episode,
        min(e.version) filter(where e.kind='recovered') as recovery_version,
        min(e.recorded_at) filter(where e.kind='started') as opened,
        min(e.recorded_at) filter(where e.kind='recovered') as verified,
        lead(min(e.recorded_at)) over(partition by e.client_id,e.grant_revision order by e.episode) as next_start
      from weekly_review_recovery_events e join portfolio p on p.id=e.client_id and p.grant_revision=e.grant_revision
      where e.account_id=${accountId}::uuid and p.state in ('active','expiring')
      group by e.client_id,e.grant_revision,e.episode
    ), cohorts as (
      -- Fix ownership before the first window or an earlier setback. A later claim cannot relabel a prior result.
      select p.*,assignment.lead_hours is not null as assigned
      from periods p left join lateral (
        select f.lead_hours from weekly_review_followup_events f
        where f.account_id=${accountId}::uuid and f.client_id=p.client_id and f.grant_revision=p.grant_revision
          and f.recovery_version=p.recovery_version and f.recorded_at>=p.verified
          and f.recorded_at<least(p.verified+interval '168 hours',p.next_start,(
            select min(h.captured_at) from weekly_review_health_history h
            where h.account_id=f.account_id and h.client_id=f.client_id and h.grant_revision=f.grant_revision
              and h.health in ('attention','watch') and h.captured_at>p.verified))
        order by f.version desc limit 1
      ) assignment on true
      where p.opened is not null and p.verified is not null
    ), windows as (
      select p.*,d.days,p.verified+d.days*interval '24 hours' as opens,
        p.verified+(d.days+7)*interval '24 hours' as closes
      from cohorts p cross join (values (7),(14),(21)) d(days)
    ), checkpoints as (
      select w.*,f.health,
        coalesce(w.next_start<=coalesce(f.captured_at,now()) and w.next_start<w.closes,false)
          or exists(select 1 from weekly_review_health_history h
            where h.account_id=${accountId}::uuid and h.client_id=w.client_id and h.grant_revision=w.grant_revision
              and h.captured_at>w.verified and h.captured_at<=coalesce(f.captured_at,now()) and h.captured_at<w.closes
              and h.health in ('attention','watch')) as setback
      from windows w left join lateral (
        select h.captured_at,h.health from weekly_review_health_history h
        where h.account_id=${accountId}::uuid and h.client_id=w.client_id and h.grant_revision=w.grant_revision
          and h.captured_at>=w.opens and h.captured_at<w.closes and h.captured_at<=now()
        order by h.captured_at,h.week_start limit 1
      ) f on true
    ), durability as (
      select c.*,case when setback then 'relapsed'
        when bool_or(health='quiet' or (health is null and closes<=now())) over chain then 'unknown'
        when health is null then 'pending' else 'sustained' end as state
      from checkpoints c window chain as (partition by client_id,grant_revision,episode order by days)
    ), reviewed as materialized (
      select p.*,case when p.record->>'state'='recovered' and (p.record->>'lastCheck')::timestamptz+interval '672 hours'>now()
        then
        jsonb_build_object('version',coalesce(owner.version,0),'owner',owner.name,
          'hours',owner.hours,'mine',coalesce(owner.member=${actorId}::uuid,false)) end as followup,
      case when p.record->>'state'='recovered' then case
        when p.health in ('watch','attention') then 'returned'
        when follow.setback then 'setback'
        when follow.gap then 'gap'
        when p.health='quiet' then 'quiet'
        when follow.opens>=p.expires_at then 'expiry'
        when follow.opens<=now() and exists(
          select 1 from weekly_review_health_history h where h.account_id=${accountId}::uuid and h.client_id=p.id
            and h.grant_revision=p.grant_revision and h.week_start=date_trunc('week',now() at time zone 'UTC')::date)
          then case when p.expires_at<=((date_trunc('week',now() at time zone 'UTC')+interval '7 days') at time zone 'UTC')
            then 'expiry' else 'nextWeek' end
        when follow.opens<=now() then 'due'
        when follow.opens<=now()+coalesce(owner.hours,48)*interval '1 hour' then 'soon'
      end end as watch
      from portfolio p left join lateral (
        select min(d.opens) filter(where d.state='pending') as opens,
          bool_or(d.state='unknown') as gap,bool_or(d.state='relapsed') as setback
        from durability d where d.client_id=p.id and d.grant_revision=p.grant_revision
          and d.episode=(p.record->>'episode')::int
      ) follow on true
      left join lateral (
        select last_event.version,m.id as member,coalesce(nullif(m.display_name,''),left(m.id::text,8)) as name,
          case when m.id is not null then last_event.lead_hours end as hours
        from (select version,actor_id,lead_hours from weekly_review_followup_events
          where account_id=${accountId}::uuid and client_id=p.id and grant_revision=p.grant_revision
            and recovery_version=(p.record->>'version')::int order by version desc limit 1) last_event
        left join profiles m on m.account_id=${accountId}::uuid and m.id=last_event.actor_id
          and last_event.lead_hours is not null and enterprise_active_member_role(m.account_id,m.id)='manager'
      ) owner on true
    ), milestones as (
      select days,count(*) filter(where state='sustained') as sustained,
        count(*) filter(where state='relapsed') as relapsed,count(*) filter(where state='unknown') as unknown,
        count(*) filter(where state='pending') as pending
      from durability group by days
    ), effectiveness as (
      select days,assigned,count(*)::int as total,count(*) filter(where state='sustained')::int as sustained,
        count(*) filter(where state='relapsed')::int as relapsed,count(*) filter(where state='unknown')::int as unknown
      from durability where closes<=now() group by days,assigned
    ), signals as (
      -- Each episode can start with multiple signals. Missing or quiet observations provide no repeat evidence.
      select p.opened,p.verified,x.signal,d.state,history.repeated
      from periods p join weekly_review_recovery_events e
        on e.account_id=${accountId}::uuid and e.client_id=p.client_id and e.grant_revision=p.grant_revision
          and e.version=p.episode and e.kind='started'
      cross join lateral (values ('overdue',e.overdue),('escalations',e.escalations),('exceptions',e.exceptions),
        ('blocked',e.blocked),('unmeasured',e.unmeasured),('awaiting',e.awaiting),('dueSoon',e.due_soon),
        ('other',case when e.overdue+e.escalations+e.exceptions+e.blocked+e.unmeasured+e.awaiting+e.due_soon=0
          then 1 else 0 end)) x(signal,n)
      left join durability d on d.client_id=p.client_id and d.grant_revision=p.grant_revision and d.episode=p.episode
        and d.days=7 and d.closes<=now()
      left join lateral (
        select bool_or((case x.signal when 'overdue' then h.overdue when 'escalations' then h.escalations
          when 'exceptions' then h.exceptions when 'blocked' then h.blocked when 'unmeasured' then h.unmeasured end)>0) as repeated
        from weekly_review_health_history h where h.account_id=${accountId}::uuid and h.client_id=p.client_id
          and h.grant_revision=p.grant_revision and h.captured_at>p.verified and h.captured_at<d.closes
          and h.health<>'quiet'
      ) history on true
      where x.n>0
    ), causes as (
      select s.signal,count(*) as started,count(s.verified) as verified,
        round(avg(extract(epoch from s.verified-s.opened)/60))::int as minutes,
        count(s.state) as elapsed,count(*) filter(where s.state='sustained') as sustained,
        count(*) filter(where s.state='relapsed') as relapsed,count(*) filter(where s.state='unknown') as unknown,
        count(s.repeated) as observed,case when count(s.repeated)>0 then count(*) filter(where s.repeated) end as repeated
      from signals s group by s.signal
    ), steps as materialized (
      select a.client_id,a.grant_revision,a.version,a.step,a.signal_count as initial,z.kind,z.recorded_at as closed,
        extract(epoch from z.recorded_at-a.recorded_at)/60 as minutes,
        case when a.health<>'quiet' and z.health<>'quiet' then z.signal_count end as final_count,
        lead(a.recorded_at) over(partition by a.client_id,a.grant_revision,a.step order by a.version) as repeated
      from weekly_review_recovery_actions a
      join portfolio p on p.id=a.client_id and p.grant_revision=a.grant_revision
      left join weekly_review_recovery_actions z on z.account_id=a.account_id and z.client_id=a.client_id
        and z.grant_revision=a.grant_revision and z.start_version=a.version and z.version=a.version+1 and z.kind<>'begin'
      where a.account_id=${accountId}::uuid and a.kind='begin' and p.state in ('active','expiring')
    ), step_windows as (
      select a.client_id,a.grant_revision,a.version,a.step,d.days,case
        when a.step in ('dueSoon','awaiting') then 'unknown'
        when a.closed+d.days*interval '24 hours'>now() then 'pending'
        when a.repeated<=coalesce(h.captured_at,a.closed+d.days*interval '24 hours') then 'interrupted'
        when h.health is null or h.health='quiet' then 'unknown'
        when h.signal<a.initial then 'held' else 'returned' end as observation
      from steps a cross join (values (14),(21),(28)) d(days)
      left join lateral (
        select f.captured_at,f.health,case a.step
          when 'blocked' then f.blocked when 'exceptions' then f.exceptions when 'escalations' then f.escalations
          when 'overdue' then f.overdue when 'unmeasured' then f.unmeasured end as signal
        from weekly_review_health_history f where f.account_id=${accountId}::uuid and f.client_id=a.client_id
          and f.grant_revision=a.grant_revision and f.captured_at>=a.closed+(d.days-7)*interval '24 hours'
          and f.captured_at<a.closed+d.days*interval '24 hours' and f.captured_at<=now()
        order by f.captured_at,f.week_start limit 1
      ) h on true
      where a.kind='complete' and a.final_count<a.initial
    ), step_progress as materialized (
      -- A later good reading cannot erase a missing week, another intervention or a return.
      select *,coalesce((array_agg(observation) filter(where observation<>'held')
        over(partition by client_id,grant_revision,version order by days rows unbounded preceding))[1],'held') as state
      from step_windows
    ), action_checkpoints as (
      -- Only the latest intervention on each signal is actionable. Keep historical totals separate.
      select a.client_id,a.grant_revision,a.step,a.initial,a.final_count,a.closed,
        coalesce(max(w.days) filter(where w.state='held'),0) as held_days,
        min(w.days) filter(where w.state='pending') as next_day,
        max(w.state) filter(where w.days=28) as state
      from steps a join step_progress w using(client_id,grant_revision,version,step)
      where a.repeated is null and a.step not in ('dueSoon','awaiting')
      group by a.client_id,a.grant_revision,a.step,a.initial,a.final_count,a.closed
    ), signals_now as (
      select c.*,case when r.health<>'quiet' then case c.step
        when 'overdue' then r.overdue when 'escalations' then r.escalations when 'blocked' then r.blocked
        when 'exceptions' then r.exceptions when 'unmeasured' then r.unmeasured end end as current_count
      from action_checkpoints c join reviewed r on r.id=c.client_id and r.grant_revision=c.grant_revision
    ), followups as (
      select client_id,grant_revision,bool_or(status='held') as lasting,bool_or(status='returned') as setbacks,
        jsonb_agg(jsonb_build_object('step',step,'initial',initial,'final',final_count,'current',current_count,
          'heldDays',held_days,'state',status,'nextCheck',case when status='pending'
            then closed+next_day*interval '24 hours' end) order by (status='returned') desc,step) as improvements
      from (select *,case when current_count>=initial then 'returned' else state end as status from signals_now) x
      group by client_id,grant_revision
    ), current_portfolio as materialized (
      select r.*,f.lasting,f.setbacks,f.improvements from reviewed r left join followups f
        on f.client_id=r.id and f.grant_revision=r.grant_revision
    ), selected as (
      select * from current_portfolio o where ${group}::text='all' or o.bucket=${group}
        or (${group}::text='watch' and o.watch is not null)
        or (${group}::text='mine' and o.followup->>'mine'='true')
        or (${group}::text='actions' and o.events->0->>'kind'='begin')
        or (${group}::text='lasting' and o.lasting) or (${group}::text='setbacks' and o.setbacks)
      order by (o.bucket='due') desc,coalesce(o.record->>'overdue'='true',false) desc,
        case o.watch when 'returned' then 0 when 'due' then 1 else 2 end,
        (o.health='attention') desc,o.escalations desc,o.exceptions desc,o.blocked desc,o.overdue desc,
        (o.health='watch') desc,o.awaiting desc,o.name,o.id
      limit 51 offset ${page * 50}
    ), step_durability as (
      select step,days,count(*) as total,count(*) filter(where state='held') as held,
        count(*) filter(where state='returned') as returned,count(*) filter(where state='interrupted') as interrupted,
        count(*) filter(where state='unknown') as unknown,count(*) filter(where state='pending') as pending
      from step_progress where step not in ('dueSoon','awaiting') group by step,days
    ), action_results as (
      select step,count(*) as started,count(*) filter(where kind is null) as open,
        count(*) filter(where kind='cancel') as cancelled,count(*) filter(where kind='complete') as completed,
        round(percentile_cont(0.5) within group(order by minutes) filter(where kind='complete'))::int as median,
        count(*) filter(where kind='complete' and final_count=0 and initial>0) as cleared,
        count(*) filter(where kind='complete' and final_count>0 and final_count<initial) as reduced,
        count(*) filter(where kind='complete' and final_count=initial) as unchanged,
        count(*) filter(where kind='complete' and final_count>initial) as worse,
        count(*) filter(where kind='complete' and (initial is null or final_count is null)) as unscored,
        count(*) filter(where follow='held') as held,count(*) filter(where follow='returned') as returned,
        count(*) filter(where follow='pending') as pending,count(*) filter(where follow in ('unknown','interrupted')) as unknown
      from (select a.*,p.state as follow from steps a left join step_progress p on p.client_id=a.client_id
        and p.grant_revision=a.grant_revision and p.version=a.version and p.days=14) x group by step
    ), episodes as (
      select jsonb_build_object('episodes',count(*),'resolved',count(verified),
        'repeats',count(*) filter(where episode>1),
        'withinWeek',count(*) filter(where verified-opened<=interval '168 hours'),
        'meanMinutes',round(avg(extract(epoch from verified-opened)/60))::int,
        'sustained',coalesce((select sustained from milestones where days=7),0),
        'relapsed',coalesce((select relapsed from milestones where days=7),0),
        'unobserved',coalesce((select pending+unknown from milestones where days=7),0),
        'durability',coalesce((select jsonb_agg(m order by days) from milestones m),'[]'::jsonb),
        'actionOutcomes',coalesce((select jsonb_agg(r order by started desc,step) from action_results r),'[]'::jsonb),
        'actionDurability',coalesce((select jsonb_agg(r order by step,days) from step_durability r),'[]'::jsonb),
        'causes',coalesce((select jsonb_agg(x order by started desc,signal) from causes x),'[]'::jsonb),
        'effectiveness',coalesce((select jsonb_agg(e order by days,assigned desc) from effectiveness e),'[]'::jsonb))
        as totals from periods where opened is not null
    )
    select (select coalesce(jsonb_agg(to_jsonb(s) || jsonb_build_object('durability',coalesce((
      select jsonb_agg(jsonb_build_object('days',d.days,'state',d.state,'opens',d.opens,'closes',d.closes) order by d.days)
      from durability d where d.client_id=s.id and d.grant_revision=s.grant_revision
        and d.episode=(s.record->>'episode')::int and s.record->>'state'='recovered'
    ),'[]'::jsonb))),'[]'::jsonb) from selected s) as items,
      jsonb_build_object('all',count(*),'start',count(*) filter(where bucket='start'),
        'active',count(*) filter(where bucket='active'),'due',count(*) filter(where bucket='due'),
        'watch',count(*) filter(where watch is not null),'mine',count(*) filter(where followup->>'mine'='true'),
        'actions',count(*) filter(where events->0->>'kind'='begin'),
        'lasting',count(*) filter(where lasting),'setbacks',count(*) filter(where setbacks),
        'recovered',count(*) filter(where bucket='recovered')) || (select totals from episodes) as summary
    from current_portfolio`
  const rows = result[0].items as typeof result
  return {
    more: rows.length > 50, summary: result[0].summary,
    rows: rows.slice(0, 50).map((row): CustomerRow => ({
      group: row.bucket, watch: row.watch, followup:row.followup,actions:row.events ?? [],
      improvements:row.improvements ?? [],
      durability: row.durability, history: row.points ?? [], recovery: row.record ?? null, revision: row.grant_revision,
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

/** Track the recommended step independently of any recovery plan. Never credit an action as a recovery. */
export async function trackRecovery(scope:Actor,revision:number,version:number,recoveryVersion:number,
  kind:RecoveryActionEvent['kind'],step:string) {
  const {accountId,clientId,actor}=scope
  const [row]=(await customerPage(accountId,actor,0,'all',clientId)).rows
  if (!row || row.revision!==revision || (row.recovery?.version ?? 0)!==recoveryVersion) return conflict()
  const last=row.actions[0]
  const expected=kind==='begin' ? recommendRecovery(row)?.step : last?.step
  if (!expected || expected!==step || (last?.version ?? 0)!==version) return conflict()
  const sql=db()
  const rows=await enterpriseWrite(scope,sql`
    insert into weekly_review_recovery_actions(account_id,client_id,grant_revision,version,start_version,
      actor_id,kind,step,health,signal_count,recovery_version)
    select ${accountId}::uuid,o.id,o.grant_revision,${version+1},${kind==='begin'?version+1:version},
      ${actor}::uuid,${kind},${expected},o.health,
      case ${expected}::text when 'blocked' then o.blocked when 'exceptions' then o.exceptions
        when 'escalations' then o.escalations when 'overdue' then o.overdue when 'unmeasured' then o.unmeasured
        when 'awaiting' then o.awaiting when 'dueSoon' then o.due_soon end,${recoveryVersion}
    from weekly_customer_health(${accountId}::uuid) o left join lateral (
      select a.version,a.actor_id,a.step,a.kind from weekly_review_recovery_actions a
      where a.account_id=${accountId}::uuid and a.client_id=o.id and a.grant_revision=o.grant_revision
      order by a.version desc limit 1
    ) prior on true
    where o.id=${clientId}::uuid and o.grant_revision=${revision} and o.state in ('active','expiring')
      and weekly_manager_allowed(${accountId}::uuid,o.id,${actor}::uuid,o.grant_revision)
      and coalesce(prior.version,0)=${version}
      and coalesce((select max(r.version) from weekly_review_recovery_events r where r.account_id=${accountId}::uuid
        and r.client_id=o.id and r.grant_revision=o.grant_revision),0)=${recoveryVersion}
      and case when ${kind==='begin'} then prior.kind is distinct from 'begin'
        and (o.health,o.state,o.overdue,o.escalations,o.exceptions,o.blocked,o.unmeasured,o.awaiting,o.due_soon)
          is not distinct from (${row.health}::text,${row.state}::text,${row.overdue}::int,${row.escalations}::int,
            ${row.exceptions}::int,${row.blocked}::int,${row.unmeasured}::int,${row.awaiting}::int,${row.dueSoon}::int)
        else prior.kind='begin' and prior.step=${expected} and (prior.actor_id=${actor}::uuid
          or enterprise_active_member_role(${accountId}::uuid,prior.actor_id) is distinct from 'manager') end
    on conflict do nothing returning version`)
  if (!rows.length) conflict()
  return {version:rows[0].version}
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

/** A null lead releases ownership. Losing manager access also frees the next claim. */
export async function manageFollowup(scope: Actor, revision:number, recovery:number, expected:number, hours:number|null) {
  const {accountId,clientId,actor}=scope
  const sql=db()
  const rows=await enterpriseWrite(scope,sql`
    insert into weekly_review_followup_events(account_id,client_id,grant_revision,recovery_version,version,actor_id,lead_hours)
    select r.account_id,r.client_id,r.grant_revision,r.version,${expected+1},${actor}::uuid,${hours}::int
    from weekly_customer_health(${accountId}::uuid) o
    cross join lateral (
      select * from weekly_review_recovery_events where account_id=${accountId}::uuid and client_id=o.id
        and grant_revision=o.grant_revision order by version desc limit 1
    ) r left join lateral (
      select f.version,f.lead_hours,case when f.lead_hours is not null
        and enterprise_active_member_role(f.account_id,f.actor_id)='manager' then f.actor_id end as member
      from weekly_review_followup_events f where f.account_id=r.account_id and f.client_id=r.client_id
        and f.grant_revision=r.grant_revision and f.recovery_version=r.version order by version desc limit 1
    ) prior on true
    where o.id=${clientId}::uuid and o.grant_revision=${revision} and o.state in ('active','expiring')
      and enterprise_active_member_role(r.account_id,${actor}::uuid)='manager'
      and r.kind='recovered' and r.version=${recovery} and r.recorded_at+interval '672 hours'>statement_timestamp()
      and coalesce(prior.version,0)=${expected}
      and case when ${hours}::int is null then prior.member=${actor}::uuid
        else prior.member is null or (prior.member=${actor}::uuid and prior.lead_hours<>${hours}::int) end
    on conflict do nothing returning version`)
  if (!rows.length) conflict()
  return {version:rows[0].version}
}

/** Record one due follow-up for the exact recovered episode. Never change the recovery decision. */
export async function captureCheckpoint(scope: Actor, revision: number, version: number, days: number) {
  const { accountId, clientId, actor } = scope
  const sql = db()
  const rows = await enterpriseWrite(scope, sql`
    with current_plan as (
      select r.*,r.recorded_at+${days}*interval '24 hours' as opens
      from weekly_review_recovery_events r
      where r.account_id=${accountId}::uuid and r.client_id=${clientId}::uuid and r.grant_revision=${revision}
      order by r.version desc limit 1
    )
    insert into weekly_review_health_history(account_id,client_id,grant_revision,week_start,captured_at,
      health,open_count,overdue,escalations,exceptions,unmeasured,blocked,actor_id,automatic)
    select p.account_id,p.client_id,p.grant_revision,date_trunc('week',statement_timestamp() at time zone 'UTC')::date,
      statement_timestamp(),
      o.health,o.open_count,o.overdue,o.escalations,o.exceptions,o.unmeasured,o.blocked,${actor}::uuid,false
    from current_plan p join weekly_customer_health(${accountId}::uuid) o
      on o.id=p.client_id and o.grant_revision=p.grant_revision
    where p.version=${version} and p.kind='recovered' and o.state in ('active','expiring') and o.health='clear'
      and enterprise_active_member_role(p.account_id,${actor}::uuid)='manager'
      and statement_timestamp()>=p.opens and statement_timestamp()<p.opens+interval '168 hours'
      and not exists(select 1 from weekly_review_health_history h where h.account_id=p.account_id
        and h.client_id=p.client_id and h.grant_revision=p.grant_revision and h.captured_at>p.recorded_at
        and (h.captured_at>=p.opens or h.health in ('watch','attention')))
      and not exists(select 1 from generate_series(1,${days/7-1}::int) i where (
        select h.health from weekly_review_health_history h where h.account_id=p.account_id
          and h.client_id=p.client_id and h.grant_revision=p.grant_revision
          and h.captured_at>=p.recorded_at+i*interval '168 hours'
          and h.captured_at<p.recorded_at+(i+1)*interval '168 hours'
        order by h.captured_at,h.week_start limit 1) is distinct from 'clear')
    on conflict do nothing returning client_id`)
  if (!rows.length) conflict()
  return { captured:1 }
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
