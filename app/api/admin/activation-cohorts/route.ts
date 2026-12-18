import { NextRequest, NextResponse } from 'next/server'
import { requireApiAdmin } from '@/lib/admin-guard'
import { isFeatureEnabled } from '@/lib/flags'
import { parseActivationCohortsQuery } from '@/lib/admin/directory-schema'
import { decodeActivationCohorts } from '@/lib/admin/activation-cohorts-model'
import { readActivationCohorts } from '@/lib/telemetry/activation-cohorts'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }

function cohortResponse(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE })
}

export async function GET(request: NextRequest) {
  let access: Awaited<ReturnType<typeof requireApiAdmin>>
  try {
    access = await requireApiAdmin()
  } catch {
    return cohortResponse({ error: 'DIRECTORY_UNAVAILABLE' }, 503)
  }
  if (!access.ok) return cohortResponse(await access.response.json(), access.response.status)

  if (!isFeatureEnabled('admin_activation_cohorts')) return cohortResponse({ error: 'NOT_FOUND' }, 404)

  let parsed: ReturnType<typeof parseActivationCohortsQuery>
  try { parsed = parseActivationCohortsQuery(request.nextUrl.searchParams) }
  catch { return cohortResponse({ error: 'INVALID_DIRECTORY_QUERY' }, 400) }

  const observedAt = new Date()
  try {
    const rows = await readActivationCohorts(parsed.accountId, observedAt)
    if (rows === null) return cohortResponse({ error: 'NOT_FOUND' }, 404)
    const payload = decodeActivationCohorts({
      view: 'activation-cohorts',
      observedAt: observedAt.toISOString(),
      rows,
    })
    if (!payload) {
      console.error({ event: 'admin_directory_unavailable', view: 'activation-cohorts' })
      return cohortResponse({ error: 'DIRECTORY_UNAVAILABLE' }, 503)
    }
    // Access metadata only. Do not log names, email, search terms or answer content.
    console.info({ event: 'admin_directory_read', actorId: access.profile.id, view: 'activation-cohorts', accountId: parsed.accountId, rows: payload.rows.length })
    return cohortResponse(payload)
  } catch {
    console.error({ event: 'admin_directory_unavailable', view: 'activation-cohorts' })
    return cohortResponse({ error: 'DIRECTORY_UNAVAILABLE' }, 503)
  }
}
