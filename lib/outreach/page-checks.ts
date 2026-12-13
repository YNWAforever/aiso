import 'server-only'
import { db } from '@/lib/db'
import { isFeatureEnabled } from '@/lib/flags'
import { classifyDomain } from '@/lib/citations/classify'
import { createPublicUrlFetcher, type PublicUrlFetch } from '@/lib/security/public-url'
import { OUTREACH_PAGE_CHECKS_PER_BRAND_PER_WEEK } from '@/lib/pulse/limits'
import { currentScanWeek } from '@/lib/pulse/schedule'
import { readPulseTarget } from '@/lib/pulse/runs/queue'
import type { PulseScope } from '@/lib/pulse/runs/schema'
import { isOutreachEntitled } from '@/lib/outreach/allowance'
import { readCitedPage } from '@/lib/outreach/page-fetch'
import { robotsVerdict, type RobotsCacheEntry } from '@/lib/outreach/robots'
import { judgePage, type PageJudgement } from '@/lib/outreach/judge'
import {
  citedUrlsForRun, claimPageCheckSlot, listRecentOutreachRuns, loadPageCheckContext, pageChecksThisWeek, upsertPageCheck, urlsNeedingCheck,
  type NamedEntity, type PageCheckContext, type PageCheckRow,
} from '@/lib/outreach/page-check-store'

type Sql = ReturnType<typeof db>

/** Recorded on every row, so a later change to reading or judging can tell old verdicts apart. */
export const OUTREACH_PAGE_CHECK_VERSION = '2026-12-13.v1'

/** Room left before the deadline for one page read plus one model call. */
const READ_HEADROOM_MS = 20_000
const SWEEP_RUN_LIMIT = 50
/** fetchPublicUrl's guards, plus the final URL on the response so page-fetch can apply its robots.txt (ruling R6). */
const outreachFetcher = createPublicUrlFetcher({ exposeFinalUrl: true })

export type PageCheckDeps = {
  sql: Sql
  now: () => Date
  entitled: (scope: PulseScope) => Promise<boolean>
  loadContext: typeof loadPageCheckContext
  citedUrlsForRun: typeof citedUrlsForRun
  urlsNeedingCheck: typeof urlsNeedingCheck
  pageChecksThisWeek: typeof pageChecksThisWeek
  claimPageCheckSlot: typeof claimPageCheckSlot
  upsertPageCheck: typeof upsertPageCheck
  readPage: typeof readCitedPage
  fetcher: PublicUrlFetch
  robots: typeof robotsVerdict
  judge: (input: { text: string; title: string | null; brand: NamedEntity; competitors: NamedEntity[] }) => Promise<PageJudgement>
  /** Epoch ms. No page is read once less than one read's headroom is left. */
  deadlineAt?: number
}

export type PageCheckResult = { checked: number; skipped: number; deferred: number; ceilingReached: boolean }

async function isEntitled(scope: PulseScope): Promise<boolean> {
  const target = await readPulseTarget(scope.clientId)
  return target?.accountId === scope.accountId && isOutreachEntitled(target)
}

function defaults(): Omit<PageCheckDeps, 'deadlineAt' | 'sql'> {
  return {
    now: () => new Date(), entitled: isEntitled, loadContext: loadPageCheckContext,
    citedUrlsForRun, urlsNeedingCheck, pageChecksThisWeek, claimPageCheckSlot, upsertPageCheck,
    readPage: readCitedPage, fetcher: outreachFetcher, robots: robotsVerdict, judge: input => judgePage(input),
  }
}

/** Owned, competitor and bare-homepage citations are recorded from the URL alone: no read, no model call. */
function decidedFromUrl(url: string, context: PageCheckContext): Pick<PageCheckRow, 'pageType' | 'brandNamed' | 'competitorsNamed'> | null {
  const parsed = new URL(url)
  const kind = classifyDomain(parsed.hostname, { ownedDomains: context.ownedDomains, competitors: context.competitors })
  if (kind.kind === 'owned') return { pageType: 'owned', brandNamed: true, competitorsNamed: [] }
  if (kind.kind === 'competitor') return { pageType: 'competitor', brandNamed: false, competitorsNamed: kind.competitor ? [kind.competitor] : [] }
  if (parsed.pathname === '/' || parsed.pathname === '') return { pageType: 'homepage', brandNamed: false, competitorsNamed: [] }
  return null
}

const NONE: PageCheckResult = { checked: 0, skipped: 0, deferred: 0, ceilingReached: false }

/**
 * Reads and judges the pages an outreach run's answers cited, most-cited first.
 *
 * - Re-checks entitlement first: a brand that lost the plan feature or the flag gets no I/O.
 * - Only URLs never checked, or checked more than OUTREACH_PAGE_RECHECK_DAYS ago.
 * - At most OUTREACH_PAGE_CHECKS_PER_BRAND_PER_WEEK reads a week. Each read first claims a
 *   slot in `outreach_page_check_slots` with one conditional upsert, so concurrent passes
 *   share the ceiling; an unreadable count or a refused claim reads nothing. Owned,
 *   competitor and homepage citations claim no slot.
 * - A judge that throws is saved as `error` with no verdict: it used a slot, it is never
 *   "brand not named", and it waits out the recheck window like any other unread page.
 * - A deferred read (unreadable robots.txt) saves nothing, so the page is retried by the
 *   next pass (the hook or the daily sweep); its slot is spent, so retries are bounded.
 * - A failed save throws: a page check never reports success over a lost write.
 */
export async function checkOutreachPages(scope: PulseScope, runId: string, deps: Partial<PageCheckDeps> = {}): Promise<PageCheckResult> {
  const d: PageCheckDeps = { ...defaults(), ...deps, sql: deps.sql ?? db() }
  if (!(await d.entitled(scope))) return { ...NONE }
  const context = await d.loadContext(d.sql, scope)
  if (!context) return { ...NONE }
  const cited = await d.citedUrlsForRun(d.sql, scope, runId)
  if (!cited.length) return { ...NONE }
  const needing = new Set(await d.urlsNeedingCheck(d.sql, scope, cited.map(page => page.url), d.now()))
  const week = currentScanWeek(d.now())
  const used = await d.pageChecksThisWeek(d.sql, scope, week)
  if (used === null) return { ...NONE, ceilingReached: true }

  // One cache per pass: an 'unreadable' robots.txt is cached for 24 hours and must not
  // stop the next pass from trying again.
  const robotsCache = new Map<string, RobotsCacheEntry>()
  const competitors = context.competitors.map(({ name, aliases }) => ({ name, aliases }))
  const result = { ...NONE, ceilingReached: used >= OUTREACH_PAGE_CHECKS_PER_BRAND_PER_WEEK }
  const save = (page: { url: string; domain: string }, row: Omit<PageCheckRow, 'url' | 'domain' | 'promptVersion'>) =>
    d.upsertPageCheck(d.sql, scope, { url: page.url, domain: page.domain, promptVersion: OUTREACH_PAGE_CHECK_VERSION, ...row })

  for (const page of cited) {
    if (!needing.has(page.url)) continue
    const decided = decidedFromUrl(page.url, context)
    if (decided) {
      await save(page, { outcome: 'read', ...decided, title: null, excerpt: null, model: null, costUsd: null })
      result.skipped++
      continue
    }
    if (result.ceilingReached) continue
    if (d.deadlineAt !== undefined && d.now().getTime() + READ_HEADROOM_MS >= d.deadlineAt) break
    if (!(await d.claimPageCheckSlot(d.sql, scope, week))) { result.ceilingReached = true; continue }

    const read = await d.readPage(page.url, { fetcher: d.fetcher, robots: d.robots, robotsCache })
    if (read.outcome !== 'read') {
      if (read.deferred) { result.deferred++; continue }
      await save(page, { outcome: read.outcome, pageType: null, brandNamed: null, competitorsNamed: [], title: null, excerpt: null, model: null, costUsd: null })
      result.checked++
      continue
    }
    let verdict: PageJudgement
    try {
      verdict = await d.judge({ text: read.text, title: read.title, brand: context.brand, competitors })
    } catch {
      // Unjudged is not "not named". Saved, so a page whose judging fails is not paid
      // for again on every pass; it is retried after the recheck window.
      await save(page, { outcome: 'error', pageType: null, brandNamed: null, competitorsNamed: [], title: read.title, excerpt: null, model: null, costUsd: null })
      result.checked++
      continue
    }
    await save(page, { outcome: 'read', pageType: verdict.pageType, brandNamed: verdict.brandNamed, competitorsNamed: verdict.competitorsNamed,
      title: read.title, excerpt: verdict.excerpt || null, model: verdict.model, costUsd: verdict.costUsd })
    result.checked++
  }
  return result
}

export type SweepResult = { runs: number; checked: number; skipped: number; deferred: number; failures: number }

/**
 * Daily repair-mode sweep: page checks for terminal outreach runs of the last 7 days,
 * catching any whose after() step did not finish. Pages already checked are skipped by
 * the recheck window, so a run that was fully checked costs reads only, no fetch.
 */
export async function sweepOutreachPageChecks(
  options: { deadlineAt: number; now?: () => Date },
  deps: { sql?: Sql; check?: (scope: PulseScope, runId: string, deadlineAt: number) => Promise<PageCheckResult> } = {},
): Promise<SweepResult> {
  const result: SweepResult = { runs: 0, checked: 0, skipped: 0, deferred: 0, failures: 0 }
  if (!isFeatureEnabled('citation_outreach')) return result
  const check = deps.check ?? ((scope, runId, deadlineAt) => checkOutreachPages(scope, runId, { deadlineAt }))
  const runs = await listRecentOutreachRuns(deps.sql ?? db(), (options.now ?? (() => new Date()))(), SWEEP_RUN_LIMIT)
  for (const run of runs) {
    if (Date.now() + READ_HEADROOM_MS >= options.deadlineAt) break
    result.runs++
    try {
      const one = await check({ accountId: run.accountId, clientId: run.clientId }, run.runId, options.deadlineAt)
      result.checked += one.checked; result.skipped += one.skipped; result.deferred += one.deferred
    } catch {
      result.failures++
      console.error('[outreach] page check sweep failed for one run; it stays due')
    }
  }
  return result
}
