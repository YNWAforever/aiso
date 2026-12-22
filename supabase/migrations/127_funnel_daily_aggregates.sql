-- 127: Durable, sealed daily aggregates for the anonymous funnel / guided
-- telemetry. Phase 6.1 — makes step friction readable without depending on
-- runtime logs that the approved read path cannot query.
--
-- Deliberately tenant-less: the rows count anonymous beacons only, by UTC day,
-- closed event name, locale and a closed-variant summary. No attempt id, scan
-- hash, URL, email, prompt, answer, report content, IP, cookie or raw
-- identifier is stored. The write path projects only closed enum fields
-- (`lib/observability/funnel-aggregate.ts`); `attemptId` and `scanHash` are
-- excluded by construction.
--
-- One row = one (day, name, locale, variant) bucket with a positive hit count.
-- The API upserts (`hits = hits + 1`) after validation and rate limiting; a
-- database failure never changes the beacon response.

create table if not exists public.funnel_daily_aggregates (
  day date not null,
  name text not null,
  locale text not null,
  variant text not null default '',
  hits integer not null default 1,
  constraint funnel_daily_aggregates_pkey primary key (day, name, locale, variant),
  constraint funnel_daily_aggregates_name_check check (name ~ '^[a-z][a-z0-9_]{0,63}$'),
  constraint funnel_daily_aggregates_locale_check check (locale in ('en', 'zh-HK')),
  constraint funnel_daily_aggregates_variant_check check (
    char_length(variant) <= 240
    and (
      variant = ''
      or variant ~ '^[a-z][[:alpha:]]*=[a-z0-9_-]+(&[a-z][[:alpha:]]*=[a-z0-9_-]+)*$'
    )
  ),
  constraint funnel_daily_aggregates_hits_check check (hits > 0)
);

comment on table public.funnel_daily_aggregates is
  'Closed-enum daily aggregate of anonymous [funnel] beacons (Phase 6.1). No identifiers, URLs, emails or free text.';

alter table public.funnel_daily_aggregates enable row level security;
revoke all on public.funnel_daily_aggregates from public;

do $acl$
begin
  if to_regrole('anon') is not null then
    execute 'revoke all on public.funnel_daily_aggregates from anon';
  end if;
  if to_regrole('authenticated') is not null then
    execute 'revoke all on public.funnel_daily_aggregates from authenticated';
  end if;
  if to_regrole('service_role') is not null then
    execute 'revoke all on public.funnel_daily_aggregates from service_role';
  end if;
  if to_regrole('aeo_app') is not null then
    execute 'revoke all on public.funnel_daily_aggregates from aeo_app';
    execute 'grant select, insert, update on public.funnel_daily_aggregates to aeo_app';
  end if;
end
$acl$;
