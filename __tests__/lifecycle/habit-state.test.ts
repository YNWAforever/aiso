import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ pg: null as PGlite | null }))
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
      return state.pg!.query<Record<string, unknown>>(query, params)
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

import {
  loadLifecyclePreferences,
  reserveWeeklyInAppReminder as reserveInStore,
  saveLifecyclePreferences,
  parseLifecycleReminder,
} from '@/lib/lifecycle/habit-store'
import {
  loadOwnLifecyclePreferences,
  reserveWeeklyInAppReminder,
  transitionLifecycleReminder as transitionInService,
  updateOwnLifecyclePreferences,
} from '@/lib/lifecycle/habit-service'
import { defaultLifecyclePreferencesView } from '@/lib/lifecycle/habit-state'

const ACCOUNT = '10000000-0000-4000-8000-000000000111'
const OTHER_ACCOUNT = '10000000-0000-4000-8000-000000000112'
const PROFILE = '20000000-0000-4000-8000-000000000111'
const OTHER_PROFILE = '20000000-0000-4000-8000-000000000112'
const FOREIGN_PROFILE = '20000000-0000-4000-8000-000000000113'
const BRAND_A = '3abc0000-0000-4000-8000-000000000111'
const BRAND_B = '30000000-0000-4000-8000-000000000112'
const ARCHIVED_BRAND = '30000000-0000-4000-8000-000000000113'
const FOREIGN_BRAND = '30000000-0000-4000-8000-000000000114'
const WORK_ID = '4abc0000-0000-4000-8000-000000000111'
const NOW = new Date('2026-12-23T09:00:00.000Z')
const ENV_ON = { FEATURE_LIFECYCLE_INAPP: '1' }
const ENV_OFF = {}
const PROFILE_REF = { id: PROFILE, account_id: ACCOUNT }
const WORK_HREF = `/en/dashboard/${BRAND_A}/opportunities?draft=${BRAND_A}`
const ANSWERS = `/en/dashboard/${BRAND_A}/monitor/answers`
const WRONG_BRAND = `/en/dashboard/${BRAND_B}/monitor/answers`
const INVALID_HREFS = [
  WRONG_BRAND,
  `/en/dashboard/${FOREIGN_BRAND}/monitor/answers`,
  `/en/dashboard/${BRAND_A.toUpperCase()}/monitor/answers`,
  `/en/dashboard/${BRAND_A}0/monitor/answers`,
  `/zh-hk/dashboard/${BRAND_A}/monitor/answers`,
  `/fr/dashboard/${BRAND_A}/monitor/answers`,
  `/en/dashboard/${BRAND_A}/settings`,
  `/en/dashboard/${BRAND_A}`,
  '/en/dashboard',
  '/en/onboarding',
  `https://example.test${ANSWERS}`,
  `//example.test${ANSWERS}`,
  `${ANSWERS}/../actions`,
  `${ANSWERS}/./actions`,
  `${ANSWERS}//actions`,
  `${ANSWERS}/%252e%252e/actions`,
  `${ANSWERS}\\actions`,
  `${ANSWERS}?review=token`,
  `${ANSWERS}?week=2026-12-21&access_Token=x#run-status`,
  `${ANSWERS}?ReVieW-Token=x`,
  `${ANSWERS}?api.key=x`,
  `${ANSWERS}?session=x`,
  `${ANSWERS}?run=abc&signature=x`,
  `${ANSWERS}?clientId=${BRAND_B}`,
  `${ANSWERS}?re%76iew=x`,
  `${ANSWERS}?run=//example.test`,
  `${ANSWERS}?run=https://example.test`,
  `${ANSWERS}?run=%2Factions`,
  `${ANSWERS}?run=../actions`,
  `${ANSWERS}?run=`,
  `${ANSWERS}?run=abc&&week=2026-12-21`,
  `${ANSWERS}?run=abc\n`,
  `${ANSWERS}?run=abc?week=2026-12-21`,
  `${ANSWERS}#`,
  `${ANSWERS}#1bad`,
  `${ANSWERS}#run.status`,
  `${ANSWERS}#run-status/more`,
  `${ANSWERS}#run-status#more`,
  `${ANSWERS}#${'a'.repeat(65)}`,
  `${ANSWERS}?cursor=${'x'.repeat(2048)}`,
]
const WEEKLY_FOCUS_SQL = readFileSync(resolve(process.cwd(), 'supabase/migrations/129_lifecycle_weekly_focus.sql'), 'utf8')
const CLOSE_WORK_NUDGE_SQL = readFileSync(resolve(process.cwd(), 'supabase/migrations/130_lifecycle_close_work_nudges.sql'), 'utf8')

const DDL = `
  create role aeo_app;
  create table public.accounts(id uuid primary key);
  create table public.profiles(
    id uuid primary key,
    account_id uuid not null references public.accounts(id),
    deactivated_at timestamptz,
    deactivated_by uuid,
    unique(id, account_id)
  );
  create table public.clients(
    id uuid primary key,
    account_id uuid not null references public.accounts(id),
    status text not null default 'active',
    unique(id, account_id)
  );
`

async function query(text: string, values: unknown[] = []): Promise<Record<string, unknown>[]> {
  return (await state.pg!.query<Record<string, unknown>>(text, values)).rows
}

async function seed() {
  await query('delete from public.lifecycle_reminders')
  await query('delete from public.lifecycle_preferences')
  await query('delete from public.clients')
  await query('delete from public.profiles')
  await query('delete from public.accounts')
  await query('insert into public.accounts(id) values($1),($2)', [ACCOUNT, OTHER_ACCOUNT])
  await query(`insert into public.profiles(id,account_id) values($1,$2),($3,$2),($4,$5)`, [
    PROFILE, ACCOUNT, OTHER_PROFILE, FOREIGN_PROFILE, OTHER_ACCOUNT,
  ])
  await query(`insert into public.clients(id,account_id,status) values
    ($1,$2,'active'),($3,$2,'active'),($4,$2,'archived'),($5,$6,'active')`, [
    BRAND_A, ACCOUNT, BRAND_B, ARCHIVED_BRAND, FOREIGN_BRAND, OTHER_ACCOUNT,
  ])
}

async function enableWeekly(locale: 'en' | 'zh-HK' = 'en') {
  return updateOwnLifecyclePreferences(PROFILE_REF, { weeklyNextMove: true, locale }, ENV_ON)
}

beforeAll(async () => {
  state.pg = await PGlite.create()
  await state.pg.exec("set time zone 'UTC'")
  await state.pg.exec(DDL)
  await state.pg.exec(readFileSync(resolve(process.cwd(), 'supabase/migrations/128_lifecycle_habit_state.sql'), 'utf8'))
  await state.pg.exec(WEEKLY_FOCUS_SQL)
  await state.pg.exec(CLOSE_WORK_NUDGE_SQL)
})

beforeEach(seed)

afterAll(async () => {
  await state.pg?.close()
})

describe('lifecycle schema and privileges', () => {
  it('enables RLS with no policies and restricts aeo_app to read/insert/update', async () => {
    const tables = await query(`
      select relname, relrowsecurity from pg_class
      where oid in ('public.lifecycle_preferences'::regclass, 'public.lifecycle_reminders'::regclass)
      order by relname`)
    expect(tables).toEqual([
      { relname: 'lifecycle_preferences', relrowsecurity: true },
      { relname: 'lifecycle_reminders', relrowsecurity: true },
    ])
    const policies = await query(`select count(*)::int as count from pg_policies
      where schemaname='public' and tablename in ('lifecycle_preferences','lifecycle_reminders')`)
    expect(policies[0].count).toBe(0)
    for (const table of ['lifecycle_preferences', 'lifecycle_reminders']) {
      const [rights] = await query(`
        select has_table_privilege('aeo_app', $1, 'select') as can_select,
               has_table_privilege('aeo_app', $1, 'insert') as can_insert,
               has_table_privilege('aeo_app', $1, 'update') as can_update,
               has_table_privilege('aeo_app', $1, 'delete') as can_delete`, [`public.${table}`])
      expect(rights).toEqual({ can_select: true, can_insert: true, can_update: true, can_delete: false })
    }
    const functions = await query(`select proname, prosecdef, proconfig,
      has_function_privilege('aeo_app', oid, 'execute') as app_execute,
      has_function_privilege('public', oid, 'execute') as public_execute
      from pg_proc where pronamespace = 'public'::regnamespace
      order by proname`)
    expect(functions).toEqual([
      {
        proname: 'lifecycle_reserve_in_app', prosecdef: false, proconfig: ['search_path=pg_catalog'],
        app_execute: true, public_execute: false,
      },
      {
        proname: 'lifecycle_reserve_weekly_in_app', prosecdef: false, proconfig: ['search_path=pg_catalog'],
        app_execute: true, public_execute: false,
      },
    ])
  })

  it('rejects inconsistent preference and reminder constraints', async () => {
    await expect(query(`insert into public.lifecycle_preferences
      (profile_id,account_id,in_app_enabled,weekly_next_move,locale)
      values($1,$2,false,true,'en')`, [PROFILE, ACCOUNT])).rejects.toThrow(/lifecycle_preferences_master_check/)
    await expect(query(`insert into public.lifecycle_preferences
      (profile_id,account_id,in_app_enabled,weekly_next_move,locale)
      values($1,$2,true,true,'fr')`, [PROFILE, ACCOUNT])).rejects.toThrow(/lifecycle_preferences_locale_check/)
  })
})

describe('lifecycle preferences', () => {
  it('returns explicit defaults when no row exists and is gated by the exact flag', async () => {
    expect(await loadOwnLifecyclePreferences(PROFILE_REF, ENV_ON)).toEqual(defaultLifecyclePreferencesView())
    await expect(loadOwnLifecyclePreferences(PROFILE_REF, ENV_OFF)).rejects.toThrow('LIFECYCLE_INAPP_DISABLED')
    await expect(updateOwnLifecyclePreferences(PROFILE_REF, { weeklyNextMove: true, locale: 'en' }, ENV_OFF))
      .rejects.toThrow('LIFECYCLE_INAPP_DISABLED')
    await expect(reserveWeeklyInAppReminder({
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: BRAND_A,
      actionKind: 'review_work', actionHref: WORK_HREF, nowMs: NOW.getTime(),
    }, ENV_OFF)).rejects.toThrow('LIFECYCLE_INAPP_DISABLED')
    await expect(transitionInService({
      accountId: ACCOUNT, recipientProfileId: PROFILE,
      reminderId: '40000000-0000-4000-8000-000000000111', target: 'cancelled',
      nowMs: NOW.getTime(),
    }, ENV_OFF)).rejects.toThrow('LIFECYCLE_INAPP_DISABLED')
  })

  it('upserts one profile-owned row and increments revision on each explicit save', async () => {
    const first = await enableWeekly('en')
    expect(first).toMatchObject({
      inAppEnabled: true, weeklyNextMove: true, monthlyClose: false,
      approvalNudge: false, deliveryNudge: false, locale: 'en',
      suppressed: false, revision: 1,
    })
    expect(Number.isFinite(Date.parse(first.updatedAt!))).toBe(true)
    const second = await updateOwnLifecyclePreferences(PROFILE_REF, { weeklyNextMove: false, locale: 'zh-HK' }, ENV_ON)
    expect(second).toMatchObject({
      inAppEnabled: false, weeklyNextMove: false, locale: 'zh-HK', revision: 2,
    })
    const rows = await query(`select profile_id, in_app_enabled, weekly_next_move, locale, revision, suppressed
      from public.lifecycle_preferences where profile_id=$1`, [PROFILE])
    expect(rows).toEqual([{
      profile_id: PROFILE, in_app_enabled: false, weekly_next_move: false, locale: 'zh-HK', revision: 2, suppressed: false,
    }])
  })

  it('denies foreign-account and deactivated profile reads/writes', async () => {
    expect(await loadLifecyclePreferences({ accountId: OTHER_ACCOUNT, profileId: PROFILE })).toBeNull()
    expect(await saveLifecyclePreferences({
      accountId: OTHER_ACCOUNT, profileId: PROFILE, weeklyNextMove: true,
      monthlyClose: false, approvalNudge: false, deliveryNudge: false, locale: 'en',
    })).toBeNull()
    await query(`update public.profiles set deactivated_at=now(), deactivated_by=$2 where id=$1`, [PROFILE, OTHER_PROFILE])
    expect(await loadLifecyclePreferences({ accountId: ACCOUNT, profileId: PROFILE })).toBeNull()
    expect(await saveLifecyclePreferences({
      accountId: ACCOUNT, profileId: PROFILE, weeklyNextMove: true,
      monthlyClose: false, approvalNudge: false, deliveryNudge: false, locale: 'en',
    })).toBeNull()
    expect((await query('select count(*)::int as count from public.lifecycle_preferences'))[0].count).toBe(0)
  })
})

describe('weekly in-app reservation and state machine', () => {
  it.each(['en', 'zh-HK'] as const)('reserves Home actions in the saved locale %s', async locale => {
    await enableWeekly(locale)
    const actionHref = `/${locale}/dashboard/${BRAND_A}/monitor/questions`
    const result = await reserveWeeklyInAppReminder({
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: BRAND_A,
      actionKind: 'resume_questions', actionHref, nowMs: NOW.getTime(),
    }, ENV_ON)
    expect(result.status).toBe('reserved')
    expect(result.reminder?.actionHref).toBe(actionHref)
  })

  it.each(['en', 'zh-HK'] as const)('preserves mixed-case %s query keys and a safe anchor', async locale => {
    await enableWeekly(locale)
    const actionHref = `/${locale}/dashboard/${BRAND_A}/monitor/answers?run=${BRAND_A}&promptId=${WORK_ID}&runStatus=unclassified#run-status`
    const result = await reserveInStore({
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: BRAND_A,
      actionKind: 'review_run', actionHref, now: NOW,
    })
    expect(result.status).toBe('reserved')
    expect(result.reminder?.actionHref).toBe(actionHref)
  })

  it('accepts source review with a version and an anchor', async () => {
    await enableWeekly('zh-HK')
    const actionHref = `/zh-HK/dashboard/${BRAND_A}/sources?source=${WORK_ID}&version=${BRAND_B}#source-review`
    const result = await reserveInStore({
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: BRAND_A,
      actionKind: 'review_work', actionHref, now: NOW,
    })
    expect(result.status).toBe('reserved')
    expect(result.reminder?.actionHref).toBe(actionHref)
  })

  it('reapplies 129 without changing a saved Work reservation or spending another occurrence', async () => {
    await enableWeekly('zh-HK')
    const input = {
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: BRAND_A,
      actionKind: 'review_work' as const, actionHref: `/zh-HK/dashboard/${BRAND_A}/actions/${WORK_ID}?view=review`, now: NOW,
    }
    const result = await reserveInStore(input)
    expect(result.status).toBe('reserved')
    await state.pg!.exec(WEEKLY_FOCUS_SQL)
    expect(await reserveInStore(input)).toEqual({ status: 'already_reserved', reminder: result.reminder })
  })

  it('rejects unsafe destinations and mismatched saved locales in SQL without spending the week', async () => {
    await enableWeekly()
    const reserve = (actionHref: string) => reserveInStore({
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: BRAND_A,
      actionKind: 'review_run', actionHref, now: NOW,
    })
    for (const href of [...INVALID_HREFS, `/zh-HK/dashboard/${BRAND_A}/monitor/answers`]) {
      expect(await reserve(href), href).toEqual({ status: 'invalid_action', reminder: null })
    }
    await enableWeekly('zh-HK')
    expect(await reserve(ANSWERS)).toEqual({ status: 'invalid_action', reminder: null })
    expect((await query('select count(*)::int as count from public.lifecycle_reminders'))[0].count).toBe(0)
  })

  it('enforces the brand and href contract on direct ledger writes as well as replays', async () => {
    await enableWeekly()
    const input = {
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: BRAND_A,
      actionKind: 'review_work' as const, actionHref: WORK_HREF, now: NOW,
    }
    const result = await reserveInStore(input)
    if (result.status !== 'reserved') throw new Error('expected reservation')
    for (const href of INVALID_HREFS) {
      await expect(query(`update public.lifecycle_reminders set action_href=$1 where id=$2 and account_id=$3`,
        [href, result.reminder.id, ACCOUNT]), href).rejects.toThrow(/lifecycle_reminders_action_href_check/)
    }
    expect(await reserveInStore({ ...input, actionHref: WRONG_BRAND }))
      .toEqual({ status: 'invalid_action', reminder: null })
  })

  it('fails closed before any ledger row for missing preference, disabled, locale, suppression, tenant and client', async () => {
    const reserve = () => reserveWeeklyInAppReminder({
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: BRAND_A,
      actionKind: 'review_work', actionHref: WORK_HREF, nowMs: NOW.getTime(),
    }, ENV_ON)
    expect(await reserve()).toEqual({ status: 'preference_missing', reminder: null })

    await enableWeekly()
    await query(`update public.lifecycle_preferences set locale=null where profile_id=$1`, [PROFILE])
    expect(await reserve()).toEqual({ status: 'locale_unsupported', reminder: null })
    await query(`update public.lifecycle_preferences set locale='en', suppressed=true where profile_id=$1`, [PROFILE])
    expect(await reserve()).toEqual({ status: 'suppressed', reminder: null })
    await query(`update public.lifecycle_preferences set suppressed=false where profile_id=$1`, [PROFILE])
    await query(`update public.profiles set deactivated_at=now(), deactivated_by=$2 where id=$1`, [PROFILE, OTHER_PROFILE])
    expect(await reserve()).toEqual({ status: 'recipient_inactive', reminder: null })
    await query(`update public.profiles set deactivated_at=null, deactivated_by=null where id=$1`, [PROFILE])
    expect(await reserveWeeklyInAppReminder({
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: FOREIGN_BRAND,
      actionKind: 'review_work', actionHref: WORK_HREF, nowMs: NOW.getTime(),
    }, ENV_ON)).toEqual({ status: 'client_unavailable', reminder: null })
    expect(await reserveWeeklyInAppReminder({
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: ARCHIVED_BRAND,
      actionKind: 'review_work', actionHref: WORK_HREF, nowMs: NOW.getTime(),
    }, ENV_ON)).toEqual({ status: 'client_unavailable', reminder: null })
    await updateOwnLifecyclePreferences(PROFILE_REF, { weeklyNextMove: false, locale: 'en' }, ENV_ON)
    expect(await reserve()).toEqual({ status: 'touchpoint_disabled', reminder: null })
    expect((await query('select count(*)::int as count from public.lifecycle_reminders'))[0].count).toBe(0)
  })

  it('rejects invalid action kinds, external/off-contract hrefs, and honors safe anchors', async () => {
    await enableWeekly()
    const input = {
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: BRAND_A,
      actionKind: 'review_work' as const, actionHref: WORK_HREF, nowMs: NOW.getTime(),
    }
    await expect(reserveWeeklyInAppReminder({ ...input, actionKind: 'start_run' as never }, ENV_ON))
      .rejects.toThrow('INVALID_LIFECYCLE_INPUT')
    for (const href of [
      'https://evil.example/en/dashboard/x',
      `/zh-HK/dashboard/${BRAND_A}/opportunities`,
      `/en/dashboard/${BRAND_A}/work?review=token`,
      '/en/dashboard/%2e%2e/secret',
    ]) {
      expect(await reserveWeeklyInAppReminder({ ...input, actionHref: href }, ENV_ON), href)
        .toEqual({ status: 'invalid_action', reminder: null })
    }
    expect(await reserveInStore({
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: BRAND_A,
      actionKind: 'monitoring_status' as never, actionHref: WORK_HREF, now: NOW,
    })).toEqual({ status: 'invalid_action', reminder: null })
    const anchored = await reserveWeeklyInAppReminder({
      ...input,
      actionKind: 'review_run',
      actionHref: `/en/dashboard/${BRAND_A}/observations?run=${BRAND_A}&week=2026-12-21#run-status`,
    }, ENV_ON)
    expect(anchored.status).toBe('reserved')
  })

  it('creates exactly one reserved row per weekly scope, replays it, and allows the next UTC week', async () => {
    await enableWeekly()
    const payload = {
      accountId: ACCOUNT.toUpperCase(), recipientProfileId: PROFILE, clientId: BRAND_A,
      actionKind: 'review_work' as const, actionHref: WORK_HREF, nowMs: NOW.getTime(),
    }
    const first = await reserveWeeklyInAppReminder(payload, ENV_ON)
    expect(first.status).toBe('reserved')
    if (first.status !== 'reserved') throw new Error('expected reservation')
    expect(first.reminder).toMatchObject({
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: BRAND_A,
      touchpoint: 'weekly_next_move', channel: 'in_app', state: 'reserved',
      reason: 'home_next_move', resourceId: 'home', periodKey: '2026-W52', occurrence: 1,
      scopeKey: `weekly_next_move:${ACCOUNT}:${PROFILE}:user_iso_week:2026-W52`,
      dedupeKey: `weekly_next_move:${ACCOUNT}:${PROFILE}:-:home:2026-W52:1`,
      actionKind: 'review_work', actionHref: WORK_HREF,
      deliveredAt: null, settledAt: null,
    })
    expect(Date.parse(first.reminder.expiresAt) - Date.parse(first.reminder.reservedAt)).toBe(24 * 60 * 60 * 1000)

    const replay = await reserveWeeklyInAppReminder({
      ...payload, clientId: BRAND_B,
      actionHref: `/en/dashboard/${BRAND_B}/opportunities?draft=${BRAND_B}`,
    }, ENV_ON)
    expect(replay.status).toBe('already_reserved')
    if (replay.status === 'already_reserved') expect(replay.reminder.id).toBe(first.reminder.id)

    const nextWeek = await reserveWeeklyInAppReminder({
      ...payload, nowMs: Date.parse('2026-12-28T00:00:00.000Z'),
    }, ENV_ON)
    expect(nextWeek.status).toBe('reserved')
    if (nextWeek.status === 'reserved') {
      expect(nextWeek.reminder.periodKey).toBe('2026-W53')
      expect(nextWeek.reminder.id).not.toBe(first.reminder.id)
    }
    expect((await query('select count(*)::int as count from public.lifecycle_reminders'))[0].count).toBe(2)
  })

  it('cancels active weekly rows on opt-out without freeing the spent week', async () => {
    await enableWeekly()
    const reserved = await reserveWeeklyInAppReminder({
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: BRAND_A,
      actionKind: 'review_work', actionHref: WORK_HREF, nowMs: NOW.getTime(),
    }, ENV_ON)
    if (reserved.status !== 'reserved') throw new Error('expected reservation')

    const off = await updateOwnLifecyclePreferences(PROFILE_REF, { weeklyNextMove: false, locale: 'en' }, ENV_ON)
    expect(off.weeklyNextMove).toBe(false)
    const [row] = await query(`select state, settled_at, delivered_at from public.lifecycle_reminders where id=$1`, [reserved.reminder.id])
    expect(row.state).toBe('cancelled')
    expect(row.settled_at).not.toBeNull()
    expect(row.delivered_at).toBeNull()

    await enableWeekly()
    const retry = await reserveWeeklyInAppReminder({
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: BRAND_A,
      actionKind: 'review_work', actionHref: WORK_HREF, nowMs: NOW.getTime(),
    }, ENV_ON)
    expect(retry.status).toBe('already_reserved')
    if (retry.status === 'already_reserved') {
      expect(retry.reminder.id).toBe(reserved.reminder.id)
      expect(retry.reminder.state).toBe('cancelled')
    }
    const nextWeek = await reserveInStore({
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: BRAND_B,
      actionKind: 'review_work', actionHref: `/en/dashboard/${BRAND_B}/opportunities?draft=${BRAND_B}`,
      now: new Date(Date.parse('2026-12-28T00:00:00.000Z')),
    })
    expect(nextWeek.status).toBe('reserved')
  })

  it('enforces delivered → actioned/dismissed and cancellation/expiry transitions idempotently', async () => {
    await enableWeekly()
    const reserved = await reserveWeeklyInAppReminder({
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: BRAND_A,
      actionKind: 'review_work', actionHref: WORK_HREF, nowMs: NOW.getTime(),
    }, ENV_ON)
    if (reserved.status !== 'reserved') throw new Error('expected reservation')
    const id = reserved.reminder.id
    const transition = (target: 'delivered' | 'actioned' | 'dismissed' | 'cancelled' | 'expired', offsetMinutes: number) =>
      transitionInService({
        accountId: ACCOUNT, recipientProfileId: PROFILE, reminderId: id, target,
        nowMs: NOW.getTime() + offsetMinutes * 60_000,
      }, ENV_ON)

    expect((await transition('actioned', 1)).status).toBe('invalid_state')
    const delivered = await transition('delivered', 2)
    expect(delivered.status).toBe('updated')
    if (delivered.status !== 'updated') throw new Error('expected delivery')
    expect(delivered.reminder).toMatchObject({ state: 'delivered', settledAt: null })
    const replayedDelivery = await transition('delivered', 3)
    expect(replayedDelivery.status).toBe('unchanged')
    if (replayedDelivery.status === 'unchanged') {
      expect(replayedDelivery.reminder.deliveredAt).toBe(delivered.reminder.deliveredAt)
    }

    const actioned = await transition('actioned', 4)
    expect(actioned.status).toBe('updated')
    if (actioned.status === 'updated') expect(actioned.reminder.state).toBe('actioned')
    expect((await transition('dismissed', 5)).status).toBe('invalid_state')
    expect((await transition('actioned', 6)).status).toBe('unchanged')

    const other = await reserveWeeklyInAppReminder({
      accountId: ACCOUNT, recipientProfileId: PROFILE, clientId: BRAND_A,
      actionKind: 'review_work', actionHref: WORK_HREF,
      nowMs: Date.parse('2026-12-28T00:00:00.000Z'),
    }, ENV_ON)
    if (other.status !== 'reserved') throw new Error('expected second week')
    expect((await transitionInService({
      accountId: OTHER_ACCOUNT, recipientProfileId: PROFILE, reminderId: other.reminder.id,
      target: 'cancelled', nowMs: Date.parse('2026-12-28T01:00:00.000Z'),
    }, ENV_ON)).status).toBe('not_found')
    expect((await transitionInService({
      accountId: ACCOUNT, recipientProfileId: PROFILE, reminderId: other.reminder.id,
      target: 'delivered', nowMs: Date.parse('2026-12-30T09:00:00.000Z'),
    }, ENV_ON)).status).toBe('invalid_state')
    const expired = await transitionInService({
      accountId: ACCOUNT, recipientProfileId: PROFILE, reminderId: other.reminder.id,
      target: 'expired', nowMs: Date.parse('2026-12-30T09:00:00.000Z'),
    }, ENV_ON)
    expect(expired.status).toBe('updated')
    if (expired.status === 'updated') expect(expired.reminder.state).toBe('expired')
  })

  it('does not create notifications or reach email/Pulse code', () => {
    const files = [
      'lib/lifecycle/habit-state.ts',
      'lib/lifecycle/habit-store.ts',
      'lib/lifecycle/habit-service.ts',
      'app/api/account/lifecycle-preferences/route.ts',
    ]
    for (const file of files) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8')
      expect(source, file).not.toMatch(/insert\s+into\s+(?:public\.)?notifications|from\s+['"]resend['"]|@\/lib\/resend|fetch\s*\(|lib\/pulse/i)
    }
  })
})

describe('store row parser', () => {
  it('rejects unknown state or malformed timestamps', () => {
    expect(() => parseLifecycleReminder({})).toThrow('INVALID_LIFECYCLE_REMINDER_ROW')
  })
})
