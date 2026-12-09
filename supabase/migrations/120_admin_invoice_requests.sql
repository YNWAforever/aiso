-- Keep a durable receipt beyond the lifetime of Stripe's idempotency keys.
create table public.billing_invoice_requests (
  request_id uuid primary key,
  account_id uuid not null references public.accounts(id),
  created_by uuid not null,
  payload jsonb not null,
  days_until_due integer not null,
  created_at timestamptz not null default now(),
  sent_invoice_id text unique
);

alter table public.billing_invoice_requests enable row level security;
revoke all on public.billing_invoice_requests from public;
do $$
begin
  if to_regrole('anon') is not null then
    execute 'revoke all on public.billing_invoice_requests from anon';
  end if;
  if to_regrole('authenticated') is not null then
    execute 'revoke all on public.billing_invoice_requests from authenticated';
  end if;
  if to_regrole('service_role') is not null then
    execute 'revoke all on public.billing_invoice_requests from service_role';
  end if;
  if to_regrole('aeo_app') is not null then
    revoke all on public.billing_invoice_requests from aeo_app;
    grant select, insert, update (sent_invoice_id) on public.billing_invoice_requests to aeo_app;
  end if;
end $$;
