import { describe, expect, it, vi } from 'vitest'
import type { WeeklyEvidence } from '@/lib/pulse/weekly-visibility'
import {
  runAlertEvaluation,
  type AlertConfigWithClient,
  type AlertEvaluationPorts,
  type AlertSnapshot,
} from '@/lib/alerts/evaluate'

const complete = (overrides: Partial<WeeklyEvidence> = {}): WeeklyEvidence => ({
  provenance: 'ledger', expected: 15, settled: 15, recorded: 15, answered: 12, noOverview: 3,
  classified: 12, mentioned: 6, state: 'complete', ledgerMismatch: false, sample: 'sample-a', sampleSize: 15,
  ...overrides,
})

const noSkips = {
  partial: 0, unclassified: 0, no_answers: 0, mixed: 0, ledger_mismatch: 0, no_week: 0,
  baseline_missing: 0, baseline_partial: 0, sample_changed: 0, platform_changed: 0,
}

const config = (overrides: Partial<AlertConfigWithClient> = {}): AlertConfigWithClient => ({
  id: 'alert-1',
  client_id: 'client-1',
  enabled_sov: true,
  sov_threshold: 50,
  enabled_wow: true,
  wow_threshold: 10,
  notify_inapp: true,
  notify_email: true,
  client: { id: 'client-1', brand_name: 'Acme', account_id: 'account-1' },
  ...overrides,
})

const snapshot = (configs: AlertConfigWithClient[] = [config()]): AlertSnapshot => ({
  configs,
  weeksByClient: {
    'client-1': [
      { client_id: 'client-1', scan_week: '2026-08-10', sov_score: 40, evidence: complete() },
      { client_id: 'client-1', scan_week: '2026-08-03', sov_score: 60, evidence: complete() },
    ],
  },
  emailsByAccount: { 'account-1': 'owner@example.com' },
  dashboardUrlByClient: { 'client-1': 'https://app.example/en/dashboard/client-1' },
  // Matches weeksByClient[0] so the default fixture is fresh, not stale.
  currentScanWeek: '2026-08-10',
})

function portsFor(data: AlertSnapshot = snapshot()) {
  const order: string[] = []
  const claimed = new Set<string>()
  const ports: AlertEvaluationPorts = {
    loadSnapshot: vi.fn().mockResolvedValue(data),
    upsertNotification: vi.fn(async notification => {
      order.push(`notification:${notification.type}`)
    }),
    // Fake the unique index: the first claim for a key wins, later ones do not.
    claimEmailDelivery: vi.fn(async key => {
      const id = `${key.client_id}:${key.type}:${key.scan_week}`
      if (claimed.has(id)) return null
      claimed.add(id)
      return 'lease'
    }),
    recordEmailSent: vi.fn(async () => {}),
    releaseEmailDelivery: vi.fn(async key => {
      claimed.delete(`${key.client_id}:${key.type}:${key.scan_week}`)
    }),
    sendAlertEmail: vi.fn(async email => {
      order.push(`email:${email.type}`)
    }),
  }
  return { ports, order, claimed }
}

describe('a platform change', () => {
  it('skips the comparison for the boundary week instead of reporting a false drop', async () => {
    // Perplexity Pro scored 60%; Google AI Overviews answers a different set of
    // questions and scores 40%. That is the swap, not the brand losing visibility.
    const changed = snapshot()
    changed.weeksByClient['client-1'] = [
      { client_id: 'client-1', scan_week: '2026-08-10', sov_score: 40, evidence: complete(), aio_first_week: '2026-08-10' },
      { client_id: 'client-1', scan_week: '2026-08-03', sov_score: 60, evidence: complete() },
    ]
    const { ports, order } = portsFor(changed)
    const result = await runAlertEvaluation(ports)
    expect(result).toMatchObject({ skipped: { ...noSkips, platform_changed: 1 }, fired: 0, evaluated: 1 })
    expect(order).toEqual([])
  })

  it('compares the next two settled weeks on the new platform set', async () => {
    const data = snapshot()
    for (const week of data.weeksByClient['client-1']) week.aio_first_week = '2026-08-03'
    const result = await runAlertEvaluation(portsFor(data).ports)
    expect(result).toMatchObject({ skipped: noSkips, fired: 2, evaluated: 1 })
  })
})

describe('runAlertEvaluation', () => {
  it.each([
    ['partial', { state: 'partial', settled: 12 }],
    ['unclassified', { state: 'unclassified', classified: 10 }],
    ['no_answers', { state: 'no_answers', answered: 0, noOverview: 15, classified: 0, mentioned: 0 }],
    ['mixed', { state: 'mixed', provenance: 'mixed', expected: null }],
    ['ledger_mismatch', { state: 'partial', ledgerMismatch: true }],
  ] as const)('counts %s once for the client and suppresses all deliveries', async (reason, evidence) => {
    const data = snapshot([config(), config()])
    data.weeksByClient['client-1'][0].evidence = complete(evidence)
    const { ports } = portsFor(data)
    expect(await runAlertEvaluation(ports)).toMatchObject({ processed: 1, evaluated: 0, fired: 0, skipped: { ...noSkips, [reason]: 1 } })
    expect(ports.sendAlertEmail).not.toHaveBeenCalled()
    expect(ports.upsertNotification).not.toHaveBeenCalled()
  })

  it.each([
    ['baseline_partial', { state: 'partial', settled: 12 }],
    ['sample_changed', { sample: 'sample-b' }],
  ] as const)('skips a comparison for %s and keeps the latest week evaluated', async (reason, evidence) => {
    const data = snapshot()
    data.weeksByClient['client-1'][1].evidence = complete(evidence)
    expect(await runAlertEvaluation(portsFor(data).ports)).toMatchObject({ evaluated: 1, fired: 0, skipped: { ...noSkips, [reason]: 1 } })
    data.weeksByClient['client-1'][0].sov_score = 65
    data.weeksByClient['client-1'][1].sov_score = 40
    expect(await runAlertEvaluation(portsFor(data).ports)).toMatchObject({ evaluated: 1, fired: 0 })
  })

  it('previews fired and skipped decisions with no notification or delivery writes', async () => {
    const { ports } = portsFor(snapshot([config(), config({client_id: 'client-2'})]))
    const result = await runAlertEvaluation(ports, { preview: true })
    expect(result).toMatchObject({ processed: 2, evaluated: 1, fired: 2, emailed: 0, skipped: { ...noSkips, no_week: 1 }, decisions: [
      { clientId: 'client-1', week: '2026-08-10', verdict: { week: { usable: true } }, fired: ['sov_threshold', 'sov_wow_drop'] },
      { clientId: 'client-2', week: null, verdict: { week: { usable: false, reason: 'no_week' } }, fired: [] },
    ] })
    expect(ports.upsertNotification).not.toHaveBeenCalled()
    expect(ports.claimEmailDelivery).not.toHaveBeenCalled()
    expect(ports.releaseEmailDelivery).not.toHaveBeenCalled()
    expect(ports.sendAlertEmail).not.toHaveBeenCalled()
  })

  it('creates independent threshold and week-over-week actions for one client', async () => {
    const { ports } = portsFor()

    const result = await runAlertEvaluation(ports)

    expect(result).toEqual({ skipped: noSkips, processed: 1, stale: 0, evaluated: 1, fired: 2, emailed: 2, deferred: 0, emailFailures: 0, notificationFailures: 0 })
    expect(ports.upsertNotification).toHaveBeenCalledTimes(2)
    expect(ports.sendAlertEmail).toHaveBeenCalledTimes(2)
    expect(ports.upsertNotification).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining('6 of 12 classified answers mentioned Acme; 12 of 15 checks had an answer; 3 had no AI Overview.'),
    }))
    expect(ports.sendAlertEmail).toHaveBeenCalledWith(expect.objectContaining({ week: '2026-08-10', evidence: complete(),
      evidenceUrl: 'https://app.example/en/dashboard/client-1/observations?week=2026-08-10',
      dashboardUrl: 'https://app.example/en/dashboard/client-1',
    }))
    expect(ports.upsertNotification).toHaveBeenNthCalledWith(1, expect.objectContaining({ type: 'sov_threshold' }))
    expect(ports.upsertNotification).toHaveBeenNthCalledWith(2, expect.objectContaining({ type: 'sov_wow_drop' }))
  })

  it('does not fire threshold, week-over-week, or recovery policies when the latest score is null', async () => {
    const data = snapshot()
    data.weeksByClient['client-1'] = [
      { client_id: 'client-1', scan_week: '2026-08-10', sov_score: null, evidence: complete() },
      { client_id: 'client-1', scan_week: '2026-08-03', sov_score: 60, evidence: complete() },
    ]
    const { ports } = portsFor(data)

    const result = await runAlertEvaluation(ports)

    expect(result).toEqual({ skipped: { ...noSkips, partial: 1 }, processed: 1, stale: 0, evaluated: 0, fired: 0, emailed: 0, deferred: 0, emailFailures: 0, notificationFailures: 0 })
    expect(ports.upsertNotification).not.toHaveBeenCalled()
    expect(ports.sendAlertEmail).not.toHaveBeenCalled()
  })

  it('treats a null previous score as unknown instead of firing threshold, week-over-week, or recovery policies', async () => {
    const data = snapshot()
    data.weeksByClient['client-1'] = [
      { client_id: 'client-1', scan_week: '2026-08-10', sov_score: 40, evidence: complete() },
      { client_id: 'client-1', scan_week: '2026-08-03', sov_score: null, evidence: complete() },
    ]
    const { ports } = portsFor(data)

    const result = await runAlertEvaluation(ports)

    expect(result).toEqual({ skipped: { ...noSkips, baseline_partial: 1 }, processed: 1, stale: 0, evaluated: 1, fired: 0, emailed: 0, deferred: 0, emailFailures: 0, notificationFailures: 0 })
    expect(ports.upsertNotification).not.toHaveBeenCalled()
    expect(ports.sendAlertEmail).not.toHaveBeenCalled()
  })

  it('still fires a threshold action for a first observed below-threshold score when no previous week exists', async () => {
    const data = snapshot()
    data.weeksByClient['client-1'] = [
      { client_id: 'client-1', scan_week: '2026-08-10', sov_score: 40, evidence: complete() },
    ]
    const { ports } = portsFor(data)

    const result = await runAlertEvaluation(ports)

    expect(result).toEqual({ skipped: { ...noSkips, baseline_missing: 1 }, processed: 1, stale: 0, evaluated: 1, fired: 1, emailed: 1, deferred: 0, emailFailures: 0, notificationFailures: 0 })
    expect(ports.upsertNotification).toHaveBeenCalledWith(expect.objectContaining({ type: 'sov_threshold' }))
    expect(ports.sendAlertEmail).toHaveBeenCalledWith(expect.objectContaining({
      type: 'sov_threshold',
      currentSov: 40,
      previousSov: undefined,
    }))
  })

  it('creates an independent recovery action when sov returns to the threshold', async () => {
    const recoveryConfig = config({
      id: 'alert-recovery',
      client_id: 'client-recovery',
      enabled_wow: false,
      client: { id: 'client-recovery', brand_name: 'Recovered Co', account_id: 'account-recovery' },
    })
    const recoverySnapshot: AlertSnapshot = {
      configs: [recoveryConfig],
      weeksByClient: {
        'client-recovery': [
          { client_id: 'client-recovery', scan_week: '2026-08-10', sov_score: 50, evidence: complete() },
          { client_id: 'client-recovery', scan_week: '2026-08-03', sov_score: 45, evidence: complete() },
        ],
      },
      emailsByAccount: { 'account-recovery': 'recovery@example.com' },
      dashboardUrlByClient: { 'client-recovery': 'https://app.example/en/dashboard/client-recovery' },
      // Matches weeksByClient['client-recovery'][0] so this fixture is fresh.
      currentScanWeek: '2026-08-10',
    }
    const { ports } = portsFor(recoverySnapshot)

    const result = await runAlertEvaluation(ports)

    expect(result).toEqual({ skipped: noSkips, processed: 1, stale: 0, evaluated: 1, fired: 1, emailed: 1, deferred: 0, emailFailures: 0, notificationFailures: 0 })
    expect(ports.upsertNotification).toHaveBeenCalledTimes(1)
    expect(ports.sendAlertEmail).toHaveBeenCalledTimes(1)
    expect(ports.upsertNotification).toHaveBeenCalledWith(expect.objectContaining({ type: 'sov_recovery' }))
    expect(ports.sendAlertEmail).toHaveBeenCalledWith(expect.objectContaining({ type: 'sov_recovery' }))
  })

  it('evaluates all actions before delivering them in deterministic order', async () => {
    const secondConfigWeeks = [
      { client_id: 'client-2', scan_week: '2026-08-10', sov_score: 60, evidence: complete() },
      { client_id: 'client-2', scan_week: '2026-08-03', sov_score: 75, evidence: complete() },
    ]
    const data: AlertSnapshot = {
      configs: [
        config({ enabled_wow: false }),
        config({
          id: 'alert-2',
          client_id: 'client-2',
          enabled_sov: false,
          wow_threshold: 10,
          client: { id: 'client-2', brand_name: 'Bravo', account_id: 'account-2' },
        }),
      ],
      weeksByClient: {
        'client-1': [
          { client_id: 'client-1', scan_week: '2026-08-10', sov_score: 40, evidence: complete() },
          { client_id: 'client-1', scan_week: '2026-08-03', sov_score: 60, evidence: complete() },
        ],
        'client-2': secondConfigWeeks,
      },
      emailsByAccount: {
        'account-1': 'owner@example.com',
        'account-2': 'bravo@example.com',
      },
      dashboardUrlByClient: {
        'client-1': 'https://app.example/en/dashboard/client-1',
        'client-2': 'https://app.example/en/dashboard/client-2',
      },
      // Matches both clients' weeksByClient[0] so this fixture is fresh.
      currentScanWeek: '2026-08-10',
    }
    const { ports, order } = portsFor(data)
    vi.mocked(ports.upsertNotification).mockImplementation(async notification => {
      order.push(`notification:${notification.type}:${notification.client_id}`)
      if (notification.client_id === 'client-1') {
        secondConfigWeeks[0].sov_score = 74
        secondConfigWeeks[1].sov_score = 75
      }
    })
    vi.mocked(ports.sendAlertEmail).mockImplementation(async email => {
      order.push(`email:${email.type}:${email.clientId}`)
    })

    // concurrency: 1 keeps clients strictly sequential so the assertion below
    // stays a precise order check. Delivery concurrency is otherwise per-client
    // (see "keeps one client's alerts in order..."), not a claim that
    // evaluation itself happens client by client — the mutation above proves
    // evaluation for every client is already done before delivery starts,
    // which holds at any concurrency.
    await runAlertEvaluation(ports, { concurrency: 1 })

    expect(order).toEqual([
      'notification:sov_threshold:client-1', 'email:sov_threshold:client-1',
      'notification:sov_wow_drop:client-2', 'email:sov_wow_drop:client-2',
    ])
    expect(ports.upsertNotification).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ type: 'sov_wow_drop', client_id: 'client-2' }),
    )
    expect(ports.sendAlertEmail).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ type: 'sov_wow_drop', clientId: 'client-2' }),
    )
  })

  it('continues after notification or email adapter failures', async () => {
    const { ports } = portsFor()
    vi.mocked(ports.upsertNotification).mockRejectedValueOnce(new Error('notification unavailable'))
    vi.mocked(ports.sendAlertEmail).mockRejectedValueOnce(new Error('email unavailable'))

    await expect(runAlertEvaluation(ports)).resolves.toEqual({
      skipped: noSkips,
      processed: 1,
      stale: 0,
      evaluated: 1,
      fired: 2,
      emailed: 1,
      deferred: 0,
      emailFailures: 1,
      notificationFailures: 1,
    })
    expect(ports.upsertNotification).toHaveBeenCalledTimes(2)
    expect(ports.sendAlertEmail).toHaveBeenCalledTimes(2)
  })

  it('counts a failing upsertNotification independently of email delivery, which still reflects successful sends', async () => {
    // The bug this closes: emailFailures had no counterpart, so a notification
    // write that fails on every run (e.g. migration 033's index missing, so the
    // ON CONFLICT arbiter 42P10s) was invisible -- emails kept sending and the
    // run looked fully healthy.
    const { ports } = portsFor()
    vi.mocked(ports.upsertNotification).mockRejectedValueOnce(new Error('42P10 no unique or exclusion constraint'))

    const result = await runAlertEvaluation(ports)

    expect(result).toEqual({ skipped: noSkips, processed: 1, stale: 0, evaluated: 1, fired: 2, emailed: 2, deferred: 0, emailFailures: 0, notificationFailures: 1 })
    expect(ports.upsertNotification).toHaveBeenCalledTimes(2)
    expect(ports.sendAlertEmail).toHaveBeenCalledTimes(2)
  })

  it('propagates snapshot-loading failures without attempting delivery', async () => {
    const { ports } = portsFor()
    vi.mocked(ports.loadSnapshot).mockRejectedValueOnce(new Error('snapshot unavailable'))

    await expect(runAlertEvaluation(ports)).rejects.toThrow('snapshot unavailable')
    expect(ports.upsertNotification).not.toHaveBeenCalled()
    expect(ports.sendAlertEmail).not.toHaveBeenCalled()
  })

  it('skips a client whose latest aggregate week is not the current week', async () => {
    // The silent drop this closes. With the rollup not yet landed, weeks[0] is
    // LAST week's row. The evaluator used to re-derive last week's action,
    // whose ledger row last week's run already claimed, so the claim returned
    // false and the outcome was 'suppressed' -- reported as
    // {fired: 1, emailed: 0, emailFailures: 0}, which is byte-identical to a
    // healthy idempotent re-run. The client's real current-week alert was never
    // computed and nothing anywhere said so.
    const data = snapshot()
    data.currentScanWeek = '2026-08-17'   // a week later than the fixture rows

    const { ports } = portsFor(data)

    const result = await runAlertEvaluation(ports)

    expect(result).toEqual({
      skipped: noSkips,
      processed: 1,
      stale: 1,
      evaluated: 0,
      fired: 0,
      emailed: 0,
      deferred: 0,
      emailFailures: 0,
      notificationFailures: 0,
    })
    expect(ports.upsertNotification).not.toHaveBeenCalled()
    expect(ports.claimEmailDelivery).not.toHaveBeenCalled()
    expect(ports.sendAlertEmail).not.toHaveBeenCalled()
  })

  it('does not count a client with no weeks at all as stale, or as evaluated', async () => {
    // A brand new client has never had a rollup. That is not the same fault as
    // a client whose rollup stopped landing, and conflating them would make the
    // stale counter fire on every legitimately new workspace. It is also not
    // `evaluated`: the `!weeks.length` check runs before evaluated++ can ever
    // be reached, which is the exact gap `evaluationStatus`'s old
    // `stale === processed` rule missed -- this client trips neither counter.
    const data = snapshot()
    data.weeksByClient['client-1'] = []

    const { ports } = portsFor(data)

    const result = await runAlertEvaluation(ports)

    expect(result.stale).toBe(0)
    expect(result.evaluated).toBe(0)
    expect(result.fired).toBe(0)
  })

  it('counts a healthy fresh client as evaluated even when no alert fires', async () => {
    // Guards against conflating `evaluated` with `fired`: a client can be
    // fully assessed and legitimately trigger nothing. That is the healthy
    // common case and must not look like the client was skipped.
    const data = snapshot()
    data.weeksByClient['client-1'] = [
      // Above threshold both weeks, and the week-over-week move (2 points) is
      // well under the 10-point wow_threshold from the default config -- no
      // threshold crossing, no wow drop, no recovery.
      { client_id: 'client-1', scan_week: '2026-08-10', sov_score: 70, evidence: complete() },
      { client_id: 'client-1', scan_week: '2026-08-03', sov_score: 72, evidence: complete() },
    ]
    const { ports } = portsFor(data)

    const result = await runAlertEvaluation(ports)

    expect(result.evaluated).toBe(1)
    expect(result.fired).toBe(0)
    expect(ports.upsertNotification).not.toHaveBeenCalled()
    expect(ports.sendAlertEmail).not.toHaveBeenCalled()
  })

  it('skips a stale client while a fresh client in the same run still fires', async () => {
    const staleConfig = config({
      id: 'alert-stale', client_id: 'client-stale',
      client: { id: 'client-stale', brand_name: 'Stale Co', account_id: 'account-stale' },
    })
    const freshConfig = config({
      id: 'alert-fresh', client_id: 'client-fresh',
      client: { id: 'client-fresh', brand_name: 'Fresh Co', account_id: 'account-fresh' },
    })
    const data: AlertSnapshot = {
      configs: [staleConfig, freshConfig],
      weeksByClient: {
        // Rollup never landed this week for this client -- weeks[0] is last week's row.
        'client-stale': [{ client_id: 'client-stale', scan_week: '2026-08-03', sov_score: 40, evidence: complete() }],
        'client-fresh': [
          { client_id: 'client-fresh', scan_week: '2026-08-10', sov_score: 40, evidence: complete() },
          { client_id: 'client-fresh', scan_week: '2026-08-03', sov_score: 60, evidence: complete() },
        ],
      },
      emailsByAccount: { 'account-stale': 'stale@example.com', 'account-fresh': 'fresh@example.com' },
      dashboardUrlByClient: {
        'client-stale': 'https://app.example/en/dashboard/client-stale',
        'client-fresh': 'https://app.example/en/dashboard/client-fresh',
      },
      currentScanWeek: '2026-08-10',
    }
    const { ports } = portsFor(data)

    const result = await runAlertEvaluation(ports)

    // client-fresh drops from 60 to 40 across the 50% threshold, which fires
    // both the threshold-crossing and week-over-week policies -- fired/emailed
    // are 2, not 1, for that one fresh client's two independent alerts.
    expect(result).toEqual({
      skipped: noSkips,
      processed: 2, stale: 1, evaluated: 1, fired: 2, emailed: 2, deferred: 0,
      emailFailures: 0, notificationFailures: 0,
    })
    expect(ports.upsertNotification).toHaveBeenCalledTimes(2)
    expect(ports.upsertNotification).toHaveBeenCalledWith(expect.objectContaining({ client_id: 'client-fresh' }))
  })

  it('stops on the time budget and reports the alerts it did not reach', async () => {
    // Truncation used to be silent: the function was killed mid-loop at
    // maxDuration, and because loadConfigs orders by ac.id ASC it was the same
    // suffix of customers every week, with no cron retry for seven days.
    const configs = Array.from({ length: 4 }, (_, index) =>
      config({
        id: `alert-${index}`,
        client_id: `client-${index}`,
        client: { id: `client-${index}`, brand_name: `Brand ${index}`, account_id: `account-${index}` },
      }),
    )
    const data = snapshot(configs)
    for (const item of configs) {
      data.weeksByClient[item.client_id] = [
        { client_id: item.client_id, scan_week: '2026-08-10', sov_score: 40, evidence: complete() },
        { client_id: item.client_id, scan_week: '2026-08-03', sov_score: 60, evidence: complete() },
      ]
      data.emailsByAccount[item.client.account_id] = 'owner@example.com'
      data.dashboardUrlByClient[item.client_id] = 'https://app.example/d'
    }

    const { ports } = portsFor(data)

    // A clock that jumps a full budget on its second read, so the first group
    // of clients is delivered and everything after it is deferred.
    let reads = 0
    const now = () => (reads++ === 0 ? 0 : 999_999)

    const result = await runAlertEvaluation(ports, { concurrency: 1, budgetMs: 1_000, now })

    expect(result.deferred).toBeGreaterThan(0)
    expect(result.emailed + result.deferred).toBe(result.fired)
  })

  it('keeps one client\'s alerts in order while running clients concurrently', async () => {
    // Concurrency is per client, never per alert: a threshold crossing and a
    // week-over-week drop for the same brand must arrive in that order.
    const { ports, order } = portsFor()

    await runAlertEvaluation(ports, { concurrency: 8 })

    expect(order).toEqual([
      'notification:sov_threshold',
      'email:sov_threshold',
      'notification:sov_wow_drop',
      'email:sov_wow_drop',
    ])
  })
})

describe('email idempotence', () => {
  it('sends nothing on a second run over the same week', async () => {
    // The bug this closes: the notification insert dedupes through its unique
    // index, so a re-run wrote no duplicate row but still sent every email.
    const { ports } = portsFor()

    const first = await runAlertEvaluation(ports)
    const firstRunSends = (ports.sendAlertEmail as ReturnType<typeof vi.fn>).mock.calls.length
    const second = await runAlertEvaluation(ports)

    expect(firstRunSends).toBe(2)
    expect(ports.sendAlertEmail).toHaveBeenCalledTimes(2)
    expect(first).toMatchObject({ emailed: 2, emailFailures: 0 })
    expect(second).toMatchObject({ emailed: 0, emailFailures: 0 })
    // A suppressed re-send is not a failure and must never trigger a release.
    expect(ports.releaseEmailDelivery).not.toHaveBeenCalled()
  })

  it('claims before sending, matching the order that makes the send-once test above hold', async () => {
    const { ports } = portsFor()

    await runAlertEvaluation(ports)

    const claimOrder = (ports.claimEmailDelivery as ReturnType<typeof vi.fn>)
      .mock.invocationCallOrder[0]
    const sendOrder = (ports.sendAlertEmail as ReturnType<typeof vi.fn>)
      .mock.invocationCallOrder[0]
    expect(claimOrder).toBeLessThan(sendOrder)
  })

  it('releases the claim when the send fails, so the next run retries', async () => {
    const { ports } = portsFor()
    ;(ports.sendAlertEmail as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new Error('resend is down'))

    await runAlertEvaluation(ports)

    expect(ports.releaseEmailDelivery).toHaveBeenCalledTimes(1)
    expect(ports.releaseEmailDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'sov_threshold', scan_week: '2026-08-10' }),
      'lease',
    )

    // Prove the release actually enables a retry, not just that it was called.
    await runAlertEvaluation(ports)
    expect(ports.sendAlertEmail).toHaveBeenCalledTimes(3)
    expect(ports.sendAlertEmail).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ type: 'sov_threshold' }),
    )
  })

  it('does not send when the claim itself fails', async () => {
    // A dead ledger must fail closed. Sending anyway would be the old bug with
    // extra steps: no record written, so every subsequent run re-sends.
    const { ports } = portsFor()
    ;(ports.claimEmailDelivery as ReturnType<typeof vi.fn>)
      .mockRejectedValue(new Error('ledger unavailable'))

    const result = await runAlertEvaluation(ports)

    expect(ports.sendAlertEmail).not.toHaveBeenCalled()
    // Notifications are independent of the email ledger and still land.
    expect(ports.upsertNotification).toHaveBeenCalledTimes(2)
    expect(result.fired).toBe(2)
    // The outage must be visible to the caller, not silently equivalent to a
    // healthy suppressed re-run — that's the whole point of emailFailures.
    expect(result.emailed).toBe(0)
    expect(result.emailFailures).toBe(2)
  })

  it('passes the recipient as ledger payload', async () => {
    const { ports } = portsFor()

    await runAlertEvaluation(ports)

    expect(ports.claimEmailDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        client_id: 'client-1',
        recipient: 'owner@example.com',
        scan_week: '2026-08-10',
      }),
    )
  })
})
