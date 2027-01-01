-- Durable weekly web-search slots shared by Pulse and Conversation Studio.
-- Pulse releases a reservation when its web-grounded attempt is recorded;
-- Studio reservations remain for the week.
create table public.grounded_search_reservations (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  scan_week date not null,
  source text not null check (source in ('pulse', 'studio', 'legacy')),
  created_at timestamptz not null default clock_timestamp()
);

create index grounded_search_reservations_account_week_idx
  on public.grounded_search_reservations (account_id, scan_week);

alter table public.grounded_search_reservations enable row level security;
revoke all on public.grounded_search_reservations from public;
do $$
begin
  if to_regrole('anon') is not null then revoke all on public.grounded_search_reservations from anon; end if;
  if to_regrole('authenticated') is not null then revoke all on public.grounded_search_reservations from authenticated; end if;
  if to_regrole('service_role') is not null then revoke all on public.grounded_search_reservations from service_role; end if;
  if to_regrole('aeo_app') is not null then
    revoke all on public.grounded_search_reservations from aeo_app;
    grant select, insert, delete on public.grounded_search_reservations to aeo_app;
  end if;
end $$;
