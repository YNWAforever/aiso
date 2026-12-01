import type { AlertConfig, Notification } from '@/lib/types'
import { alertVerdict, evidenceSentence, type AlertWeek, type AlertVerdict, type ComparisonReason,
  type WeeklyEvidence, type WeekReason } from '@/lib/pulse/weekly-visibility'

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
  evidence: WeeklyEvidence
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
  week: string
  evidence: WeeklyEvidence
  evidenceUrl: string
}

/**
 * Identity of one alert email for the delivery ledger.
 *
 * The natural key is (client_id, type, scan_week) — that's the ledger's
 * unique index. recipient is not part of the key: it's payload recorded on
 * insert, not used to match an existing row.
 * The delivery key is independent of the evidence payload.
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
  type: AlertType
  notification: AlertNotificationInput | null
  email: AlertEmailInput | null
  emailKey: AlertEmailDeliveryKey | null
}

export interface AlertEvaluationOptions {
  preview?: boolean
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

type SkipReason = Exclude<WeekReason, 'stale'> | ComparisonReason

export interface AlertPreviewDecision {
  clientId: string
  week: string | null
  verdict: AlertVerdict
  fired: AlertType[]
}

export type AlertEvaluationResult = {
  processed: number
  stale: number
  evaluated: number
  fired: number
  emailed: number
  deferred: number
  emailFailures: number
  notificationFailures: number
  skipped: Record<SkipReason, number>
  decisions?: AlertPreviewDecision[]
}

function alertWeek(row?: AlertWeekSnapshot): AlertWeek | null {
  return row ? { week: row.scan_week, score: row.sov_score, evidence: row.evidence, aioFirstWeek: row.aio_first_week } : null
}

export async function runAlertEvaluation(
  ports: AlertEvaluationPorts,
  options: AlertEvaluationOptions = {},
): Promise<AlertEvaluationResult> {
  const snapshot = await ports.loadSnapshot()
  const actions: AlertAction[] = []
  const skipped: Record<SkipReason, number> = {
    partial: 0, unclassified: 0, no_answers: 0, mixed: 0, ledger_mismatch: 0, no_week: 0,
    baseline_missing: 0, baseline_partial: 0, sample_changed: 0, platform_changed: 0,
  }
  const decisions: AlertPreviewDecision[] = []
  const clients = new Set<string>()
  let stale = 0
  let evaluated = 0

  for (const config of snapshot.configs) {
    // Each client has one alert policy (alert_configs.client_id is unique).
    if (clients.has(config.client_id)) continue
    clients.add(config.client_id)
    const [latest, previous] = snapshot.weeksByClient[config.client_id] ?? []
    const verdict = alertVerdict({
      latest: alertWeek(latest),
      previous: alertWeek(previous),
      currentWeek: snapshot.currentScanWeek,
      cutoverWeek: latest?.aio_first_week,
    })
    const fired: AlertType[] = []
    if (options.preview) decisions.push({ clientId: config.client_id, week: latest?.scan_week ?? null, verdict, fired })
    if (!verdict.week.usable) {
      if (verdict.week.reason === 'stale') {
        console.warn(`[alerts] client ${config.client_id}: latest aggregate week is ${latest.scan_week}, expected ${snapshot.currentScanWeek}`)
        stale++
      } else {
        skipped[verdict.week.reason]++
      }
      continue
    }
    evaluated++
    if (verdict.comparison && !verdict.comparison.comparable) skipped[verdict.comparison.reason]++
    const latestScore = latest.sov_score
    if (latestScore === null) continue
    const previousScore = verdict.comparison?.comparable ? previous?.sov_score ?? null : null
    const start = actions.length

    if (config.enabled_sov && latestScore < config.sov_threshold) {
      const wasAboveThreshold = !previous || (previousScore !== null && previousScore >= config.sov_threshold)
      if (wasAboveThreshold) {
        actions.push(buildAction({
          config,
          latest,
          currentSov: latestScore,
          previousSov: previousScore ?? undefined,
          snapshot,
          type: 'sov_threshold',
          title: `SoV Alert — ${config.client.brand_name}`,
          message: `SoV is ${latestScore}%, below the ${config.sov_threshold}% threshold.`,
          threshold: config.sov_threshold,
        }))
      }
    }

    if (config.enabled_wow && previousScore !== null) {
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
          message: `SoV dropped ${drop} points this week (${previousScore}% → ${latestScore}%). Threshold: ${config.wow_threshold} points.`,
          threshold: config.wow_threshold,
        }))
      }
    }

    if (
      config.enabled_sov &&
      previousScore !== null &&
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
    if (options.preview) fired.push(...actions.slice(start).map(action => action.type))
  }

  const summary = { processed: clients.size, stale, evaluated, skipped, fired: actions.length }
  if (options.preview) {
    return { ...summary, emailed: 0, deferred: 0, emailFailures: 0, notificationFailures: 0, decisions }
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
    ...summary,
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
          week: latest.scan_week,
          evidence: latest.evidence,
          evidenceUrl: `${dashboardUrl}/observations?week=${latest.scan_week}`,
        }
      : null

  return {
    type,
    notification: config.notify_inapp
      ? {
          account_id: config.client.account_id,
          client_id: config.client_id,
          type,
          title,
          message: `${message} ${evidenceSentence(latest.evidence, config.client.brand_name)}`,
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
