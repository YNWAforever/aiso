import type { db } from '@/lib/db'
import { normalizeCitationUrl, registrableDomain } from '@/lib/citations/normalize'
import { currentScanWeek } from '@/lib/pulse/schedule'
import type { PulseScope } from '@/lib/pulse/runs/schema'
import { PAGE_CHECK_OUTCOMES, PAGE_TYPES, type PageCheckOutcome, type PageType } from '@/lib/outreach/vocabulary'

type Sql = ReturnType<typeof db>

export const OUTREACH_TARGET_WEEKS = 8

export type OutreachTargetGroup = 'gap' | 'neither' | 'unread' | 'listed'

export type OutreachTarget = {
  url: string
  domain: string
  title: string | null
  pageType: PageType | null
  questions: { id: string; question: string }[]
  activeQuestions: number
  platforms: string[]
  competitorsNamed: string[]
  brandNamed: boolean | null
  excerpt: string | null
  outcome: PageCheckOutcome | 'unchecked'
  checkedAt: string | null
  group: OutreachTargetGroup
}

const GROUP_ORDER: Record<OutreachTargetGroup, number> = { gap: 0, neither: 1, unread: 2, listed: 3 }
const DROPPED_TYPES: ReadonlySet<PageType | null> = new Set<PageType>(['owned', 'competitor', 'homepage'])

/**
 * A page that was not read, or was read without a brand verdict, is `unread`: it
 * must never be reported as "neither names the brand", because nothing was seen.
 */
export function groupFor(outcome: OutreachTarget['outcome'], brandNamed: boolean | null, competitorsNamed: readonly string[]): OutreachTargetGroup {
  if (outcome !== 'read' || brandNamed === null) return 'unread'
  if (brandNamed) return 'listed'
  return competitorsNamed.length > 0 ? 'gap' : 'neither'
}

/**
 * Group order, then distinct questions, platforms, url. Homepage, owned and competitor
 * pages are not targets: they are saved as `skipped` (never read), and older shapes
 * carried them as a page type. The group is re-derived from the outcome, so a row carrying
 * a stale or wrong group can never place an unread page above a read one.
 */
export function rankTargets(rows: OutreachTarget[]): OutreachTarget[] {
  return rows
    .filter(row => row.outcome !== 'skipped' && !DROPPED_TYPES.has(row.pageType))
    .map(row => ({ ...row, group: groupFor(row.outcome, row.brandNamed, row.competitorsNamed) }))
    .sort((a, b) =>
      GROUP_ORDER[a.group] - GROUP_ORDER[b.group]
      || b.questions.length - a.questions.length
      || b.platforms.length - a.platforms.length
      || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0))
}

type Acc = { questions: Map<string, string>; platforms: Set<string> }
type CheckRow = {
  url: string; domain: string | null; outcome: string; page_type: string | null; brand_named: boolean | null
  competitors_named: string[] | null; title: string | null; excerpt: string | null; checked_at: Date | string
}

const asOutcome = (v: string): PageCheckOutcome => ((PAGE_CHECK_OUTCOMES as readonly string[]).includes(v) ? v as PageCheckOutcome : 'error')
const asPageType = (v: string | null): PageType | null => ((PAGE_TYPES as readonly string[]).includes(v ?? '') ? v as PageType : null)

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * Pages cited in the last OUTREACH_TARGET_WEEKS weeks of this brand's outreach runs,
 * with their page check. Reads the run ledger (never pulse_metrics, which holds
 * monitoring answers only) and counts provider citations only. Every statement
 * filters by the scope's account and brand.
 */
export async function loadOutreachTargets(sql: Sql, scope: PulseScope, now: Date = new Date()): Promise<{
  weeks: string[]; activeQuestions: number; runsCompleted: number; targets: OutreachTarget[]
}> {
  const since = addDays(currentScanWeek(now), -7 * (OUTREACH_TARGET_WEEKS - 1))
  const [runs, active, cited] = await Promise.all([
    // finished: the same terminal rule as isOutreachRunTerminal (and the page-check sweep):
    // completed, or nothing left to collect or classify with at least one saved answer.
    sql`select r.scan_week::text as scan_week,
          (r.status = 'completed' or (
            not exists(select 1 from pulse_run_items i where i.run_id = r.id and i.account_id = r.account_id
              and (i.status in ('queued','running','retry_wait') or (i.status = 'succeeded' and i.classification_status <> 'classified'
                and not (i.classification_status = 'failed' and i.classification_attempt_count >= 3))))
            and exists(select 1 from pulse_run_items i where i.run_id = r.id and i.account_id = r.account_id and i.status = 'succeeded')
          )) as finished
        from pulse_runs r
        where r.account_id = ${scope.accountId} and r.client_id = ${scope.clientId}::uuid
          and r.purpose = 'outreach' and r.scan_week >= ${since}::date
        order by r.scan_week desc`,
    sql`select count(*)::int as n from prompt_bank p join clients c on c.id = p.client_id
        where c.account_id = ${scope.accountId} and p.client_id = ${scope.clientId}::uuid
          and p.purpose = 'outreach' and p.is_active`,
    sql`select i.prompt_snapshot_id as prompt_id, i.snapshot->>'question' as question, i.platform, a.provider_citations
        from pulse_run_items i
        join pulse_runs r on r.id = i.run_id and r.account_id = i.account_id and r.client_id = i.client_id
        join pulse_item_attempts a on a.id = i.accepted_attempt_id and a.item_id = i.id
          and a.account_id = i.account_id and a.client_id = i.client_id
        where i.account_id = ${scope.accountId} and i.client_id = ${scope.clientId}::uuid
          and r.purpose = 'outreach' and r.scan_week >= ${since}::date and i.status = 'succeeded'`,
  ])

  const byUrl = new Map<string, Acc>()
  for (const row of cited as { prompt_id: string; question: string | null; platform: string; provider_citations: unknown }[]) {
    if (!Array.isArray(row.provider_citations)) continue
    const urls = new Set<string>()
    for (const entry of row.provider_citations) {
      const url = normalizeCitationUrl((entry as { url?: unknown } | null)?.url)
      if (url) urls.add(url)
    }
    for (const url of urls) {
      const acc = byUrl.get(url) ?? { questions: new Map(), platforms: new Set() }
      acc.questions.set(String(row.prompt_id), row.question ?? '')
      acc.platforms.add(row.platform)
      byUrl.set(url, acc)
    }
  }

  const checks = new Map<string, CheckRow>()
  const urls = [...byUrl.keys()]
  if (urls.length) {
    const rows = await sql`
      select url, domain, outcome, page_type, brand_named, competitors_named, title, excerpt, checked_at
      from outreach_page_checks
      where account_id = ${scope.accountId} and client_id = ${scope.clientId}::uuid and url = any(${urls}::text[])
    `
    for (const row of rows as CheckRow[]) checks.set(row.url, row)
  }

  const activeQuestions = Number((active[0] as { n?: unknown } | undefined)?.n ?? 0)
  const targets = [...byUrl].map(([url, acc]): OutreachTarget => {
    const check = checks.get(url)
    const outcome = check ? asOutcome(check.outcome) : 'unchecked'
    const read = outcome === 'read'
    const competitorsNamed = read ? check?.competitors_named ?? [] : []
    const brandNamed = read ? check?.brand_named ?? null : null
    return {
      url,
      domain: check?.domain ?? registrableDomain(new URL(url).hostname),
      title: check?.title ?? null,
      pageType: read ? asPageType(check?.page_type ?? null) : null,
      questions: [...acc.questions].map(([id, question]) => ({ id, question })).sort((a, b) => a.question.localeCompare(b.question) || a.id.localeCompare(b.id)),
      activeQuestions,
      platforms: [...acc.platforms].sort(),
      competitorsNamed,
      brandNamed,
      excerpt: read ? check?.excerpt ?? null : null,
      outcome,
      checkedAt: check ? new Date(check.checked_at).toISOString() : null,
      group: groupFor(outcome, brandNamed, competitorsNamed),
    }
  })

  return {
    weeks: (runs as { scan_week: string }[]).map(r => r.scan_week),
    activeQuestions,
    runsCompleted: (runs as { finished: boolean }[]).filter(r => r.finished === true).length,
    targets: rankTargets(targets),
  }
}
