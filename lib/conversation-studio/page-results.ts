import 'server-only'
import { db } from '@/lib/db'
import { loadBinding, type BindingRow } from '@/lib/integrations/search-console/store'
import { pacificCalendarDate, shiftDate } from '@/lib/integrations/search-console/window'
import { searchOriginKey } from './improvement-starts'
import { bindingMatchesDomain } from '@/lib/integrations/search-console/binding'
import { normalizeCitationUrl } from '@/lib/citations/normalize'
import { OutcomeError } from '@/lib/outcome-integrations/input'
import type { Improvement, ImprovementScope } from './page-improvements'

function comparisonWindows(anchor: string, today: string) {
  const end = shiftDate(anchor, 14)
  return [
    { start: shiftDate(anchor, -14), end: shiftDate(anchor, -1), elapsed: true },
    { start: shiftDate(anchor, 1), end, elapsed: today > end },
  ]
}
export function resultWindows(anchor: Date, today = new Date()) {
  return comparisonWindows(anchor.toISOString().slice(0, 10), today.toISOString().slice(0, 10))
}

type SearchPeriod = {
  clicks: number | null
  impressions: number | null
  days: number
  query_clicks: number | null
  query_impressions: number | null
  query_days: number
}

async function loadSearchPeriod(
  { accountId, clientId }: ImprovementScope,
  binding: BindingRow,
  target: string,
  query: string | null,
  window: { start: string; end: string },
): Promise<SearchPeriod | undefined> {
  // Aggregate each source independently. Joining raw queries to page totals would multiply counts.
  const [row] = await db()`select page.*, exact.* from search_console_bindings b
    join google_connections g on g.id=b.connection_id and g.account_id=b.account_id and g.status='active'
    join clients c on c.id=b.client_id and c.account_id=b.account_id and c.domain=${binding.currentDomain}
    cross join lateral (
      select sum(d.clicks)::float8 as clicks, sum(d.impressions)::float8 as impressions, count(distinct d.date)::int as days
      from search_console_daily d where d.account_id=b.account_id and d.client_id=b.client_id and d.scope='page'
        and d.page_url=${target} and d.synced_at>=b.bound_at and d.date between ${window.start}::date and ${window.end}::date
    ) page
    cross join lateral (
      select sum(q.clicks)::float8 as query_clicks, sum(q.impressions)::float8 as query_impressions, count(distinct q.date)::int as query_days
      from search_console_page_queries q where q.account_id=b.account_id and q.client_id=b.client_id
        and q.page_url=${target} and q.query=${query} and q.synced_at>=b.bound_at and q.date between ${window.start}::date and ${window.end}::date
    ) exact
    where b.account_id=${accountId} and b.client_id=${clientId} and b.bound_at=${binding.boundAt}::timestamptz`
  return row as SearchPeriod | undefined
}
export async function reviewPageResults(
  { accountId, clientId }: ImprovementScope,
  id: string,
  revision: number,
) {
  const rows = await db()`update studio_page_improvements set results_reviewed_at=now(),revision=revision+1
    where account_id=${accountId} and client_id=${clientId} and id=${id} and revision=${revision}
      and results_reviewed_at is null and first_verified_at is not null
      and (now() at time zone 'UTC')::date >= (first_verified_at at time zone 'UTC')::date + 15 returning id`
  if (rows.length) return
  const [prior] =
    await db()`select results_reviewed_at from studio_page_improvements where account_id=${accountId} and client_id=${clientId} and id=${id}`
  if (!prior?.results_reviewed_at) throw new OutcomeError('CONFLICT', 409)
}
export async function loadPageQueries({ accountId, clientId }: ImprovementScope, url: string) {
  const binding = await loadBinding(accountId, clientId)
  if (
    !binding ||
    !bindingMatchesDomain(binding, binding.currentDomain) ||
    binding.connectionStatus !== 'active'
  )
    return []
  const rows =
    await db()`select q.query, sum(q.impressions)::int as impressions,sum(q.clicks)::int as clicks from search_console_page_queries q
    join search_console_bindings b on b.account_id=q.account_id and b.client_id=q.client_id and b.bound_at=${binding.boundAt}::timestamptz and q.synced_at>=b.bound_at
    where q.account_id=${accountId} and q.client_id=${clientId} and q.page_url=${url} and q.date between (now() at time zone 'UTC')::date-28 and (now() at time zone 'UTC')::date-1
    group by q.query order by impressions desc,q.query limit 3`
  return rows as { query: string; clicks: number; impressions: number }[]
}
type PageSample = {
  id: string
  week: string
  platform: string
  market: string
  language: string
  model: string
  mention: boolean | null
  citations: { url?: string }[] | null
}

async function loadMatchedSamples(
  { accountId, clientId }: ImprovementScope, question: string, target: string,
  [before, after]: ReturnType<typeof resultWindows>,
) {
  const rows = await db()`with periods(period, first_day, last_day) as (values
      ('before', ${before.start}::date, ${before.end}::date), ('after', ${after.start}::date, ${after.end}::date)
    ), observations as (
      select p.period, a.finished_at, m.id,
        jsonb_build_array(i.platform, i.snapshot->'market', i.snapshot->'language', a.actual_model, a.requested_model,
          i.snapshot->'contextVersion', i.snapshot->'monitoring', a.search_evidence->'aioContext',
          a.grounding, a.search_evidence->'execution') as conditions,
        jsonb_build_object('id',m.id,'week',m.scan_week,'platform',i.platform,'market',i.snapshot->'market',
          'language',i.snapshot->'language','model',a.actual_model,'citations',a.provider_citations,
          'mention',case when m.classification_status='classified' and conflict.matched_name is null then m.brand_mentioned end) as sample
      from pulse_run_items i join pulse_runs r on r.id=i.run_id and r.client_id=i.client_id and r.account_id=i.account_id
      join pulse_item_attempts a on a.id=i.accepted_attempt_id and a.item_id=i.id and a.client_id=i.client_id and a.account_id=i.account_id
      join pulse_metrics m on m.run_item_id=i.id and m.client_id=i.client_id
      left join pulse_mention_conflicts conflict on conflict.id=m.id and conflict.client_id=i.client_id and conflict.account_id=i.account_id
      join periods p on a.finished_at >= p.first_day::timestamp at time zone 'UTC'
        and a.finished_at < (p.last_day+1)::timestamp at time zone 'UTC'
      where i.account_id=${accountId} and i.client_id=${clientId} and r.purpose='canonical'
        and i.snapshot->>'question'=${question} and m.question=${question}
        and nullif(i.snapshot->>'market','') is not null and nullif(i.snapshot->>'language','') is not null
        and nullif(a.actual_model,'') is not null and a.accepted and a.collection_status='succeeded'
        and a.search_evidence->>'requested'=a.grounding and nullif(btrim(a.raw_answer),'') is not null
        and ((a.grounding='none' and a.search_evidence->>'execution'='unknown')
          or (a.search_evidence->>'execution'='confirmed' and a.search_evidence->>'basis'='provider-search-event'))
    ), latest as (
      select distinct on (period,conditions) * from observations order by period,conditions,finished_at desc,id desc
    ) select b.sample as before, a.sample as after from latest b join latest a using (conditions)
      where b.period='before' and a.period='after' order by a.finished_at desc,a.id desc limit 24`
  const targetUrl = normalizeCitationUrl(target)
  const project = ({ citations, ...sample }: PageSample) => ({
    ...sample,
    cited: citations === null ? null : citations.some(c => targetUrl !== null && normalizeCitationUrl(c?.url) === targetUrl),
  })
  return rows.map(pair => ({ before: project(pair.before), after: project(pair.after) }))
}
export async function loadPageResults(
  scope: ImprovementScope,
  item: Improvement,
  access: { search: boolean; analytics: boolean },
) {
  const { accountId, clientId } = scope,
    sql = db(),
    target = item.inspection.target
  const question = item.inspection.origin?.kind === 'pulse' ? item.inspection.origin.question : item.question
  const anchor = new Date(item.first_verified_at!), now = new Date()
  const windows = resultWindows(anchor, now)
  const searchWindows = comparisonWindows(pacificCalendarDate(anchor), pacificCalendarDate(now))
  const binding = access.search ? await loadBinding(accountId, clientId).catch(() => null) : null
  const activeBinding = binding?.connectionStatus === 'active' && bindingMatchesDomain(binding, binding.currentDomain) ? binding : null
  const origin = item.inspection.origin
  const queryStatus = !access.search || origin?.kind !== 'search' ? null
    : origin.page !== target ? 'differentPage'
    : !activeBinding || searchOriginKey(clientId, activeBinding.boundAt, origin) !== origin.key ? 'originalUnavailable'
    : 'matched'
  const originalQuery = queryStatus === 'matched' && origin?.kind === 'search' ? origin.question : null
  const samples = loadMatchedSamples(scope, question, target, windows).catch(() => null)
  const periods = await Promise.all(
    windows.map(async (window, index) => {
      const { start, end } = window
      const searchWindow = searchWindows[index]
      const [search, analytics] = await Promise.allSettled([
        activeBinding ? loadSearchPeriod(scope, activeBinding, target, originalQuery, searchWindow) : undefined,
        access.analytics
          ? sql`with daily as (select (occurred_at at time zone 'UTC')::date as day,
               sum(sessions) as sessions, sum(conversions) as conversions,
               bool_and(coalesce(goal_conversions ? ${item.goal},false)) as complete,
               sum((goal_conversions->>${item.goal})::bigint) as goal_count from outcome_events
             where account_id=${accountId} and client_id=${clientId} and kind='analytics' and page_url=${target}
               and occurred_at>=${start}::date::timestamp at time zone 'UTC' and occurred_at<(${end}::date+1)::timestamp at time zone 'UTC' group by day)
             select sum(sessions)::float8 as sessions,sum(conversions)::float8 as conversions,count(*)::int as days,
               count(*) filter(where complete)::int as goal_days,sum(goal_count)::float8 as goal_count from daily`
          : [],
      ])
      return {
        ...window,
        searchWindow,
        search: search.status === 'fulfilled' ? search.value : undefined,
        analytics: (analytics.status === 'fulfilled' ? analytics.value[0] : undefined) as
          | {
              conversions: number | null
              sessions: number | null
              days: number
              goal_days: number
              goal_count: number | null
            }
          | undefined,
      }
    }),
  )
  const [before, after] = periods
  const [context] = await sql`select exists(select 1 from studio_page_improvements p
      where p.account_id=${accountId} and p.client_id=${clientId} and p.id<>${item.id} and p.inspection->>'target'=${target}
        and p.first_verified_at>=${before.start}::date::timestamp at time zone 'UTC' and p.first_verified_at<(${after.end}::date+1)::timestamp at time zone 'UTC') as overlap,
    exists(select 1 from studio_offer_drift_days d join studio_page_improvements p
      on p.id=d.improvement_id and p.account_id=d.account_id and p.client_id=d.client_id
      where d.account_id=${accountId} and d.client_id=${clientId} and p.inspection->>'target'=${target}
        and d.observed_on between ${before.start}::date and ${after.end}::date) as drift`
  const beforeCount = before.analytics?.goal_count,
    afterCount = after.analytics?.goal_count
  const change =
    after.elapsed &&
    before.analytics?.goal_days === 14 &&
    after.analytics?.goal_days === 14 &&
    beforeCount != null &&
    afterCount != null
      ? afterCount - beforeCount
      : null
  return {
    change,
    eligibleOn: new Date(Date.parse(after.end) + 86400000).toISOString().slice(0, 10),
    overlap: Boolean(context.overlap),
    drift: Boolean(context.drift),
    originalQuery,
    queryStatus,
    periods,
    samples: await samples,
  }
}
