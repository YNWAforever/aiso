create table public.studio_page_improvements (
  id uuid primary key,
  account_id uuid not null,
  client_id uuid not null,
  created_at timestamptz not null default now(),
  goal text not null check (goal in ('trials','orders','enquiries')),
  question text not null check (length(question) between 1 and 500),
  inspection jsonb not null check (jsonb_typeof(inspection) = 'object' and octet_length(inspection::text) <= 131072),
  selection integer,
  approved_text text check (length(approved_text) between 1 and 1200),
  approved_at timestamptz,
  approved_by uuid,
  first_verified_at timestamptz,
  check_status text check (check_status in ('found','missing','unavailable')),
  checked_at timestamptz,
  revision integer not null default 1 check (revision >= 1),
  foreign key (client_id, account_id) references public.clients(id, account_id) on delete cascade,
  check ((selection is null and approved_text is null and approved_at is null and approved_by is null) or
         (selection >= 0 and selection is not null and approved_text is not null and approved_at is not null and approved_by is not null)),
  check ((checked_at is null) = (check_status is null)),
  check (checked_at is null or approved_at is not null),
  check (first_verified_at is null or first_verified_at >= approved_at)
);
create index studio_page_improvements_brand_date on public.studio_page_improvements(account_id, client_id, created_at desc, id desc);
alter table public.studio_page_improvements enable row level security;
revoke all on public.studio_page_improvements from public, aeo_app;
grant select, insert on public.studio_page_improvements to aeo_app;
grant update (selection, approved_text, approved_at, approved_by, revision, first_verified_at, checked_at, check_status) on public.studio_page_improvements to aeo_app;
