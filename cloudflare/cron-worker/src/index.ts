export interface Env {
  CRON_SECRET: string
  APP_BASE_URL: string
}

// Scheduled keys match both wrangler configs. `0 9 * * *` runs the trial drip
// and Search Console daily (approved and deployed 2026-11-11); it sends real
// customer email.
// `17 16 * * *` is 16:17 UTC, which is 00:17 in Hong Kong and Singapore
// (UTC+8), and calls brand-months only.
export const ROUTES: Record<string, readonly string[]> = {
  // Daily verified-live baseline: pulse plus saved-raw repair. The driver only
  // picks clients whose week is not yet rolled up, so Tuesday–Sunday firings
  // finish weeks a failed hop left incomplete. Search Console and outcomes stay off.
  '17 4 * * *': ['/api/cron/pulse', '/api/cron/pulse?mode=repair'],
  '47 7 * * 1': ['/api/cron/evaluate-alerts'],
  '0 9 * * *': ['/api/cron/trial-emails', '/api/cron/search-console'],
  '17 16 * * *': ['/api/cron/brand-months'],
}

// Each Pulse hop is its own request. The app no longer calls itself, because
// Vercel rejects a self-fetch chain after a few hops. Eighteen hops stay inside
// the scheduled handler's 15 minute wall clock when a hop uses most of its 60s.
const PULSE_HOP_LIMIT = 18

function pulseContinuation(path: string, hop: number, cursor: string | null): string {
  const url = new URL(path, 'https://pulse.invalid')
  url.searchParams.set('hop', String(hop))
  if (cursor) url.searchParams.set('runAfter', cursor)
  return `${url.pathname}${url.search}`
}

async function runPulse(path: string, env: Env): Promise<void> {
  let hop = 0
  let cursor: string | null = null
  while (hop < PULSE_HOP_LIMIT) {
    const route: string = hop === 0 && !cursor ? path : pulseContinuation(path, hop, cursor)
    const res: Response = await fetch(`${env.APP_BASE_URL}${route}`, {
      headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
    })
    if (!res.ok) throw new Error(`[cron-worker] ${route} responded ${res.status}`)
    const body: { hasDue?: unknown; nextRunCursor?: unknown } | null = typeof res.json === 'function'
      ? await res.json().catch(() => null) as { hasDue?: unknown; nextRunCursor?: unknown } | null
      : null
    console.info({event:'cron_worker_response',route,status:res.status,outcome:res.headers?.get('x-aiso-outcome')??'unknown'})
    if (body?.hasDue !== true) return
    hop += 1
    cursor = typeof body.nextRunCursor === 'string' && body.nextRunCursor ? body.nextRunCursor : null
  }
}

export default {
  async scheduled(controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    // A downstream request can finish with an unknown external outcome.
    // Disable runtime retry before the first request; the app ledger owns repair.
    controller.noRetry()
    const paths = ROUTES[controller.cron]
    if (!paths?.length) {
      console.error(`[cron-worker] no route mapped for cron "${controller.cron}"`)
      throw new Error(`[cron-worker] no route mapped for cron "${controller.cron}"`)
    }

    // Independent calls: one route failing must never skip another.
    const results = await Promise.allSettled(paths.map(async path => {
      if (path === '/api/cron/pulse' || path.startsWith('/api/cron/pulse?')) {
        await runPulse(path, env)
        return
      }
      const res = await fetch(`${env.APP_BASE_URL}${path}`, {
        headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
      })
      if (!res.ok) throw new Error(`[cron-worker] ${path} responded ${res.status}`)
      console.info({event:'cron_worker_response',route:path,status:res.status,outcome:res.headers?.get('x-aiso-outcome')??'unknown'})
    }))

    const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
    if (failures.length) {
      // Propagate the failed attempt(s); this Worker does not implement retries.
      throw new Error(failures.map(f => (f.reason as Error).message).join('; '))
    }
  },
}
