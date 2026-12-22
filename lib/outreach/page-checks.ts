import 'server-only'
import { db } from '@/lib/db'
import { isFeatureEnabled } from '@/lib/flags'
import { classifyDomain } from '@/lib/citations/classify'
import { createPublicUrlFetcher, fetchPublicUrl, type BeforePublicRequest, type PublicUrlFetch } from '@/lib/security/public-url'
import {
  OUTREACH_PAGE_CHECK_CONCURRENCY, OUTREACH_PAGE_CHECKS_PER_BRAND_PER_WEEK, PAGE_CHECK_MIN_JUDGE_MS, PAGE_CHECK_SAVE_RESERVE_MS,
} from '@/lib/pulse/limits'
import { currentScanWeek } from '@/lib/pulse/schedule'
import { readPulseTarget } from '@/lib/pulse/runs/queue'
import type { PulseScope } from '@/lib/pulse/runs/schema'
import { isOutreachEntitled } from '@/lib/outreach/allowance'
import { readCitedPage } from '@/lib/outreach/page-fetch'
import { robotsVerdict, type RobotsCacheEntry } from '@/lib/outreach/robots'
import { judgePage, type PageJudgement } from '@/lib/outreach/judge'
import { pulseExecutionGate } from '@/lib/pulse/pilot/gate'
import {
  citedUrlsForRun, claimPageCheckSlot, listRecentOutreachRuns, loadPageCheckContext, pageChecksThisWeek, upsertPageCheck, urlsNeedingCheck,
  type NamedEntity, type PageCheckContext, type PageCheckRow,
} from '@/lib/outreach/page-check-store'

type Sql = ReturnType<typeof db>

/** Recorded on every row, so a later change to reading or judging can tell old verdicts apart. */
export const OUTREACH_PAGE_CHECK_VERSION = '2026-12-13.v1'

/** Room left before the deadline for one page read plus one model call. */
const READ_HEADROOM_MS = 20_000
/** OpenRouter's own default; the judge never gets more, and less near the deadline. */
const JUDGE_TIMEOUT_MS = 30_000
/**
 * The sweep's candidate list. Not a starvation bound: the list is ordered least recently
 * checked first and already excludes runs whose every cited URL has a fresh check, so
 * the sweep's deadline, not this number, is what stops it in practice.
 */
const SWEEP_RUN_LIMIT = 500
/** fetchPublicUrl's guards, plus a robots.txt gate on every hop (ruling R6). */
const outreachFetcherFor = (beforeRequest: BeforePublicRequest): PublicUrlFetch => createPublicUrlFetcher({ beforeRequest, reportFinalUrl: true })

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
  /** Builds the page fetcher around readCitedPage's per-hop robots.txt gate. */
  fetcherFor: (beforeRequest: BeforePublicRequest) => PublicUrlFetch
  /** Fetches robots.txt itself (no gate). */
  robotsFetcher: PublicUrlFetch
  robots: typeof robotsVerdict
  judge: (input: { text: string; title: string | null; brand: NamedEntity; competitors: NamedEntity[]; timeoutMs?: number }) => Promise<PageJudgement>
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
    readPage: readCitedPage, fetcherFor: outreachFetcherFor, robotsFetcher: fetchPublicUrl, robots: robotsVerdict, judge: input => judgePage(input),
  }
}

/**
 * Owned, competitor and bare-homepage citations are decided from the URL alone: no
 * read, no model call. They are saved as `skipped` with no verdict (M4), since nothing
 * on the page was seen, and the targets tab leaves them out.
 */
function skippedFromUrl(url: string, context: PageCheckContext): boolean {
  const parsed = new URL(url)
  const kind = classifyDomain(parsed.hostname, { ownedDomains: context.ownedDomains, competitors: context.competitors })
  return kind.kind === 'owned' || kind.kind === 'competitor' || parsed.pathname === '/' || parsed.pathname === ''
}

const NONE: PageCheckResult = { checked: 0, skipped: 0, deferred: 0, ceilingReached: false }

/**
 * Reads and judges the pages an outreach run's answers cited, most-cited first.
 *
 * - Re-checks entitlement first: a brand that lost the plan feature or the flag gets no I/O.
 * - Only URLs never checked, or checked more than OUTREACH_PAGE_RECHECK_DAYS ago.
 * - Up to OUTREACH_PAGE_CHECK_CONCURRENCY pages are in progress at once. Each worker takes
 *   the next page in rank order and checks the deadline before any I/O for it.
 * - robots.txt for the cited URL is asked BEFORE a slot is claimed (ruling R7): an
 *   unreadable robots.txt defers the page with no slot and no saved row, so it is retried
 *   by the next pass (the hook or the daily sweep); a disallowed page is saved as
 *   `disallowed` with no slot, no fetch and no model call.
 * - At most OUTREACH_PAGE_CHECKS_PER_BRAND_PER_WEEK reads a week. Each read first claims a
 *   slot in `outreach_page_check_slots` with one conditional upsert, so concurrent passes
 *   and concurrent workers share the ceiling; an unreadable count or a refused claim reads
 *   nothing. Skipped (owned, competitor, homepage) citations claim no slot.
 * - A redirect hop is gated by its own robots.txt inside the fetch. If a hop defers after
 *   the slot was claimed, nothing is saved and that slot stays spent: rare, and bounded.
 * - A judge that throws is saved as `error` with no verdict: it used a slot, it is never
 *   "brand not named", and it waits out the recheck window like any other unread page.
 * - With a deadline, the deadline is checked again after robots.txt and before the claim
 *   (a slow robots.txt stops the pass with no slot claimed). The read and the judge are
 *   each bounded by the time left minus PAGE_CHECK_SAVE_RESERVE_MS, so the row can still
 *   be saved; with less than PAGE_CHECK_MIN_JUDGE_MS left after the read, the judge is
 *   not started and the page is saved as `error`.
 * - A failed save throws: a page check never reports success over a lost write. No new
 *   page is started after a failure; reads already in progress finish first.
 */
export async function checkOutreachPages(scope: PulseScope, runId: string, deps: Partial<PageCheckDeps> = {}): Promise<PageCheckResult> {
  if (pulseExecutionGate().state !== 'unrestricted') return { ...NONE }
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
  // A row for a page that was not read (or not judged): never a verdict.
  const unverified = () => ({ pageType: null, brandNamed: null, competitorsNamed: [] as string[], title: null, excerpt: null, model: null, costUsd: null })
  const save = (page: { url: string; domain: string }, row: Omit<PageCheckRow, 'url' | 'domain' | 'promptVersion'>) =>
    d.upsertPageCheck(d.sql, scope, { url: page.url, domain: page.domain, promptVersion: OUTREACH_PAGE_CHECK_VERSION, ...row })

  /** Ms until the deadline, less the save reserve. Only called when a deadline is set. */
  const timeLeft = () => d.deadlineAt! - d.now().getTime() - PAGE_CHECK_SAVE_RESERVE_MS

  const queue = cited.filter(page => needing.has(page.url))
  let next = 0
  let stopped = false
  let failure: { error: unknown } | null = null

  const checkOne = async (page: (typeof queue)[number]) => {
    if (skippedFromUrl(page.url, context)) {
      await save(page, { outcome: 'skipped', ...unverified() })
      result.skipped++
      return
    }
    if (result.ceilingReached) return
    if (d.deadlineAt !== undefined && d.now().getTime() + READ_HEADROOM_MS >= d.deadlineAt) { stopped = true; return }

    const verdict = await d.robots(page.url, d.robotsFetcher, robotsCache)
    if (verdict === 'unreadable') { result.deferred++; return }
    if (verdict === 'disallowed') {
      await save(page, { outcome: 'disallowed', ...unverified() })
      result.checked++
      return
    }
    if (result.ceilingReached) return
    // robots.txt may have been slow: never claim a slot there is no time to use.
    if (d.deadlineAt !== undefined && d.now().getTime() + READ_HEADROOM_MS >= d.deadlineAt) { stopped = true; return }
    if (!(await d.claimPageCheckSlot(d.sql, scope, week))) { result.ceilingReached = true; return }

    const read = await d.readPage(page.url, { fetcherFor: d.fetcherFor, robotsFetcher: d.robotsFetcher, robots: d.robots, robotsCache,
      ...(d.deadlineAt !== undefined ? { timeoutMs: Math.max(1, timeLeft()) } : {}) })
    if (read.outcome !== 'read') {
      if (read.deferred) { result.deferred++; return }
      await save(page, { outcome: read.outcome, ...unverified() })
      result.checked++
      return
    }
    let judgeTimeoutMs: number | undefined
    if (d.deadlineAt !== undefined) {
      const left = timeLeft()
      if (left < PAGE_CHECK_MIN_JUDGE_MS) {
        // Too little time to judge and still save: unjudged, never "not named".
        await save(page, { outcome: 'error', ...unverified(), title: read.title })
        result.checked++
        return
      }
      judgeTimeoutMs = Math.min(JUDGE_TIMEOUT_MS, left)
    }
    let judgement: PageJudgement
    try {
      judgement = await d.judge({ text: read.text, title: read.title, brand: context.brand, competitors,
        ...(judgeTimeoutMs !== undefined ? { timeoutMs: judgeTimeoutMs } : {}) })
    } catch {
      // Unjudged is not "not named". Saved, so a page whose judging fails is not paid
      // for again on every pass; it is retried after the recheck window.
      await save(page, { outcome: 'error', ...unverified(), title: read.title })
      result.checked++
      return
    }
    await save(page, { outcome: 'read', pageType: judgement.pageType, brandNamed: judgement.brandNamed, competitorsNamed: judgement.competitorsNamed,
      title: read.title, excerpt: judgement.excerpt || null, model: judgement.model, costUsd: judgement.costUsd })
    result.checked++
  }

  const worker = async () => {
    while (!stopped && !failure && next < queue.length) {
      const page = queue[next++]
      try {
        await checkOne(page)
      } catch (error) {
        failure ??= { error }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(OUTREACH_PAGE_CHECK_CONCURRENCY, queue.length) }, worker))
  if (failure) throw (failure as { error: unknown }).error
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
  if (pulseExecutionGate().state !== 'unrestricted') return result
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
