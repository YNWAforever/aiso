import { after } from 'next/server'
import { runAfterResponse } from '@/lib/integrations/weekly-review/background'
import { weeklyRequest } from '@/lib/integrations/weekly-review/service'
import { offlineReview } from '@/lib/integrations/weekly-review/creative-max'

async function handle(request: Request, context: RouteContext<'/api/dashboard/clients/[clientId]/weekly-review'>) {
  return weeklyRequest((await context.params).clientId, request, offlineReview, key => {
    after(() => runAfterResponse(key, offlineReview))
  })
}

export { handle as GET, handle as POST }
