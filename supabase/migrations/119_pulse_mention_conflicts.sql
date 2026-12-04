-- Read-time evidence for old literal negatives. A visible name warrants review;
-- a lexical match alone cannot settle identity, sentiment, or recommendation.
create function public.pulse_visible_name(answer text, display_name text, aliases jsonb)
returns text language plpgsql immutable parallel safe as $$
declare
  visible text;
  name text := btrim(normalize(coalesce(display_name, ''), NFKC));
  forms text[] := array[name];
  pair text[];
  form text;
  word_pattern text;
  hit text[];
  han constant text := '[㐀-䶿一-鿿豈-﫿]';
  latin constant text := '[A-Za-zÀ-ÖØ-öø-ɏ]';
  word constant text := '[A-Za-zÀ-ÖØ-öø-ɏ0-9_]';
begin
  if answer is null or btrim(answer) = '' then return null; end if;
  visible := regexp_replace(normalize(answer, NFKC),
    $re$(^|\n) {0,3}\[[^]\n]+\]:[^\n]*|\]\(([^()\n]|\([^()\n]*\))*\)|<[^<>\n]+>|(https?://|www\.)[^[:space:]<>）)\]]+$re$, ' ', 'gi');
  pair := regexp_match(name, '^([^()]+?)\s*\(([^()]+)\)$');
  if pair is not null and
     ((pair[1] ~ han and pair[1] !~ latin and pair[2] ~ latin and pair[2] !~ han)
       or (pair[2] ~ han and pair[2] !~ latin and pair[1] ~ latin and pair[1] !~ han)) then
    forms := forms || pair;
  end if;
  if jsonb_typeof(aliases) = 'array' then
    forms := forms || array(select jsonb_array_elements_text(aliases));
  end if;
  foreach form in array forms loop
    form := regexp_replace(normalize(form, NFKC), '^[[:space:]_‐-―-]+|[[:space:]_‐-―-]+$', '', 'g');
    if coalesce(form, '') = '' then continue; end if;
    -- Escape every regexp metacharacter before allowing ordinary name separators.
    word_pattern := regexp_replace(form, $re$([\\.\^\$\|\?\*\+\(\)\[\]\{\}])$re$, $sub$\\\1$sub$, 'g');
    word_pattern := regexp_replace(word_pattern, '[[:space:]_‐-―-]+', '[[:space:]_‐-―-]*', 'g');
    if left(form, 1) ~ word then word_pattern := '(?<!' || word || ')' || word_pattern; end if;
    if right(form, 1) ~ word then word_pattern := word_pattern || '(?!' || word || ')'; end if;
    hit := regexp_match(visible, word_pattern, 'i');
    if coalesce(hit[1], '') <> '' then return hit[1]; end if;
  end loop;
  return null;
end $$;

-- Prefer the identity used to assess this answer. Older rows without identity
-- metadata can still be compared to their saved brand or the owned brand.
create view public.pulse_mention_conflicts with (security_invoker = true) as
select m.id, m.client_id, c.account_id,
  public.pulse_visible_name(
    case when m.run_item_id is null then m.raw_answer else a.raw_answer end,
    coalesce(a.classification#>>'{identity,name}', r.manifest#>>'{brand,name}', m.brand_snapshot->>'name', e.display_name, c.brand_name),
    coalesce(a.classification#>'{identity,aliases}', r.manifest#>'{brand,aliases}', m.brand_snapshot->'aliases',
      case when coalesce(r.manifest#>>'{brand,name}',m.brand_snapshot->>'name',e.display_name) = e.display_name then e.aliases end)
  ) as matched_name
from public.pulse_metrics m
join public.clients c on c.id=m.client_id
left join public.pulse_run_items i on i.id=m.run_item_id and i.client_id=c.id and i.account_id=c.account_id
left join public.pulse_runs r on r.id=i.run_id and r.client_id=c.id and r.account_id=c.account_id
left join public.pulse_item_attempts a on a.id=i.accepted_attempt_id and a.item_id=i.id and a.client_id=c.id and a.account_id=c.account_id
left join public.client_entities e on e.client_id=c.id and e.account_id=c.account_id
where m.classification_status='classified' and m.brand_mentioned=false
  and coalesce(m.classifier_method, 'literal-absence')='literal-absence'
  and coalesce(a.classifier_method, 'literal-absence')='literal-absence'
  and coalesce(a.classification->>'method', 'literal-absence')='literal-absence';

revoke all on public.pulse_mention_conflicts from public;
do $$
begin
  if to_regrole('aeo_app') is not null then
    revoke all on public.pulse_mention_conflicts from aeo_app;
    grant select on public.pulse_mention_conflicts to aeo_app;
  end if;
end $$;
