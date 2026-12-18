import { NextRequest, NextResponse } from 'next/server'
import { requireApiAdmin } from '@/lib/admin-guard'
import { isFeatureEnabled } from '@/lib/flags'
import { parseDirectoryQuery, requestsActivation } from '@/lib/admin/directory-schema'
import { readAdminDirectory } from '@/lib/admin/directory'
import { readActivationHealth } from '@/lib/admin/activation-health'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }

function activationResponse(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE })
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const activation = requestsActivation(params)
  let access: Awaited<ReturnType<typeof requireApiAdmin>>
  try {
    access = await requireApiAdmin()
  } catch (error) {
    if (activation) return activationResponse({ error: 'DIRECTORY_UNAVAILABLE' }, 503)
    throw error
  }
  if (!access.ok) {
    if (!activation) return access.response
    return activationResponse(await access.response.json(), access.response.status)
  }

  if (activation) {
    if (!isFeatureEnabled('admin_activation_health')) return activationResponse({ error: 'NOT_FOUND' }, 404)
    let parsed: ReturnType<typeof parseDirectoryQuery>
    try { parsed = parseDirectoryQuery(params, true) }
    catch { return activationResponse({ error: 'INVALID_DIRECTORY_QUERY' }, 400) }
    if (parsed.view !== 'activation' || !parsed.accountId) return activationResponse({ error: 'INVALID_DIRECTORY_QUERY' }, 400)
    const query = { ...parsed, accountId: parsed.accountId }
    try {
      const result = await readActivationHealth(query, new Date())
      if (!result) return activationResponse({ error: 'NOT_FOUND' }, 404)
      // Access metadata only. Do not log names, email, search terms or answer content.
      console.info({ event: 'admin_directory_read', actorId: access.profile.id, view: query.view, accountId: query.accountId, page: query.page, rows: result.rows.length })
      return activationResponse(result)
    } catch {
      console.error({ event: 'admin_directory_unavailable', view: query.view })
      return activationResponse({ error: 'DIRECTORY_UNAVAILABLE' }, 503)
    }
  }

  let query: ReturnType<typeof parseDirectoryQuery>
  try { query = parseDirectoryQuery(params) }
  catch { return NextResponse.json({ error: 'INVALID_DIRECTORY_QUERY' }, { status: 400 }) }
  try {
    const result = await readAdminDirectory(query)
    // Access metadata only. Do not log names, email, search terms or answer content.
    console.info({ event: 'admin_directory_read', actorId: access.profile.id, view: query.view, accountId: query.accountId, page: query.page, rows: result.rows.length })
    return NextResponse.json(result, { headers: NO_STORE })
  } catch {
    console.error({ event: 'admin_directory_unavailable', view: query.view })
    return NextResponse.json({ error: 'DIRECTORY_UNAVAILABLE' }, { status: 503, headers: NO_STORE })
  }
}
