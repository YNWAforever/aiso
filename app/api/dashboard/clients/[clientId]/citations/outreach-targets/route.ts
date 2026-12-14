import { getProfile } from '@/lib/auth'
import { db } from '@/lib/db'
import { isFeatureEnabled } from '@/lib/flags'
import { loadPitchBrief } from '@/lib/outreach/pitch-brief'
import { loadDismissedUrls, loadPitchDrafts, pitchDraftAttemptsUsed } from '@/lib/outreach/pitch-store'
import { loadOutreachTargets } from '@/lib/outreach/targets'
import { currentScanWeek } from '@/lib/pulse/schedule'
import { OUTREACH_PITCH_DRAFTS_PER_BRAND_PER_WEEK, OUTREACH_PITCH_TOP_N } from '@/lib/pulse/limits'
import { resolveCommercialEntitlement } from '@/lib/tier'

export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DEFAULT_PAGE_SIZE = 50
const MAX_PAGE_SIZE = 100

const positiveInt = (value: string | null, fallback: number): number => {
  const n = Number(value)
  return value !== null && Number.isSafeInteger(n) && n >= 1 ? n : fallback
}

/**
 * Pages cited for this brand's buying questions, ranked as outreach targets.
 * Gate order is auth → entitlement (plan feature and flag) → ownership, all
 * before the targets query, so an unentitled caller cannot probe client ids.
 */
export async function GET(req: Request, { params }: { params: Promise<{ clientId: string }> }) {
  const { clientId } = await params
  // Not wrapped: a session-store outage must surface as a 500, not a 401.
  const profile = await getProfile()
  if (!profile) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const { features } = resolveCommercialEntitlement(profile.accounts)
  if (!(isFeatureEnabled('citation_outreach') && features.citation_outreach)) {
    return Response.json({ error: 'CITATION_OUTREACH_UNAVAILABLE' }, { status: 403 })
  }

  // A malformed id can name no client of ours: 404 before the ::uuid cast can throw (and read as 503).
  if (!UUID_RE.test(clientId)) return Response.json({ error: 'Not found' }, { status: 404 })

  const search = new URL(req.url).searchParams
  const page = positiveInt(search.get('page'), 1)
  const pageSize = Math.min(positiveInt(search.get('pageSize'), DEFAULT_PAGE_SIZE), MAX_PAGE_SIZE)

  try {
    const sql = db()
    const owned = await sql`select id from clients where id = ${clientId}::uuid and account_id = ${profile.account_id} limit 1`
    // 404, not 403: the id came from the caller.
    if (!owned[0]) return Response.json({ error: 'Not found' }, { status: 404 })

    const result = await loadOutreachTargets(sql, { accountId: profile.account_id, clientId })
    // Earned targets show even when every buying question is paused.
    const state = result.targets.length > 0 ? 'ready'
      : result.activeQuestions === 0 ? 'no_questions'
      : result.runsCompleted === 0 ? 'no_runs'
      : 'nothing_cited'
    const start = (page - 1) * pageSize
    const pageTargets = result.targets.slice(start, start + pageSize)
    const scope = { accountId: profile.account_id, clientId }
    const pageUrls = pageTargets.map(x => x.url)
    const [drafts, dismissed, brief, used] = await Promise.all([
      loadPitchDrafts(sql, scope, pageUrls),
      loadDismissedUrls(sql, scope, pageUrls),
      loadPitchBrief(sql, scope),
      // Only the count degrades: it is a hint, not core data.
      pitchDraftAttemptsUsed(sql, scope, currentScanWeek(new Date())).catch(() => null),
    ])
    return Response.json({
      state,
      weeks: result.weeks,
      activeQuestions: result.activeQuestions,
      total: result.targets.length,
      page,
      pageSize,
      targets: pageTargets.map(x => ({ ...x, draft: drafts.get(x.url) ?? null, dismissed: dismissed.has(x.url) })),
      pitch: {
        briefVersion: brief?.version ?? null,
        attemptsLeft: used === null ? null : Math.max(0, OUTREACH_PITCH_DRAFTS_PER_BRAND_PER_WEEK - used),
        topN: OUTREACH_PITCH_TOP_N,
      },
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    // A failed lookup must never read as "not yours".
    return Response.json({ error: 'Outreach targets lookup failed' }, { status: 503 })
  }
}
