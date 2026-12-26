import { weeklyRequest } from '@/lib/integrations/weekly-review/service'
import { simulation } from '@/lib/integrations/weekly-review/adapter'

async function handle(request: Request, context: RouteContext<'/api/dashboard/clients/[clientId]/weekly-review'>) {
  return weeklyRequest((await context.params).clientId, request, simulation)
}

export { handle as GET, handle as POST }
