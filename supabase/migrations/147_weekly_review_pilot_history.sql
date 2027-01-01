-- Pending follow-ups only. Never store a file, fingerprint, approval or connection setting.
create table public.weekly_review_pilot_history (
  account_id uuid not null,
  client_id uuid not null,
  grant_revision integer not null,
  diagnostic_id uuid not null,
  decision_version integer not null,
  validation_version integer not null,
  version integer not null check(version>0),
  actor_id uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  contract_revision bigint not null check(contract_revision between 1 and 9007199254740991),
  declared_source text not null check(declared_source in ('fixture','sanitised')),
  actions text[] not null check(array_ndims(actions)=1 and cardinality(actions)=6
    and array_position(actions,null) is null and actions <@ array['request','correct','escalate']::text[]),
  primary key(account_id,client_id,grant_revision,version),
  foreign key(account_id,client_id,grant_revision,diagnostic_id,decision_version,validation_version)
    references public.weekly_review_sandbox_validations(account_id,client_id,grant_revision,diagnostic_id,decision_version,version)
    on delete cascade,
  foreign key(actor_id,account_id) references public.profiles(id,account_id)
);
revoke all on public.weekly_review_pilot_history from public;
do $$ begin
  if to_regrole('aeo_app') is not null then
    revoke all on public.weekly_review_pilot_history from aeo_app;
    grant select,insert on public.weekly_review_pilot_history to aeo_app;
  end if;
end $$;
