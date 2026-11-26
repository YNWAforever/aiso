import { monthlyReportAccess, NO_STORE as headers } from '@/lib/monthly-report/gate'
import { revokeMonthly } from '@/lib/monthly-report/service'
import type { MonthlyShareTarget } from '@/lib/monthly-report/store'

export const dynamic = 'force-dynamic'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Retainer OS Slice C2: stop sharing the monthly report. The old link stops working (027 rotates the slug). */
export async function POST(req: Request, ctx: { params: Promise<{ clientId: string; month: string }> }) {
  // Any past month: an old published link must stay withdrawable after the month leaves the view's lookback.
  const access = await monthlyReportAccess(ctx.params, { anyPastMonth: true })
  if (!access.ok) return access.response
  let target: MonthlyShareTarget | undefined
  if (req.body !== null) {
    const body = await req.json().catch(() => null) as Partial<MonthlyShareTarget> | null
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 2
      || typeof body.publishedVersionId !== 'string' || !UUID.test(body.publishedVersionId)
      || typeof body.shareVersion !== 'number' || !Number.isSafeInteger(body.shareVersion) || body.shareVersion < 1) {
      return Response.json({ error: 'INVALID_BODY' }, { status: 400, headers })
    }
    target = { publishedVersionId: body.publishedVersionId.toLowerCase(), shareVersion: body.shareVersion }
  }
  try {
    const result = await revokeMonthly({ accountId: access.accountId, clientId: access.clientId, period: access.period, target })
    if (result.state === 'not_found') return Response.json({ error: 'Not found' }, { status: 404, headers })
    if (result.state === 'sharing_changed') return Response.json({ error: 'SHARING_CHANGED' }, { status: 409, headers })
    return Response.json({ revoked: true }, { headers })
  } catch {
    return Response.json({ error: 'MONTHLY_REPORT_UNAVAILABLE' }, { status: 503, headers })
  }
}
