import 'server-only'
import { db } from '@/lib/db'
import { normalizeCitationUrl, registrableDomain } from '@/lib/citations/normalize'
import { createPublicUrlFetcher, fetchPublicUrl } from '@/lib/security/public-url'
import { OUTREACH_MIN_PAGE_TEXT, OUTREACH_PITCH_DRAFTS_PER_BRAND_PER_WEEK } from '@/lib/pulse/limits'
import { currentScanWeek } from '@/lib/pulse/schedule'
import type { PulseScope } from '@/lib/pulse/runs/schema'
import { listAgentUsableSources, type SourceScope } from '@/lib/sources/store'
import { loadOutreachTargets } from '@/lib/outreach/targets'
import { loadPageCheckContext } from '@/lib/outreach/page-check-store'
import { readCitedPage, type ReadCitedPageDeps, type ReadCitedPageResult } from '@/lib/outreach/page-fetch'
import { robotsVerdict } from '@/lib/outreach/robots'
import { discoverContact } from '@/lib/outreach/pitch-contact'
import { loadPitchBrief } from '@/lib/outreach/pitch-brief'
import { pitchLanguage, trimFacts, writePitch, type PitchFact } from '@/lib/outreach/pitch-writer'
import { claimPitchDraftSlot, pitchDraftAttemptsUsed, savePitchDraft, setTargetDismissed, type PitchDraft } from '@/lib/outreach/pitch-store'

type Sql = ReturnType<typeof db>

// One request makes one draft for one outreach target (spec §3). Every database
// failure throws, so the route answers 5xx and never a 2xx over a lost write.

/** The route stops starting new work this long after the request began. */
export const PITCH_DRAFT_BUDGET_MS = 45_000
/** No target read is started with less than this left: the contact page and the writer still need time. */
const READ_HEADROOM_MS = 25_000
const READ_TIMEOUT_MS = 15_000
/** Kept back from the contact page for the writer and the save. */
const CONTACT_RESERVE_MS = 15_000
const CONTACT_TIMEOUT_MS = 10_000
/** Kept back from the writer for the save. */
const SAVE_RESERVE_MS = 3_000
const WEEK_MS = 7 * 24 * 60 * 60 * 1000

export type DraftPitchResult =
  | { ok: true; draft: PitchDraft; attemptsLeft: number }
  | { ok: false; error: 'NOT_A_TARGET' | 'PITCH_BRIEF_REQUIRED' | 'DRAFT_LIMIT_REACHED' | 'DRAFT_FAILED'; resetsAt?: string }

export type DraftPitchDeps = {
  sql: Sql
  now: () => Date
  loadTargets: typeof loadOutreachTargets
  loadContext: typeof loadPageCheckContext
  loadBrief: typeof loadPitchBrief
  loadFacts: (scope: SourceScope) => Promise<PitchFact[]>
  claimSlot: typeof claimPitchDraftSlot
  attemptsUsed: typeof pitchDraftAttemptsUsed
  readPage: typeof readCitedPage
  readDeps: ReadCitedPageDeps
  discoverContact: typeof discoverContact
  writePitch: (input: Parameters<typeof writePitch>[0]) => ReturnType<typeof writePitch>
  saveDraft: typeof savePitchDraft
  /** Epoch ms. Defaults to request start + PITCH_DRAFT_BUDGET_MS. */
  deadlineAt: number
}

/** Approved, agent-usable facts only: listAgentUsableSources is the one enforcement point. */
async function loadApprovedFacts(scope: SourceScope): Promise<PitchFact[]> {
  const sources = await listAgentUsableSources(scope)
  return sources.flatMap(s => (s.current?.entries ?? []).map(e => ({ sourceLabel: s.label, question: e.question, answer: e.answer })))
}

/** The page reader with piece 1's guards: public-URL fetcher, robots.txt on every hop, a fresh cache per request. */
function productionReadDeps(): ReadCitedPageDeps {
  return {
    fetcherFor: beforeRequest => createPublicUrlFetcher({ beforeRequest, reportFinalUrl: true }),
    robotsFetcher: fetchPublicUrl,
    robots: robotsVerdict,
    robotsCache: new Map(),
  }
}

/** The language of one buying question, read through its brand so another account's question is never read. */
export async function questionLanguage(sql: Sql, scope: PulseScope, promptId: string): Promise<string | null> {
  const [row] = await sql`
    select p.language from prompt_bank p join clients c on c.id = p.client_id
    where p.id = ${promptId}::uuid and c.id = ${scope.clientId}::uuid and c.account_id = ${scope.accountId}
    limit 1
  `
  const language = (row as { language?: unknown } | undefined)?.language
  return typeof language === 'string' ? language : null
}

const hostOf = (domain: string): string => {
  try { return domain.includes('://') ? new URL(domain).hostname : domain } catch { return domain }
}

type PageContext = NonNullable<Awaited<ReturnType<typeof loadPageCheckContext>>>

/** True when the URL sits on the brand's or a current competitor's registrable domain. */
function isExcludedDomain(url: string, context: PageContext): boolean {
  const domain = registrableDomain(new URL(url).hostname)
  return [...context.ownedDomains, ...context.competitors.flatMap(c => c.domains)]
    .filter(Boolean)
    .some(dom => registrableDomain(hostOf(dom)) === domain)
}

type TargetCheckDeps = Pick<DraftPitchDeps, 'sql' | 'now' | 'loadTargets' | 'loadContext'>

/**
 * The normalized URL when it is a current outreach target of this brand: inside piece 1's
 * window, returned by loadOutreachTargets, and not on the brand's or a current competitor's
 * registrable domain (re-validated now, not trusted from the stored check). Null otherwise.
 */
export async function currentTargetUrl(scope: PulseScope, url: unknown, d: TargetCheckDeps): Promise<string | null> {
  const normalized = normalizeCitationUrl(url)
  if (!normalized) return null
  const [{ targets }, context] = await Promise.all([d.loadTargets(d.sql, scope, d.now()), d.loadContext(d.sql, scope)])
  if (!context || !targets.some(t => t.url === normalized)) return null
  return isExcludedDomain(normalized, context) ? null : normalized
}

export type DismissTargetResult = { ok: true; url: string; dismissed: boolean } | { ok: false; error: 'NOT_A_TARGET' }

/**
 * Dismisses or restores one current target, whether or not it has a draft. No slot is
 * used. Database failures throw.
 */
export async function setPitchTargetDismissed(
  scope: PulseScope & { actorId: string },
  url: unknown,
  dismissed: boolean,
  deps: Partial<TargetCheckDeps & { setDismissed: typeof setTargetDismissed }> = {},
): Promise<DismissTargetResult> {
  const brandScope: PulseScope = { accountId: scope.accountId, clientId: scope.clientId }
  const d = {
    now: () => new Date(),
    loadTargets: loadOutreachTargets,
    loadContext: loadPageCheckContext,
    setDismissed: setTargetDismissed,
    ...deps,
    sql: deps.sql ?? db(),
  }
  const target = await currentTargetUrl(brandScope, url, d)
  if (!target) return { ok: false, error: 'NOT_A_TARGET' }
  await d.setDismissed(d.sql, brandScope, scope.actorId, target, dismissed)
  return { ok: true, url: target, dismissed }
}

/**
 * Drafts one pitch, stopping at the first failure:
 * target check → brief → weekly slot (never refunded) → target read (unless robots
 * disallowed it, or too little time is left) → contact discovery → facts and language
 * → one model call → save. A writer failure saves nothing, so any earlier draft stays.
 */
export async function draftPitch(
  scope: PulseScope & { actorId: string },
  url: string,
  deps: Partial<DraftPitchDeps> = {},
): Promise<DraftPitchResult> {
  const now = deps.now ?? (() => new Date())
  const startedAt = now().getTime()
  const d: DraftPitchDeps = {
    now,
    loadTargets: loadOutreachTargets,
    loadContext: loadPageCheckContext,
    loadBrief: loadPitchBrief,
    loadFacts: loadApprovedFacts,
    claimSlot: claimPitchDraftSlot,
    attemptsUsed: pitchDraftAttemptsUsed,
    readPage: readCitedPage,
    discoverContact,
    writePitch: input => writePitch(input),
    saveDraft: savePitchDraft,
    ...deps,
    readDeps: deps.readDeps ?? productionReadDeps(),
    sql: deps.sql ?? db(),
    deadlineAt: deps.deadlineAt ?? startedAt + PITCH_DRAFT_BUDGET_MS,
  }
  const brandScope: PulseScope = { accountId: scope.accountId, clientId: scope.clientId }
  const left = () => d.deadlineAt - d.now().getTime()

  // 1–2. A current target, re-validated against today's brand and competitor domains.
  const normalized = normalizeCitationUrl(url)
  if (!normalized) return { ok: false, error: 'NOT_A_TARGET' }
  const [{ targets }, context] = await Promise.all([d.loadTargets(d.sql, brandScope, d.now()), d.loadContext(d.sql, brandScope)])
  const target = targets.find(t => t.url === normalized)
  if (!target || !context || isExcludedDomain(normalized, context)) return { ok: false, error: 'NOT_A_TARGET' }

  // 3. Brief.
  const brief = await d.loadBrief(d.sql, brandScope)
  if (!brief) return { ok: false, error: 'PITCH_BRIEF_REQUIRED' }

  // 4. Slot, before any fetch or model call.
  const week = currentScanWeek(d.now())
  if (!(await d.claimSlot(d.sql, brandScope, week))) {
    return { ok: false, error: 'DRAFT_LIMIT_REACHED', resetsAt: new Date(Date.parse(`${week}T00:00:00Z`) + WEEK_MS).toISOString() }
  }

  // 5. Re-read the page. A robots-disallowed page is never fetched.
  let read: ReadCitedPageResult | null = null
  if (target.outcome !== 'disallowed' && left() >= READ_HEADROOM_MS) {
    read = await d.readPage(normalized, { ...d.readDeps, extract: 'links', timeoutMs: Math.max(1, Math.min(READ_TIMEOUT_MS, left() - READ_HEADROOM_MS)) })
  }
  const readText = read?.outcome === 'read' ? read.text : null
  // A short page still feeds contact discovery, but is too thin to pitch from.
  const pageRead = readText !== null && readText.length >= OUTREACH_MIN_PAGE_TEXT
  const pageText = pageRead ? readText : null

  // 6. Contact address. The contact page gets what is left after the writer's reserve.
  const contactDeadline = d.deadlineAt - CONTACT_RESERVE_MS
  const contact = await d.discoverContact({ url: normalized, read }, {
    readPage: d.readPage,
    readDeps: { ...d.readDeps, timeoutMs: Math.max(1, Math.min(CONTACT_TIMEOUT_MS, contactDeadline - d.now().getTime())) },
    deadlineAt: contactDeadline,
    now: () => d.now().getTime(),
  })

  // 7. Facts (best effort) and language.
  let facts: PitchFact[] = []
  try {
    facts = trimFacts(await d.loadFacts(scope))
  } catch {
    console.error('[outreach] approved facts could not be read; drafting without them')
  }
  const firstQuestion = target.questions[0]?.id
  const language = pitchLanguage({
    pageLang: read?.outcome === 'read' ? read.lang ?? null : null,
    pageText: readText,
    questionLanguage: firstQuestion ? await questionLanguage(d.sql, brandScope, firstQuestion) : null,
  })

  // 8. One model call. A failure saves nothing; with no time to write and save, none is made.
  if (left() <= SAVE_RESERVE_MS) return { ok: false, error: 'DRAFT_FAILED' }
  let written: Awaited<ReturnType<typeof writePitch>>
  try {
    written = await d.writePitch({
      brand: context.brand.name,
      brief,
      facts,
      target: {
        url: normalized,
        domain: target.domain,
        title: target.title ?? (read?.outcome === 'read' ? read.title : null),
        pageType: target.pageType,
        competitorsNamed: target.competitorsNamed,
        questions: target.questions.map(q => q.question),
        excerpt: target.excerpt,
        pageText,
      },
      language,
      timeoutMs: Math.max(1, left() - SAVE_RESERVE_MS),
    })
  } catch {
    return { ok: false, error: 'DRAFT_FAILED' }
  }

  // 9. Save; a failure throws (503).
  const draft = await d.saveDraft(d.sql, brandScope, {
    url: normalized,
    contactEmail: contact?.email ?? null,
    contactSource: contact?.source ?? null,
    contactFoundOn: contact?.foundOn ?? null,
    subject: written.subject,
    body: written.body,
    language: written.language,
    usedClaims: written.usedClaims,
    briefVersion: brief.version,
    pageRead,
    model: written.model,
    costUsd: written.costUsd,
  })
  // This request's slot is spent, so an unreadable count reports none left rather than a guess.
  const used = await d.attemptsUsed(d.sql, brandScope, week)
  const attemptsLeft = Math.max(0, OUTREACH_PITCH_DRAFTS_PER_BRAND_PER_WEEK - (used ?? OUTREACH_PITCH_DRAFTS_PER_BRAND_PER_WEEK))
  return { ok: true, draft, attemptsLeft }
}
