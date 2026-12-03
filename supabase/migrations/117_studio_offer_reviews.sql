-- Review the offer and landing page independently. Existing verifications retain their timestamp.
alter table public.studio_page_improvements
  add column offer_review jsonb,
  add column replaces_id uuid,
  drop constraint studio_section_verification,
  add constraint studio_section_verification check (
    (section_check is null and (approved_section is null or check_status is null)) or
    (approved_section is not null and section_check is not null and
     section_check in ('found','answerOnly','linkOnly','missing','placementMissing','oldAnswerPresent','unavailable') and
     check_status is not distinct from case section_check when 'found' then 'found' when 'unavailable' then 'unavailable' else 'missing' end)
  ),
  add constraint studio_offer_review_shape check (offer_review is null or (
    section_check is not null and jsonb_typeof(offer_review) = 'object' and octet_length(offer_review::text) <= 131072 and
    case offer_review->>'state'
      when 'changed' then
        jsonb_typeof(offer_review->'passages') is not distinct from 'array' and
        (offer_review->'passages') <> '[]'::jsonb and
        not jsonb_path_exists(offer_review, 'strict $.passages[*] ? (@.type() != "string" || @ == "")') and
        offer_review - 'state' - 'passages' = '{}'::jsonb
      else (offer_review->>'state' in ('current','unavailable','unresolved') and offer_review - 'state' = '{}'::jsonb) is true
    end
  )),
  add constraint studio_replacement_scope foreign key (replaces_id, client_id, account_id)
    references public.studio_page_improvements (id, client_id, account_id) on delete cascade,
  add constraint studio_replacement_origin check (
    (replaces_id is null and not inspection ? 'replaces') or
    (replaces_id is not null and replaces_id <> id and inspection#>>'{replaces,id}' is not distinct from replaces_id::text and
     jsonb_typeof(inspection#>'{replaces,answer}') is not distinct from 'string' and length(inspection#>>'{replaces,answer}') between 1 and 1200)
  );

-- Each approval can have one successor. A successor may itself later be replaced.
create unique index studio_one_replacement_per_approval on public.studio_page_improvements (replaces_id)
  where replaces_id is not null;
grant update (offer_review) on public.studio_page_improvements to aeo_app;
