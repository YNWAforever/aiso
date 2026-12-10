import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ pg: null as PGlite | null, statements: [] as string[], accountId: '10000000-0000-4000-8000-000000000001' }))
const profileId = '30000000-0000-4000-8000-000000000001'
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ getProfile: async () => ({ id: profileId, account_id: state.accountId, accounts: { override_plan: 'basic' } }) }))
vi.mock('@/lib/db', () => ({ db: () => async (strings: TemplateStringsArray, ...values: unknown[]) => {
  const text = strings.reduce((out, part, index) => out + (index ? `$${index}` : '') + part, '')
  state.statements.push(text)
  return (await state.pg!.query(text, values)).rows
} }))
import { POST } from '@/app/api/dashboard/clients/[clientId]/studio/answer/route'

const brand = '20000000-0000-4000-8000-000000000001'
const foreign = '20000000-0000-4000-8000-000000000002'
const threadId = '40000000-0000-4000-8000-000000000001'
const protectedTables = ['pulse_metrics', 'ai_citation_log', 'pulse_runs', 'pulse_run_items', 'pulse_item_attempts', 'pulse_run_reservations']
beforeAll(async () => {
  state.pg = await PGlite.create()
  await state.pg.exec('create table clients(id uuid primary key, account_id uuid, brand_name text, status text);')
  await state.pg.exec('create table studio_live_weekly_usage(account_id uuid, client_id uuid, week_start date, answer_count integer check (answer_count >= 0), primary key (account_id, client_id, week_start));')
  await state.pg.exec('create table studio_threads(id uuid primary key, account_id uuid, client_id uuid, profile_id uuid);')
  await state.pg.exec('create table studio_thread_turns(id uuid primary key, thread_id uuid, account_id uuid, client_id uuid, profile_id uuid, position integer, prompt text, live jsonb, reply jsonb, receipts jsonb, task text);')
  await state.pg.query("insert into clients values($1,$2,'Owned Brand','active'),($3,$4,'FOREIGN SECRET','active')", [brand, state.accountId, foreign, '10000000-0000-4000-8000-000000000002'])
  await state.pg.query('insert into studio_threads values($1,$2,$3,$4)', [threadId, state.accountId, brand, profileId])
  await state.pg.query("insert into studio_thread_turns values($1,$2,$3,$4,$5,1,'Question',null,null,null)", ['50000000-0000-4000-8000-000000000001', threadId, state.accountId, brand, profileId])
  for (const table of protectedTables) await state.pg.exec(`create table ${table}(id int); insert into ${table} values(42);`)
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })
afterAll(async () => { await state.pg?.close() })

it('executes real owned SQL, reads its own thread history, and writes no metrics/citation/ledger rows', async () => {
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO_LIVE', '1')
  vi.stubEnv('FEATURE_PULSE_GROUNDING', '0')
  vi.stubEnv('OPENROUTER_API_KEY', 'mock-only')
  vi.spyOn(console, 'info').mockImplementation(() => {})
  const outbound = vi.fn(async () => Response.json({ model: 'mock-model', choices: [{ finish_reason: 'stop', message: { content: 'Mocked answer' } }] }))
  vi.stubGlobal('fetch', outbound)
  const send = (clientId: string) => POST(new Request('https://local.example/api/studio', {
    method: 'POST',
    body: JSON.stringify({ prompt: 'Question', platforms: ['gemini-flash'], language: 'en', threadId, position: 1 }),
  }), { params: Promise.resolve({ clientId }) })
  const denied = await send(foreign)
  expect(denied.status).toBe(404)
  expect(outbound).not.toHaveBeenCalled()
  const allowed = await send(brand)
  expect(allowed.status).toBe(200)
  expect(await allowed.json()).toMatchObject({ answers: [{ answer: 'Mocked answer', coverage: 'present' }] })
  expect(outbound).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(outbound.mock.calls)).not.toContain('FOREIGN SECRET')
  const replay = await send(brand)
  expect(replay.status).toBe(200); expect(outbound).toHaveBeenCalledTimes(1)
  const row = (await state.pg!.query<{ live: unknown }>('select live from studio_thread_turns')).rows[0]
  expect(row.live).toMatchObject({ origin: 'studio-server.v1', state: 'complete', response: { answers: [{ answer: 'Mocked answer' }] } })
  const currentRead = state.statements.find(text => text.includes('select u.id, u.prompt, u.live'))!
  expect(currentRead).toContain('u.profile_id ='); expect(currentRead).toContain('t.profile_id =')
  const writes = state.statements.filter(text => text.includes('update studio_thread_turns set live'))
  expect(writes).toHaveLength(2)
  expect(writes[0]).toContain('live is null'); expect(writes[1]).toContain("live->>'token'")
  expect(state.statements.filter(text => text.includes('insert into studio_live_weekly_usage'))).toHaveLength(1)
  expect((await state.pg!.query('select account_id::text, client_id::text, week_start::text, answer_count from studio_live_weekly_usage')).rows)
    .toEqual([{ account_id: state.accountId, client_id: brand, week_start: expect.any(String), answer_count: 1 }])
  for (const table of protectedTables) expect((await state.pg!.query(`select * from ${table}`)).rows).toEqual([{ id: 42 }])
})
