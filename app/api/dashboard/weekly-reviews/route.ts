import { getProfile } from '@/lib/auth'
import { enterpriseHeaders, enterpriseErrorResponse, enterpriseRole, requireEnterpriseRole } from '@/lib/enterprise/guard'
import { weeklyEnabled } from '@/lib/integrations/weekly-review/policy'
import { pilotReminders } from '@/lib/integrations/weekly-review/pilot-reminders'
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
    const group = params.get('group') ?? 'all'
    if(group==='pilot'){
      const mine=params.get('mine')??'0'
      if(params.size!==1+Number(params.has('page'))+Number(params.has('mine')) ||
        !/^(0|[1-9]\d{0,4})$/.test(page) || !/^[01]$/.test(mine)) throw new OutcomeError('INVALID_WEEKLY_INPUT')
      return Response.json(await pilotReminders(profile.account_id,profile.id,Number(page),mine==='1'),
        {headers:enterpriseHeaders})
    }
    if (params.size !== Number(params.has('page')) + Number(params.has('group')) ||
      !/^(0|[1-9]\d{0,4})$/.test(page) || (group !== 'all' && group !== 'start' && group !== 'active' &&
      group !== 'due' && group !== 'recovered' && group !== 'watch' && group !== 'mine' && group !== 'actions' &&
      group !== 'lasting' && group !== 'setbacks')) throw new OutcomeError('INVALID_WEEKLY_INPUT')
    return Response.json(await customerPage(profile.account_id, profile.id, Number(page), group), { headers: enterpriseHeaders })
  } catch (error) { return enterpriseErrorResponse(error) }
}

export { handle as GET, handle as POST }
