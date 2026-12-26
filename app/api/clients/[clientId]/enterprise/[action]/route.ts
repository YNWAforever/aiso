import { mutateEnterprise } from '@/lib/enterprise/service'
import { after } from 'next/server'
import { onApproval } from '@/lib/integrations/weekly-review/automation'
import { weeklyEnabled } from '@/lib/integrations/weekly-review/policy'
export const dynamic='force-dynamic'
export async function POST(request: Request, { params }: { params: Promise<{clientId:string; action:string}> }) {
  const { clientId, action } = await params
  return mutateEnterprise(clientId, action, request, (scope, artifactId) => {
    if (!weeklyEnabled()) return
    // The decision is already committed. A missed wake-up is recoverable by the sweep.
    try { after(() => onApproval(scope, artifactId)) }
    catch { console.error({ event: 'weekly_outcome_wakeup_unavailable' }) }
  })
}
