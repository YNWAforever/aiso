import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { matchesCronSecret } from '@/lib/security/cron-secret'
import { cronSecret, markCompleteIfAllPresent, type AgentRequirements } from '@/lib/agents'

export const dynamic = 'force-dynamic'

type Competitor = {
  platform: string
  competitorDomain: string
  competitorName?: string
  mentionRate: number
  yourRate: number
  gapAnalysis: string
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ clientId: string }> },
) {
  const { clientId } = await params

  const secret = cronSecret()
  if (!secret) {
    console.error('[agents/competitors] CRON_SECRET is unset or shorter than 16 characters')
    return NextResponse.json({ error: 'Server misconfiguration' }, { status: 500 })
  }
  if (!matchesCronSecret(req.headers.get('x-cron-secret'), secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let body: { scanId?: string; competitors?: Competitor[] }
  try {
    const parsed = await req.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    }
    body = parsed
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }
  const { scanId, competitors } = body
  if (!scanId || !Array.isArray(competitors)) {
    return NextResponse.json({ error: 'scanId and competitors array required' }, { status: 400 })
  }

  const sql = db()

  // Scoped to both scanId and the URL's clientId — the pre-fence version only
  // checked scanId, so a stale/wrong client mapping would silently write into
  // the wrong place with no signal anything was off.
  let scanContext: { account_id: string; agent_requirements?: AgentRequirements | null } | undefined
  try {
    const rows = await sql`
      select account_id, results->'_agent_requirements' as agent_requirements
      from scans where id = ${scanId} and client_id = ${clientId} limit 1
    `
    scanContext = rows[0] as { account_id: string; agent_requirements?: AgentRequirements | null } | undefined
  } catch (error) {
    // A failed lookup is a database incident, not "no such scan" — never let
    // an outage read as a 404.
    console.error('[agents/competitors] scan lookup failed:', error)
    return NextResponse.json({ error: 'Scan lookup failed' }, { status: 503 })
  }
  if (!scanContext?.account_id) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  if (competitors.length === 0) return NextResponse.json({ count: 0 })

  try {
    for (const c of competitors) {
      await sql`
        insert into agent_competitors (scan_id, platform, competitor_domain, competitor_name, mention_rate, your_rate, gap_analysis)
        values (${scanId}, ${c.platform}, ${c.competitorDomain}, ${c.competitorName ?? null}, ${c.mentionRate}, ${c.yourRate}, ${c.gapAnalysis})
        on conflict (scan_id, platform, competitor_domain) do update set
          competitor_name = excluded.competitor_name,
          mention_rate = excluded.mention_rate,
          your_rate = excluded.your_rate,
          gap_analysis = excluded.gap_analysis
      `
    }
  } catch (error) {
    console.error('[agents/competitors] write failed:', error)
    return NextResponse.json({ error: 'Database error' }, { status: 500 })
  }

  await markCompleteIfAllPresent(sql, scanId, scanContext.account_id, scanContext.agent_requirements)

  return NextResponse.json({ count: competitors.length })
}
