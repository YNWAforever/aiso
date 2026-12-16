import 'server-only'
import { randomUUID } from 'node:crypto'
import { db } from '@/lib/db'
import { PULSE_ACTIVE_QUESTIONS_PER_BRAND } from '@/lib/pulse/limits'
import { onboardingInputHash, seedKey, type OnboardingInput, type OnboardingProgress, type OnboardingScope, type SeedPrompt } from './schema'

type ProgressRow = Record<string, unknown> & { intent_key: string; client_id: string; scan_id: string | null; prompt_status: OnboardingProgress['prompts']; prompt_count: number; error_code: string | null; trial_ends_at: Date | string; lease_until: Date | string | null }
const dto = (row: ProgressRow) => ({ intentKey: row.intent_key, clientId: row.client_id, scanId: row.scan_id,
  trialEndsAt: new Date(row.trial_ends_at).toISOString(), progress: {
    clientId: row.client_id, brand: 'ready' as const, prompts: row.prompt_status, promptCount: Number(row.prompt_count),
    scanId: row.scan_id, retryable: row.prompt_status === 'failed' || row.prompt_status === 'pending'
      || (row.prompt_status === 'running' && row.lease_until !== null && new Date(row.lease_until).getTime() < Date.now()), errorCode: row.error_code,
  } })

export async function ownedOnboardingScan(scope: OnboardingScope, scanId: string): Promise<boolean> {
  const rows = await db()`select id from scans where id = ${scanId}::uuid and account_id = ${scope.accountId}`
  return rows.length === 1
}

export type OnboardingScan = {
  clientId: string | null
  domain: string | null
  industry: string | null
  region: string | null
}

export async function readOnboardingScan(
  scope: OnboardingScope,
  scanId: string,
  allowUnowned: boolean,
): Promise<OnboardingScan | null> {
  const rows = await db()`select
      case when c.id is not null then s.client_id else null end as client_id,
      s.domain, s.industry, s.region
    from scans s
    left join clients c on c.id = s.client_id and c.account_id = ${scope.accountId}
    where s.id = ${scanId}::uuid and (
      (s.account_id = ${scope.accountId} and (s.client_id is null or c.id is not null))
      or (${allowUnowned} and s.account_id is null)
    )
    limit 1`
  const row = rows[0] as Record<string, unknown> | undefined
  if (!row) return null
  const value = (key: string) => typeof row[key] === 'string' ? row[key] as string : null
  return {
    clientId: value('client_id'),
    domain: value('domain'),
    industry: value('industry'),
    region: value('region'),
  }
}

export async function readVerifiedOnboardingContinuation(
  scope: OnboardingScope,
  scanId: string,
): Promise<{ clientId: string; scanId: string } | null> {
  const rows = await db()`select p.client_id, p.scan_id
    from onboarding_progress p
    join scans s on s.id = p.scan_id and s.account_id = p.account_id and s.client_id = p.client_id
    join clients c on c.id = p.client_id and c.account_id = p.account_id
    where p.account_id = ${scope.accountId} and p.scan_id = ${scanId}::uuid
    order by p.updated_at desc limit 1`
  const row = rows[0] as { client_id?: unknown; scan_id?: unknown } | undefined
  return typeof row?.client_id === 'string' && typeof row.scan_id === 'string'
    ? { clientId: row.client_id, scanId: row.scan_id }
    : null
}

export async function readOnboardingProgress(scope: OnboardingScope, intentKey: string) {
  const sql = db()
  const rows = await sql`select p.*, a.trial_ends_at,
      (select count(*)::int from prompt_bank pb where pb.client_id = p.client_id) as prompt_count
    from onboarding_progress p join accounts a on a.id = p.account_id
    where p.account_id = ${scope.accountId} and (p.intent_key = ${intentKey} or p.request_aliases ? ${intentKey})`
  return rows[0] ? dto(rows[0] as ProgressRow) : null
}

export async function initializeOnboarding(scope: OnboardingScope, input: OnboardingInput) {
  const sql = db()
  const draft = JSON.stringify(input)
  const hash = onboardingInputHash(input)
  const [, rows] = await sql.transaction([
    // Serialize setup per account and take the same client lock as competitor Settings.
    // The following statement gets a fresh snapshot after either earlier writer commits.
    sql`with tenant as (select id from accounts where id=${scope.accountId} for no key update),
      scan_guard as (select id from scans where id=${input.scanId}::uuid for no key update)
      select tenant.id, target.id as client_id from tenant left join scan_guard on true left join lateral (
        select c.id from clients c where c.account_id=tenant.id and (c.id=${input.clientId}::uuid
          or (${input.clientId}::uuid is null and lower(c.brand_name)=lower(${input.brandName}) and c.domain is not distinct from ${input.domain}))
        order by c.created_at,c.id limit 1 for no key update
      ) target on true`,
    sql`with previous as (
      select client_id,scan_id,case when intent_key=${input.intentKey} then request_hash else request_aliases->>${input.intentKey} end as request_hash,draft from onboarding_progress where account_id=${scope.accountId} and (intent_key=${input.intentKey} or request_aliases ? ${input.intentKey})
    ), existing as (
      select id from clients where account_id = ${scope.accountId} and (
        id = (select client_id from previous)
        or (not exists (select 1 from previous) and id = ${input.clientId}::uuid)
        or (not exists (select 1 from previous) and ${input.clientId}::uuid is null
          and lower(brand_name) = lower(${input.brandName}) and domain is not distinct from ${input.domain}))
      order by created_at, id limit 1
    ), scan_mismatch as (
      select 1 where ${input.scanId}::uuid is not null
        and not exists (select 1 from previous p where p.scan_id = ${input.scanId}::uuid and p.request_hash = ${hash})
        and exists (
          select 1 from scans s where s.id = ${input.scanId}::uuid and s.account_id = ${scope.accountId}
            and (${input.domain}::text is null or s.domain is null
              or regexp_replace(rtrim(lower(btrim(s.domain)), '.'), '^www[0-9]*[.]', '')
                <> regexp_replace(rtrim(lower(btrim(${input.domain}::text)), '.'), '^www[0-9]*[.]', ''))
        )
    ), scan_conflict as (
      select 1 where ${input.scanId}::uuid is not null and exists (
        select 1 from onboarding_progress p
        where p.account_id = ${scope.accountId} and p.client_id = (select id from existing)
          and p.scan_id is not null and p.scan_id <> ${input.scanId}::uuid
      )
    ), settings_list as (
      select c.id, p.draft from existing join clients c on c.id=existing.id and c.account_id=${scope.accountId}
      join onboarding_progress p on p.client_id=c.id and p.account_id=c.account_id
      cross join lateral (select array(select jsonb_array_elements_text(p.draft->'competitors')) as names) old
      where not exists (select 1 from previous) and not (
        coalesce(c.competitors,'{}') @> old.names and coalesce(c.competitors,'{}') <@ old.names)
    ), competitor_conflict as (
      select id from settings_list where coalesce(draft->'competitors','[]') <> ${draft}::jsonb->'competitors'
        or coalesce(draft->'competitorDomains','[]') <> ${draft}::jsonb->'competitorDomains'
    ), locked_context as (
      select client_id from onboarding_progress where account_id=${scope.accountId} and client_id=(select id from existing) and not exists(select 1 from previous) and prompt_status in ('running','ready') and (draft-'intentKey'-'clientId')<>(${draft}::jsonb-'intentKey'-'clientId')
    ), permitted as (
      select id from accounts where id = ${scope.accountId}
        and not exists(select 1 from locked_context) and not exists (select 1 from competitor_conflict)
        and not exists (select 1 from scan_mismatch)
        and not exists (select 1 from scan_conflict)
        and not exists(select 1 from previous where request_hash is not null and request_hash <> ${hash})
        and (${input.scanId}::uuid is null or exists (select 1 from scans where id = ${input.scanId}::uuid and account_id = ${scope.accountId}
          and (client_id is null or client_id = coalesce((select client_id from previous), ${input.clientId}::uuid))))
        and (${input.clientId}::uuid is null or exists (
          select 1 from clients where id = ${input.clientId}::uuid and account_id = ${scope.accountId}))
        and not exists (select 1 from previous where ${input.clientId}::uuid is not null and client_id <> ${input.clientId}::uuid)
        and not exists (select 1 from previous where ${input.scanId}::uuid is not null and scan_id is not null and scan_id <> ${input.scanId}::uuid)
    ), trial as (
      update accounts set trial_started_at = coalesce(trial_started_at, now()),
        trial_ends_at = coalesce(trial_ends_at, coalesce(trial_started_at, now()) + interval '7 days')
      where id in (select id from permitted) returning id, trial_ends_at
    ), created as (
      insert into clients (account_id, brand_name, domain, industry, region, description, competitors, status)
      select id, ${input.brandName}, ${input.domain}, ${input.industry}, ${input.region}, ${input.description}, ${input.competitors}::text[], 'active'
      from trial where not exists (select 1 from existing) and ${input.clientId}::uuid is null returning id
    ), chosen as (select id from existing union all select id from created), progress as (
      insert into onboarding_progress (account_id,intent_key,client_id,scan_id,draft,request_hash,request_aliases)
      select ${scope.accountId}, ${input.intentKey}, chosen.id, ${input.scanId}::uuid, ${draft}::jsonb,${hash},jsonb_build_object(${input.intentKey}::text,${hash}::text)
      from chosen join trial on true
      on conflict (account_id, client_id) do update set
        draft = case when not exists (select 1 from previous) and onboarding_progress.prompt_status in ('pending','failed')
          then excluded.draft else onboarding_progress.draft end,
        request_hash = coalesce(onboarding_progress.request_hash, excluded.request_hash),
        request_aliases = onboarding_progress.request_aliases || excluded.request_aliases,
        scan_id = coalesce(onboarding_progress.scan_id, excluded.scan_id), updated_at = now()
      returning *
    ), accepted as (
      -- A replay reads the current progress. Only a newly accepted draft can change brand details.
      select p.* from progress p where not exists (select 1 from previous) and p.draft->>'intentKey' = ${input.intentKey}
        and p.prompt_status in ('pending','failed')
    ), prior_draft as (
      -- Table reads in this statement see the snapshot from before the progress upsert.
      select old.* from onboarding_progress old join accepted p using (account_id, client_id)
      where old.account_id = ${scope.accountId}
    ), updated_identity as (
      update client_entities e set display_name=${input.brandName}, aliases=coalesce(${draft}::jsonb->'brandAliases','[]'),
        revision=e.revision+1, updated_at=now()
      from prior_draft old where e.client_id=old.client_id and e.account_id=old.account_id and e.updated_by is null
        and e.display_name=old.draft->>'brandName' and e.aliases=coalesce(old.draft->'brandAliases','[]')
        and (e.display_name,e.aliases) is distinct from (${input.brandName},coalesce(${draft}::jsonb->'brandAliases','[]'))
    ), inserted_identity as (
      insert into client_entities (client_id,account_id,display_name,aliases,revision)
      select p.client_id,p.account_id,p.draft->>'brandName',p.draft->'brandAliases',1 from accepted p
      where jsonb_array_length(p.draft->'brandAliases')>0
        and not exists (select 1 from client_entities e where e.client_id=p.client_id and e.account_id=p.account_id)
      on conflict (client_id) do nothing
    ), prior_competitors as (
      select old.account_id, old.client_id, n.name, site.domain
      from prior_draft old cross join lateral jsonb_array_elements_text(old.draft->'competitors') as n(name)
      left join lateral jsonb_to_recordset(old.draft->'competitorDomains') as site(name text, domain text) on site.name=n.name
      where not exists (select 1 from settings_list)
    ), reviewed_competitors as (
      select p.account_id, p.client_id, n.name, n.position, site.domain
      from accepted p cross join lateral jsonb_array_elements_text(p.draft->'competitors') with ordinality as n(name,position)
      left join lateral jsonb_to_recordset(p.draft->'competitorDomains') as site(name text, domain text) on site.name=n.name
      -- A previously stored website identifies an entity. Its disappearance from the live
      -- table means Settings archived or renamed it. A stale draft must not re-add the name.
      where not exists (select 1 from settings_list) and not exists (select 1 from prior_competitors old where old.account_id=p.account_id and old.client_id=p.client_id
        and lower(old.name)=lower(n.name) and old.domain is not null
        and not exists (select 1 from competitors k where k.account_id=p.account_id and k.client_id=p.client_id
          and lower(k.name)=lower(n.name) and k.archived_at is null))
    ), updated_metadata as (
      update clients c set brand_name=${input.brandName}, domain=${input.domain}, industry=${input.industry},
        region=${input.region}, description=${input.description}, competitors=case when exists (select 1 from settings_list)
          then c.competitors else array(select r.name from reviewed_competitors r
            where r.client_id=p.client_id and r.account_id=p.account_id order by r.position) end
      from accepted p where c.id=p.client_id and c.account_id=p.account_id
        and (c.id=${input.clientId}::uuid or exists (select 1 from prior_draft))
    ), updated_competitors as (
      update competitors k set name=coalesce(r.name,k.name),
        domains=case when r.name is null then k.domains else array_remove(array[r.domain],null) end,
        archived_at=case when r.name is null then now() end, updated_at=now()
      from prior_competitors old left join reviewed_competitors r on r.client_id=old.client_id and r.account_id=old.account_id and lower(r.name)=lower(old.name)
      where k.account_id=old.account_id and k.client_id=old.client_id and k.archived_at is null and k.name=old.name
        and cardinality(k.aliases)=0 and k.domains=array_remove(array[old.domain],null)
        and (r.name,r.domain) is distinct from (old.name,old.domain)
    ), inserted_competitors as (
      insert into competitors (account_id,client_id,name,domains)
      select r.account_id,r.client_id,r.name,array[r.domain] from reviewed_competitors r
      where r.domain is not null and not exists (select 1 from competitors k where k.account_id=r.account_id
        and k.client_id=r.client_id and lower(k.name)=lower(r.name) and k.archived_at is null)
      on conflict do nothing
    ), associated as (
      update scans set client_id = (select client_id from progress)
      where id = ${input.scanId}::uuid and account_id = ${scope.accountId}
        and (client_id is null or client_id = (select client_id from progress))
        and (client_id is not null or (${input.domain}::text is not null
          and regexp_replace(rtrim(lower(btrim(domain)), '.'), '^www[0-9]*[.]', '')
            = regexp_replace(rtrim(lower(btrim(${input.domain}::text)), '.'), '^www[0-9]*[.]', '')))
      returning id
    ) select to_jsonb(progress) as progress,trial.trial_ends_at,null::text as reason from progress join trial on true
    union all select null::jsonb,null::timestamptz,'intent_conflict' from previous where request_hash is not null and request_hash <> ${hash}
    union all select null::jsonb,null::timestamptz,'intent_conflict' from locked_context
    union all select null::jsonb,null::timestamptz,'competitors_changed' from competitor_conflict
    union all select null::jsonb,null::timestamptz,'scan_conflict' from scan_conflict
    union all select null::jsonb,null::timestamptz,'scan_domain_mismatch' from scan_mismatch`,
  ])
  const reasons = rows.map(row => row?.reason).filter(Boolean)
  if (reasons.includes('intent_conflict')) throw new Error('ONBOARDING_INTENT_CONFLICT')
  if (reasons.includes('competitors_changed')) throw new Error('ONBOARDING_COMPETITORS_CHANGED')
  if (reasons.includes('scan_conflict')) throw new Error('ONBOARDING_SCAN_CONFLICT')
  if (reasons.includes('scan_domain_mismatch')) throw new Error('SCAN_DOMAIN_MISMATCH')
  const accepted = rows.find(row => row?.progress)
  return accepted ? dto({...accepted.progress as Record<string,unknown>,trial_ends_at:accepted.trial_ends_at} as ProgressRow) : null
}

export async function readSavedQuestionSetup(scope: OnboardingScope, clientId: string) {
  const [row] = await db()`select intent_key, draft, prompt_status from onboarding_progress
    where account_id = ${scope.accountId} and client_id = ${clientId}::uuid`
  return row ? { intentKey: row.intent_key as string, draft: row.draft as OnboardingInput,
    status: row.prompt_status as OnboardingProgress['prompts'] } : null
}

export async function claimOnboardingSeed(scope: OnboardingScope, intentKey: string, requestKey = intentKey, revisedDraft?: OnboardingInput) {
  const sql = db(), token = randomUUID()
  const [, rows] = await sql.transaction([
    sql`select id from accounts where id=${scope.accountId} for update`,
    sql`update onboarding_progress set prompt_status = 'running', error_code = null,
    lease_token = ${token}::uuid, lease_until = now() + interval '90 seconds', updated_at = now(),
    draft = coalesce(change.revised, draft), request_aliases = case when change.revised is null then request_aliases
      else request_aliases || jsonb_build_object(change.revised->>'intentKey', ${revisedDraft ? onboardingInputHash(revisedDraft) : null}::text) end
    from clients c left join client_entities e on e.client_id = c.id and e.account_id = c.account_id
    cross join (select ${revisedDraft ? JSON.stringify(revisedDraft) : null}::jsonb as revised) change
    where onboarding_progress.account_id = ${scope.accountId} and intent_key = ${intentKey}
      and c.id = onboarding_progress.client_id and c.account_id = onboarding_progress.account_id
      and (coalesce(draft->>'intentKey',intent_key) = ${requestKey}
        or (change.revised is null and request_aliases->>${requestKey} = request_aliases->>coalesce(draft->>'intentKey',intent_key)))
      and coalesce(change.revised,draft)->>'language' in ('en','zh-HK') and coalesce(change.revised,draft)->>'market' is not null
      and (prompt_status in ('pending','failed') or (prompt_status = 'running' and lease_until < now()))
    returning onboarding_progress.client_id, draft, coalesce(e.display_name,c.brand_name) as brand_name,
      coalesce(e.aliases,draft->'brandAliases','[]'::jsonb) as brand_aliases, c.domain, c.industry, c.region, c.description, c.competitors`,
  ])
  const row = rows[0]
  return row ? { token, clientId: row.client_id as string, input: { ...(row.draft as OnboardingInput),
    brandName: row.brand_name as string, brandAliases: row.brand_aliases as string[],
    domain: row.domain as string | null, industry: row.industry as string | null,
    region: row.region as string | null, description: row.description as string | null, competitors: row.competitors as string[] ?? [] } } : null
}

export async function commitOnboardingSeed(scope: OnboardingScope, intentKey: string, token: string, prompts: SeedPrompt[]) {
  const sql = db()
  await sql.transaction([
    sql`select c.id from clients c join onboarding_progress p on p.client_id = c.id and p.account_id = c.account_id
      where c.account_id = ${scope.accountId} and p.intent_key = ${intentKey} for no key update of c`,
    sql`with leased as (
      select client_id from onboarding_progress where account_id = ${scope.accountId} and intent_key = ${intentKey}
        and lease_token = ${token}::uuid and lease_until > now() and prompt_status = 'running' for update
    ), input as (
      select cat, question, language, market, seed_key, n from unnest(
        ${prompts.map(p => p.category)}::text[], ${prompts.map(p => p.question)}::text[],
        ${prompts.map(p => p.language)}::text[], ${prompts.map(p => p.market ?? null)}::text[], ${prompts.map(seedKey)}::text[]) with ordinality as t(cat, question, language, market, seed_key, n)
    ), inserted as (
      insert into prompt_bank (client_id, category, question, language, market, is_active, onboarding_seed_key, source, purpose)
      -- Q2 budget (monitor questions only; buying questions have their own): only as many seeded questions start active as the brand has free active slots.
      select leased.client_id, input.cat, input.question, input.language, input.market,
        input.n <= greatest(0, ${PULSE_ACTIVE_QUESTIONS_PER_BRAND} - (select count(*) from prompt_bank where client_id = leased.client_id and is_active and purpose = 'monitor')),
        input.seed_key, 'profile', 'monitor' from leased join input on true
      where input.n <= greatest(0, 50 - (select count(*) from prompt_bank where client_id = leased.client_id))
      on conflict (client_id, onboarding_seed_key) where onboarding_seed_key is not null do nothing returning id
    ) update onboarding_progress set prompt_status = 'ready', error_code = null, lease_token = null, lease_until = null,
      prompt_count = (select count(*) from prompt_bank where client_id = onboarding_progress.client_id) + (select count(*) from inserted), updated_at = now()
      where account_id = ${scope.accountId} and intent_key = ${intentKey} and lease_token = ${token}::uuid
        and client_id in (select client_id from leased)`,
  ])
}

export async function failOnboardingSeed(scope: OnboardingScope, intentKey: string, token: string, code: string) {
  const sql = db()
  await sql`update onboarding_progress set prompt_status = 'failed', error_code = ${code}, lease_token = null, lease_until = null, updated_at = now()
    where account_id = ${scope.accountId} and intent_key = ${intentKey} and lease_token = ${token}::uuid and prompt_status = 'running'`
}
