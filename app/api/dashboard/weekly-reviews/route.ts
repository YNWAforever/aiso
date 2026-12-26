import { getProfile } from '@/lib/auth'
import { enterpriseHeaders, enterpriseErrorResponse, enterpriseRole, requireEnterpriseRole } from '@/lib/enterprise/guard'
import { weeklyEnabled } from '@/lib/integrations/weekly-review/policy'
import { captureHealth, customerPage } from '@/lib/integrations/weekly-review/customers'
import { object, OutcomeError } from '@/lib/outcome-integrations/input'
import { readOutcomeJson } from '@/lib/outcome-integrations/request'
import { resolveCommercialEntitlement } from '@/lib/tier'

async function handle(request: Request) {
  try {
    if (!weeklyEnabled()) throw new OutcomeError('ENTERPRISE_NOT_FOUND', 404)
    const profile = await getProfile()
    if (!profile) throw new OutcomeError('UNAUTHENTICATED', 401)
    if (!resolveCommercialEntitlement(profile.accounts).features.enterprise_workflows) throw new OutcomeError('UPGRADE_REQUIRED', 403)
    requireEnterpriseRole(await enterpriseRole(profile.account_id, profile.id), 'manager')
    const params = new URL(request.url).searchParams
    if (request.method === 'POST') {
      if (params.size || request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
        throw new OutcomeError('INVALID_WEEKLY_INPUT')
      }
      const body = object(await readOutcomeJson(request), ['op'])
      if (body.op !== 'captureHealth') throw new OutcomeError('INVALID_WEEKLY_INPUT')
      const captured = await captureHealth([profile.account_id], profile.id)
      return Response.json({ captured }, { headers: enterpriseHeaders })
    }
    const page = params.get('page') ?? '0'
    if (params.size !== (params.has('page') ? 1 : 0) || !/^(0|[1-9]\d{0,4})$/.test(page)) throw new OutcomeError('INVALID_WEEKLY_INPUT')
    return Response.json(await customerPage(profile.account_id, profile.id, Number(page)), { headers: enterpriseHeaders })
  } catch (error) { return enterpriseErrorResponse(error) }
}

export { handle as GET, handle as POST }
