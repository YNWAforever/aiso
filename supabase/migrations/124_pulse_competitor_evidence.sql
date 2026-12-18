-- Resolve current configuration per owned brand. Keep the priority steps
-- inside the lateral query so a scoped read only builds that brand's forms.
create view public.pulse_competitor_forms with (security_invoker = true) as
select c.account_id, c.id as client_id, f.form_key, f.subject_key, f.label, f.kind, f.subject_order
from public.clients c
left join public.client_entities e on e.client_id = c.id and e.account_id = c.account_id
cross join lateral (
  with self_keys as (
    select distinct lower(btrim(normalize(value, NFKC))) as form_key
    from (
      select c.brand_name as value
      union all select e.display_name
      union all select jsonb_array_elements_text(e.aliases)
    ) owned
  ),
  -- Discard duplicate primaries with their aliases before allocating slots.
  first_names as (
    select distinct on (form_key) form_key, name, aliases, created_at, id
    from public.competitors p
    cross join lateral (select lower(btrim(normalize(p.name, NFKC))) as form_key) k
    where p.account_id = c.account_id and p.client_id = c.id and p.archived_at is null
      and form_key <> '' and not exists (select from self_keys s where s.form_key = k.form_key)
    order by form_key, created_at, id
  ),
  active as (
    select form_key, name, aliases, row_number() over (order by created_at, id)::integer as subject_order
    from first_names
    order by created_at, id
    limit 10
  ),
  -- One claim per owner, even if several aliases normalize to the same key.
  claims as (
    select distinct k.form_key, a.subject_order
    from active a
    cross join lateral unnest(a.aliases) as alias(value)
    cross join lateral (select lower(btrim(normalize(value, NFKC))) as form_key) k
    where k.form_key <> ''
      and not exists (select from self_keys s where s.form_key = k.form_key)
      and not exists (select from active n where n.form_key = k.form_key)
  ),
  alias_keys as (
    select form_key, case when count(*) = 1 then min(subject_order) end as subject_order
    from claims group by form_key
  ),
  legacy as (
    select distinct on (form_key) form_key, btrim(value) as name, ordinality
    from unnest(c.competitors) with ordinality as old(value, ordinality)
    cross join lateral (select lower(btrim(normalize(value, NFKC))) as form_key) k
    where form_key <> ''
      and not exists (select from self_keys s where s.form_key = k.form_key)
      and not exists (select from active n where n.form_key = k.form_key)
      and not exists (select from alias_keys a where a.form_key = k.form_key)
    order by form_key, ordinality
  ),
  names as (
    select form_key, name, subject_order from active
    union all
    select form_key, name, (row_number() over (order by ordinality) + (select count(*) from active))::integer
    from legacy
  )
  select form_key, null::text as subject_key, c.brand_name as label, 'self' as kind, null::integer as subject_order
  from self_keys where form_key <> ''
  union all
  select form_key, 'competitor:' || form_key, name, 'name', subject_order
  from names where subject_order <= 10
  union all
  select a.form_key, 'competitor:' || n.form_key, n.name,
         case when a.subject_order is null then 'ambiguous' else 'alias' end, a.subject_order
  from alias_keys a left join active n using (subject_order)
) f
where c.account_id is not null;

create view public.pulse_answer_competitors with (security_invoker = true) as
with observed as (
  select a.account_id, a.client_id, a.observation_id, a.scan_week, a.platform, a.recorded_at,
         spelling.form_key, spelling.label
  from public.pulse_usable_answers a
  join public.pulse_metrics m on m.id = a.observation_id and m.client_id = a.client_id
  cross join lateral (
    select lower(btrim(normalize(value, NFKC))) as form_key, min(btrim(value) collate "C") as label
    from unnest(m.competitors_mentioned) as raw(value)
    group by 1
  ) spelling
  where spelling.form_key <> ''
),
resolved as (
  select o.account_id, o.client_id, o.observation_id, o.scan_week, o.platform,
         case when f.kind is null then 'other:' || o.form_key else f.subject_key end as subject_key,
         -- Choose the first eligible spelling across all weeks, before any
         -- caller filters by week or platform. Tied timestamps use the ID.
         case when f.kind is null then first_value(o.label) over (
           partition by o.account_id, o.client_id, o.form_key order by o.recorded_at, o.observation_id
         ) else f.label end as label,
         case when f.kind is null then 'other' when f.kind = 'ambiguous' then 'ambiguous'
              else 'competitor' end as kind
  from observed o
  left join public.pulse_competitor_forms f
    on f.account_id = o.account_id and f.client_id = o.client_id and f.form_key = o.form_key
  where f.kind is distinct from 'self'
)
-- Collapse multiple aliases of one subject and all ambiguity markers per answer.
select distinct account_id, client_id, observation_id, scan_week, platform, subject_key, label, kind
from resolved;

revoke all on public.pulse_competitor_forms, public.pulse_answer_competitors from public;
do $$
begin
  if to_regrole('aeo_app') is not null then
    revoke all on public.pulse_competitor_forms, public.pulse_answer_competitors from aeo_app;
    grant select on public.pulse_competitor_forms, public.pulse_answer_competitors to aeo_app;
  end if;
end $$;
