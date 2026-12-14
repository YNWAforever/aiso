import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

type VercelConfig = {
  functions?: Record<string, { maxDuration?: number }>
}

type WranglerConfig = {
  triggers?: { crons?: string[] }
}

const config = JSON.parse(
  readFileSync(join(process.cwd(), 'vercel.json'), 'utf8'),
) as VercelConfig

// wrangler.jsonc allows `//` comments, which JSON.parse rejects — strip them
// before parsing. Only strips a `//` that starts a line (after whitespace) or
// follows a comma/brace, so it can't misfire inside a string value like a URL.
function parseWranglerJsonc(raw: string): WranglerConfig {
  const withoutComments = raw.replace(/^\s*\/\/.*$/gm, '')
  return JSON.parse(withoutComments) as WranglerConfig
}

// The config that is actually deployed (docs/runbooks/deploy-cron-worker.md).
// This test used to pin the legacy cron-worker config, which the runbook says
// never to deploy, so it stayed green while the deployable config scheduled
// nothing at all.
const workerConfig = parseWranglerJsonc(
  readFileSync(join(process.cwd(), 'cloudflare/aiso-worker/wrangler.jsonc'), 'utf8'),
)
const legacyWorkerConfig = parseWranglerJsonc(
  readFileSync(join(process.cwd(), 'cloudflare/cron-worker/wrangler.jsonc'), 'utf8'),
)
const workerSource = readFileSync(join(process.cwd(), 'cloudflare/cron-worker/src/index.ts'), 'utf8')

/**
 * Every route that fans out to an LLM needs a declared maxDuration, because the
 * platform default (10s Hobby / 15s Pro) is far below what one of these costs.
 * A missing key is silent — the route deploys and then times out mid-work —
 * which is exactly how /api/pulse/run shipped unable to finish a single prompt.
 *
 * The `functions` keys are literal paths, not prefixes: `fix/` subroutes inherit
 * nothing from `app/api/fix/route.ts` despite also calling OpenRouter.
 */
const LLM_ROUTES = [
  'app/api/scan/route.ts',
  'app/api/fix/route.ts',
  // Same shape as fix/route.ts: one OpenRouter call each, comparable token budget.
  'app/api/fix/cluster-map/route.ts',
  'app/api/fix/content-brief/route.ts',
  'app/api/pulse/run/route.ts',
  // Not an LLM caller itself, but it awaits one, so it needs the same headroom.
  'app/api/cron/pulse/route.ts',
  // Not an LLM caller either — it awaits a Resend send per fired alert, serially.
  'app/api/cron/evaluate-alerts/route.ts',
  // Same shape as evaluate-alerts: a Resend send per due email, serially.
  'app/api/cron/trial-emails/route.ts',
  // Not an LLM caller: a paced loop of Google API calls under a 45s budget.
  'app/api/cron/search-console/route.ts',
  'app/api/cron/outcomes/route.ts',
  // One page read, one contact page and one OpenRouter call under a 45s budget.
  'app/api/dashboard/clients/[clientId]/citations/outreach-targets/draft/route.ts',
]

describe('Vercel function durations', () => {
  it.each(LLM_ROUTES)('%s declares a maxDuration', (route) => {
    expect(config.functions?.[route]?.maxDuration).toBeTypeOf('number')
  })

  it('leaves Studio time to authenticate, call its 30-second provider and commit the answer', () => {
    expect(config.functions?.['app/api/dashboard/clients/[clientId]/studio/answer/route.ts']?.maxDuration).toBe(60)
  })

  it('keeps every declared duration inside the Hobby ceiling', () => {
    // 60s is the Hobby maximum. Staying under it means the config needs no
    // assumption about which plan the project is on.
    for (const [route, fn] of Object.entries(config.functions ?? {})) {
      expect(fn.maxDuration, `${route} exceeds the 60s Hobby ceiling`)
        .toBeLessThanOrEqual(60)
    }
  })

  it('no longer schedules anything from vercel.json — Cloudflare owns that now', () => {
    expect((config as { crons?: unknown[] }).crons ?? []).toEqual([])
  })
})

describe('Cloudflare cron-worker schedule', () => {
  it('schedules exactly the approved cron routes, and every one exists', () => {
    // Pulse fires daily. Progress is derived from the data and a client whose
    // week is already rolled up is never selected, so the extra firings only
    // finish weeks a failed hop left incomplete — they cost no LLM calls
    // otherwise. Weekly, one broken hop lost the rest of the week.
    //
    // Source lists the verified live Pulse and alerts ticks, the 09:00 trial
    // drip + Search Console tick (approved 2026-11-11, real customer email) and
    // one isolated 00:17 UTC+8 brand-months tick. Deploying that list is a
    // separate, named step; committing it activates nothing.
    expect(workerConfig.triggers?.crons).toEqual([
      '17 4 * * *',
      '47 7 * * 1',
      '0 9 * * *',
      '17 16 * * *',
    ])

    const paths = [
      '/api/cron/pulse', '/api/cron/evaluate-alerts', '/api/cron/trial-emails', '/api/cron/search-console',
      '/api/cron/brand-months',
    ]
    for (const path of paths) {
      const route = join(process.cwd(), 'app', `${path}/route.ts`)
      expect(existsSync(route), `${path} has no route file`).toBe(true)
      // The Worker calls with GET, mirroring what Vercel Cron used to send.
      expect(readFileSync(route, 'utf8')).toMatch(/export async function GET\b/)
    }
  })

  it('keeps the live daily baseline, schedules 09:00, and limits 00:17 UTC+8 to brand-months', () => {
    const worker = readFileSync(join(process.cwd(), 'cloudflare/cron-worker/src/index.ts'), 'utf8')
    expect(worker).toMatch(/'0 9 \* \* \*':\s*\[\s*'\/api\/cron\/trial-emails',\s*'\/api\/cron\/search-console'\s*\]/)
    expect(worker).toMatch(/'17 4 \* \* \*':\s*\[\s*'\/api\/cron\/pulse',\s*'\/api\/cron\/pulse\?mode=repair'\s*\]/)
    expect(worker).toMatch(/'17 16 \* \* \*':\s*\[\s*'\/api\/cron\/brand-months'\s*\]/)
    expect(workerConfig.triggers?.crons ?? []).toContain('0 9 * * *')
    expect(legacyWorkerConfig.triggers?.crons ?? []).toContain('0 9 * * *')
    expect(worker).not.toMatch(/'17 4 \* \* \*':\s*\[[^\]]*\/api\/cron\/search-console/)
    expect(worker).not.toMatch(/'17 4 \* \* \*':\s*\[[^\]]*\/api\/cron\/outcomes/)
  })

  it('maps every scheduled cron string to routes in the Worker', () => {
    // The Worker dispatches on the exact cron string. A schedule with no ROUTES
    // entry fires and does nothing, so the two must change together.
    for (const cron of workerConfig.triggers?.crons ?? []) {
      expect(workerSource, `${cron} has no ROUTES entry`).toContain(`'${cron}':`)
    }
  })

  it('deploys only schedules the shared Worker source can route', () => {
    // The legacy config is not deployed (see the runbook); it lists every
    // schedule the shared source routes, and the Worker's own test pins ROUTES
    // to it. The deployed config may enable only a subset of those.
    const routable = legacyWorkerConfig.triggers?.crons ?? []
    for (const cron of workerConfig.triggers?.crons ?? []) expect(routable).toContain(cron)
  })

  it('evaluates alerts after the rollup they read, on the same day', () => {
    // Alerts compare the latest two aggregate weeks. Run before the week's
    // rollup lands and the comparison is last week against the week before --
    // it would not error, it would just be quietly a week stale, every week.
    const at = (schedule: string) => {
      const [minute, hour, , , weekday] = schedule.split(' ')
      return { weekday, minutes: Number(hour) * 60 + Number(minute) }
    }

    const crons = workerConfig.triggers?.crons ?? []
    const pulse = at(crons[0])
    const alerts = at(crons[1])

    // A daily Pulse ('*') also fires on the alerts day.
    expect([alerts.weekday, '*']).toContain(pulse.weekday)
    expect(alerts.minutes).toBeGreaterThan(pulse.minutes)
  })

  it('stays within the Cloudflare Workers paid-tier ceiling of 5 triggers per Worker', () => {
    // The fourth (trial-drip) tick needs the paid plan: the free tier caps a
    // Worker at three. Four of the five paid slots are used, so a fifth
    // schedule is still possible without another tier change.
    expect(workerConfig.triggers?.crons?.length ?? 0).toBeLessThanOrEqual(5)
  })
})
