-- A legacy Google SERP lookup has no run item. Claim the billable slot before sending it.
create table public.pulse_legacy_aio_dispatch (
  account_id uuid not null,
  client_id uuid not null,
  prompt_id uuid not null,
  scan_week date not null,
  token uuid not null,
  attempts smallint not null check (attempts between 1 and 3),
  state text not null check (state in ('started','retry_wait','blocked','observed')),
  next_attempt_at timestamptz,
  error_code text,
  updated_at timestamptz not null default now(),
  primary key (account_id,client_id,prompt_id,scan_week),
  foreign key (client_id,account_id) references public.clients(id,account_id) on delete cascade,
  check ((next_attempt_at is not null) = (state='retry_wait')),
  check ((error_code is not null) = (state in ('retry_wait','blocked')))
);
alter table public.pulse_legacy_aio_dispatch enable row level security;
revoke all on public.pulse_legacy_aio_dispatch from public, aeo_app;
grant select,insert,update(token,attempts,state,next_attempt_at,error_code,updated_at) on public.pulse_legacy_aio_dispatch to aeo_app;
