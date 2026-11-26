import type { AlertConfig, Notification } from '@/lib/types'
import { crossesAioCutover } from '@/lib/pulse/cutover'

export type AlertType = 'sov_threshold' | 'sov_wow_drop' | 'sov_recovery'

export interface AlertConfigWithClient extends AlertConfig {
  id: string
  client: {
    id: string
    brand_name: string
    account_id: string
  }
}

export interface AlertWeekSnapshot {
  client_id: string
  scan_week: string
  sov_score: number | null
  coverageComplete?:boolean
  /** First week this brand was measured on Google AI Overviews (lib/pulse/cutover.ts). */
  aio_first_week?: string | null
}

export interface AlertSnapshot {
  configs: AlertConfigWithClient[]
  weeksByClient: Record<string, AlertWeekSnapshot[]>
  emailsByAccount: Record<string, string | null | undefined>
  dashboardUrlByClient: Record<string, string | undefined>
  /**
   * The ISO Monday of the week the DATABASE believes it is now.
   *
   * Required, not optional, so the TypeScript compiler forces every
   * application construction site to supply it -- an optional field would let
   * a caller omit it and silently disable the staleness guard, which is the
   * one thing this field exists to prevent. Since 2026-08-31 that guarantee
   * also covers test fixtures: `tsconfig.json` no longer excludes
   * `__tests__`, so a hand-rolled `: AlertSnapshot` that omits this field is
   * a `tsc --noEmit` error (TS2741), not a silent pass -- verified by
   * deleting it from `__tests__/lib/alerts/evaluate.test.ts` and watching
   * `npm run typecheck` fail.
   */
  currentScanWeek: string
}

export type AlertNotificationInput = Omit<Notification, 'id' | 'created_at'>

export interface AlertEmailInput {
  to: string
  clientId: string
  brandName: string
  type: AlertType
  currentSov: number
  previousSov?: number
  threshold: number
  dashboardUrl: string
}

/**
 * Identity of one alert email for the delivery ledger.
 *
 * The natural key is (client_id, type, scan_week) — that's the ledger's
 * unique index. recipient is not part of the key: it's payload recorded on
 * insert, not used to match an existing row.
 *
 * Separate from AlertEmailInput because the ledger keys on the week while the
 * email body does not mention it.
 */
export interface AlertEmailDeliveryKey {
  client_id: string
  type: AlertType
  scan_week: string
  recipient: string
}

export interface AlertEvaluationPorts {
  loadSnapshot: () => Promise<AlertSnapshot>
  upsertNotification: (notification: AlertNotificationInput) => Promise<void>
  /** Insert the ledger row. Returns false when a row for this key already exists. */
  claimEmailDelivery: (key: AlertEmailDeliveryKey) => Promise<boolean>
  /** Undo a claim whose send then failed, so a later run can retry it. */
  releaseEmailDelivery: (key: AlertEmailDeliveryKey) => Promise<void>
  sendAlertEmail: (email: AlertEmailInput) => Promise<void>
}

interface AlertAction {
  notification: AlertNotificationInput | null
  email: AlertEmailInput | null
  emailKey: AlertEmailDeliveryKey | null
}

export interface AlertEvaluationOptions {
  /**
   * How many CLIENTS to deliver concurrently. Not alerts: a client's own
   * alerts stay sequential so a threshold crossing cannot overtake the
   * week-over-week drop that accompanies it.
   */
  concurrency?: number
  /**
   * Wall-clock budget for the delivery phase. Below `vercel.json`'s 60s
   * maxDuration for this route, so the run stops itself and says what it
   * skipped instead of being killed mid-send with nothing reported.
   */
  budgetMs?: number
  /** Injected so the budget is testable without a real clock. */
  now?: () => number
}

export async function runAlertEvaluation(
  ports: AlertEvaluationPorts,
  options: AlertEvaluationOptions = {},
): Promise<{
  processed: number
  stale: number
  evaluated: number
  fired: number
  emailed: number
  deferred: number
  emailFailures: number
  notificationFailures: number
  incomplete?:number
  /** Clients whose comparison was skipped because the platform set changed that week. */
  platformChanged?:number
}> {
  const snapshot = await ports.loadSnapshot()
  const actions: AlertAction[] = []
  let stale = 0
  let evaluated = 0
  let incomplete = 0
  let platformChanged = 0

  for (const config of snapshot.configs) {
    const weeks = snapshot.weeksByClient[config.client_id] ?? []
    // A client with no rollup rows at all -- brand new, or the Pulse rollup
    // has never written for this account -- is skipped here, before the
    // staleness check below. It is not counted in `stale` (a new workspace is
    // not a fault) and it is not counted in `evaluated` either. That second
    // omission used to be invisible: `stale === processed` was the only
    // escalation rule, and a client that never reaches the staleness check
    // trips neither counter. `evaluated` exists specifically to catch this.
    if (!weeks.length) continue

    const latest = weeks[0]
    const previous = weeks[1]?.coverageComplete===false?undefined:weeks[1]
    if(latest.coverageComplete===false){incomplete++;continue}

    // Evaluate only the current week. Without this the run re-derives last
    // week's action, the ledger claim for it already exists, and the outcome is
    // 'suppressed' -- indistinguishable from a healthy re-run while this
    // client's real alert is dropped. Nothing orders the Pulse rollup before
    // this cron except two schedule times three and a half hours apart.
    //
    // console.warn, not console.error: a lagging rollup 3.5 hours after
    // schedule is the expected transient case, not a code fault -- matching
    // how onboarding/complete already draws this line (warn for
    // degraded-but-non-fatal, error for real failures like a failed query or
    // an unset CRON_SECRET). The systemic case -- nobody evaluated, whether
    // from staleness, an empty rollup, or a mix of the two -- is what
    // escalates to a 502 downstream, via `evaluated === 0` in
    // app/api/cron/evaluate-alerts/route.ts.
    if (latest.scan_week !== snapshot.currentScanWeek) {
      console.warn(
        `[alerts] client ${config.client_id}: latest aggregate week is ` +
        `${latest.scan_week}, expected ${snapshot.currentScanWeek} — skipping. ` +
        'The Pulse rollup has not landed for this client this week.',
      )
      stale++
      continue
    }

    const latestScore = latest.sov_score
    if (latestScore === null) continue

    // A platform change re-baselines the sample: Google AI Overviews answers a
    // different set of questions than Perplexity Pro did, so the two weeks are not
    // comparable and a "drop" here is the swap, not the brand. Skipped loudly, and
    // counted, so a run summary can say why nothing fired.
    if (crossesAioCutover(latest.aio_first_week ?? null, latest.scan_week, previous?.scan_week)) {
      console.info(`[alerts] client ${config.client_id}: platform set changed in ${latest.aio_first_week} — comparison skipped.`)
      platformChanged++
      continue
    }

    // Every skip condition above this line has been checked: this client has
    // rollup rows, its latest row is the current week, and that row's score
    // is not null. Its alert policies are about to be assessed for real.
    evaluated++

    const previousScore = previous?.sov_score

    if (config.enabled_sov && latestScore < config.sov_threshold) {
      const wasAboveThreshold = !previous || (
        previousScore !== null &&
        previousScore !== undefined &&
        previousScore >= config.sov_threshold
      )
      if (wasAboveThreshold) {
        actions.push(buildAction({
          config,
          latest,
          currentSov: latestScore,
          previousSov: previousScore ?? undefined,
          snapshot,
          type: 'sov_threshold',
          title: `SoV Alert — ${config.client.brand_name}`,
          message: `SoV fell below ${config.sov_threshold}% threshold (current: ${latestScore}%).`,
          threshold: config.sov_threshold,
        }))
      }
    }

    if (config.enabled_wow && previous && previousScore !== null && previousScore !== undefined) {
      const drop = previousScore - latestScore
      if (drop >= config.wow_threshold) {
        actions.push(buildAction({
          config,
          latest,
          currentSov: latestScore,
          previousSov: previousScore,
          snapshot,
          type: 'sov_wow_drop',
          title: `SoV Alert — ${config.client.brand_name}`,
          message: `SoV dropped ${drop} points this week (${previous.sov_score}% → ${latest.sov_score}%). Threshold: ${config.wow_threshold} points.`,
          threshold: config.wow_threshold,
        }))
      }
    }

    if (
      config.enabled_sov &&
      previousScore !== null &&
      previousScore !== undefined &&
      latestScore >= config.sov_threshold &&
      previousScore < config.sov_threshold
    ) {
      actions.push(buildAction({
        config,
        latest,
        currentSov: latestScore,
        previousSov: previousScore,
        snapshot,
        type: 'sov_recovery',
        title: `SoV Recovered — ${config.client.brand_name}`,
        message: `SoV back above ${config.sov_threshold}% threshold (current: ${latestScore}%).`,
        threshold: config.sov_threshold,
      }))
    }
  }

  const { concurrency = 8, budgetMs = 45_000, now = Date.now } = options

  let emailed = 0
  let emailFailures = 0
  let notificationFailures = 0
  let deferred = 0

  // Group first, so the unit of concurrency is the client.
  const byClient = new Map<string, AlertAction[]>()
  for (const action of actions) {
    const key = action.notification?.client_id ?? action.emailKey?.client_id ?? ''
    byClient.set(key, [...(byClient.get(key) ?? []), action])
  }

  const deliverOne = async (action: AlertAction) => {
    if (action.notification) {
      try {
        await ports.upsertNotification(action.notification)
      } catch (error) {
        console.error('[alerts] notification failed:', error)
        notificationFailures++
      }
    }

    if (action.email && action.emailKey) {
      const outcome = await deliverEmail(ports, action.email, action.emailKey)
      if (outcome === 'sent') emailed++
      else if (outcome === 'failed') emailFailures++
      // 'suppressed' means this key was already delivered this scan_week —
      // a healthy re-run, not a failure, so it counts toward neither total.
    }
  }

  const groups = [...byClient.values()]
  const startedAt = now()

  for (let index = 0; index < groups.length; index += concurrency) {
    const batch = groups.slice(index, index + concurrency)

    // Checked per batch rather than per alert: one batch is bounded work, and
    // stopping here leaves the ledger consistent -- an alert is either fully
    // delivered or never claimed.
    if (now() - startedAt > budgetMs) {
      const remaining = groups.slice(index)
      deferred = remaining.reduce((total, group) => total + group.length, 0)
      console.error(
        `[alerts] time budget exhausted after ${index} of ${groups.length} clients; ` +
        `${deferred} alert(s) deferred. Vercel Cron does not retry — these wait a week.`,
      )
      break
    }

    await Promise.all(batch.map(async group => {
      for (const action of group) await deliverOne(action)
    }))
  }

  return {
    ...(incomplete?{incomplete}:{}),
    ...(platformChanged?{platformChanged}:{}),
    processed: snapshot.configs.length,
    stale,
    evaluated,
    fired: actions.length,
    emailed,
    deferred,
    emailFailures,
    notificationFailures,
  }
}

type EmailDeliveryOutcome = 'sent' | 'suppressed' | 'failed'

/**
 * Send one alert email at most once per client, type and week.
 *
 * Claim first, then send. The reverse order would re-send every alert whenever
 * a run was retried, which is what happened before the ledger existed: the
 * notification insert deduped through its unique index while the email did not.
 *
 * The guarantee below covers only sends that raise an exception inside this
 * process: the claim is handed back so a later run can retry, turning the
 * loss into a delayed email rather than a permanently swallowed one. It does
 * NOT cover a process death between a successful claim and the send call
 * (function timeout, redeploy, host crash) — the claim row is left behind
 * with no compensating release, the unique index then blocks re-claiming it,
 * and that one alert goes permanently unsent for the rest of that scan_week.
 * That is the correct, inherent behaviour of claim-then-send without a lease;
 * fixing it would mean adding a lease/TTL, which is out of scope here.
 *
 * A failed claim sends nothing at all -- a dead ledger cannot record what
 * went out, so proceeding would reintroduce the same duplicate-send bug with
 * no record to stop it. The caller must surface 'failed' outcomes rather than
 * treat them as silently equivalent to 'suppressed': an outage and a healthy
 * re-run both send zero emails, and only the outcome distinguishes them.
 */
async function deliverEmail(
  ports: AlertEvaluationPorts,
  email: AlertEmailInput,
  key: AlertEmailDeliveryKey,
): Promise<EmailDeliveryOutcome> {
  let claimed = false
  try {
    claimed = await ports.claimEmailDelivery(key)
  } catch (error) {
    console.error('[alerts] email claim failed:', error)
    return 'failed'
  }

  if (!claimed) return 'suppressed'

  try {
    await ports.sendAlertEmail(email)
    return 'sent'
  } catch (error) {
    console.error('[alerts] email failed:', error)
    try {
      await ports.releaseEmailDelivery(key)
    } catch (releaseError) {
      console.error('[alerts] email claim release failed:', releaseError)
    }
    return 'failed'
  }
}

function buildAction({
  config,
  latest,
  currentSov,
  previousSov,
  snapshot,
  type,
  title,
  message,
  threshold,
}: {
  config: AlertConfigWithClient
  latest: AlertWeekSnapshot
  currentSov: number
  previousSov?: number
  snapshot: AlertSnapshot
  type: AlertType
  title: string
  message: string
  threshold: number
}): AlertAction {
  const userEmail = snapshot.emailsByAccount[config.client.account_id] ?? null
  const dashboardUrl = snapshot.dashboardUrlByClient[config.client_id]

  const email: AlertEmailInput | null =
    config.notify_email && userEmail && dashboardUrl
      ? {
          to: userEmail,
          clientId: config.client_id,
          brandName: config.client.brand_name,
          type,
          currentSov,
          previousSov,
          threshold,
          dashboardUrl,
        }
      : null

  return {
    notification: config.notify_inapp
      ? {
          account_id: config.client.account_id,
          client_id: config.client_id,
          type,
          title,
          message,
          read: false,
          scan_week: latest.scan_week,
        }
      : null,
    email,
    emailKey: email
      ? {
          client_id: config.client_id,
          type,
          scan_week: latest.scan_week,
          recipient: email.to,
        }
      : null,
  }
}
