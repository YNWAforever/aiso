import 'server-only'
import { createHash } from 'node:crypto'
import { db } from '@/lib/db'
import { loadBinding } from '@/lib/integrations/search-console/store'
import { bindingMatchesDomain } from '@/lib/integrations/search-console/binding'
import { canonicalOutcomeUrl } from '@/lib/outcome-integrations/input'
import { listImprovements, type ImprovementScope } from './page-improvements'

export type ImprovementOrigin =
  | {
      kind: 'search'
      key: string
      question: string
      page: string
      start: string
      end: string
      clicks: number
      impressions: number
    }
  | {
      kind: 'pulse'
      key: string
      question: string
      observation: string
      platform: string
      week: string
      observed: string
    }

export type NextImprovement = {
  action: 'correct' | 'recheck' | 'draft' | 'verify' | 'results'
  id: string
  question: string
}
export type ImprovementHome = { next?: NextImprovement; suggestions?: ImprovementOrigin[]; partial?: boolean }

function fingerprint(parts: unknown[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

export function searchOriginKey(
  clientId: string,
  boundAt: string,
  receipt: Omit<Extract<ImprovementOrigin, { kind: 'search' }>, 'key' | 'kind'>,
) {
  const { question, page, start, end, clicks, impressions } = receipt
  return fingerprint([clientId, boundAt, question, page, start, end, clicks, impressions])
}

async function searchStarts(
  { accountId, clientId }: ImprovementScope,
  domain: string,
): Promise<ImprovementOrigin[]> {
  const binding = await loadBinding(accountId, clientId)
  if (
    !binding ||
    binding.connectionStatus !== 'active' ||
    !bindingMatchesDomain(binding, domain) ||
    !bindingMatchesDomain(binding, binding.currentDomain)
  )
    return []
  // Keep the top three per landing page so an ineligible URL cannot crowd out an owned page.
  const rows =
    await db()`with ranked as (select q.query, q.page_url, sum(q.clicks)::float8 as clicks, sum(q.impressions)::float8 as impressions,
       row_number() over (partition by q.page_url order by sum(q.impressions) desc,sum(q.clicks) desc,q.query) as position,
      ((now() at time zone 'UTC')::date-28)::text as start, ((now() at time zone 'UTC')::date-1)::text as "end"
    from search_console_page_queries q join search_console_bindings b on b.account_id=q.account_id and b.client_id=q.client_id
    join google_connections g on g.id=b.connection_id and g.account_id=b.account_id and g.status='active'
    join clients c on c.id=b.client_id and c.account_id=b.account_id and c.domain=${binding.currentDomain}
    where q.account_id=${accountId} and q.client_id=${clientId} and b.bound_at=${binding.boundAt}::timestamptz and q.synced_at>=b.bound_at
      and q.date between (now() at time zone 'UTC')::date-28 and (now() at time zone 'UTC')::date-1 and length(trim(q.query)) between 1 and 500 and q.query !~ '[[:cntrl:]]'
      and not exists (select 1 from studio_page_improvements p where p.account_id=q.account_id and p.client_id=q.client_id
        and p.inspection#>>'{origin,kind}'='search' and p.inspection#>>'{origin,question}'=q.query and p.inspection#>>'{origin,page}'=q.page_url)
    group by q.query,q.page_url having sum(q.impressions)>0)
    select query,page_url,clicks,impressions,start,"end" from ranked where position<=3
    order by impressions desc,clicks desc,query,page_url`
  return rows
    .flatMap((row) => {
      const question = String(row.query),
        page = String(row.page_url)
      try {
        if (!page.startsWith('https://') || canonicalOutcomeUrl(page, domain) !== page) return []
      } catch {
        return []
      }
      const start = String(row.start),
        end = String(row.end),
        clicks = Number(row.clicks),
        impressions = Number(row.impressions)
      const receipt = { question, page, start, end, clicks, impressions }
      return [{ kind: 'search' as const, ...receipt, key: searchOriginKey(clientId, binding.boundAt, receipt) }]
    })
    .slice(0, 3)
}

type PulseOrigin = Extract<ImprovementOrigin, { kind: 'pulse' }>

async function pulseStarts({ accountId, clientId }: ImprovementScope, observation: string | null = null): Promise<PulseOrigin[]> {
  // A mention retires a miss only for the same prompt, platform and collection context.
  // Once each context is current, offer one unresolved observation per buying question.
  const rows = await db()`with eligible as (
    select m.id,m.question,lower(trim(m.question)) as question_key,m.platform,m.scan_week::text as week,
      case when conflict.matched_name is null then m.brand_mentioned end as brand_mentioned,
      coalesce(a.finished_at,m.collected_at,m.created_at,m.scan_week::timestamp at time zone 'UTC') as observed_at,
      coalesce(i.snapshot,m.prompt_snapshot) as snapshot,coalesce(a.requested_model,m.requested_model) as requested_model,
      coalesce(a.actual_model,m.actual_model) as actual_model,coalesce(a.grounding,m.grounding) as grounding,
      coalesce(a.search_evidence,m.search_evidence) as search_evidence
    from pulse_metrics m join clients c on c.id=m.client_id
    left join pulse_mention_conflicts conflict on conflict.id=m.id and conflict.client_id=c.id and conflict.account_id=c.account_id
    left join pulse_run_items i on i.id=m.run_item_id and i.account_id=c.account_id and i.client_id=c.id
    left join pulse_runs r on r.id=i.run_id and r.client_id=i.client_id and r.account_id=i.account_id
    left join pulse_item_attempts a on a.id=i.accepted_attempt_id and a.item_id=i.id and a.client_id=i.client_id and a.account_id=i.account_id
    where c.account_id=${accountId} and c.id=${clientId} and m.classification_status='classified' and m.brand_mentioned is not null
      and m.raw_answer ~ '[^[:space:]]' and (m.run_item_id is null or
        (r.purpose='canonical' and a.accepted and a.collection_status='succeeded' and m.question=i.snapshot->>'question' and m.platform=i.platform))
      and length(trim(m.question)) between 1 and 500 and m.question !~ '[[:cntrl:]]'
      and (${observation}::uuid is null or nullif(btrim(c.domain),'') is not null and lower(trim(m.question))=(select lower(trim(source.question))
        from pulse_metrics source where source.client_id=c.id and source.id=${observation}::uuid))
      and not exists (select 1 from studio_page_improvements p where p.account_id=c.account_id and p.client_id=c.id
        and p.inspection#>>'{origin,kind}'='pulse' and lower(trim(p.inspection#>>'{origin,question}'))=lower(trim(m.question)))
  ), ranked as (
    select id,question,question_key,platform,week,observed_at,brand_mentioned,
      row_number() over (partition by question_key,platform,snapshot->>'market',snapshot->>'language',
        requested_model,actual_model,grounding,search_evidence->>'execution',snapshot->>'contextVersion',
        snapshot->'monitoring',snapshot->'aioContext',search_evidence->'aioContext'
        order by observed_at desc,id desc) as position
    from eligible
  ), answers as (
    select distinct on (question_key) id,question,platform,week,observed_at from ranked
    where position=1 and brand_mentioned=false order by question_key,observed_at desc,id desc)
    select id,question,platform,week,to_char(observed_at at time zone 'UTC','YYYY-MM-DD') as observed from answers
    where ${observation}::uuid is null or id=${observation}::uuid
    order by observed_at desc,id desc limit 6`
  return rows.map((row) => ({
    kind: 'pulse',
    observation: String(row.id),
    question: String(row.question),
    platform: String(row.platform),
    week: String(row.week),
    observed: String(row.observed),
    key: fingerprint([clientId, row.id, row.question, row.platform, row.week, row.observed]),
  }))
}

/** The detail link and form submit resolve the same owned source again, even for old conversations. */
export async function resolvePulseImprovement(scope: ImprovementScope, observation: string): Promise<
  { kind: 'resume'; id: string } | { kind: 'start'; origin: PulseOrigin } | null
> {
  const [item] = await db()`select p.id from studio_page_improvements p
    join clients c on c.id=p.client_id and c.account_id=p.account_id
    join pulse_metrics m on m.client_id=c.id and m.id=${observation}::uuid
    where p.account_id=${scope.accountId} and p.client_id=${scope.clientId}::uuid and not exists (select 1 from studio_page_improvements child
        where child.replaces_id=p.id and child.client_id=c.id and child.account_id=c.account_id)
      and p.inspection#>>'{origin,kind}'='pulse'
      and lower(trim(p.inspection#>>'{origin,question}'))=lower(trim(m.question))
    order by (p.inspection#>>'{origin,observation}'=m.id::text) desc nulls last,p.created_at desc,p.id limit 1`
  if (item) return { kind: 'resume', id: String(item.id) }
  const [origin] = await pulseStarts(scope, observation)
  return origin ? { kind: 'start', origin } : null
}

export async function loadImprovementHome(
  scope: ImprovementScope,
  domain: string,
  search: boolean,
): Promise<ImprovementHome> {
  const items = await listImprovements(scope).catch(() => null)
  const first = items?.[0]
  if (first?.action) return { next: { action: first.action, id: first.id, question: first.question } }
  const { candidates, partial } = await loadImprovementStarts(scope, domain, search)
  return { suggestions: candidates, partial: partial || items === null }
}

export async function loadImprovementStarts(scope: ImprovementScope, domain: string, search: boolean) {
  const [queries, answers] = await Promise.allSettled([
    search ? searchStarts(scope, domain) : [],
    pulseStarts(scope),
  ])
  const candidates = queries.status === 'fulfilled' ? queries.value : []
  const questions = new Set(candidates.map((row) => row.question.trim().toLowerCase()))
  if (answers.status === 'fulfilled')
    for (const answer of answers.value) {
      if (candidates.length === 3) break
      if (!questions.has(answer.question.trim().toLowerCase())) candidates.push(answer)
    }
  return {
    candidates: candidates.slice(0, 3),
    partial: queries.status === 'rejected' || answers.status === 'rejected',
  }
}
