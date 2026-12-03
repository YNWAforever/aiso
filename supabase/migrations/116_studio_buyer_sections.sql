-- Existing single-finding approvals and their verification timestamps remain valid.
alter table public.studio_page_improvements
  add column draft_section jsonb,
  add column approved_section jsonb,
  add column section_check text,
  add column rewrite_id uuid,
  add column rewrite_state text,
  add constraint studio_section_draft_shape check (draft_section is null or (
    jsonb_typeof(draft_section) = 'object' and draft_section ?& array['answer', 'linkLabel'] and
    draft_section - 'answer' - 'linkLabel' = '{}'::jsonb and
    jsonb_typeof(draft_section->'answer') = 'string' and length(draft_section->>'answer') between 1 and 1200 and
    jsonb_typeof(draft_section->'linkLabel') = 'string' and length(draft_section->>'linkLabel') between 1 and 160
  )),
  add constraint studio_section_approval check (approved_section is null or (
    draft_section is not null and approved_section = draft_section and
    selection is not null and selection = 0 and approved_text is not distinct from (approved_section->>'answer')
  )),
  add constraint studio_section_verification check (
    (section_check is null and (approved_section is null or check_status is null)) or
    (approved_section is not null and section_check is not null and
     section_check in ('found','answerOnly','linkOnly','missing','placementMissing','unavailable') and
     check_status is not distinct from case section_check when 'found' then 'found' when 'unavailable' then 'unavailable' else 'missing' end)
  ),
  add constraint studio_section_rewrite_state check (
    (rewrite_id is null) = (rewrite_state is null) and rewrite_state in ('claimed','done','terms','failed','allowance')
  ),
  add constraint studio_page_improvement_scope unique (id, client_id, account_id);

-- An append-only receipt keeps every claimed request id, including attempts whose
-- provider outcome was lost. Moving to another revision never makes an id reusable.
create table public.studio_section_rewrite_requests (
  improvement_id uuid not null,
  client_id uuid not null,
  account_id uuid not null,
  request_id uuid not null,
  language text not null check (language in ('en','zh-HK')),
  primary key (improvement_id, request_id),
  foreign key (improvement_id, client_id, account_id)
    references public.studio_page_improvements(id, client_id, account_id) on delete cascade
);
alter table public.studio_section_rewrite_requests enable row level security;
revoke all on public.studio_section_rewrite_requests from public, aeo_app;
grant select, insert on public.studio_section_rewrite_requests to aeo_app;
grant update (inspection, draft_section, approved_section, section_check, rewrite_id, rewrite_state)
  on public.studio_page_improvements to aeo_app;
