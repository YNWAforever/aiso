import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { neon } from '@neondatabase/serverless'

import { createNeonAlertStore } from '@/lib/alerts/neon-store'
import { runAlertEvaluation } from '@/lib/alerts/evaluate'

// The delivery and evidence path against real PostgreSQL, with Resend replaced by
// a recorder. This is the executable half of docs/alert-evaluation-release.md's
// pre-deploy check 8: two complete legacy weeks, a preview that writes nothing,
// two alerts delivered once, and a replay that sends no second email.
vi.mock('server-only', () => ({}))

const sql = neon(process.env.TEST_DATABASE_URL!)

const ACCOUNT = '99999999-9999-4999-8999-999999999901'
const CLIENT = '99999999-9999-4999-8999-999999999902'
const USER = '99999999-9999-4999-8999-999999999903'

/** The Monday of the current ISO week plus an offset, as Postgres reckons it. */
function shiftWeek(week: string, days: number): string {
  return new Date(Date.parse(`${week}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

async function cleanup() {
  await sql`delete from alert_email_deliveries where client_id = ${CLIENT}`
  await sql`delete from notifications where client_id = ${CLIENT}`
  await sql`delete from alert_configs where client_id = ${CLIENT}`
  await sql`delete from pulse_metrics where client_id = ${CLIENT}`
  await sql`delete from pulse_weekly_summary where client_id = ${CLIENT}`
  await sql`delete from profiles where id = ${USER}`
  await sql`delete from neon_auth.user where id = ${USER}`
  await sql`delete from clients where id = ${CLIENT}`
  await sql`delete from accounts where id = ${ACCOUNT}`
}

/**
 * Two complete weeks, legacy provenance: ten classified answers each, six mentions
 * then four, and the aggregate rollup that agrees with them. A week with a rollup
 * but no answers behind it is `partial` now, so the answers are part of the fixture.
 */
async function seed() {
  await cleanup()
  const [{ week }] = await sql`select date_trunc('week', now() at time zone 'UTC')::date::text as week`
  await sql`insert into accounts (id, plan, status) values (${ACCOUNT}, 'pro', 'active')`
  await sql`insert into clients (id, account_id, brand_name, status, competitors)
    values (${CLIENT}, ${ACCOUNT}, 'Release Co', 'active', ${[]}::text[])`
  await sql`insert into neon_auth.user (id, email, name, "emailVerified")
    values (${USER}, 'release-smoke@example.test', 'Release owner', false)`
  await sql`insert into profiles (id, account_id, display_name) values (${USER}, ${ACCOUNT}, 'Release owner')`
  await sql`insert into alert_configs
      (client_id, enabled_sov, sov_threshold, enabled_wow, wow_threshold, notify_email, notify_inapp)
    values (${CLIENT}, true, 50, true, 10, true, true)`

  for (const [scanWeek, mentions, sov] of [
    [shiftWeek(week, -7), 6, 60],
    [week, 4, 40],
  ] as const) {
    await sql`insert into pulse_weekly_summary (client_id, scan_week, platform, total_queries, brand_mentions, sov_score)
      values (${CLIENT}, ${scanWeek}::date, null, 10, ${mentions}, ${sov})`
    await sql`insert into pulse_metrics
        (client_id, platform, question, raw_answer, scan_week, brand_mentioned, classification_status)
      select ${CLIENT}, 'gpt-4o', 'Question ' || n, 'A classified answer.', ${scanWeek}::date,
        n <= ${mentions}, 'classified'
      from generate_series(1, 10) n`
  }
  return week
}

let currentWeek = ''

beforeAll(async () => { currentWeek = await seed() })
beforeEach(async () => {
  // Each test starts from the fixture's pristine state; the delivery tests add rows.
  await sql`delete from alert_email_deliveries where client_id = ${CLIENT}`
  await sql`delete from notifications where client_id = ${CLIENT}`
})
afterAll(cleanup)

describe('weekly alert delivery', () => {
  it('reads both seeded weeks as complete legacy records that agree with their rollups', async () => {
    const snapshot = await createNeonAlertStore(sql).loadSnapshot()
    const weeks = snapshot.weeksByClient[CLIENT]

    expect(weeks).toHaveLength(2)
    expect(weeks[0].scan_week).toBe(currentWeek)
    expect(weeks[0].scan_week).toBe(snapshot.currentScanWeek)
    expect(weeks[0].sov_score).toBe(40)
    expect(weeks[0].evidence).toMatchObject({
      provenance: 'legacy', expected: null, settled: 10, recorded: 10, answered: 10,
      noOverview: 0, classified: 10, mentioned: 4, state: 'complete',
    })
    expect(weeks[1].evidence).toMatchObject({ state: 'complete', mentioned: 6 })
    // The same questions in both weeks, so the two samples stay comparable.
    expect(weeks[0].evidence.sample).toBe(weeks[1].evidence.sample)
  })

  it('previews both actions without writing a notification, a claim or an email', async () => {
    const sendAlertEmail = vi.fn(async () => undefined)
    const store = createNeonAlertStore(sql)

    const preview = await runAlertEvaluation({ ...store, sendAlertEmail }, { preview: true })

    expect(preview).toMatchObject({ processed: 1, evaluated: 1, fired: 2 })
    expect(preview.decisions?.[0]?.fired.slice().sort()).toEqual(['sov_threshold', 'sov_wow_drop'])
    expect(sendAlertEmail).not.toHaveBeenCalled()
    expect(await sql`select count(*)::int as n from notifications where client_id = ${CLIENT}`).toEqual([{ n: 0 }])
    expect(await sql`select count(*)::int as n from alert_email_deliveries where client_id = ${CLIENT}`).toEqual([{ n: 0 }])

    // Repeatable: a preview is a read, so asking twice changes nothing.
    expect(await runAlertEvaluation({ ...store, sendAlertEmail }, { preview: true })).toMatchObject({ fired: 2 })
    expect(sendAlertEmail).not.toHaveBeenCalled()
    expect(await sql`select count(*)::int as n from notifications where client_id = ${CLIENT}`).toEqual([{ n: 0 }])
  })

  it('delivers each action once and sends no second email on a replay', async () => {
    const sendAlertEmail = vi.fn(async () => undefined)
    const store = createNeonAlertStore(sql)

    expect(await runAlertEvaluation({ ...store, sendAlertEmail }))
      .toMatchObject({ processed: 1, evaluated: 1, fired: 2, emailed: 2, emailFailures: 0 })
    expect(sendAlertEmail).toHaveBeenCalledTimes(2)
    const [email] = (sendAlertEmail.mock.calls[0] as unknown) as [{
      week: string; evidenceUrl: string; evidence: { mentioned: number; classified: number }
    }]
    expect(email.week).toBe(currentWeek)
    expect(email.evidenceUrl).toContain('/observations?week=')
    expect(email.evidence).toMatchObject({ mentioned: 4, classified: 10 })

    const notifications = await sql`select message from notifications where client_id = ${CLIENT}`
    expect(notifications).toHaveLength(2)
    // The counts travel with the score: the owner can check the sample.
    expect(notifications.map(row => String(row.message))).toEqual(expect.arrayContaining([
      expect.stringContaining('4 of 10 classified answers mentioned Release Co'),
    ]))

    const replay = await runAlertEvaluation({ ...store, sendAlertEmail })
    expect(replay).toMatchObject({ fired: 2, emailed: 0, emailFailures: 0 })
    expect(sendAlertEmail).toHaveBeenCalledTimes(2)
    expect(await sql`select count(*)::int as n from alert_email_deliveries where client_id = ${CLIENT}`).toEqual([{ n: 2 }])
    expect(await sql`select count(*)::int as n from notifications where client_id = ${CLIENT}`).toEqual([{ n: 2 }])
  })
})
