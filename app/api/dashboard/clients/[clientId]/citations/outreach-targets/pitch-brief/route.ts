import { getProfile } from '@/lib/auth'
import { db } from '@/lib/db'
import { isFeatureEnabled } from '@/lib/flags'
import { loadPitchBrief, parsePitchBrief, savePitchBrief } from '@/lib/outreach/pitch-brief'
import { resolveCommercialEntitlement } from '@/lib/tier'

export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NO_STORE = { 'Cache-Control': 'no-store' }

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
    return { ok: false, error: Response.json({ error: 'Pitch brief lookup failed' }, { status: 503 }) }
  }
}

export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const g = await gate(params)
  if (!g.ok) return g.error
  try {
    return Response.json({ brief: await loadPitchBrief(g.sql, g.scope) }, { headers: NO_STORE })
  } catch {
    return Response.json({ error: 'Pitch brief lookup failed' }, { status: 503 })
  }
}

export async function PUT(req: Request, { params }: Params): Promise<Response> {
  const g = await gate(params)
  if (!g.ok) return g.error
  let input: unknown
  try { input = await req.json() } catch {
    return Response.json({ error: 'INVALID_BRIEF', field: 'offer' }, { status: 400 })
  }
  const parsed = parsePitchBrief(input)
  if (!parsed.ok) return Response.json({ error: 'INVALID_BRIEF', field: parsed.field }, { status: 400 })
  try {
    const brief = await savePitchBrief(g.sql, g.scope, g.profile.id, parsed.value)
    return Response.json({ brief }, { headers: NO_STORE })
  } catch {
    // A 2xx must mean the write happened.
    return Response.json({ error: 'Pitch brief save failed' }, { status: 503 })
  }
}
