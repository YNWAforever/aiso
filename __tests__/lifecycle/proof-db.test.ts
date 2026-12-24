import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it } from 'vitest'
import {
  emptyLifecycleProofCounts,
  evaluateLifecycleProof,
} from '@/lib/lifecycle/proof'
import {
  loadLifecycleProofFacts,
  type LifecycleProofSql,
} from '@/lib/lifecycle/proof-db'

const ACCOUNT_A = '10000000-0000-4000-8000-000000000131'
const ACCOUNT_B = '10000000-0000-4000-8000-000000000132'
const OTHER_ACCOUNT = '10000000-0000-4000-8000-000000000133'
const A1 = '20000000-0000-4000-8000-000000000131'
const A2 = '20000000-0000-4000-8000-000000000132'
const A3 = '20000000-0000-4000-8000-000000000133'
const A4 = '20000000-0000-4000-8000-000000000134'
const A5 = '20000000-0000-4000-8000-000000000135'
const A6 = '20000000-0000-4000-8000-000000000136'
const A7 = '20000000-0000-4000-8000-000000000137'
const B1 = '20000000-0000-4000-8000-000000000138'

const SINCE = '2026-12-01T00:00:00.000Z'
const UNTIL = '2026-12-15T00:00:00.000Z'
const NOW_MS = Date.parse('2026-12-15T00:00:00.000Z')

const DDL = `
  create table public.profiles(
    id uuid primary key, account_id uuid not null, deactivated_at timestamptz
  );
  create table public.lifecycle_preferences(
    profile_id uuid primary key, account_id uuid not null,
    in_app_enabled boolean not null default false,
    weekly_next_move boolean not null default false,
    monthly_close boolean not null default false,
    approval_nudge boolean not null default false,
    delivery_nudge boolean not null default false,
    suppressed boolean not null default false,
    locale text
  );
  create table public.lifecycle_reminders(
    account_id uuid not null,
    recipient_profile_id uuid not null,
    touchpoint text not null,
    channel text not null default 'in_app',
    state text not null,
    scope_key text not null,
    reserved_at timestamptz not null,
    expires_at timestamptz not null,
    delivered_at timestamptz,
    settled_at timestamptz
  );
`

async function withDb<T>(run: (pg: PGlite, sql: LifecycleProofSql, queries: string[]) => Promise<T>): Promise<T> {
  const pg = await PGlite.create()
  await pg.exec(DDL)
  const queries: string[] = []
  const sql: LifecycleProofSql = (strings, ...values) => {
    const text = strings.reduce((result, part, index) => result + (index ? `$${index}` : '') + part, '')
    queries.push(text)
    return pg.query<Record<string, unknown>>(text, values).then(result => result.rows)
  }
  try {
    return await run(pg, sql, queries)
  } finally {
    await pg.close()
  }
}

async function addProfile(
  pg: PGlite,
  id: string,
  accountId: string,
  deactivatedAt: string | null = null,
) {
  await pg.query(
    `insert into public.profiles(id, account_id, deactivated_at) values($1::uuid, $2::uuid, $3::timestamptz)`,
    [id, accountId, deactivatedAt],
  )
}

async function addPreferences(
  pg: PGlite,
  profileId: string,
  accountId: string,
  input: {
    inAppEnabled?: boolean
    weeklyNextMove?: boolean
    monthlyClose?: boolean
    approvalNudge?: boolean
    deliveryNudge?: boolean
    suppressed?: boolean
    locale?: string | null
  } = {},
) {
  await pg.query(
    `insert into public.lifecycle_preferences(
      profile_id, account_id, in_app_enabled, weekly_next_move, monthly_close,
      approval_nudge, delivery_nudge, suppressed, locale
    ) values($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9)`,
    [
      profileId, accountId,
      input.inAppEnabled ?? true,
      input.weeklyNextMove ?? true,
      input.monthlyClose ?? true,
      input.approvalNudge ?? true,
      input.deliveryNudge ?? true,
      input.suppressed ?? false,
      input.locale === undefined ? 'en' : input.locale,
    ],
  )
}

type ReminderSeed = {
  accountId?: string
  profileId: string
  touchpoint?: string
  channel?: string
  state?: string
  scopeKey: string
  reservedAt: string
  expiresAt?: string | null
  deliveredAt?: string | null
  settledAt?: string | null
}

async function addReminder(pg: PGlite, input: ReminderSeed) {
  const expiresAt = input.expiresAt === undefined
    ? new Date(Date.parse(input.reservedAt) + 24 * 3_600_000).toISOString()
    : input.expiresAt
  await pg.query(
    `insert into public.lifecycle_reminders(
      account_id, recipient_profile_id, touchpoint, channel, state, scope_key,
      reserved_at, expires_at, delivered_at, settled_at
    ) values($1::uuid, $2::uuid, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz, $9::timestamptz, $10::timestamptz)`,
    [
      input.accountId ?? ACCOUNT_A, input.profileId, input.touchpoint ?? 'weekly_next_move',
      input.channel ?? 'in_app', input.state ?? 'delivered', input.scopeKey,
      input.reservedAt, expiresAt, input.deliveredAt ?? null, input.settledAt ?? null,
    ],
  )
}

function expectSelectOnly(queries: string[]) {
  expect(queries.length).toBeGreaterThan(0)
  expect(queries.length % 3).toBe(0)
  for (const text of queries) {
    expect(text.trim()).toMatch(/^(select|with)\b/i)
    expect(text).not.toMatch(/\b(insert|update|delete|alter|drop|create|truncate|grant|revoke)\b/i)
  }
}

describe('Phase 12 lifecycle proof ledger loader', () => {
  it('aggregates windowed counts, medians, distinct reached recipients and current eligibility', async () => {
    await withDb(async (pg, sql, queries) => {
      for (const id of [A1, A2, A3, A5, A6, A7]) await addProfile(pg, id, ACCOUNT_A)
      await addProfile(pg, A4, ACCOUNT_A, '2026-12-01T00:00:00.000Z')
      await addProfile(pg, B1, ACCOUNT_B)
      for (const id of [A1, A2]) await addPreferences(pg, id, ACCOUNT_A, { locale: 'en' })
      await addPreferences(pg, A3, ACCOUNT_A, { weeklyNextMove: false })
      await addPreferences(pg, A4, ACCOUNT_A)
      await addPreferences(pg, A6, ACCOUNT_A, { suppressed: true })
      await addPreferences(pg, A7, ACCOUNT_A, { locale: null })
      await addPreferences(pg, B1, ACCOUNT_B)

      // Weekly: actioned 1, delivered-state 6, dismissed 1, cancelled 1, reserved 2.
      await addReminder(pg, { profileId: A1, scopeKey: 'w-1', state: 'actioned', reservedAt: '2026-12-02T00:00:00.000Z', deliveredAt: '2026-12-02T00:00:10.000Z', settledAt: '2026-12-02T00:01:40.000Z' })
      await addReminder(pg, { profileId: A1, scopeKey: 'w-2', state: 'delivered', reservedAt: '2026-12-03T00:00:00.000Z', deliveredAt: '2026-12-03T00:00:30.000Z' })
      await addReminder(pg, { profileId: A2, scopeKey: 'w-3', state: 'dismissed', reservedAt: '2026-12-04T00:00:00.000Z', deliveredAt: '2026-12-04T00:00:20.000Z', settledAt: '2026-12-04T00:03:20.000Z' })
      await addReminder(pg, { profileId: A3, scopeKey: 'w-4', state: 'delivered', reservedAt: '2026-12-05T00:00:00.000Z', deliveredAt: '2026-12-05T00:00:05.000Z' })
      await addReminder(pg, { profileId: A4, scopeKey: 'w-5', state: 'delivered', reservedAt: '2026-12-06T00:00:00.000Z', deliveredAt: '2026-12-06T00:00:08.000Z' })
      await addReminder(pg, { profileId: A5, scopeKey: 'w-6', state: 'delivered', reservedAt: '2026-12-07T00:00:00.000Z', deliveredAt: '2026-12-07T00:00:08.000Z' })
      await addReminder(pg, { profileId: A6, scopeKey: 'w-7', state: 'delivered', reservedAt: '2026-12-08T00:00:00.000Z', deliveredAt: '2026-12-08T00:00:08.000Z' })
      await addReminder(pg, { profileId: A7, scopeKey: 'w-8', state: 'delivered', reservedAt: '2026-12-09T00:00:00.000Z', deliveredAt: '2026-12-09T00:00:08.000Z' })
      await addReminder(pg, { profileId: A1, scopeKey: 'w-9', state: 'cancelled', reservedAt: '2026-12-10T00:00:00.000Z', settledAt: '2026-12-10T00:05:00.000Z', deliveredAt: null })
      await addReminder(pg, { profileId: A1, scopeKey: 'w-10', state: 'reserved', reservedAt: '2026-12-11T00:00:00.000Z', expiresAt: '2026-12-12T00:00:00.000Z', deliveredAt: null })
      await addReminder(pg, { profileId: A1, scopeKey: 'w-11', state: 'reserved', reservedAt: '2026-12-14T06:00:00.000Z', expiresAt: '2026-12-15T06:00:00.000Z', deliveredAt: null })

      // Excluded: before since, at the until boundary, and another channel.
      await addReminder(pg, { profileId: A1, scopeKey: 'out-before', state: 'delivered', reservedAt: '2026-11-30T23:59:59.000Z', deliveredAt: '2026-12-01T00:00:09.000Z' })
      await addReminder(pg, { profileId: A1, scopeKey: 'out-until', state: 'delivered', reservedAt: '2026-12-15T00:00:00.000Z', deliveredAt: '2026-12-15T00:00:10.000Z' })
      await addReminder(pg, { profileId: A1, scopeKey: 'out-channel', channel: 'email', state: 'delivered', reservedAt: '2026-12-12T00:00:00.000Z', deliveredAt: '2026-12-12T00:00:10.000Z' })

      // Other account row is excluded when scoped to ACCOUNT_A.
      await addReminder(pg, { accountId: ACCOUNT_B, profileId: B1, scopeKey: 'b-1', state: 'delivered', reservedAt: '2026-12-10T00:00:00.000Z', deliveredAt: '2026-12-10T00:00:12.000Z' })

      // Monthly-only row verifies per-touchpoint separation; approval/delivery stay empty.
      await addReminder(pg, { profileId: A1, touchpoint: 'monthly_close', scopeKey: 'm-1', state: 'expired', reservedAt: '2026-12-05T00:00:00.000Z', settledAt: '2026-12-05T00:24:00.000Z', deliveredAt: null })

      const scoped = await loadLifecycleProofFacts(sql, {
        since: SINCE, until: UNTIL, nowMs: NOW_MS, accountIds: [ACCOUNT_A, ACCOUNT_A.toUpperCase()],
      })
      expect(scoped.weekly_next_move).toEqual({
        reserved: 11, delivered: 8, actioned: 1, dismissed: 1, cancelled: 1, expired: 0,
        active: 8, staleReserved: 1, cadenceViolations: 0, reachedRecipients: 7,
        currentlyDisabledRecipients: 5, medianSecondsToDelivery: 8, medianSecondsToSettle: 135,
      })
      expect(scoped.monthly_close).toEqual({
        reserved: 1, delivered: 0, actioned: 0, dismissed: 0, cancelled: 0, expired: 1,
        active: 0, staleReserved: 0, cadenceViolations: 0, reachedRecipients: 0,
        currentlyDisabledRecipients: 0, medianSecondsToDelivery: null, medianSecondsToSettle: null,
      })
      expect(scoped.approval_nudge).toEqual(emptyLifecycleProofCounts())
      expect(scoped.delivery_nudge).toEqual(emptyLifecycleProofCounts())
      // The loader facts pass the evaluator's own format/invariant validation.
      expect(evaluateLifecycleProof({
        now: NOW_MS, window: { since: SINCE, until: UNTIL }, facts: scoped,
      }).evidence.available).toBe(true)

      const unscoped = await loadLifecycleProofFacts(sql, { since: SINCE, until: UNTIL, nowMs: NOW_MS })
      expect(unscoped.weekly_next_move).toMatchObject({
        reserved: 12, delivered: 9, active: 9, reachedRecipients: 8, currentlyDisabledRecipients: 5,
        medianSecondsToDelivery: 8, medianSecondsToSettle: 135,
      })
      expect(unscoped.weekly_next_move.reachedRecipients).toBeGreaterThan(scoped.weekly_next_move.reachedRecipients)
      expectSelectOnly(queries)
    })
  })

  it('counts cadence violations over all rows in scopes touched by the window, per touchpoint cap', async () => {
    await withDb(async (pg, sql, queries) => {
      const seed = (touchpoint: string, scopeKey: string, reservedAt: string) => addReminder(pg, {
        profileId: A1, touchpoint, state: 'reserved', reservedAt, scopeKey,
        expiresAt: new Date(Date.parse(reservedAt) + 24 * 3_600_000).toISOString(),
      })
      // Monthly cap 4: scope M1 has one row before the window + four inside = 5.
      await seed('monthly_close', 'M1', '2026-11-30T23:00:00.000Z')
      for (const day of ['02', '04', '06', '08']) await seed('monthly_close', 'M1', `2026-12-${day}T00:00:00.000Z`)
      // Monthly scope at cap: four rows, no violation.
      for (const day of ['02', '04', '06', '08']) await seed('monthly_close', 'M2', `2026-12-${day}T01:00:00.000Z`)
      // Five rows entirely before the window are not counted.
      for (const day of ['01', '02', '03', '04', '05']) await seed('monthly_close', 'M3', `2026-11-${day}T00:00:00.000Z`)

      // Weekly cap 1: two rows in the same recipient-week scope violate; the other is below cap.
      await seed('weekly_next_move', 'W-OVER-1', '2026-12-02T00:00:00.000Z')
      await seed('weekly_next_move', 'W-OVER-1', '2026-12-03T00:00:00.000Z')
      await seed('weekly_next_move', 'W-OK', '2026-12-02T00:00:00.000Z')

      // Work versions: approval cap 2 (three rows), delivery cap 2 (two inside + one before = 3).
      for (const day of ['02', '04', '06']) {
        await addReminder(pg, { profileId: A1, touchpoint: 'approval_nudge', scopeKey: 'AP-OVER-1', state: 'reserved', reservedAt: `2026-12-${day}T00:00:00.000Z` })
      }
      await seed('delivery_nudge', 'DEL-OK', '2026-12-02T00:00:00.000Z')
      await seed('delivery_nudge', 'DEL-OK', '2026-12-03T00:00:00.000Z')
      await addReminder(pg, { profileId: A1, touchpoint: 'delivery_nudge', scopeKey: 'DEL-OVER', state: 'reserved', reservedAt: '2026-11-30T00:00:00.000Z' })
      for (const day of ['02', '04']) {
        await addReminder(pg, { profileId: A1, touchpoint: 'delivery_nudge', scopeKey: 'DEL-OVER', state: 'reserved', reservedAt: `2026-12-${day}T00:00:00.000Z` })
      }

      const facts = await loadLifecycleProofFacts(sql, { since: SINCE, until: UNTIL, nowMs: NOW_MS })
      expect(facts.weekly_next_move.cadenceViolations).toBe(1)
      expect(facts.monthly_close.cadenceViolations).toBe(1)
      expect(facts.approval_nudge.cadenceViolations).toBe(1)
      expect(facts.delivery_nudge.cadenceViolations).toBe(1)
      expect(facts.monthly_close.reserved).toBe(8)

      // The same window scoped to an unrelated account sees no scopes and no violations.
      const other = await loadLifecycleProofFacts(sql, {
        since: SINCE, until: UNTIL, nowMs: NOW_MS, accountIds: [OTHER_ACCOUNT],
      })
      expect(other).toEqual({
        weekly_next_move: emptyLifecycleProofCounts(),
        monthly_close: emptyLifecycleProofCounts(),
        approval_nudge: emptyLifecycleProofCounts(),
        delivery_nudge: emptyLifecycleProofCounts(),
      })
      expectSelectOnly(queries)
    })
  })

  it('returns zero facts for an empty ledger and rejects invalid input or unknown touchpoints', async () => {
    await withDb(async (pg, sql) => {
      const empty = await loadLifecycleProofFacts(sql, { since: SINCE, until: UNTIL, nowMs: NOW_MS })
      expect(empty).toEqual({
        weekly_next_move: emptyLifecycleProofCounts(),
        monthly_close: emptyLifecycleProofCounts(),
        approval_nudge: emptyLifecycleProofCounts(),
        delivery_nudge: emptyLifecycleProofCounts(),
      })
      await expect(loadLifecycleProofFacts(sql, { since: 'nonsense', until: UNTIL, nowMs: NOW_MS }))
        .rejects.toThrow('INVALID_LIFECYCLE_PROOF_WINDOW')
      await expect(loadLifecycleProofFacts(sql, { since: UNTIL, until: SINCE, nowMs: NOW_MS }))
        .rejects.toThrow('INVALID_LIFECYCLE_PROOF_WINDOW')
      await addReminder(pg, {
        profileId: A1, touchpoint: 'bogus', scopeKey: 'x', state: 'reserved', reservedAt: '2026-12-02T00:00:00.000Z',
      })
      await expect(loadLifecycleProofFacts(sql, { since: SINCE, until: UNTIL, nowMs: NOW_MS }))
        .rejects.toThrow('INVALID_LIFECYCLE_PROOF_ROW:touchpoint')
    })
  })
})
