import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({ db: () => { throw new Error('unit tests inject sql') } }))

import { checkOutreachPages, type PageCheckDeps } from '@/lib/outreach/page-checks'
import type { PageCheckRow } from '@/lib/outreach/page-check-store'
import type { ReadCitedPageResult } from '@/lib/outreach/page-fetch'
import type { RobotsVerdict } from '@/lib/outreach/robots'
import { OUTREACH_PAGE_CHECK_CONCURRENCY, PAGE_CHECK_SAVE_RESERVE_MS } from '@/lib/pulse/limits'

const SCOPE = { accountId: '10000000-0000-4000-8000-000000000001', clientId: '20000000-0000-4000-8000-000000000001' }
const RUN = '40000000-0000-4000-8000-000000000001'
const NOW = new Date('2026-12-16T03:00:00Z')

const read = (title = 'Best tools'): ReadCitedPageResult => ({ outcome: 'read', title, text: `${title} Rival Co is great` })

function setup(opts: {
  cited?: { url: string; domain: string; answers: number }[]
  needing?: (urls: string[]) => string[]
  weekly?: number | null
  page?: (url: string) => ReadCitedPageResult | Promise<ReadCitedPageResult>
  robots?: (url: string) => RobotsVerdict
  judge?: PageCheckDeps['judge']
  entitled?: boolean
  deadlineAt?: number
  now?: () => Date
} = {}) {
  const saved: PageCheckRow[] = []
  // The weekly slot counter: starts at this week's count, claims one slot at a time up to 60.
  let claimed = opts.weekly === undefined ? 0 : opts.weekly
  const cited = opts.cited ?? [
    { url: 'https://reviews.example/best-crm', domain: 'reviews.example', answers: 5 },
    { url: 'https://blog.example/crm-guide', domain: 'blog.example', answers: 2 },
  ]
  const deps: PageCheckDeps = {
    sql: {} as PageCheckDeps['sql'],
    now: opts.now ?? (() => NOW),
    entitled: vi.fn(async () => opts.entitled ?? true),
    loadContext: vi.fn(async () => ({
      brand: { name: 'Acme', aliases: ['Acme HK'] },
      competitors: [{ name: 'Rival Co', aliases: [], domains: ['rival.example'] }],
      ownedDomains: ['acme.example'],
    })),
    citedUrlsForRun: vi.fn(async () => cited),
    urlsNeedingCheck: vi.fn(async (_sql, _scope, urls: string[]) => (opts.needing ? opts.needing(urls) : urls)),
    pageChecksThisWeek: vi.fn(async () => (opts.weekly === undefined ? 0 : opts.weekly)),
    claimPageCheckSlot: vi.fn(async () => {
      if (claimed === null || claimed >= 60) return false
      claimed++
      return true
    }),
    upsertPageCheck: vi.fn(async (_sql, _scope, row: PageCheckRow) => { saved.push(row) }),
    readPage: vi.fn(async (url: string) => (opts.page ? opts.page(url) : read())),
    fetcherFor: vi.fn(),
    robotsFetcher: vi.fn(),
    robots: vi.fn(async (url: string) => (opts.robots ? opts.robots(url) : 'allowed')),
    judge: opts.judge ?? vi.fn(async () => ({
      pageType: 'listicle' as const, competitorsNamed: ['Rival Co'], brandNamed: false,
      excerpt: 'Rival Co is great', model: 'openai/gpt-4o-mini', costUsd: 0.0001,
    })),
    deadlineAt: opts.deadlineAt,
  }
  return { deps, saved }
}

describe('checkOutreachPages', () => {
  it('reads and judges pages in the order the store ranks them (most-cited first)', async () => {
    const { deps, saved } = setup()
    const result = await checkOutreachPages(SCOPE, RUN, deps)
    expect(vi.mocked(deps.readPage).mock.calls.map(([url]) => url)).toEqual(['https://reviews.example/best-crm', 'https://blog.example/crm-guide'])
    expect(saved.map(row => row.url)).toEqual(['https://reviews.example/best-crm', 'https://blog.example/crm-guide'])
    expect(saved[0]).toMatchObject({ outcome: 'read', pageType: 'listicle', brandNamed: false, competitorsNamed: ['Rival Co'],
      title: 'Best tools', excerpt: 'Rival Co is great', domain: 'reviews.example', model: 'openai/gpt-4o-mini' })
    expect(result).toEqual({ checked: 2, skipped: 0, deferred: 0, ceilingReached: false })
  })

  it('stops at the weekly ceiling: 58 already this week leaves room for 2', async () => {
    const cited = Array.from({ length: 5 }, (_, i) => ({ url: `https://site${i}.example/page`, domain: `site${i}.example`, answers: 5 - i }))
    const { deps, saved } = setup({ cited, weekly: 58 })
    const result = await checkOutreachPages(SCOPE, RUN, deps)
    expect(result).toEqual({ checked: 2, skipped: 0, deferred: 0, ceilingReached: true })
    expect(saved.map(row => row.url)).toEqual(['https://site0.example/page', 'https://site1.example/page'])
    expect(deps.readPage).toHaveBeenCalledTimes(2)
    expect(deps.judge).toHaveBeenCalledTimes(2)
    expect(deps.pageChecksThisWeek).toHaveBeenCalledWith(deps.sql, SCOPE, '2026-12-14')
  })

  it('checks nothing when the weekly count cannot be read (fails closed)', async () => {
    const { deps, saved } = setup({ weekly: null })
    const result = await checkOutreachPages(SCOPE, RUN, deps)
    expect(result).toEqual({ checked: 0, skipped: 0, deferred: 0, ceilingReached: true })
    expect(deps.readPage).not.toHaveBeenCalled()
    expect(deps.judge).not.toHaveBeenCalled()
    expect(saved).toEqual([])
  })

  it('records owned, competitor and homepage citations with no fetch and no model call', async () => {
    const { deps, saved } = setup({ cited: [
      { url: 'https://shop.acme.example/pricing', domain: 'acme.example', answers: 4 },
      { url: 'https://rival.example/features', domain: 'rival.example', answers: 3 },
      { url: 'https://news.example/', domain: 'news.example', answers: 2 },
    ] })
    const result = await checkOutreachPages(SCOPE, RUN, deps)
    expect(deps.readPage).not.toHaveBeenCalled()
    expect(deps.judge).not.toHaveBeenCalled()
    expect(result).toEqual({ checked: 0, skipped: 3, deferred: 0, ceilingReached: false })
    expect(deps.claimPageCheckSlot).not.toHaveBeenCalled()
    expect(deps.robots).not.toHaveBeenCalled()
    // Never read, so never a verdict (M4): their own outcome, no page type, no brand answer.
    expect(saved.map(({ url, outcome, pageType, brandNamed, competitorsNamed }) => ({ url, outcome, pageType, brandNamed, competitorsNamed }))).toEqual([
      { url: 'https://shop.acme.example/pricing', outcome: 'skipped', pageType: null, brandNamed: null, competitorsNamed: [] },
      { url: 'https://rival.example/features', outcome: 'skipped', pageType: null, brandNamed: null, competitorsNamed: [] },
      { url: 'https://news.example/', outcome: 'skipped', pageType: null, brandNamed: null, competitorsNamed: [] },
    ])
  })

  it('does not count skipped citations against the weekly ceiling', async () => {
    const { deps } = setup({ weekly: 59, cited: [
      { url: 'https://acme.example/a', domain: 'acme.example', answers: 9 },
      { url: 'https://third.example/list', domain: 'third.example', answers: 3 },
      { url: 'https://fourth.example/list', domain: 'fourth.example', answers: 1 },
    ] })
    expect(await checkOutreachPages(SCOPE, RUN, deps)).toEqual({ checked: 1, skipped: 1, deferred: 0, ceilingReached: true })
  })

  it('saves nothing for a deferred read, so the page is retried', async () => {
    const { deps, saved } = setup({ page: url => (url.includes('reviews') ? { outcome: 'error', deferred: true } : read()) })
    const result = await checkOutreachPages(SCOPE, RUN, deps)
    expect(result).toEqual({ checked: 1, skipped: 0, deferred: 1, ceilingReached: false })
    expect(saved.map(row => row.url)).toEqual(['https://blog.example/crm-guide'])
  })

  it('saves an unread page with no verdict and never a brand-not-named', async () => {
    const { deps, saved } = setup({ page: url => (url.includes('reviews') ? { outcome: 'blocked' } : { outcome: 'disallowed' }) })
    await checkOutreachPages(SCOPE, RUN, deps)
    expect(deps.judge).not.toHaveBeenCalled()
    expect(saved.map(({ outcome, pageType, brandNamed, competitorsNamed }) => ({ outcome, pageType, brandNamed, competitorsNamed }))).toEqual([
      { outcome: 'blocked', pageType: null, brandNamed: null, competitorsNamed: [] },
      { outcome: 'disallowed', pageType: null, brandNamed: null, competitorsNamed: [] },
    ])
  })

  it('saves a judge that throws as an error row with no verdict, never brand-not-named', async () => {
    const judge = vi.fn(async () => { throw new Error('page judge returned an unreadable verdict') })
    const { deps, saved } = setup({ judge })
    const result = await checkOutreachPages(SCOPE, RUN, deps)
    expect(saved.map(({ url, outcome, pageType, brandNamed, competitorsNamed, excerpt, model }) => ({ url, outcome, pageType, brandNamed, competitorsNamed, excerpt, model }))).toEqual([
      { url: 'https://reviews.example/best-crm', outcome: 'error', pageType: null, brandNamed: null, competitorsNamed: [], excerpt: null, model: null },
      { url: 'https://blog.example/crm-guide', outcome: 'error', pageType: null, brandNamed: null, competitorsNamed: [], excerpt: null, model: null },
    ])
    expect(result).toEqual({ checked: 2, skipped: 0, deferred: 0, ceilingReached: false })
  })

  it('counts a failed judge call against the weekly ceiling', async () => {
    const judge = vi.fn(async () => { throw new Error('model down') })
    const cited = Array.from({ length: 4 }, (_, i) => ({ url: `https://site${i}.example/page`, domain: `site${i}.example`, answers: 1 }))
    const { deps } = setup({ cited, weekly: 58, judge })
    expect(await checkOutreachPages(SCOPE, RUN, deps)).toEqual({ checked: 2, skipped: 0, deferred: 0, ceilingReached: true })
    expect(judge).toHaveBeenCalledTimes(2)
  })

  it('asks robots.txt before claiming a slot: an unreadable robots.txt claims nothing and saves nothing (R7)', async () => {
    const { deps, saved } = setup({ weekly: 59, robots: url => (url.includes('reviews') ? 'unreadable' : 'allowed') })
    expect(await checkOutreachPages(SCOPE, RUN, deps)).toEqual({ checked: 1, skipped: 0, deferred: 1, ceilingReached: false })
    expect(deps.claimPageCheckSlot).toHaveBeenCalledTimes(1)
    expect(vi.mocked(deps.readPage).mock.calls.map(([url]) => url)).toEqual(['https://blog.example/crm-guide'])
    expect(saved.map(row => row.url)).toEqual(['https://blog.example/crm-guide'])
    expect(deps.robots).toHaveBeenCalledWith('https://reviews.example/best-crm', deps.robotsFetcher, expect.any(Map))
  })

  it('records a robots-disallowed page with no slot, no read and no model call', async () => {
    const { deps, saved } = setup({ robots: url => (url.includes('reviews') ? 'disallowed' : 'allowed') })
    expect(await checkOutreachPages(SCOPE, RUN, deps)).toEqual({ checked: 2, skipped: 0, deferred: 0, ceilingReached: false })
    expect(deps.claimPageCheckSlot).toHaveBeenCalledTimes(1)
    expect(vi.mocked(deps.readPage).mock.calls.map(([url]) => url)).toEqual(['https://blog.example/crm-guide'])
    expect(saved.find(row => row.url.includes('reviews'))).toMatchObject({ outcome: 'disallowed', pageType: null, brandNamed: null })
  })

  it('a redirect hop that defers after the slot was claimed saves nothing; that slot stays spent', async () => {
    const { deps, saved } = setup({ weekly: 59, page: url => (url.includes('reviews') ? { outcome: 'error', deferred: true } : read()) })
    expect(await checkOutreachPages(SCOPE, RUN, deps)).toEqual({ checked: 0, skipped: 0, deferred: 1, ceilingReached: true })
    expect(saved).toEqual([])
  })

  it(`reads at most ${OUTREACH_PAGE_CHECK_CONCURRENCY} pages at once, each behind its own slot claim`, async () => {
    const cited = Array.from({ length: 12 }, (_, i) => ({ url: `https://site${i}.example/page`, domain: `site${i}.example`, answers: 12 - i }))
    let inFlight = 0, peak = 0
    const { deps, saved } = setup({ cited, weekly: 52, page: async () => {
      inFlight++; peak = Math.max(peak, inFlight)
      await new Promise(resolve => setTimeout(resolve, 5))
      inFlight--
      return read()
    } })
    const result = await checkOutreachPages(SCOPE, RUN, deps)
    expect(peak).toBe(OUTREACH_PAGE_CHECK_CONCURRENCY)
    expect(result).toEqual({ checked: 8, skipped: 0, deferred: 0, ceilingReached: true })
    expect(saved).toHaveLength(8)
    expect(deps.readPage).toHaveBeenCalledTimes(8)
  })

  it('finishes the other reads and then rethrows when one save fails', async () => {
    const cited = Array.from({ length: 6 }, (_, i) => ({ url: `https://site${i}.example/page`, domain: `site${i}.example`, answers: 6 - i }))
    const { deps } = setup({ cited })
    vi.mocked(deps.upsertPageCheck).mockRejectedValueOnce(new Error('db down'))
    await expect(checkOutreachPages(SCOPE, RUN, deps)).rejects.toThrow('db down')
    // No new page is started once a save has failed.
    expect(vi.mocked(deps.readPage).mock.calls.length).toBeLessThan(6)
  })

  it('claims each slot before any fetch: a refused claim means no read and no model call', async () => {
    const { deps } = setup()
    vi.mocked(deps.claimPageCheckSlot).mockResolvedValue(false)
    expect(await checkOutreachPages(SCOPE, RUN, deps)).toEqual({ checked: 0, skipped: 0, deferred: 0, ceilingReached: true })
    // Both pages are in flight at once, so each asked for its own slot; neither was read.
    expect(deps.claimPageCheckSlot).toHaveBeenCalledTimes(2)
    expect(deps.claimPageCheckSlot).toHaveBeenCalledWith(deps.sql, SCOPE, '2026-12-14')
    expect(deps.readPage).not.toHaveBeenCalled()
    expect(deps.judge).not.toHaveBeenCalled()
  })

  it('only checks the URLs the store says need it (recheck window)', async () => {
    const { deps, saved } = setup({ needing: urls => urls.filter(url => url.includes('blog')) })
    await checkOutreachPages(SCOPE, RUN, deps)
    expect(deps.urlsNeedingCheck).toHaveBeenCalledWith(deps.sql, SCOPE, ['https://reviews.example/best-crm', 'https://blog.example/crm-guide'], NOW)
    expect(saved.map(row => row.url)).toEqual(['https://blog.example/crm-guide'])
  })

  it('does no I/O at all when the brand is no longer entitled', async () => {
    const { deps } = setup({ entitled: false })
    expect(await checkOutreachPages(SCOPE, RUN, deps)).toEqual({ checked: 0, skipped: 0, deferred: 0, ceilingReached: false })
    expect(deps.entitled).toHaveBeenCalledWith(SCOPE)
    for (const port of [deps.loadContext, deps.citedUrlsForRun, deps.urlsNeedingCheck, deps.pageChecksThisWeek, deps.claimPageCheckSlot, deps.upsertPageCheck, deps.readPage, deps.judge]) {
      expect(port).not.toHaveBeenCalled()
    }
  })

  it('gives every call its own robots cache, so an unreadable verdict never outlives the pass', async () => {
    const { deps } = setup()
    await checkOutreachPages(SCOPE, RUN, deps)
    await checkOutreachPages(SCOPE, RUN, deps)
    const caches = vi.mocked(deps.readPage).mock.calls.map(([, readDeps]) => readDeps.robotsCache)
    expect(caches).toHaveLength(4)
    expect(caches[0]).toBe(caches[1])
    expect(caches[2]).toBe(caches[3])
    expect(caches[0]).not.toBe(caches[2])
  })

  it('stops claiming before the deadline and leaves the rest unsaved for the next pass', async () => {
    let clock = Date.parse('2026-12-16T03:00:00Z')
    const cited = Array.from({ length: 10 }, (_, i) => ({ url: `https://site${i}.example/page`, domain: `site${i}.example`, answers: 10 - i }))
    // The first wave starts with 25 s left (enough headroom); each read then takes 10 s.
    const { deps, saved } = setup({ cited, deadlineAt: clock + 25_000, now: () => new Date(clock), page: async () => {
      await Promise.resolve(); clock += 10_000; return read()
    } })
    const result = await checkOutreachPages(SCOPE, RUN, deps)
    expect(saved).toHaveLength(OUTREACH_PAGE_CHECK_CONCURRENCY)
    expect(result.checked).toBe(OUTREACH_PAGE_CHECK_CONCURRENCY)
    expect(deps.claimPageCheckSlot).toHaveBeenCalledTimes(OUTREACH_PAGE_CHECK_CONCURRENCY)
  })

  it('bounds the read and the judge by the time left, keeping the save reserve', async () => {
    let clock = Date.parse('2026-12-16T03:00:00Z')
    const deadlineAt = clock + 40_000
    const judge = vi.fn(async (_input: Parameters<PageCheckDeps['judge']>[0]) => ({
      pageType: 'listicle' as const, competitorsNamed: [], brandNamed: false, excerpt: 'x', model: 'm', costUsd: null }))
    const { deps, saved } = setup({ cited: [{ url: 'https://reviews.example/best-crm', domain: 'reviews.example', answers: 1 }],
      deadlineAt, now: () => new Date(clock), judge, page: async () => { clock += 10_000; return read() } })
    await checkOutreachPages(SCOPE, RUN, deps)
    const readTimeout = vi.mocked(deps.readPage).mock.calls[0][1].timeoutMs!
    expect(readTimeout).toBeGreaterThan(0)
    expect(readTimeout).toBeLessThanOrEqual(40_000 - PAGE_CHECK_SAVE_RESERVE_MS)
    const judgeTimeout = judge.mock.calls[0][0].timeoutMs!
    expect(judgeTimeout).toBeGreaterThan(0)
    expect(judgeTimeout).toBeLessThanOrEqual(30_000 - PAGE_CHECK_SAVE_RESERVE_MS)
    expect(saved[0]).toMatchObject({ outcome: 'read' })
  })

  it('saves error and never starts the judge when too little time is left after the read', async () => {
    let clock = Date.parse('2026-12-16T03:00:00Z')
    const { deps, saved } = setup({ cited: [{ url: 'https://reviews.example/best-crm', domain: 'reviews.example', answers: 1 }],
      deadlineAt: clock + 25_000, now: () => new Date(clock), page: async () => { clock += 18_000; return read('Slow page') } })
    const result = await checkOutreachPages(SCOPE, RUN, deps)
    expect(deps.judge).not.toHaveBeenCalled()
    expect(saved).toEqual([expect.objectContaining({ url: 'https://reviews.example/best-crm', outcome: 'error', pageType: null,
      brandNamed: null, competitorsNamed: [], title: 'Slow page', model: null })])
    expect(result).toEqual({ checked: 1, skipped: 0, deferred: 0, ceilingReached: false })
  })

  it('claims no slot when a slow robots.txt eats the time left', async () => {
    let clock = Date.parse('2026-12-16T03:00:00Z')
    const { deps, saved } = setup({ cited: [{ url: 'https://reviews.example/best-crm', domain: 'reviews.example', answers: 1 }],
      deadlineAt: clock + 25_000, now: () => new Date(clock) })
    vi.mocked(deps.robots).mockImplementation(async () => { clock += 8_000; return 'allowed' })
    await checkOutreachPages(SCOPE, RUN, deps)
    expect(deps.robots).toHaveBeenCalledTimes(1)
    expect(deps.claimPageCheckSlot).not.toHaveBeenCalled()
    expect(deps.readPage).not.toHaveBeenCalled()
    expect(saved).toEqual([])
  })

  it('propagates a failed save rather than reporting success', async () => {
    const { deps } = setup()
    vi.mocked(deps.upsertPageCheck).mockRejectedValueOnce(new Error('db down'))
    await expect(checkOutreachPages(SCOPE, RUN, deps)).rejects.toThrow('db down')
  })
})

describe('the daily Pulse cron', () => {
  it('runs the outreach page-check sweep in repair mode only, within the consumer deadline', async () => {
    vi.resetModules()
    const sweep = vi.fn(async () => ({ runs: 1, checked: 2, skipped: 0, deferred: 0, failures: 0 }))
    const consume = vi.fn(async () => ({ outcome: 'complete', hasDue: false, nextRunCursor: null, enqueue: undefined }))
    vi.doMock('@/lib/outreach/page-checks', () => ({ sweepOutreachPageChecks: sweep }))
    vi.doMock('@/lib/pulse/runs/worker', () => ({ consumeDuePulseWork: consume }))
    vi.doMock('@/lib/pulse/runs/dispatch', () => ({ readRepairCursor: async () => null, readWeeklyEnqueue: async () => null, saveWeeklyEnqueue: async () => {} }))
    vi.doMock('@/lib/cron/recordRun', () => ({ startCronRun: async () => 'run-1', finishCronRun: async () => {} }))
    const { runLedgerCron } = await import('@/lib/pulse/runs/cron')
    const repair = await runLedgerCron(new URL('https://app.test/api/cron/pulse?mode=repair'), 'secret-secret-secret')
    expect(sweep).toHaveBeenCalledTimes(1)
    const [[{ deadlineAt }]] = sweep.mock.calls as unknown as [[{ deadlineAt: number }]]
    expect((consume.mock.calls[0] as unknown as [{ deadlineAt: number }])[0].deadlineAt).toBe(deadlineAt)
    expect(await repair.json()).toMatchObject({ outreachPageChecks: { runs: 1, checked: 2 } })
    await runLedgerCron(new URL('https://app.test/api/cron/pulse'), 'secret-secret-secret')
    expect(sweep).toHaveBeenCalledTimes(1)
  })
})
