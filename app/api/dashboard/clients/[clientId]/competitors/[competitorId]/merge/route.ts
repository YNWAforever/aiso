import { db } from '@/lib/db'
import { authorizeCompetitors } from '@/lib/competitors/guard'
import { parseCompetitorMerge } from '@/lib/competitors/schema'
import { mergeCompetitor } from '@/lib/competitors/store'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ clientId: string; competitorId: string }> }

export async function POST(req: Request, { params }: Params) {
  const { clientId, competitorId } = await params
  const access = await authorizeCompetitors()
  if (!access.ok) return access.response

  let body: unknown
  try { body = await req.json() } catch { return Response.json({ error: 'invalid_merge' }, { status: 400 }) }
  const merge = parseCompetitorMerge(body, competitorId)
  if (!merge.ok) return Response.json({ error: merge.error }, { status: 400 })

  try {
    const result = await mergeCompetitor(db(), access.accountId, clientId, competitorId, merge.value.into)
    if (result.status === 'invalid') return Response.json({ error: 'invalid_merge' }, { status: 400 })
    if (result.status === 'not_found') return Response.json({ error: 'Not found' }, { status: 404 })
    if (result.status === 'limit') {
      return Response.json({ error: result.field === 'aliases' ? 'too_many_aliases' : 'too_many_domains' }, { status: 409 })
    }
    return Response.json({ competitor: result.competitor, archivedId: result.archivedId })
  } catch {
    return Response.json({ error: 'Competitor merge failed' }, { status: 500 })
  }
}
