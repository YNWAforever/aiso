import type { db } from '@/lib/db'
import { normalizeCitationUrl, registrableDomain } from '@/lib/citations/normalize'
import { normalizeVerificationDomain } from '@/lib/domain-verification/schema'
import { OUTREACH_EXCERPT_LIMIT, OUTREACH_PAGE_CHECKS_PER_BRAND_PER_WEEK, OUTREACH_PAGE_RECHECK_DAYS } from '@/lib/pulse/limits'
import type { PulseScope } from '@/lib/pulse/runs/schema'
import type { PageCheckOutcome, PageType } from '@/lib/outreach/vocabulary'

type Sql = ReturnType<typeof db>

// SQL for the outreach page check (migration 121). Every statement except the
// sweep's run listing is filtered by the scope's account.

export type PageCheckRow = {
  url: string
  domain: string | null
  outcome: PageCheckOutcome
  pageType: PageType | null
  brandNamed: boolean | null
  competitorsNamed: string[]
  title: string | null
  excerpt: string | null
  model: string | null
  costUsd: number | null
  promptVersion: string | null
}

export type CitedUrl = { url: string; domain: string; answers: number }

export type NamedEntity = { name: string; aliases: string[] }
export type PageCheckContext = {
  brand: NamedEntity
  competitors: (NamedEntity & { domains: string[] })[]
  ownedDomains: string[]
}

const TITLE_LIMIT = 300

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.trim() !== '').map(v => v.trim()) : []

/**
 * URLs the provider cited in this outreach run's saved answers, normalised as the
 * Citations report normalises them. URLs merely written in an answer's text are
 * not citations and never appear. `answers` is how many saved answers cite the URL.
 */
export async function citedUrlsForRun(sql: Sql, scope: PulseScope, runId: string): Promise<CitedUrl[]> {
  const rows = await sql`
    select a.provider_citations
    from pulse_run_items i
    join pulse_runs r on r.id = i.run_id and r.account_id = i.account_id and r.client_id = i.client_id
    join pulse_item_attempts a on a.id = i.accepted_attempt_id and a.item_id = i.id
      and a.account_id = i.account_id and a.client_id = i.client_id
    where i.account_id = ${scope.accountId} and i.client_id = ${scope.clientId}::uuid and i.run_id = ${runId}::uuid
      and r.purpose = 'outreach' and i.status = 'succeeded'
  `
  const counts = new Map<string, number>()
  for (const row of rows) {
    const citations = (row as { provider_citations?: unknown }).provider_citations
    if (!Array.isArray(citations)) continue
    const urls = new Set<string>()
    for (const entry of citations) {
      const url = normalizeCitationUrl((entry as { url?: unknown } | null)?.url)
      if (url) urls.add(url)
    }
    for (const url of urls) counts.set(url, (counts.get(url) ?? 0) + 1)
  }
  return [...counts]
    .map(([url, answers]) => ({ url, domain: registrableDomain(new URL(url).hostname), answers }))
    .sort((a, b) => b.answers - a.answers || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0))
}

/** The given URLs this brand has no check for, or a check older than OUTREACH_PAGE_RECHECK_DAYS. Input order kept. */
export async function urlsNeedingCheck(sql: Sql, scope: PulseScope, urls: string[], now: Date): Promise<string[]> {
  if (!urls.length) return []
  const cutoff = new Date(now.getTime() - OUTREACH_PAGE_RECHECK_DAYS * 86_400_000).toISOString()
  const rows = await sql`
    select url from outreach_page_checks
    where account_id = ${scope.accountId} and client_id = ${scope.clientId}::uuid
      and url = any(${urls}::text[]) and checked_at > ${cutoff}::timestamptz
  `
  const fresh = new Set(rows.map(row => String((row as { url: unknown }).url)))
  return urls.filter(url => !fresh.has(url))
}

/**
 * Page-check slots this brand has claimed in the week starting `weekStart`
 * (`outreach_page_check_slots`), against OUTREACH_PAGE_CHECKS_PER_BRAND_PER_WEEK.
 * Owned, competitor and homepage citations never claim one. Null when the count
 * cannot be read, so the caller fails closed.
 */
export async function pageChecksThisWeek(sql: Sql, scope: PulseScope, weekStart: string): Promise<number | null> {
  try {
    const [row] = await sql`
      select coalesce((select claimed from outreach_page_check_slots
        where account_id = ${scope.accountId} and client_id = ${scope.clientId}::uuid and week_start = ${weekStart}::date), 0)::int as n
    `
    const n = Number((row as { n?: unknown } | undefined)?.n)
    return Number.isSafeInteger(n) && n >= 0 ? n : null
  } catch {
    console.error('[outreach] weekly page-check count could not be read; no page is read')
    return null
  }
}

/**
 * Claims one of the brand's weekly page-check slots before any fetch or model call.
 * One conditional upsert, so concurrent passes (the after() hook and the repair
 * sweep) can never claim more than the cap between them. False when the week is
 * spent or the claim could not be made (fail closed).
 */
export async function claimPageCheckSlot(sql: Sql, scope: PulseScope, weekStart: string): Promise<boolean> {
  try {
    const rows = await sql`
      insert into outreach_page_check_slots (account_id, client_id, week_start, claimed)
      values (${scope.accountId}, ${scope.clientId}::uuid, ${weekStart}::date, 1)
      on conflict (account_id, client_id, week_start)
      do update set claimed = outreach_page_check_slots.claimed + 1
      where outreach_page_check_slots.claimed < ${OUTREACH_PAGE_CHECKS_PER_BRAND_PER_WEEK}
        and outreach_page_check_slots.account_id = ${scope.accountId}
      returning claimed
    `
    return rows.length === 1
  } catch {
    console.error('[outreach] page-check slot could not be claimed; no page is read')
    return false
  }
}

/** Insert, or replace the brand's earlier check of the same URL. The composite FK keeps the brand inside the account. */
export async function upsertPageCheck(sql: Sql, scope: PulseScope, row: PageCheckRow): Promise<void> {
  const title = row.title ? row.title.slice(0, TITLE_LIMIT) : null
  const excerpt = row.excerpt ? row.excerpt.slice(0, OUTREACH_EXCERPT_LIMIT) : null
  await sql`
    insert into outreach_page_checks (account_id, client_id, url, domain, outcome, page_type, competitors_named, brand_named,
      title, excerpt, model, cost_usd, prompt_version, checked_at)
    values (${scope.accountId}, ${scope.clientId}::uuid, ${row.url}, ${row.domain}, ${row.outcome}, ${row.pageType},
      ${row.competitorsNamed}::text[], ${row.brandNamed}, ${title}, ${excerpt}, ${row.model}, ${row.costUsd}, ${row.promptVersion}, now())
    on conflict (client_id, url) do update set
      domain = excluded.domain, outcome = excluded.outcome, page_type = excluded.page_type,
      competitors_named = excluded.competitors_named, brand_named = excluded.brand_named, title = excluded.title,
      excerpt = excluded.excerpt, model = excluded.model, cost_usd = excluded.cost_usd,
      prompt_version = excluded.prompt_version, checked_at = excluded.checked_at
    where outreach_page_checks.account_id = ${scope.accountId}
  `
}

/** The brand, its aliases and domains, and its competitors, as the Citations report reads them. Null when not the account's. */
export async function loadPageCheckContext(sql: Sql, scope: PulseScope): Promise<PageCheckContext | null> {
  const [client] = await sql`
    select coalesce(e.display_name, c.brand_name) as name, coalesce(e.aliases, '[]'::jsonb) as aliases, c.domain, c.competitors
    from clients c left join client_entities e on e.client_id = c.id and e.account_id = c.account_id
    where c.id = ${scope.clientId}::uuid and c.account_id = ${scope.accountId}
  `
  if (!client) return null
  const [verified, competitors] = await Promise.all([
    sql`select domain from client_domain_verifications
        where account_id = ${scope.accountId} and client_id = ${scope.clientId}::uuid and verified_at is not null`,
    sql`select name, aliases, domains from competitors
        where account_id = ${scope.accountId} and client_id = ${scope.clientId}::uuid and archived_at is null
        order by name`,
  ])
  const owned = [client.domain, ...verified.map(v => v.domain)]
    .map(d => normalizeVerificationDomain(typeof d === 'string' ? d : null))
    .filter((d): d is string => !!d)
    .map(d => { const url = normalizeCitationUrl('https://' + d); return url ? new URL(url).hostname : d })
  const named = competitors.map(c => ({ name: String(c.name), aliases: strings(c.aliases), domains: strings(c.domains) }))
  const legacy = strings(client.competitors)
    .filter(name => !named.some(c => c.name.toLowerCase() === name.toLowerCase()))
    .map(name => ({ name, aliases: [], domains: [] }))
  return {
    brand: { name: String(client.name ?? ''), aliases: strings(client.aliases) },
    competitors: [...named, ...legacy],
    ownedDomains: [...new Set(owned)],
  }
}

/**
 * The repair sweep's selection: terminal outreach runs (completed, or nothing left to
 * collect or classify with one saved answer, as isOutreachRunTerminal) updated in the
 * last 7 days, across every account, that still cite a URL with no check fresher than
 * OUTREACH_PAGE_RECHECK_DAYS.
 *
 * That filter compares the raw cited URL with the stored (normalised) one, so it can only
 * over-include: a run whose citations were all checked under their exact URL is left out,
 * and any other run costs the sweep a few reads and no fetch. Brands least recently
 * checked come first (never-checked first), then the newest run, so a brand the after()
 * hook keeps up with cannot starve one it missed.
 *
 * Declared in ACCOUNT_BLIND_BY_DESIGN; each row carries its own account, and every later
 * read and write uses it.
 */
export async function listRecentOutreachRuns(sql: Sql, now: Date, limit: number): Promise<{ runId: string; accountId: string; clientId: string }[]> {
  const nowIso = now.toISOString()
  const rows = await sql`
    select r.id, r.account_id, r.client_id
    from pulse_runs r
    join clients c on c.id = r.client_id and c.account_id = r.account_id
    where r.purpose = 'outreach' and c.status = 'active'
      and r.updated_at >= ${nowIso}::timestamptz - interval '7 days'
      and (r.status = 'completed' or (
        not exists(select 1 from pulse_run_items i where i.run_id = r.id and i.account_id = r.account_id
          and (i.status in ('queued','running','retry_wait') or (i.status = 'succeeded' and i.classification_status <> 'classified'
            and not (i.classification_status = 'failed' and i.classification_attempt_count >= 3))))
        and exists(select 1 from pulse_run_items i where i.run_id = r.id and i.account_id = r.account_id and i.status = 'succeeded')))
      and exists(
        select 1
        from pulse_run_items i
        join pulse_item_attempts a on a.id = i.accepted_attempt_id and a.item_id = i.id
          and a.account_id = i.account_id and a.client_id = i.client_id
        cross join lateral jsonb_array_elements(coalesce(a.provider_citations, '[]'::jsonb)) cited
        where i.run_id = r.id and i.account_id = r.account_id and i.client_id = r.client_id and i.status = 'succeeded'
          and not exists(select 1 from outreach_page_checks pc
            where pc.account_id = r.account_id and pc.client_id = r.client_id and pc.url = cited->>'url'
              and pc.checked_at > ${nowIso}::timestamptz - make_interval(days => ${OUTREACH_PAGE_RECHECK_DAYS})))
    order by (select max(pc.checked_at) from outreach_page_checks pc
                where pc.account_id = r.account_id and pc.client_id = r.client_id) asc nulls first,
      r.updated_at desc, r.id
    limit ${limit}
  `
  return rows.map(row => ({ runId: String(row.id), accountId: String(row.account_id), clientId: String(row.client_id) }))
}
