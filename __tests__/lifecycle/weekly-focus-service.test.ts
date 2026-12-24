import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProfileWithAccount } from '@/lib/types'

const mocks = vi.hoisted(() => ({
  db: vi.fn(), listOwnedBrands: vi.fn(), loadOwnedWorkspace: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({ db: mocks.db }))
vi.mock('@/lib/workspace/list-owned-brands', () => mocks)
vi.mock('@/lib/workspace/load-owned-workspace', () => mocks)
vi.mock('@/lib/flags', () => ({ isFeatureEnabled: () => false }))

import { reserveWeeklyInAppReminder, updateOwnLifecyclePreferences } from '@/lib/lifecycle/habit-service'
import { readWeeklyHistory, settleWeeklyFocus, visitWeeklyFocus } from '@/lib/lifecycle/weekly-focus-service'
import { parseWeeklyHistory, parseWeeklyVisit } from '@/lib/lifecycle/weekly-focus'

const account = '10000000-0000-4000-8000-000000000001'
const first = '20000000-0000-4000-8000-000000000001'
const second = '20000000-0000-4000-8000-000000000002'
const member = { account_id: account, id: '30000000-0000-4000-8000-000000000001' } as ProfileWithAccount
const peer = { ...member, id: '30000000-0000-4000-8000-000000000002' }
const now = Date.parse('2026-12-23T12:00:00Z')
const brands = [{ id: first, name: 'First' }, { id: second, name: 'Second' }]
const workspace = (clientId: string, active = 0) => ({
  client: { id: clientId, brand_name: clientId === first ? 'First' : 'Second', status: 'active' },
  setup: { status: 'ok', data: { active, contextConfirmed: true, canEditPrompts: true } },
  maintenance: { status: 'ok', data: { runRead: 'ok', sourceRead: 'ok', draftRead: 'ok' } },
  monitoring: { status: 'ok', data: { canStart: true, reasons: [] } },
  scan: { status: 'ok', data: null }, history: { status: 'ok', data: [] },
  savedWork: { status: 'ok', data: [] }, pulse: { status: 'ok', data: { kpi: null } },
  recommendations: { status: 'ok', data: [] },
})
let database: PGlite
const enable = (locale: 'en' | 'zh-HK' = 'en') =>
  updateOwnLifecyclePreferences(member, { weeklyNextMove: true, locale })

beforeAll(async () => {
  database = await PGlite.create()
  await database.exec(`
    create role aeo_app;
    create table public.profiles(id uuid primary key, account_id uuid, deactivated_at timestamptz, unique(id, account_id));
    create table public.clients(id uuid primary key, account_id uuid, brand_name text, status text, unique(id,account_id));
  `)
  for (const name of ['128_lifecycle_habit_state', '129_lifecycle_weekly_focus']) {
    await database.exec(readFileSync(`supabase/migrations/${name}.sql`, 'utf8'))
  }
  const tag = (strings: TemplateStringsArray, ...params: unknown[]) => {
    const text = strings.reduce((query, part, index) => query + (index ? `$${index}` : '') + part, '')
    return { then: (resolve: (rows: unknown[]) => void, reject: (error: unknown) => void) =>
      database.query(text, params).then(result => resolve(result.rows), reject) }
  }
  tag.transaction = async (statements: PromiseLike<unknown>[]) => {
    const results: unknown[] = []
    for (const statement of statements) results.push(await statement)
    return results
  }
  mocks.db.mockReturnValue(tag)
})

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubEnv('FEATURE_LIFECYCLE_INAPP', '1')
  vi.spyOn(Date, 'now').mockReturnValue(now)
  vi.spyOn(console, 'info').mockImplementation(() => {})
  await database.exec('truncate public.profiles, public.clients cascade')
  await database.query('insert into profiles(id, account_id) values ($1,$2), ($3,$2)', [member.id, account, peer.id])
  await database.query(`insert into clients values ($1,$2,'First','active'), ($3,$2,'Second','active')`, [first, account, second])
  mocks.listOwnedBrands.mockResolvedValue(brands)
  mocks.loadOwnedWorkspace.mockImplementation(async ({ clientId }) => workspace(clientId))
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
afterAll(async () => { await database.close() })

describe('weekly Home to personal history', () => {
  it('does not inspect brands while off, missing consent or suppressed', async () => {
    await expect(visitWeeklyFocus(member, 'en')).resolves.toBeNull()
    await enable()
    await database.exec('update lifecycle_preferences set suppressed = true')
    await expect(visitWeeklyFocus(member, 'en')).resolves.toBeNull()
    await database.exec('update lifecycle_preferences set suppressed = false')
    vi.stubEnv('FEATURE_LIFECYCLE_INAPP', '0')
    mocks.db.mockClear()
    expect(await visitWeeklyFocus(member, 'en')).toBeNull()
    expect(await readWeeklyHistory(member)).toEqual([])
    expect(mocks.db).not.toHaveBeenCalled()
    expect(mocks.loadOwnedWorkspace).not.toHaveBeenCalled()
  })

  it('uses portfolio order, skips monitoring starts and replays the same record across locales', async () => {
    await enable('zh-HK')
    mocks.loadOwnedWorkspace.mockImplementation(async ({ clientId }) => workspace(clientId, clientId === first ? 1 : 0))
    const focus = await visitWeeklyFocus(member, 'en')
    expect(focus).toMatchObject({ brandId: second, actionKind: 'confirm_prompts', href: `/en/dashboard/${second}/monitor/questions` })
    expect(parseWeeklyVisit({ focus }, 'en')).toEqual({ focus })
    await enable('en')
    expect(await visitWeeklyFocus(member, 'zh-HK')).toMatchObject({ id: focus!.id, href: `/zh-HK/dashboard/${second}/monitor/questions` })
    expect(await readWeeklyHistory(peer)).toEqual([])
    expect(await settleWeeklyFocus(peer, { id: focus!.id, intent: 'open', locale: 'en' })).toEqual({ status: 'not_found' })
    const history = await readWeeklyHistory(member)
    expect(history).toMatchObject([{ id: focus!.id, actionable: true, state: 'delivered' }])
    expect(parseWeeklyHistory({ history })).toEqual({ history })
    const intent = { id: focus!.id, intent: 'open', locale: 'en' } as const
    expect(await settleWeeklyFocus(member, intent)).toEqual({ status: 'ok', href: focus!.href })
    await settleWeeklyFocus(member, intent)
    expect(await visitWeeklyFocus(member, 'en')).toBeNull()
    expect(await readWeeklyHistory(member)).toMatchObject([{ state: 'actioned', actionable: false }])
    expect(vi.mocked(console.info).mock.calls).toEqual([['[weekly-focus]', 'delivered'], ['[weekly-focus]', 'opened']])
  })

  it('keeps dismissal and opt-out durable without duplicate events', async () => {
    await enable()
    const focus = (await visitWeeklyFocus(member, 'en'))!
    const dismiss = { id: focus.id, intent: 'dismiss', locale: 'en' } as const
    expect(await settleWeeklyFocus(member, dismiss)).toEqual({ status: 'ok', href: null })
    expect(await settleWeeklyFocus(member, dismiss)).toEqual({ status: 'ok', href: null })
    expect(await visitWeeklyFocus(member, 'en')).toBeNull()
    vi.mocked(Date.now).mockReturnValue(now + 7 * 86400000)
    const next = (await visitWeeklyFocus(member, 'en'))!
    expect(next.id).not.toBe(focus.id)
    for (let count = 0; count < 2; count++) {
      await updateOwnLifecyclePreferences(member, { weeklyNextMove: false, locale: 'en' })
    }
    await enable()
    expect(await visitWeeklyFocus(member, 'en')).toBeNull()
    expect(await readWeeklyHistory(member)).toMatchObject([{ state: 'cancelled' }, { state: 'dismissed' }])
    expect(vi.mocked(console.info).mock.calls.map(call => call[1])).toEqual(['delivered', 'dismissed', 'delivered', 'opted_out'])
  })

  it('leaves degraded evidence retryable but retires a confirmed stale destination', async () => {
    await enable()
    const focus = (await visitWeeklyFocus(member, 'en'))!
    mocks.loadOwnedWorkspace.mockResolvedValueOnce({ ...workspace(first), savedWork: { status: 'error', data: [] } })
    await expect(visitWeeklyFocus(member, 'en')).rejects.toThrow()
    expect(await visitWeeklyFocus(member, 'en')).toEqual(focus)
    mocks.loadOwnedWorkspace.mockResolvedValue(workspace(first, 1))
    expect(await readWeeklyHistory(member)).toMatchObject([{ state: 'delivered', actionable: false }])
    expect(await settleWeeklyFocus(member, { id: focus.id, intent: 'open', locale: 'en' })).toEqual({ status: 'stale' })
    expect(await readWeeklyHistory(member)).toMatchObject([{ state: 'cancelled', actionable: false }])
    expect(await visitWeeklyFocus(member, 'en')).toBeNull()
  })

  it('blocks prior weeks, expired reservations and permission changes during a visit', async () => {
    await enable()
    const focus = (await visitWeeklyFocus(member, 'en'))!
    const later = now + 7 * 86400000
    vi.mocked(Date.now).mockReturnValue(later)
    expect(await settleWeeklyFocus(member, { id: focus.id, intent: 'open', locale: 'en' })).toEqual({ status: 'stale' })
    await reserveWeeklyInAppReminder({
      accountId: account, recipientProfileId: member.id, clientId: first, nowMs: later - 86400000,
      actionKind: focus.actionKind, actionHref: focus.href,
    })
    expect(await visitWeeklyFocus(member, 'en')).toBeNull()
    expect((await database.query(`select state from lifecycle_reminders where state = 'expired'`)).rows).toHaveLength(1)
    vi.mocked(Date.now).mockReturnValue(later + 7 * 86400000)
    mocks.loadOwnedWorkspace.mockImplementationOnce(async () => {
      await updateOwnLifecyclePreferences(member, { weeklyNextMove: false, locale: 'en' })
      return workspace(first)
    })
    expect(await visitWeeklyFocus(member, 'en')).toBeNull()
  })
})
