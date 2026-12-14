/**
 * The most questions one client's bank may hold, and the most a weekly run will
 * scan.
 *
 * These must be the same number. `pulse/run` reads `order by id limit
 * MAX_PROMPTS`, so a bank larger than this is silently truncated — the excess is
 * never scanned, and `sov_score` ends up computed over an arbitrary
 * id-ordered subset while still being reported as the client's share of voice.
 * Nothing could exceed the limit while the bank was write-once at onboarding
 * (24 rows); restoring POST is what makes it reachable, so the producer's cap
 * and the writer's cap now come from here rather than from two constants that
 * could drift.
 *
 * Counted over all rows, not just active ones, so deactivating a question does
 * not free capacity that reactivating would then silently exceed.
 */
export const MAX_PROMPTS = 50

/**
 * Output-token limit for one Pulse platform answer. A cut-off answer
 * (finish_reason 'length') is discarded rather than stored, so the limit must
 * leave room for the whole answer: 500 cut off every Gemini 3.8 Flash answer
 * (a reasoning model, whose reasoning counts towards the limit) and some
 * web-searched answers that cite their sources (production, 2026-10-10).
 * Well under AISO_LLM_MAX_OUTPUT_TOKENS's default of 4000, which still clamps.
 */
export const PULSE_ANSWER_MAX_TOKENS = 1500

/**
 * Gemini 3.8 Flash thinks before it answers and its thinking counts towards
 * the limit: at 1500 it ran out mid-answer in 5 of 8 answers (production,
 * week 2026-10-05). Asking it to think less fixed the cut-offs but its answers
 * then stopped citing the search results, so it keeps its default thinking and
 * gets AISO_LLM_MAX_OUTPUT_TOKENS's default ceiling instead.
 */
export const PULSE_REASONING_ANSWER_MAX_TOKENS = 4000
const REASONING_PLATFORMS: ReadonlySet<string> = new Set(['gemini-flash'])

/** The answer limit for one platform. */
export function pulseAnswerMaxTokens(platform: string): number {
  return REASONING_PLATFORMS.has(platform) ? PULSE_REASONING_ANSWER_MAX_TOKENS : PULSE_ANSWER_MAX_TOKENS
}

/**
 * Retainer OS Q2 (Willy, 2026-11-06): at most 10 ACTIVE questions per brand.
 * Pulse asks every active question on every platform the plan grants each week,
 * so this is the weekly spend budget; the bank itself may still hold up to
 * `MAX_PROMPTS` rows (inactive ones cost nothing).
 *
 * Enforced on every write that can switch a question on (single add, single
 * edit, bulk apply, onboarding seed). Turning questions off is always allowed,
 * so a brand already above the budget before this rule is never blocked from
 * getting back under it, and nothing is ever deactivated behind the
 * operator's back.
 */
export const PULSE_ACTIVE_QUESTIONS_PER_BRAND = 10

/** Citation outreach targets: at most 10 active buying questions per brand (monitor questions are counted separately). */
export const OUTREACH_ACTIVE_QUESTIONS_PER_BRAND = 10
/** Web-searched outreach answer attempts per brand per week; the ceiling retries can never pass. */
export const OUTREACH_GROUNDED_ANSWERS_PER_BRAND_PER_WEEK = 30
/** Cited pages read and judged per brand per week. */
export const OUTREACH_PAGE_CHECKS_PER_BRAND_PER_WEEK = 60
/** A checked page is not read again for this many days. */
export const OUTREACH_PAGE_RECHECK_DAYS = 30
/** Characters of visible page text sent to the judge. */
export const OUTREACH_PAGE_TEXT_LIMIT = 12_000
/**
 * Fewest characters of visible text (title excluded) a page needs before it is judged.
 * Below this the page is empty or rendered by script, and is saved as `error`: a judge
 * shown nothing must never conclude "brand not named".
 */
export const OUTREACH_MIN_PAGE_TEXT = 200
/** Cited pages one page-check pass reads at once; each still claims its own weekly slot first. */
export const OUTREACH_PAGE_CHECK_CONCURRENCY = 4
/**
 * Time a page check keeps back from its deadline for saving the row, so the page
 * read and the judge are each bounded by what is left minus this reserve.
 */
export const PAGE_CHECK_SAVE_RESERVE_MS = 3_000
/** Least time (after the save reserve) worth starting the page judge with; less is saved as `error`. */
export const PAGE_CHECK_MIN_JUDGE_MS = 5_000
/** Longest stored excerpt of a judged page. */
export const OUTREACH_EXCERPT_LIMIT = 500
/** How long a fetched robots.txt verdict is reused. */
export const ROBOTS_CACHE_HOURS = 24
/** robots.txt user-agent token for outreach page reads. */
export const OUTREACH_USER_AGENT_TOKEN = 'AISO-Outreach'

/** Draft attempts per brand per week (a slot is never refunded); mirrored by migration 122's slot CHECK. */
export const OUTREACH_PITCH_DRAFTS_PER_BRAND_PER_WEEK = 20
/** "Draft the top N" targets. */
export const OUTREACH_PITCH_TOP_N = 5
/** Concurrent draft requests from the browser. */
export const OUTREACH_PITCH_CONCURRENCY = 2
export const OUTREACH_PITCH_SUBJECT_MAX = 200
export const OUTREACH_PITCH_BODY_MAX = 4000
export const OUTREACH_PITCH_FACTS_MAX_ENTRIES = 40
export const OUTREACH_PITCH_FACTS_MAX_CHARS = 6000
export const OUTREACH_PITCH_PROMPT_VERSION = '2026-12-14.v1'
