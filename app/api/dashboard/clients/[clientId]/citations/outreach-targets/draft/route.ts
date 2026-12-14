import { getProfile } from '@/lib/auth'
import { db } from '@/lib/db'
import { isFeatureEnabled } from '@/lib/flags'
import { normalizeCitationUrl } from '@/lib/citations/normalize'
import { draftPitch, PITCH_DRAFT_BUDGET_MS, setPitchTargetDismissed } from '@/lib/outreach/pitch-draft'
import { PitchDraftEditError, updatePitchDraft, type PitchDraftChange } from '@/lib/outreach/pitch-store'
import { resolveCommercialEntitlement } from '@/lib/tier'

export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NO_STORE = { 'Cache-Control': 'no-store' }
const ACTIONS = new Set(['pitch', 'unpitch'])
const TEXT_FIELDS = ['subject', 'body', 'contactEmail'] as const

type Params = { params: Promise<{ clientId: string }> }

/** Auth → entitlement → malformed id → ownership, the order of the targets route. */
type Gate =
  | { ok: false; error: Response }
  | { ok: true; sql: ReturnType<typeof db>; profile: NonNullable<Awaited<ReturnType<typeof getProfile>>>; scope: { accountId: string; clientId: string } }

async function gate(params: Params['params']): Promise<Gate> {
  const { clientId } = await params
  // Not wrapped: a session-store outage must surface as a 500, not a 401.
  const profile = await getProfile()
  if (!profile) return { ok: false, error: Response.json({ error: 'Unauthorized' }, { status: 401 }) }
  const { features } = resolveCommercialEntitlement(profile.accounts)
  if (!(isFeatureEnabled('citation_outreach') && features.citation_outreach)) {
    return { ok: false, error: Response.json({ error: 'CITATION_OUTREACH_UNAVAILABLE' }, { status: 403 }) }
  }
  if (!UUID_RE.test(clientId)) return { ok: false, error: Response.json({ error: 'Not found' }, { status: 404 }) }
  try {
    const sql = db()
    const owned = await sql`select id from clients where id = ${clientId}::uuid and account_id = ${profile.account_id} limit 1`
    if (!owned[0]) return { ok: false, error: Response.json({ error: 'Not found' }, { status: 404 }) }
    return { ok: true, sql, profile, scope: { accountId: profile.account_id, clientId } }
  } catch {
    // A failed lookup must never read as "not yours".
    return { ok: false, error: Response.json({ error: 'Pitch draft lookup failed' }, { status: 503 }) }
  }
}

const readBody = async (req: Request): Promise<Record<string, unknown>> => {
  try {
    const b: unknown = await req.json()
    return b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

const STATUS = { NOT_A_TARGET: 404, PITCH_BRIEF_REQUIRED: 409, DRAFT_LIMIT_REACHED: 429, DRAFT_FAILED: 502 } as const

/** Drafts one pitch for one outreach target. Spends one of the brand's weekly draft attempts once past the brief check. */
export async function POST(req: Request, { params }: Params): Promise<Response> {
  const startedAt = Date.now()
  const g = await gate(params)
  if (!g.ok) return g.error
  const body = await readBody(req)
  const url = typeof body.url === 'string' ? body.url : ''
  try {
    const result = await draftPitch({ ...g.scope, actorId: g.profile.id }, url, { sql: g.sql, deadlineAt: startedAt + PITCH_DRAFT_BUDGET_MS })
    if (result.ok) return Response.json({ draft: result.draft, attemptsLeft: result.attemptsLeft }, { headers: NO_STORE })
    const payload = result.resetsAt ? { error: result.error, resetsAt: result.resetsAt } : { error: result.error }
    return Response.json(payload, { status: STATUS[result.error] })
  } catch {
    // A database failure, before or after the slot was claimed: never a 2xx.
    console.error('[outreach] pitch draft failed on a database step')
    return Response.json({ error: 'Pitch draft failed' }, { status: 503 })
  }
}

/**
 * Edits one draft (subject, body, address) or applies pitch / unpitch, answering `{ draft }`.
 * dismiss / restore belong to the target, not the draft: they work with or without a draft,
 * for a current target only (else 404 NOT_A_TARGET), and answer `{ url, dismissed }`. No slot is used.
 */
export async function PATCH(req: Request, { params }: Params): Promise<Response> {
  const g = await gate(params)
  if (!g.ok) return g.error
  const body = await readBody(req)
  const invalid = (field: string) => Response.json({ error: 'INVALID_DRAFT_EDIT', field }, { status: 400 })
  const url = normalizeCitationUrl(body.url)
  if (!url) return invalid('url')

  if (body.action === 'dismiss' || body.action === 'restore') {
    try {
      const result = await setPitchTargetDismissed({ ...g.scope, actorId: g.profile.id }, url, body.action === 'dismiss', { sql: g.sql })
      if (!result.ok) return Response.json({ error: result.error }, { status: 404 })
      return Response.json({ url: result.url, dismissed: result.dismissed }, { headers: NO_STORE })
    } catch {
      // A 2xx must mean the write happened.
      return Response.json({ error: 'Pitch target update failed' }, { status: 503 })
    }
  }

  let change: PitchDraftChange
  if ('action' in body) {
    if (typeof body.action !== 'string' || !ACTIONS.has(body.action)) return invalid('action')
    change = { action: body.action as 'pitch' | 'unpitch' }
  } else {
    const edit: Record<string, unknown> = {}
    for (const field of TEXT_FIELDS) if (field in body) edit[field] = body[field]
    if (Object.keys(edit).length === 0) return invalid('subject')
    // Types and lengths are checked by updatePitchDraft before any SQL.
    change = edit as PitchDraftChange
  }

  try {
    const draft = await updatePitchDraft(g.sql, g.scope, g.profile.id, url, change)
    if (!draft) return Response.json({ error: 'Not found' }, { status: 404 })
    return Response.json({ draft }, { headers: NO_STORE })
  } catch (error) {
    if (error instanceof PitchDraftEditError) return invalid(error.field)
    // A 2xx must mean the write happened.
    return Response.json({ error: 'Pitch draft update failed' }, { status: 503 })
  }
}
