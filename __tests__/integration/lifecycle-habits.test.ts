import { Client, neon } from '@neondatabase/serverless'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import {
  reserveInAppReminder,
  reserveWeeklyInAppReminder,
  transitionLifecycleReminder,
  updateOwnLifecyclePreferences,
} from '@/lib/lifecycle/habit-service'

const owner = neon(process.env.TEST_DATABASE_URL!)
const APP_PASSWORD = `t${Math.random().toString(36).slice(2)}${Date.now()}`
const ACCOUNT = 'a7110000-0000-4000-8000-000000000001'
const PROFILE = 'a7110000-0000-4000-8000-000000000002'
const CLIENT_A = 'a7110000-0000-4000-8000-000000000003'
const CLIENT_B = 'a7110000-0000-4000-8000-000000000004'
const NOW_MS = Date.parse('2026-12-23T09:00:00.000Z')
const ENV_ON = { FEATURE_LIFECYCLE_INAPP: '1' }
const PROFILE_REF = { id: PROFILE, account_id: ACCOUNT }
const saved = new Map<string, string | undefined>()
const ENV_KEYS = [
  'DATABASE_URL', 'EXPECTED_NEON_PROJECT_ID', 'EXPECTED_NEON_BRANCH_ID',
  'EXPECTED_DB_ROLE', 'EXPECTED_DB_NAME', 'FEATURE_LIFECYCLE_INAPP',
]
let appUrl = ''

async function cleanup() {
  await owner`delete from public.lifecycle_reminders where account_id = ${ACCOUNT}::uuid`
  await owner`delete from public.lifecycle_preferences where account_id = ${ACCOUNT}::uuid`
  await owner`delete from public.clients where id in (${CLIENT_A}::uuid, ${CLIENT_B}::uuid)`
  await owner`delete from public.profiles where id = ${PROFILE}::uuid`
  await owner`delete from public.accounts where id = ${ACCOUNT}::uuid`
  await owner`delete from neon_auth.user where id = ${PROFILE}::uuid`
}

async function seed() {
  await cleanup()
  await owner`insert into public.accounts(id, plan, status, stripe_subscription_id)
    values (${ACCOUNT}::uuid, 'pro', 'active', ${`sub_lifecycle_${ACCOUNT}`})`
  await owner`insert into neon_auth.user(id, email, name, "emailVerified")
    values (${PROFILE}::uuid, 'lifecycle-habit@example.test', 'Lifecycle fixture', false)`
  await owner`insert into public.profiles(id, account_id, display_name)
    values (${PROFILE}::uuid, ${ACCOUNT}::uuid, 'Lifecycle fixture')`
  await owner`insert into public.clients(id, account_id, brand_name, domain, industry, status, competitors)
    values
      (${CLIENT_A}::uuid, ${ACCOUNT}::uuid, 'Lifecycle A', 'lifecycle-a.example', null, 'active', '{}'),
      (${CLIENT_B}::uuid, ${ACCOUNT}::uuid, 'Lifecycle B', 'lifecycle-b.example', null, 'active', '{}')`
}

beforeAll(async () => {
  if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is not set — globalSetup did not provision a branch')
  if (process.env.ALLOW_DISPOSABLE_ROLE_PASSWORD !== '1') {
    throw new Error('ROLE_ACCEPTANCE_BLOCKED: setting a disposable role password requires explicit authorization; no role was changed')
  }
  const [identity] = await owner`select
    current_setting('neon.project_id', true) as project,
    current_setting('neon.branch_id', true) as branch,
    current_user as role,
    current_database() as database`
  await owner.query(`alter role aeo_app login password '${APP_PASSWORD}'`)
  const url = new URL(process.env.TEST_DATABASE_URL)
  url.username = 'aeo_app'
  url.password = APP_PASSWORD
  appUrl = url.toString()
  for (const key of ENV_KEYS) saved.set(key, process.env[key])
  process.env.DATABASE_URL = appUrl
  process.env.EXPECTED_NEON_PROJECT_ID = identity.project as string
  process.env.EXPECTED_NEON_BRANCH_ID = identity.branch as string
  process.env.EXPECTED_DB_ROLE = 'aeo_app'
  process.env.EXPECTED_DB_NAME = identity.database as string
  process.env.FEATURE_LIFECYCLE_INAPP = '1'
})

beforeEach(seed)

afterAll(async () => {
  try { await cleanup() } catch { /* best effort on the disposable branch */ }
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

describe('lifecycle habits on a disposable Neon branch', () => {
  it.each(['en', 'zh-HK'] as const)('serializes %s reservations as aeo_app and cancels the winner on opt-out', async locale => {
    const view = await updateOwnLifecyclePreferences(PROFILE_REF, { weeklyNextMove: true, locale }, ENV_ON)
    expect(view).toMatchObject({ inAppEnabled: true, weeklyNextMove: true, locale, revision: 1 })

    const workHref = `/${locale}/dashboard/${CLIENT_A}/actions/${CLIENT_A}?view=review`
    const runHref = `/${locale}/dashboard/${CLIENT_B}/monitor/answers?run=${CLIENT_B}&week=2026-12-21&runStatus=failed#run-status`
    const [left, right] = await Promise.all([
      reserveWeeklyInAppReminder({
        accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: CLIENT_A,
        actionKind: 'review_work', actionHref: workHref, nowMs: NOW_MS,
      }, ENV_ON),
      reserveWeeklyInAppReminder({
        accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: CLIENT_B,
        actionKind: 'review_run', actionHref: runHref, nowMs: NOW_MS,
      }, ENV_ON),
    ])
    expect([left.status, right.status].sort()).toEqual(['already_reserved', 'reserved'])
    expect(left.reminder).toEqual(right.reminder)
    const rows = await owner`select id, client_id, action_href, state, period_key, occurrence
      from public.lifecycle_reminders where account_id = ${ACCOUNT}::uuid and recipient_profile_id = ${PROFILE}::uuid`
    expect(rows).toEqual([{
      id: left.reminder?.id, state: 'reserved', period_key: '2026-W52', occurrence: 1,
      client_id: left.status === 'reserved' ? CLIENT_A : CLIENT_B,
      action_href: left.status === 'reserved' ? workHref : runHref,
    }])

    const reminderId = String(rows[0].id)
    const delivered = await transitionLifecycleReminder({
      accountId: ACCOUNT, recipientProfileId: PROFILE, reminderId, target: 'delivered',
      nowMs: NOW_MS + 60_000,
    }, ENV_ON)
    expect(delivered.status).toBe('updated')
    const disabled = await updateOwnLifecyclePreferences(PROFILE_REF, { weeklyNextMove: false, locale }, ENV_ON)
    expect(disabled.weeklyNextMove).toBe(false)
    const [afterOptOut] = await owner`select state, delivered_at, settled_at
      from public.lifecycle_reminders where id = ${reminderId}::uuid and account_id = ${ACCOUNT}::uuid`
    expect(afterOptOut.state).toBe('cancelled')
    expect(afterOptOut.delivered_at).not.toBeNull()
    expect(afterOptOut.settled_at).not.toBeNull()

    const app = neon(appUrl)
    await expect(app`delete from public.lifecycle_reminders where id = ${reminderId}::uuid and account_id = ${ACCOUNT}::uuid`)
      .rejects.toThrow(/permission denied|42501/i)
  }, 60_000)

  it('cancels a reservation that commits while opt-out waits for the preference lock', async () => {
    await updateOwnLifecyclePreferences(PROFILE_REF, { weeklyNextMove: true, locale: 'zh-HK' }, ENV_ON)
    const reservation = new Client({ connectionString: appUrl })
    await reservation.connect()
    try {
      await reservation.query('begin')
      const { rows: [held] } = await reservation.query(`
        select pg_backend_pid() as pid, public.lifecycle_reserve_weekly_in_app(
          $1::uuid, $2::uuid, $3::uuid, 'review_opportunity', $4, $5::timestamptz
        ) as result`, [
        ACCOUNT, PROFILE, CLIENT_A, `/zh-HK/dashboard/${CLIENT_A}/actions?view=opportunities`, new Date(NOW_MS),
      ])
      expect(held.result.status).toBe('reserved')

      const [disabled] = await Promise.all([
        updateOwnLifecyclePreferences(PROFILE_REF, { weeklyNextMove: false, locale: 'zh-HK' }, ENV_ON),
        vi.waitFor(async () => {
          const waiting = await owner`select 1 from pg_stat_activity
            where usename = 'aeo_app' and ${held.pid}::int = any(pg_blocking_pids(pid))`
          expect(waiting).toHaveLength(1)
        }, { timeout: 10_000, interval: 100 }).then(() => reservation.query('commit')),
      ])
      expect(disabled.weeklyNextMove).toBe(false)
      const rows = await owner`select id, state, delivered_at, settled_at
        from public.lifecycle_reminders where account_id = ${ACCOUNT}::uuid and recipient_profile_id = ${PROFILE}::uuid`
      expect(rows).toEqual([{
        id: held.result.reminder.id, state: 'cancelled', delivered_at: null, settled_at: expect.anything(),
      }])
    } finally {
      await reservation.end()
    }
  }, 60_000)

  it('serializes generalized monthly-close reservation and cancels it on touchpoint opt-out', async () => {
    await updateOwnLifecyclePreferences(PROFILE_REF, {
      weeklyNextMove: false, monthlyClose: true, approvalNudge: false, deliveryNudge: false, locale: 'zh-HK',
    }, ENV_ON)
    const input = {
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: CLIENT_A,
      touchpoint: 'monthly_close' as const, reason: 'monthly_close_not_started' as const,
      resourceId: 'monthly_close', periodKey: '2026-12',
      actionKind: 'open_monthly_close' as const,
      actionHref: `/zh-HK/dashboard/reports/monthly/${CLIENT_A}?m=2026-12&view=report`,
      nowMs: Date.parse('2026-12-23T09:00:00.000Z'),
    }
    const [left, right] = await Promise.all([
      reserveInAppReminder(input, ENV_ON), reserveInAppReminder(input, ENV_ON),
    ])
    expect([left.status, right.status].sort()).toEqual(['already_reserved', 'reserved'])
    if (left.status === 'reserved' && right.status === 'already_reserved') expect(right.reminder.id).toBe(left.reminder.id)
    else if (right.status === 'reserved' && left.status === 'already_reserved') expect(left.reminder.id).toBe(right.reminder.id)
    else throw new Error('expected one reserved and one replayed monthly-close reservation')
    const rows = await owner`select occurrence, period_key, action_kind, action_href, state
      from public.lifecycle_reminders where account_id = ${ACCOUNT}::uuid and recipient_profile_id = ${PROFILE}::uuid`
    expect(rows).toEqual([{
      occurrence: 1, period_key: '2026-12', action_kind: 'open_monthly_close',
      action_href: input.actionHref, state: 'reserved',
    }])
    const disabled = await updateOwnLifecyclePreferences(PROFILE_REF, {
      weeklyNextMove: false, monthlyClose: false, approvalNudge: false, deliveryNudge: false, locale: 'zh-HK',
    }, ENV_ON)
    expect(disabled.inAppEnabled).toBe(false)
    const after = await owner`select state, settled_at from public.lifecycle_reminders
      where account_id = ${ACCOUNT}::uuid and recipient_profile_id = ${PROFILE}::uuid`
    expect(after).toEqual([{ state: 'cancelled', settled_at: expect.anything() }])
  }, 60_000)
})
