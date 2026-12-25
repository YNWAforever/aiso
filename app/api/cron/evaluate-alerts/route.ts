/**
 * Two entry points, deliberately.
 *
 *   GET  + `Authorization: Bearer $CRON_SECRET`  <- Vercel Cron, the scheduler
 *   POST + `x-cron-secret`                       <- operators, the smoke checks
 *                                                   in docs/alert-evaluation-release.md
 *
 * Neither shape is ours to choose, and a cron pointed at a POST-only route
 * would 405 forever without ever saying so.
 *
 * Unlike cron/pulse there is no driver hop to a second route. That hop exists
 * because pulse/run is chunked and re-entrant -- one invocation cannot finish a
 * week inside the 60s ceiling, so the driver chains via after(). Alert
 * evaluation is one bounded pass over alert_configs, so an internal fetch would
 * only add failure modes: origin resolution, an extra invocation, another
 * error path to interpret.
 */
import {
  runAlertEvaluation,
  type AlertEvaluationPorts,
  type AlertEvaluationResult,
} from '@/lib/alerts/evaluate'
import { createNeonAlertStore } from '@/lib/alerts/neon-store'
import { startCronRun, finishCronRun } from '@/lib/cron/recordRun'
import { db } from '@/lib/db'
import { sendAlertEmail as deliverAlertEmail } from '@/lib/resend'
import { matchesCronSecret } from '@/lib/security/cron-secret'

export const dynamic = 'force-dynamic'

function evaluateAlerts(preview = false) {
  const ports: AlertEvaluationPorts = {
    ...createNeonAlertStore(db()),
    sendAlertEmail: deliverAlertEmail,
  }
  // vercel.json gives this route maxDuration 60. Stop at 45s so the run
  // reports what it deferred instead of being killed mid-loop, which reports
  // nothing at all.
  return runAlertEvaluation(ports, { budgetMs: 45_000, preview })
}

/** Escalate delivery failures or a run that assessed nobody without an evidence reason. */
function evaluationStatus(result: AlertEvaluationResult): number {
  if (result.emailFailures > 0 || result.notificationFailures > 0) {
    console.error(
      `[cron/evaluate-alerts] 502: emailFailures=${result.emailFailures} notificationFailures=${result.notificationFailures}`,
    )
    return 502
  }
  if (result.deferred > 0) {
    console.error(`[cron/evaluate-alerts] 502: deferred=${result.deferred} alert(s) past the time budget`)
    return 502
  }
  if (result.processed > 0 && result.evaluated === 0 && Object.values(result.skipped).every(count => count === 0)) {
    console.error(
      `[cron/evaluate-alerts] 502: evaluated 0 of ${result.processed} configured client(s) without a recorded evidence reason`,
    )
    return 502
  }
  return 200
}

/**
 * Read the secret, or null when it is missing or too short to be one.
 *
 * Compared against a known-present value at both call sites, so an unset var
 * can never make an absent header match -- the pre-fence trial-emails route
 * compared against `Bearer undefined` and would have accepted that literal.
 */
function cronSecret(): string | null {
  const secret = process.env.CRON_SECRET
  if (!secret || secret.length < 16) return null
  return secret
}

export async function GET(req: Request) {
  const secret = cronSecret()
  if (!secret) {
    console.error('[cron/evaluate-alerts] CRON_SECRET is unset or shorter than 16 characters')
    return Response.json({ error: 'Server misconfiguration' }, { status: 500 })
  }

  if (!matchesCronSecret(req.headers.get('authorization'), `Bearer ${secret}`)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const runId = await startCronRun('/api/cron/evaluate-alerts')
  try {
    const result = await evaluateAlerts()
    await finishCronRun(runId, 'ok', result)
    return Response.json(result, { status: evaluationStatus(result) })
  } catch (err) {
    await finishCronRun(runId, 'error', undefined, err instanceof Error ? err.message : String(err))
    throw err
  }
}

export async function POST(req: Request) {
  const secret = cronSecret()
  if (!secret) {
    console.error('[cron/evaluate-alerts] CRON_SECRET is unset or shorter than 16 characters')
    return Response.json({ error: 'Cron not configured' }, { status: 500 })
  }

  if (!matchesCronSecret(req.headers.get('x-cron-secret'), secret)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const preview = new URL(req.url).searchParams.get('preview') === '1'
  const result = await evaluateAlerts(preview)
  return Response.json(result, { status: evaluationStatus(result) })
}
