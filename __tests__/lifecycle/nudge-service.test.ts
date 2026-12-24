import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProfileWithAccount } from '@/lib/types'

const mocks = vi.hoisted(() => ({
  pg: null as PGlite | null,
  weeklyHistory: [] as unknown[],
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', async () => {
  const { neon, SqlTemplate } = await import('@neondatabase/serverless')
  const neonTag = neon('postgresql://unused@localhost/unused')
  const parameterize = (statement: ReturnType<typeof neonTag>) => {
    const data = statement.queryData
    return data instanceof SqlTemplate ? data.toParameterizedQuery() : data
  }
  const tag = (parts: TemplateStringsArray, ...values: unknown[]) => {
    const statement = neonTag(parts, ...values)
    statement.then = (resolvePromise, reject) => {
      const { query, params } = parameterize(statement)
      return mocks.pg!.query<Record<string, unknown>>(query, params)
        .then(result => result.rows).then(resolvePromise, reject)
    }
    return statement
  }
  tag.transaction = async (statements: PromiseLike<unknown>[]) => {
    const results: unknown[] = []
    for (const statement of statements) results.push(await statement)
    return results
  }
  return { db: () => tag }
})
vi.mock('@/lib/lifecycle/weekly-focus-service', () => ({
  readWeeklyHistory: async () => mocks.weeklyHistory,
}))

import { reserveInAppReminder, updateOwnLifecyclePreferences } from '@/lib/lifecycle/habit-service'
import { readInAppReminderHistory, settleInAppNudge, visitInAppNudge } from '@/lib/lifecycle/nudge-service'

const ACCOUNT = '10000000-0000-4000-8000-000000000111'
const OTHER_ACCOUNT = '10000000-0000-4000-8000-000000000112'
const PROFILE = '20000000-0000-4000-8000-000000000111'
const PEER = '20000000-0000-4000-8000-000000000112'
const FOREIGN = '20000000-0000-4000-8000-000000000113'
const CLIENT_A = '30000000-0000-4000-8000-000000000111'
const CLIENT_B = '30000000-0000-4000-8000-000000000112'
const WORK_A = '40000000-0000-4000-8000-000000000111'
const WORK_B = '40000000-0000-4000-8000-000000000112'
const REPORT_A = '60000000-0000-4000-8000-000000000111'
const VERSION_1 = '50000000-0000-4000-8000-000000000111'
const VERSION_2 = '50000000-0000-4000-8000-000000000112'
const APPROVAL_EVENT = '70000000-0000-4000-8000-000000000111'
const ENV_ON = { FEATURE_LIFECYCLE_INAPP: '1' }
const START = Date.parse('2026-12-03T09:00:00.000Z')
const HOUR = 3_600_000
const MONTH = '2026-12'

function profile(id: string, accountId = ACCOUNT, plan: 'pro' | 'free' = 'pro'): ProfileWithAccount {
  return {
    id, account_id: accountId, display_name: 'Member', email: null, is_admin: false, created_at: '',
    accounts: {
      id: accountId, plan, status: 'active', stripe_subscription_id: plan === 'pro' ? 'sub_fixture' : null,
      stripe_customer_id: null, trial_started_at: null, trial_ends_at: null, trial_emails_sent: 0,
      created_at: '', override_plan: null, override_expires_at: null,
    },
  } as unknown as ProfileWithAccount
}

const member = profile(PROFILE)
const peer = profile(PEER)
const freeMember = profile(PROFILE, ACCOUNT, 'free')

let now = START

async function query(text: string, values: unknown[] = []): Promise<Record<string, unknown>[]> {
  return (await mocks.pg!.query<Record<string, unknown>>(text, values)).rows
}

async function setPrefs(who = member, overrides: Record<string, boolean> = {}) {
  return updateOwnLifecyclePreferences(who, {
    weeklyNextMove: true, monthlyClose: true, approvalNudge: true, deliveryNudge: true,
    locale: 'en', ...overrides,
  }, ENV_ON)
}

async function grantApprover(profileId: string) {
  const eventId = profileId === PROFILE ? APPROVAL_EVENT : '70000000-0000-4000-8000-000000000112'
  await query(`insert into public.account_approver_events(id, account_id, profile_id, action, new_revision)
    values ($3::uuid, $1::uuid, $2::uuid, 'grant', 1)`, [ACCOUNT, profileId, eventId])
  await query(`insert into public.account_approver_state(account_id, profile_id, active, revision, last_event_id)
    values ($1::uuid, $2::uuid, true, 1, $3::uuid)`, [ACCOUNT, profileId, eventId])
}

async function seedWork(input: {
  id?: string; versionId?: string; versionNumber?: number; submitter?: string;
  decision?: 'approved' | 'changes_requested' | null; delivered?: boolean;
  title?: string; clientId?: string; accountId?: string
} = {}) {
  const id = input.id ?? WORK_A
  const versionId = input.versionId ?? VERSION_1
  const versionNumber = input.versionNumber ?? 1
  const clientId = input.clientId ?? CLIENT_A
  const accountId = input.accountId ?? ACCOUNT
  await query(`insert into public.evidence_work_items(id, account_id, client_id, title)
    values ($1::uuid, $2::uuid, $3::uuid, $4)`, [id, accountId, clientId, input.title ?? 'Answer the top buyer question'])
  await query(`insert into public.work_item_versions(id, account_id, client_id, work_item_id, version_number, submitter)
    values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, jsonb_build_object('profileId', $6::text))`,
  [versionId, accountId, clientId, id, versionNumber, input.submitter ?? PEER])
  if (input.decision) {
    await query(`insert into public.work_item_decisions(account_id, client_id, work_item_id, version_id, decision)
      values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5)`,
    [accountId, clientId, id, versionId, input.decision])
  }
  if (input.delivered) {
    await query(`insert into public.work_item_delivery_events(id, account_id, client_id, work_item_id, version_id, kind)
      values (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, $4::uuid, 'attest')`,
    [accountId, clientId, id, versionId])
  }
  return { id, versionId, clientId }
}

async function setMonthly(input: {
  month?: string; status?: 'draft' | 'published' | 'revoked' | null;
  latestVersionId?: string; publishedVersionId?: string | null; decision?: 'approved' | 'changes_requested' | null
  earlierDecision?: boolean; clientId?: string
} = {}) {
  const clientId = input.clientId ?? CLIENT_A
  const reportMonth = `${input.month ?? MONTH}-01`
  await query(`delete from public.client_report_reviews where account_id = $1::uuid and client_id = $2::uuid`,
    [ACCOUNT, clientId])
  await query(`delete from public.client_reports where account_id = $1::uuid and client_id = $2::uuid
    and kind = 'monthly' and report_month = $3::date`, [ACCOUNT, clientId, reportMonth])
  if (!input.status) return null
  const reportId = REPORT_A
  await query(`insert into public.client_reports(id, account_id, client_id, kind, report_month, status,
    latest_version_id, published_version_id)
    values ($1::uuid, $2::uuid, $3::uuid, 'monthly', $4::date, $5, $6::uuid, $7::uuid)`,
  [reportId, ACCOUNT, clientId, reportMonth, input.status, input.latestVersionId ?? VERSION_2,
    input.publishedVersionId ?? null])
  if (input.decision) {
    await query(`insert into public.client_report_reviews(account_id, client_id, report_id, version_id, decision)
      values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5)`,
    [ACCOUNT, clientId, reportId, input.latestVersionId ?? VERSION_2, input.decision])
  }
  if (input.earlierDecision) {
    await query(`insert into public.client_report_reviews(account_id, client_id, report_id, version_id, decision)
      values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'approved')`,
    [ACCOUNT, clientId, reportId, VERSION_1])
  }
  return reportId
}

const setNow = (ms: number) => { now = ms }
const monthlyVisit = (who = member, clientId = CLIENT_A, locale: 'en' | 'zh-HK' = 'en') =>
  visitInAppNudge(who, { touchpoint: 'monthly_close', clientId, locale })
const workVisit = (touchpoint: 'approval_nudge' | 'delivery_nudge', who = member,
  clientId = CLIENT_A, workId = WORK_A, locale: 'en' | 'zh-HK' = 'en') =>
  visitInAppNudge(who, { touchpoint, clientId, workId, locale })

const DDL = `
  create role aeo_app;
  create table public.accounts(id uuid primary key);
  create table public.profiles(
    id uuid primary key, account_id uuid not null references public.accounts(id),
    deactivated_at timestamptz, deactivated_by uuid, unique(id, account_id)
  );
  create table public.clients(
    id uuid primary key, account_id uuid not null references public.accounts(id),
    brand_name text, status text not null default 'active', unique(id, account_id)
  );
  create table public.evidence_work_items(
    id uuid primary key, account_id uuid not null, client_id uuid not null, title text
  );
  create table public.work_item_versions(
    id uuid primary key, account_id uuid not null, client_id uuid not null, work_item_id uuid not null,
    version_number integer not null, submitter jsonb not null default '{}'::jsonb
  );
  create table public.work_item_decisions(
    account_id uuid not null, client_id uuid not null, work_item_id uuid not null,
    version_id uuid not null primary key, decision text
  );
  create table public.work_item_delivery_events(
    id uuid primary key default gen_random_uuid(), account_id uuid not null, client_id uuid not null,
    work_item_id uuid not null, version_id uuid not null, kind text not null, target_attestation_id uuid
  );
  create table public.client_reports(
    id uuid primary key, account_id uuid not null, client_id uuid not null, kind text not null,
    report_month date not null, status text, latest_version_id uuid, published_version_id uuid
  );
  create table public.client_report_reviews(
    account_id uuid not null, client_id uuid not null, report_id uuid not null, version_id uuid not null,
    decision text, primary key (account_id, client_id, report_id, version_id)
  );
  create table public.account_approver_events(
    id uuid primary key, account_id uuid not null, profile_id uuid not null, action text not null, new_revision integer not null
  );
  create table public.account_approver_state(
    account_id uuid not null, profile_id uuid not null, active boolean not null,
    revision integer not null, last_event_id uuid, primary key (account_id, profile_id)
  );
`

beforeAll(async () => {
  mocks.pg = await PGlite.create()
  await mocks.pg.exec("set time zone 'UTC'")
  await mocks.pg.exec(DDL)
  for (const name of ['128_lifecycle_habit_state', '129_lifecycle_weekly_focus', '130_lifecycle_close_work_nudges']) {
    await mocks.pg.exec(readFileSync(resolve(process.cwd(), `supabase/migrations/${name}.sql`), 'utf8'))
  }
})

beforeEach(async () => {
  await mocks.pg!.exec(`delete from public.lifecycle_reminders;
    delete from public.lifecycle_preferences; delete from public.evidence_work_items;
    delete from public.work_item_versions; delete from public.work_item_decisions;
    delete from public.work_item_delivery_events; delete from public.client_report_reviews;
    delete from public.client_reports; delete from public.account_approver_state;
    delete from public.account_approver_events; delete from public.clients;
    delete from public.profiles; delete from public.accounts;`)
  mocks.weeklyHistory = []
  now = START
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  vi.stubEnv('FEATURE_LIFECYCLE_INAPP', '1')
  await query('insert into public.accounts(id) values ($1::uuid), ($2::uuid)', [ACCOUNT, OTHER_ACCOUNT])
  await query('insert into public.profiles(id, account_id) values ($1::uuid, $2::uuid), ($3::uuid, $2::uuid), ($4::uuid, $5::uuid)',
    [PROFILE, ACCOUNT, PEER, FOREIGN, OTHER_ACCOUNT])
  await query(`insert into public.clients(id, account_id, brand_name, status) values
    ($1::uuid, $2::uuid, 'Harbour Books', 'active'), ($3::uuid, $2::uuid, 'Northside Bakery', 'active')`,
  [CLIENT_A, ACCOUNT, CLIENT_B])
  await setPrefs()
  await setPrefs(peer)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})
afterAll(async () => { await mocks.pg?.close() })

describe('monthly close nudges', () => {
  it('reserves and delivers one monthly-close nudge, opens once and records personal history', async () => {
    const nudge = await monthlyVisit(member)
    expect(nudge).toMatchObject({
      touchpoint: 'monthly_close', reason: 'monthly_close_not_started', clientId: CLIENT_A,
      brandName: 'Harbour Books', title: null, periodKey: MONTH,
      actionKind: 'open_monthly_close',
      href: `/en/dashboard/reports/monthly/${CLIENT_A}?m=${MONTH}&view=report`,
    })
    if (!nudge) throw new Error('expected nudge')
    expect(await monthlyVisit(member)).toEqual(nudge)
    const rows = await query(`select state, touchpoint, reason, period_key, occurrence, action_kind, action_href
      from public.lifecycle_reminders where account_id = $1::uuid order by occurrence`, [ACCOUNT])
    expect(rows).toEqual([{
      state: 'delivered', touchpoint: 'monthly_close', reason: 'monthly_close_not_started',
      period_key: MONTH, occurrence: 1, action_kind: 'open_monthly_close', action_href: nudge.href,
    }])
    const opened = await settleInAppNudge(member, { id: nudge.id, intent: 'open', locale: 'en' })
    expect(opened).toEqual({ status: 'ok', href: nudge.href })
    expect(await settleInAppNudge(member, { id: nudge.id, intent: 'open', locale: 'en' })).toEqual({ status: 'ok', href: nudge.href })
    expect(await settleInAppNudge(member, { id: nudge.id, intent: 'dismiss', locale: 'en' })).toEqual({ status: 'stale' })
    const history = await readInAppReminderHistory(member)
    expect(history).toMatchObject([{ id: nudge.id, touchpoint: 'monthly_close', state: 'actioned', actionable: false }])
    expect(await readInAppReminderHistory(peer)).toEqual([])
  })

  it.each([
    [{ status: 'draft' as const }, 'monthly_close_draft'],
    [{ status: 'draft' as const, decision: 'changes_requested' as const }, 'monthly_close_changes_requested'],
    [{ status: 'draft' as const, decision: 'approved' as const }, 'monthly_close_approved_not_published'],
  ])('maps month-close state %j to %s', async (state, reason) => {
    await setMonthly(state)
    expect(await monthlyVisit(member)).toMatchObject({ reason, actionKind: 'open_monthly_close' })
  })

  it.each([
    [{ status: 'draft' as const, earlierDecision: true }],
    [{ status: 'published' as const, publishedVersionId: VERSION_2 }],
    [{ status: 'revoked' as const }],
  ])('suppresses non-actionable month-close state %j and cancels an active stale reminder', async state => {
    expect(await monthlyVisit(member)).not.toBeNull()
    await setMonthly(state)
    expect(await monthlyVisit(member)).toBeNull()
    expect(await query(`select state from public.lifecycle_reminders`)).toEqual([{ state: 'cancelled' }])
  })

  it('caps monthly close at four occurrences per brand month with a shared interval across members', async () => {
    expect((await monthlyVisit(member))?.reason).toBe('monthly_close_not_started')
    expect(await monthlyVisit(peer)).toBeNull()
    expect((await query(`select count(*)::int as n from public.lifecycle_reminders`))[0].n).toBe(1)
    await settleInAppNudge(member, { id: String((await query(`select id from public.lifecycle_reminders`))[0].id), intent: 'dismiss', locale: 'en' })
    setNow(START + 47 * HOUR)
    expect(await monthlyVisit(peer)).toBeNull()
    let at = START + 168 * HOUR
    for (const recipient of [peer, member, peer]) {
      setNow(at)
      const nudge = await monthlyVisit(recipient)
      expect(nudge, new Date(at).toISOString()).not.toBeNull()
      const row = (await query(`select recipient_profile_id, occurrence, reason from public.lifecycle_reminders
        where id = $1::uuid`, [nudge!.id]))[0]
      expect(row.recipient_profile_id).toBe(recipient.id)
      expect(row.reason).toBe('monthly_close_not_started')
      expect(await settleInAppNudge(recipient, { id: nudge!.id, intent: 'dismiss', locale: 'en' }))
        .toEqual({ status: 'ok', href: null })
      at += 168 * HOUR
    }
    const rows = await query(`select recipient_profile_id, occurrence from public.lifecycle_reminders order by occurrence`)
    expect(rows.map(row => row.occurrence)).toEqual([1, 2, 3, 4])
    expect(rows.every(row => row.recipient_profile_id === PROFILE || row.recipient_profile_id === PEER)).toBe(true)
    let later = START + 168 * HOUR
    for (let index = 0; index < 3; index++) later += 168 * HOUR
    setNow(later)
    expect(await monthlyVisit(member)).toBeNull()
    // still within December: another occurrence would have been the fifth
    expect((await query(`select count(*)::int as n from public.lifecycle_reminders`))[0].n).toBe(4)
  })

  it('rolls into a new brand-month scope and retires the prior delivered row', async () => {
    const first = await monthlyVisit(member)
    expect(first?.periodKey).toBe(MONTH)
    const january = Date.parse('2027-01-04T09:00:00.000Z')
    setNow(january)
    const next = await monthlyVisit(member)
    expect(next?.periodKey).toBe('2027-01')
    expect(next?.href).toBe(`/en/dashboard/reports/monthly/${CLIENT_A}?m=2027-01&view=report`)
    expect((await query(`select state, period_key from public.lifecycle_reminders order by period_key`))).toEqual([
      { state: 'cancelled', period_key: '2026-12' }, { state: 'delivered', period_key: '2027-01' },
    ])
  })

  it('requires the monthly-report entitlement and a valid brand label', async () => {
    expect(await monthlyVisit(freeMember)).toBeNull()
    expect((await query(`select count(*)::int as n from public.lifecycle_reminders`))[0].n).toBe(0)
    await query(`update public.clients set brand_name = 'https://evil.test' where id = $1::uuid`, [CLIENT_A])
    expect(await monthlyVisit(member)).toBeNull()
    expect((await query(`select count(*)::int as n from public.lifecycle_reminders`))[0].n).toBe(0)
  })
})

describe('Work nudges', () => {
  it('requires a live non-submitter approver for approval nudges', async () => {
    await seedWork()
    expect(await workVisit('approval_nudge')).toBeNull()
    expect((await query(`select count(*)::int as n from public.lifecycle_reminders`))[0].n).toBe(0)
    await grantApprover(PROFILE)
    const nudge = await workVisit('approval_nudge')
    expect(nudge).toMatchObject({
      touchpoint: 'approval_nudge', reason: 'work_awaiting_review', clientId: CLIENT_A,
      title: 'Answer the top buyer question', periodKey: 'v1', actionKind: 'review_submitted_work',
      href: `/en/dashboard/${CLIENT_A}/actions/${WORK_A}?view=review`,
    })
    await seedWork({ id: WORK_B, versionId: VERSION_2, submitter: PROFILE, decision: null })
    expect(await workVisit('approval_nudge', member, CLIENT_A, WORK_B)).toBeNull()
  })

  it('transitions through approval to delivery, cancels stale rows and follows new versions', async () => {
    await grantApprover(PROFILE)
    await seedWork()
    const approval = await workVisit('approval_nudge')
    expect(approval?.actionKind).toBe('review_submitted_work')
    await settleInAppNudge(member, { id: approval!.id, intent: 'open', locale: 'en' })
    await query(`insert into public.work_item_decisions values ($1::uuid,$2::uuid,$3::uuid,$4::uuid,'approved')`,
      [ACCOUNT, CLIENT_A, WORK_A, VERSION_1])
    const delivery = await workVisit('delivery_nudge')
    expect(delivery).toMatchObject({
      touchpoint: 'delivery_nudge', reason: 'work_approved_not_delivered', periodKey: 'v1',
      actionKind: 'open_work_delivery', href: `/en/dashboard/${CLIENT_A}/actions/${WORK_A}?view=delivery`,
    })
    await query(`insert into public.work_item_delivery_events(id, account_id, client_id, work_item_id, version_id, kind)
      values (gen_random_uuid(), $1::uuid,$2::uuid,$3::uuid,$4::uuid,'attest')`, [ACCOUNT, CLIENT_A, WORK_A, VERSION_1])
    expect(await workVisit('delivery_nudge')).toBeNull()
    expect((await query(`select state from public.lifecycle_reminders where id = $1::uuid`, [delivery!.id]))[0].state)
      .toBe('cancelled')
    await query(`insert into public.work_item_versions(id, account_id, client_id, work_item_id, version_number, submitter)
      values ($1::uuid,$2::uuid,$3::uuid,$4::uuid,2,jsonb_build_object('profileId',$5::text))`,
    [VERSION_2, ACCOUNT, CLIENT_A, WORK_A, PEER])
    const next = await workVisit('approval_nudge')
    expect(next?.periodKey).toBe('v2')
    expect(next?.id).not.toBe(approval!.id)
  })

  it('shares the work-version cap and 48h interval across approvers without disclosure', async () => {
    await grantApprover(PROFILE)
    await grantApprover(PEER)
    await seedWork({ submitter: FOREIGN })
    const first = await workVisit('approval_nudge', member)
    expect(first).not.toBeNull()
    expect(await workVisit('approval_nudge', peer)).toBeNull()
    expect(await settleInAppNudge(peer, { id: first!.id, intent: 'open', locale: 'en' })).toEqual({ status: 'not_found' })
    await settleInAppNudge(member, { id: first!.id, intent: 'dismiss', locale: 'en' })
    setNow(START + 47 * HOUR)
    expect(await workVisit('approval_nudge', peer)).toBeNull()
    setNow(START + 48 * HOUR)
    const second = await workVisit('approval_nudge', peer)
    expect(second).not.toBeNull()
    expect(second!.id).not.toBe(first!.id)
    await settleInAppNudge(peer, { id: second!.id, intent: 'dismiss', locale: 'en' })
    setNow(START + 96 * HOUR)
    expect(await workVisit('approval_nudge', member)).toBeNull()
    expect((await query(`select occurrence, recipient_profile_id from public.lifecycle_reminders order by occurrence`)))
      .toEqual([{ occurrence: 1, recipient_profile_id: PROFILE }, { occurrence: 2, recipient_profile_id: PEER }])
  })

  it('fails closed when approver authority is revoked and cancels the stale reminder', async () => {
    await grantApprover(PROFILE)
    await seedWork()
    const nudge = await workVisit('approval_nudge')
    expect(nudge).not.toBeNull()
    await query(`update public.account_approver_state set active = false where profile_id = $1::uuid`, [PROFILE])
    expect(await settleInAppNudge(member, { id: nudge!.id, intent: 'open', locale: 'en' })).toEqual({ status: 'stale' })
    expect((await query(`select state from public.lifecycle_reminders where id = $1::uuid`, [nudge!.id]))[0].state)
      .toBe('cancelled')
  })

  it('does not write for missing or foreign work and rejects mismatched clients', async () => {
    await grantApprover(PROFILE)
    await seedWork()
    expect(await workVisit('approval_nudge', member, CLIENT_B, WORK_A)).toBeNull()
    expect(await workVisit('approval_nudge', profile(FOREIGN, OTHER_ACCOUNT))).toBeNull()
    expect(await workVisit('approval_nudge', member, CLIENT_A, '44444444-4444-4444-8444-444444444444')).toBeNull()
    expect((await query(`select count(*)::int as n from public.lifecycle_reminders`))[0].n).toBe(0)
  })
})

describe('preference opt-out and unified history', () => {
  it('cancels only the disabled touchpoints and preserves flags on legacy updates', async () => {
    await grantApprover(PROFILE)
    await seedWork()
    const monthly = await monthlyVisit(member)
    const approval = await workVisit('approval_nudge')
    await query(`insert into public.work_item_decisions values ($1::uuid,$2::uuid,$3::uuid,$4::uuid,'approved')`,
      [ACCOUNT, CLIENT_A, WORK_A, VERSION_1])
    const delivery = await workVisit('delivery_nudge')
    expect([monthly, approval, delivery].every(Boolean)).toBe(true)
    const legacy = await updateOwnLifecyclePreferences(member, { weeklyNextMove: false, locale: 'en' }, ENV_ON)
    expect(legacy).toMatchObject({ weeklyNextMove: false, monthlyClose: true, approvalNudge: true, deliveryNudge: true })
    const partial = await updateOwnLifecyclePreferences(member, {
      weeklyNextMove: false, monthlyClose: false, approvalNudge: false, deliveryNudge: true, locale: 'en',
    }, ENV_ON)
    expect(partial).toMatchObject({ inAppEnabled: true, monthlyClose: false, approvalNudge: false, deliveryNudge: true })
    const rows = await query(`select touchpoint, state from public.lifecycle_reminders order by touchpoint`)
    expect(rows).toEqual([
      { touchpoint: 'approval_nudge', state: 'cancelled' },
      { touchpoint: 'delivery_nudge', state: 'delivered' },
      { touchpoint: 'monthly_close', state: 'cancelled' },
    ])
    const onlyDelivery = await updateOwnLifecyclePreferences(member, {
      weeklyNextMove: false, monthlyClose: false, approvalNudge: false, deliveryNudge: false, locale: 'en',
    }, ENV_ON)
    expect(onlyDelivery.inAppEnabled).toBe(false)
    expect((await query(`select count(*)::int as n from public.lifecycle_reminders where state = 'delivered'`))[0].n).toBe(0)
  })

  it('merges weekly and nudge history newest-first and marks only live delivered rows actionable', async () => {
    await grantApprover(PROFILE)
    await seedWork()
    const monthly = await monthlyVisit(member)
    await settleInAppNudge(member, { id: monthly!.id, intent: 'dismiss', locale: 'en' })
    setNow(START + 48 * HOUR)
    const approval = await workVisit('approval_nudge')
    mocks.weeklyHistory = [{
      id: '99999999-9999-4999-8999-999999999999', touchpoint: 'weekly_next_move', state: 'delivered',
      brandName: 'Harbour Books', title: null, periodKey: '2026-W51', actionKind: 'review_work',
      deliveredAt: '2026-12-04T09:00:00.000Z', actionable: true,
    }]
    const history = await readInAppReminderHistory(member)
    expect(history.map(item => item.touchpoint)).toEqual(['approval_nudge', 'weekly_next_move', 'monthly_close'])
    expect(history).toMatchObject([
      { id: approval!.id, state: 'delivered', actionable: true, title: 'Answer the top buyer question' },
      { touchpoint: 'weekly_next_move', actionable: true },
      { id: monthly!.id, state: 'dismissed', actionable: false, title: null },
    ])
    mocks.weeklyHistory = []
    expect(await readInAppReminderHistory(peer)).toEqual([])
  })
})

describe('general reservation contract', () => {
  it('rejects wrong period, action, reason, client and invalid touchpoint without writing', async () => {
    const base = {
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: CLIENT_A,
      touchpoint: 'monthly_close' as const, reason: 'monthly_close_not_started' as const,
      resourceId: 'monthly_close', periodKey: MONTH, actionKind: 'open_monthly_close' as const,
      actionHref: `/en/dashboard/reports/monthly/${CLIENT_A}?m=${MONTH}&view=report`, nowMs: now,
    }
    const reserve = (overrides: Record<string, unknown>) =>
      reserveInAppReminder({ ...base, ...overrides } as never, ENV_ON)
    expect(await reserve({ periodKey: '2026-11' })).toMatchObject({ status: 'invalid_action', reminder: null })
    expect(await reserve({ reason: 'home_next_move' })).toMatchObject({ status: 'invalid_action', reminder: null })
    expect(await reserve({ actionKind: 'review_work' })).toMatchObject({ status: 'invalid_action', reminder: null })
    expect(await reserve({ actionHref: `${base.actionHref}&extra=1` })).toMatchObject({ status: 'invalid_action', reminder: null })
    expect(await reserve({ clientId: CLIENT_B })).toMatchObject({ status: 'invalid_action', reminder: null })
    expect(await reserve({ touchpoint: 'weekly_next_move', resourceId: 'home', periodKey: '2026-W53',
      reason: 'home_next_move', actionKind: 'review_work',
      actionHref: `/en/dashboard/${CLIENT_A}/actions?view=opportunities` }))
      .toMatchObject({ status: 'invalid_action', reminder: null })
    expect(await reserve({ touchpoint: 'nope' })).toMatchObject({ status: 'invalid_touchpoint', reminder: null })
    const active = await monthlyVisit(member)
    expect(active).not.toBeNull()
    for (const [sql, params] of [
      [`update public.lifecycle_reminders set action_href = $1 where id = $2::uuid`,
        [`/en/dashboard/reports/monthly/${CLIENT_B}?m=${MONTH}&view=report`, active!.id]],
      [`update public.lifecycle_reminders set action_kind = 'review_work' where id = $1::uuid`, [active!.id]],
      [`update public.lifecycle_reminders set action_href = $1 where id = $2::uuid`,
        [`/en/dashboard/reports/monthly/${CLIENT_A}?m=${MONTH}&view=report#ok`, active!.id]],
    ] as const) {
      await expect(query(sql as string, params as unknown as unknown[])).rejects.toThrow(/lifecycle_reminders_/)
    }
  })
})
