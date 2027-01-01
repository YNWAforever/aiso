-- One recoverable opening for each account and its previous (possibly absent) subscription.
create table public.billing_subscription_requests (
  request_id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id),
  previous_subscription_id text not null,
  customer_id text not null,
  plan text not null check (plan in ('basic','pro','enterprise')),
  plan_price text not null,
  meter_price text not null,
  days_until_due integer not null check (days_until_due between 1 and 90),
  created_at timestamptz not null default now(),
  subscription_id text unique,
  cancelled_at timestamptz
);
create unique index billing_subscription_requests_open_idx
  on public.billing_subscription_requests (account_id, previous_subscription_id) where cancelled_at is null;

alter table public.billing_subscription_requests enable row level security;
revoke all on public.billing_subscription_requests from public;
do $$
begin
  if to_regrole('anon') is not null then revoke all on public.billing_subscription_requests from anon; end if;
  if to_regrole('authenticated') is not null then revoke all on public.billing_subscription_requests from authenticated; end if;
  if to_regrole('service_role') is not null then revoke all on public.billing_subscription_requests from service_role; end if;
  if to_regrole('aeo_app') is not null then
    revoke all on public.billing_subscription_requests from aeo_app;
    grant select, insert, update (subscription_id, cancelled_at) on public.billing_subscription_requests to aeo_app;
  end if;
end $$;
