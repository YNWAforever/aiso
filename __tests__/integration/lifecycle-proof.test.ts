import { neon } from '@neondatabase/serverless'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  emptyLifecycleProofCounts,
  evaluateLifecycleProof,
} from '@/lib/lifecycle/proof'
import {
  loadLifecycleProofFacts,
  type LifecycleProofSql,
} from '@/lib/lifecycle/proof-db'

const owner = neon(process.env.TEST_DATABASE_URL!)
const sql = owner as unknown as LifecycleProofSql

const ACCOUNT = 'a7120000-0000-4000-8000-000000000001'
const OTHER_ACCOUNT = 'a7120000-0000-4000-8000-000000000009'
const P1 = 'b7120000-0000-4000-8000-000000000001'
const P2 = 'b7120000-0000-4000-8000-000000000002'
const P3 = 'b7120000-0000-4000-8000-000000000003'
const P4 = 'b7120000-0000-4000-8000-000000000004'
const CLIENT = 'c7120000-0000-4000-8000-000000000001'
const PROFILES = [P1, P2, P3, P4]

const SINCE = '2026-12-01T00:00:00.000Z'
const UNTIL = '2026-12-15T00:00:00.000Z'
const NOW_MS = Date.parse('2026-12-15T00:00:00.000Z')
const HOUR_MS = 3_600_000

async function cleanup() {
  await owner`delete from public.lifecycle_reminders where account_id = ${ACCOUNT}::uuid`
  await owner`delete from public.lifecycle_preferences where account_id = ${ACCOUNT}::uuid`
  await owner`delete from public.clients where id = ${CLIENT}::uuid`
  await owner`delete from public.profiles where account_id = ${ACCOUNT}::uuid`
  await owner`delete from public.accounts where id = ${ACCOUNT}::uuid`
  for (const id of PROFILES) await owner`delete from neon_auth.user where id = ${id}::uuid`
}

type WeeklySeed = {
  profileId: string
  index: number
  state: 'delivered' | 'actioned' | 'dismissed' | 'reserved'
  reservedAt: string
  deliveredAt?: string
  settledAt?: string
  expiresAt?: string
}

async function addWeeklyReminder(input: WeeklySeed) {
  const reservedMs = Date.parse(input.reservedAt)
  const deliveredAt = input.deliveredAt ?? null
  const settledAt = input.settledAt ?? null
  const expiresAt = input.expiresAt ?? new Date(reservedMs + 24 * HOUR_MS).toISOString()
  const updatedAt = [input.reservedAt, deliveredAt, settledAt]
    .filter((value): value is string => value !== null).sort().at(-1)!
  await owner`insert into public.lifecycle_reminders(
    account_id, recipient_profile_id, client_id, touchpoint, channel, state, reason,
    resource_id, period_key, occurrence, scope_key, dedupe_key, action_kind, action_href,
    reserved_at, expires_at, delivered_at, settled_at, updated_at
  ) values(
    ${ACCOUNT}::uuid, ${input.profileId}::uuid, ${CLIENT}::uuid, 'weekly_next_move', 'in_app',
    ${input.state}, 'home_next_move', 'home', '2026-W49', 1,
    ${`proof-weekly-${input.index}`}, ${`proof-weekly-dedupe-${input.index}`},
    'review_results', ${`/en/dashboard/${CLIENT}/actions`},
    ${input.reservedAt}::timestamptz, ${expiresAt}::timestamptz,
    ${deliveredAt}::timestamptz, ${settledAt}::timestamptz, ${updatedAt}::timestamptz
  )`
}

async function addMonthlyExpired() {
  await owner`insert into public.lifecycle_reminders(
    account_id, recipient_profile_id, client_id, touchpoint, channel, state, reason,
    resource_id, period_key, occurrence, scope_key, dedupe_key, action_kind, action_href,
    reserved_at, expires_at, delivered_at, settled_at, updated_at
  ) values(
    ${ACCOUNT}::uuid, ${P1}::uuid, ${CLIENT}::uuid, 'monthly_close', 'in_app',
    'expired', 'monthly_close_not_started', 'monthly_close', '2026-12', 1,
    ${`monthly_close:${ACCOUNT}:${CLIENT}:brand_month:2026-12`}, 'proof-monthly-dedupe-1',
    'open_monthly_close', ${`/en/dashboard/reports/monthly/${CLIENT}?m=2026-12&view=report`},
    '2026-12-05T00:00:00.000Z'::timestamptz, '2026-12-06T00:00:00.000Z'::timestamptz,
    null, '2026-12-05T00:24:00.000Z'::timestamptz, '2026-12-05T00:24:00.000Z'::timestamptz
  )`
}

async function seed() {
  await cleanup()
  await owner`insert into public.accounts(id, plan, status, stripe_subscription_id)
    values (${ACCOUNT}::uuid, 'pro', 'active', ${`sub_lifecycle_proof_${ACCOUNT}`})`
  await owner`insert into public.clients(id, account_id, brand_name, domain, industry, status, competitors)
    values (${CLIENT}::uuid, ${ACCOUNT}::uuid, 'Lifecycle Proof', 'lifecycle-proof.example', null, 'active', '{}')`
  for (const [index, id] of PROFILES.entries()) {
    await owner`insert into neon_auth.user(id, email, name, "emailVerified")
      values (${id}::uuid, ${`lifecycle-proof-${index}@example.test`}, 'Lifecycle proof fixture', false)`
    if (index === 2) {
      await owner`insert into public.profiles(id, account_id, display_name, deactivated_at, deactivated_by)
        values (${id}::uuid, ${ACCOUNT}::uuid, 'Lifecycle proof fixture', now(), ${P1}::uuid)`
    } else {
      await owner`insert into public.profiles(id, account_id, display_name)
        values (${id}::uuid, ${ACCOUNT}::uuid, 'Lifecycle proof fixture')`
    }
  }
  await owner`insert into public.lifecycle_preferences(
    profile_id, account_id, in_app_enabled, weekly_next_move, monthly_close,
    approval_nudge, delivery_nudge, suppressed, locale
  ) values
    (${P1}::uuid, ${ACCOUNT}::uuid, true, true, true, true, true, false, 'en'),
    (${P2}::uuid, ${ACCOUNT}::uuid, true, false, true, true, true, false, 'en'),
    (${P3}::uuid, ${ACCOUNT}::uuid, true, true, true, true, true, false, 'en')`

  await addWeeklyReminder({ profileId: P1, index: 1, state: 'delivered', reservedAt: '2026-12-02T00:00:00.000Z', deliveredAt: '2026-12-02T00:00:10.000Z' })
  await addWeeklyReminder({ profileId: P1, index: 2, state: 'actioned', reservedAt: '2026-12-03T00:00:00.000Z', deliveredAt: '2026-12-03T00:00:20.000Z', settledAt: '2026-12-03T00:02:20.000Z' })
  await addWeeklyReminder({ profileId: P2, index: 3, state: 'dismissed', reservedAt: '2026-12-04T00:00:00.000Z', deliveredAt: '2026-12-04T00:00:30.000Z', settledAt: '2026-12-04T00:01:30.000Z' })
  await addWeeklyReminder({ profileId: P3, index: 4, state: 'delivered', reservedAt: '2026-12-05T00:00:00.000Z', deliveredAt: '2026-12-05T00:00:06.000Z' })
  await addWeeklyReminder({ profileId: P4, index: 5, state: 'delivered', reservedAt: '2026-12-06T00:00:00.000Z', deliveredAt: '2026-12-06T00:00:09.000Z' })
  await addWeeklyReminder({ profileId: P1, index: 6, state: 'reserved', reservedAt: '2026-12-11T00:00:00.000Z', expiresAt: '2026-12-12T00:00:00.000Z' })
  await addWeeklyReminder({ profileId: P1, index: 7, state: 'reserved', reservedAt: '2026-12-14T06:00:00.000Z', expiresAt: '2026-12-15T06:00:00.000Z' })
  await addMonthlyExpired()
}

beforeAll(() => {
  if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is not set — globalSetup did not provision a branch')
})
beforeEach(seed, 60_000)
afterAll(async () => {
  try { await cleanup() } catch { /* best effort on the disposable branch */ }
})

describe('lifecycle proof facts on a disposable Neon branch', () => {
  it('loads aggregate facts through the shipped schema and fails closed to hold', async () => {
    const facts = await loadLifecycleProofFacts(sql, {
      since: SINCE, until: UNTIL, nowMs: NOW_MS,
    })
    expect(facts.weekly_next_move).toEqual({
      reserved: 7, delivered: 5, actioned: 1, dismissed: 1, cancelled: 0, expired: 0,
      active: 5, staleReserved: 1, cadenceViolations: 0, reachedRecipients: 4,
      currentlyDisabledRecipients: 3, medianSecondsToDelivery: 10, medianSecondsToSettle: 90,
    })
    expect(facts.monthly_close).toEqual({
      reserved: 1, delivered: 0, actioned: 0, dismissed: 0, cancelled: 0, expired: 1,
      active: 0, staleReserved: 0, cadenceViolations: 0, reachedRecipients: 0,
      currentlyDisabledRecipients: 0, medianSecondsToDelivery: null, medianSecondsToSettle: null,
    })
    expect(facts.approval_nudge).toEqual(emptyLifecycleProofCounts())
    expect(facts.delivery_nudge).toEqual(emptyLifecycleProofCounts())

    const scopedOut = await loadLifecycleProofFacts(sql, {
      since: SINCE, until: UNTIL, nowMs: NOW_MS, accountIds: [OTHER_ACCOUNT],
    })
    expect(scopedOut).toEqual({
      weekly_next_move: emptyLifecycleProofCounts(),
      monthly_close: emptyLifecycleProofCounts(),
      approval_nudge: emptyLifecycleProofCounts(),
      delivery_nudge: emptyLifecycleProofCounts(),
    })

    const snapshot = evaluateLifecycleProof({
      now: NOW_MS, window: { since: SINCE, until: UNTIL }, facts,
    })
    expect(snapshot.evidence).toEqual({ available: true, reason: null })
    expect(snapshot.outcome).toBe('hold')
    expect(snapshot.touchpoints[0]).toMatchObject({
      touchpoint: 'weekly_next_move', decision: 'hold', reasons: ['insufficient_evidence'],
    })
  }, 60_000)
})
