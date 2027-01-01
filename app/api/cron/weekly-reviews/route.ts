import { finishCronRun, startCronRun } from '@/lib/cron/recordRun'
import { UUID } from '@/lib/outcome-integrations/input'
import { weeklyEnabled } from '@/lib/integrations/weekly-review/policy'
import { recoverDue } from '@/lib/integrations/weekly-review/background'
import { collectOutcomes } from '@/lib/integrations/weekly-review/automation'
import { captureHealth } from '@/lib/integrations/weekly-review/customers'
import { offlineReview } from '@/lib/integrations/weekly-review/creative-max'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret || secret.length < 16) return Response.json({ error: 'CRON_MISCONFIGURED' }, { status: 503 })
  if (request.headers.get('authorization') !== `Bearer ${secret}`) return Response.json({ error: 'UNAUTHENTICATED' }, { status: 401 })
  if (new URL(request.url).search) return Response.json({ error: 'INVALID_INPUT' }, { status: 400 })
  if (!weeklyEnabled()) return Response.json({ skipped: 'flag_off' })
  const accounts = (process.env.WEEKLY_REVIEW_RECOVERY_ACCOUNTS ?? '').split(',').map(s => s.trim()).filter(Boolean)
  if (!accounts.length) return Response.json({ skipped: 'no_accounts' })
  if (!accounts.every(id => UUID.test(id))) return Response.json({ error: 'CRON_MISCONFIGURED' }, { status: 503 })
  const run = await startCronRun('/api/cron/weekly-reviews')
  try {
    if (!offlineReview) throw Error('ADAPTER_UNAVAILABLE')
    const deadline = Date.now() + 45000
    const [result, outcomes] = await Promise.all([
      recoverDue(accounts, offlineReview, deadline), collectOutcomes({ accounts }, deadline),
    ])
    const summary = Object.values(outcomes).some(n => n > 0) ? { ...result, outcomes } : result
    const failed = result.failed || outcomes.failed
    const healthSnapshots = Date.now() < deadline ? await captureHealth(accounts) : 0
    await finishCronRun(run, failed ? 'error' : 'ok', { ...summary, healthSnapshots })
    return Response.json(summary, { status: failed ? 503 : 200 })
  } catch {
    await finishCronRun(run, 'error', {}, 'WEEKLY_REVIEW_UNAVAILABLE')
    return Response.json({ error: 'WEEKLY_REVIEW_UNAVAILABLE' }, { status: 503 })
  }
}
