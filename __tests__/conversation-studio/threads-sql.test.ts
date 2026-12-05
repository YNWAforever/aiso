import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  pg: null as PGlite | null,
  profile: null as null | { id: string; account_id: string },
  fail: false,
  statements: [] as Array<{ text: string; values: unknown[] }>,
  compose: null as null | { reply: unknown; receipts: unknown[] },
  composeCalls: [] as Array<Record<string, unknown>>,
  duringCompose: null as null | (() => Promise<void>),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ getProfile: async () => state.profile }))
vi.mock('@/lib/db', () => ({
  db: () => async (strings: TemplateStringsArray, ...values: unknown[]) => {
    if (state.fail) throw new Error('DB_UNAVAILABLE')
    const text = strings.reduce((out, part, index) => out + (index ? `$${index}` : '') + part, '')
    state.statements.push({ text, values })
    return (await state.pg!.query(text, values)).rows
  },
}))
vi.mock('@/lib/conversation-studio/compose-server', () => ({
  composeStudioTurn: async (input: Record<string, unknown>) => {
    state.composeCalls.push(input)
    await state.duringCompose?.()
    return state.compose
  },
}))

import { GET as listThreads, POST as createThread } from '@/app/api/dashboard/clients/[clientId]/studio/threads/route'
import { GET as getThread, HEAD as checkAccess, PATCH as updateThread } from '@/app/api/dashboard/clients/[clientId]/studio/threads/[threadId]/route'
import { PATCH as finalizeTurn, POST as appendTurn } from '@/app/api/dashboard/clients/[clientId]/studio/threads/[threadId]/turns/route'

const accountA = '10000000-0000-4000-8000-000000000001'
const accountB = '10000000-0000-4000-8000-000000000002'
const profileA = '20000000-0000-4000-8000-000000000001'
const profileA2 = '20000000-0000-4000-8000-000000000002'
const profileB = '20000000-0000-4000-8000-000000000003'
const brandA = '30000000-0000-4000-8000-000000000001'
const brandA2 = '30000000-0000-4000-8000-000000000002'
const brandB = '30000000-0000-4000-8000-000000000003'
const missing = '90000000-0000-4000-8000-000000000001'

const reply = {
  status: 'insufficient',
  template: null,
  observations: [],
  scan: null,
  researchSteps: [],
  coverage: { pulse: 'missing', citations: 'missing', scan: 'missing', live: 'missing' },
}
const threadBody = { kind: 'research', title: 'Synthetic goal', goal: 'Synthetic goal', week: '2026-10-26', sourceTitle: null }
const turnBody = { prompt: 'Synthetic question', task: null, reply, attached: null }

const asA = () => { state.profile = { id: profileA, account_id: accountA } }
const asA2 = () => { state.profile = { id: profileA2, account_id: accountA } }
const asB = () => { state.profile = { id: profileB, account_id: accountB } }

function request(url: string, method = 'GET', body?: unknown) {
  return new Request(`https://local.example${url}`, { method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
}

async function create(clientId = brandA) {
  const response = await createThread(request(`/api/studio/${clientId}/threads`, 'POST', threadBody), { params: Promise.resolve({ clientId }) })
  return { response, data: await response.json() as { thread: { id: string } } }
}

async function append(clientId: string, threadId: string, body: unknown = turnBody) {
  return appendTurn(request(`/api/studio/${clientId}/threads/${threadId}/turns`, 'POST', body), { params: Promise.resolve({ clientId, threadId }) })
}

beforeAll(async () => {
  state.pg = await PGlite.create()
  await state.pg.exec(`
    create table accounts(id uuid primary key);
    create table profiles(id uuid primary key, account_id uuid not null references accounts(id), unique(id, account_id));
    create table clients(id uuid primary key, account_id uuid not null references accounts(id), status text not null default 'active', unique(id, account_id));
  `)
  await state.pg.query('insert into accounts(id) values($1),($2)', [accountA, accountB])
  await state.pg.query('insert into profiles(id, account_id) values($1,$2),($3,$2),($4,$5)', [profileA, accountA, profileA2, profileB, accountB])
  await state.pg.query('insert into clients(id, account_id) values($1,$2),($3,$2),($4,$5)', [brandA, accountA, brandA2, brandB, accountB])
  await state.pg.exec(readFileSync('supabase/migrations/081_studio_private_threads.sql', 'utf8'))
  await state.pg.exec(readFileSync('supabase/migrations/103_studio_thread_lifecycle.sql', 'utf8'))
  await state.pg.exec(readFileSync('supabase/migrations/104_studio_thread_branch.sql', 'utf8'))
  await state.pg.exec(readFileSync('supabase/migrations/105_studio_turn_receipts.sql', 'utf8'))
  await state.pg.exec(readFileSync('supabase/migrations/109_studio_thread_skill.sql', 'utf8'))
  // Member flows must be unchanged once 087/088 add staff principals.
  await state.pg.exec(readFileSync('supabase/migrations/087_studio_staff_grants.sql', 'utf8'))
  await state.pg.exec(readFileSync('supabase/migrations/088_studio_staff_threads.sql', 'utf8'))
})

beforeEach(async () => {
  state.fail = false
  state.statements = []
  state.compose = null
  state.composeCalls = []
  state.duringCompose = null
  asA()
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
  await state.pg!.exec('delete from studio_thread_turns; delete from studio_threads;')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

afterAll(async () => {
  await state.pg?.close()
})

it('rechecks a shared viewer after the owner saves private', async () => {
  const { data } = await create()
  const id = data.thread.id
  const context = { params: Promise.resolve({ clientId: brandA, threadId: id }) }
  await update(brandA, id, { visibility: 'shared' })
  asA2()
  const shared = await checkAccess(request('/api/studio', 'HEAD'), context)
  expect(shared.status).toBe(200)
  expect(await shared.text()).toBe('')
  asA()
  expect((await (await update(brandA, id, { visibility: 'private' })).json()).thread.visibility).toBe('private')
  asA2()
  expect((await checkAccess(request('/api/studio', 'HEAD'), context)).status).toBe(404)
  expect((await getThread(request('/api/studio'), context)).status).toBe(404)
  expect((await (await listThreads(request('/api/studio'), context)).json()).threads).toEqual([])
})

it('creates and lists only the owning account + brand + creator profile', async () => {
  const { response, data } = await create()
  expect(response.status).toBe(201)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(data.thread).toMatchObject({ title: 'Synthetic goal', kind: 'research', turnCount: 0 })

  const own = await listThreads(request('/api/studio'), { params: Promise.resolve({ clientId: brandA }) })
  expect(own.status).toBe(200)
  expect((await own.json()).threads).toHaveLength(1)

  asA2()
  const otherProfile = await listThreads(request('/api/studio'), { params: Promise.resolve({ clientId: brandA }) })
  expect((await otherProfile.json()).threads).toEqual([])

  asA()
  const otherBrand = await listThreads(request('/api/studio'), { params: Promise.resolve({ clientId: brandA2 }) })
  expect((await otherBrand.json()).threads).toEqual([])

  asB()
  const otherAccount = await listThreads(request('/api/studio'), { params: Promise.resolve({ clientId: brandB }) })
  expect((await otherAccount.json()).threads).toEqual([])
  const foreignRead = await getThread(request('/api/studio'), { params: Promise.resolve({ clientId: brandB, threadId: data.thread.id }) })
  expect(foreignRead.status).toBe(404)
})

it('returns 404 for a thread owned by another profile even inside the same brand', async () => {
  const { data } = await create()
  asA2()
  const response = await getThread(request('/api/studio'), { params: Promise.resolve({ clientId: brandA, threadId: data.thread.id }) })
  expect(response.status).toBe(404)
  expect(await response.json()).toEqual({ error: 'NOT_FOUND' })
  const write = await append(brandA, data.thread.id)
  expect(write.status).toBe(404)
})

it('appends ordered turns and finalizes a non-pending LIVE snapshot', async () => {
  const { data } = await create()
  const first = await append(brandA, data.thread.id)
  expect(first.status).toBe(201)
  expect((await first.json()).turn).toMatchObject({ position: 0, prompt: 'Synthetic question' })
  const second = await append(brandA, data.thread.id, { ...turnBody, prompt: 'Follow-up' })
  expect((await second.json()).turn.position).toBe(1)

  const live = await finalizeTurn(request('/api/studio', 'PATCH', { position: 1, live: { error: 'PROVIDER_UNAVAILABLE' } }), { params: Promise.resolve({ clientId: brandA, threadId: data.thread.id }) })
  expect(live.status).toBe(200)
  expect((await live.json()).turn.live).toEqual({ error: 'PROVIDER_UNAVAILABLE' })

  asA()
  const detail = await getThread(request('/api/studio'), { params: Promise.resolve({ clientId: brandA, threadId: data.thread.id }) })
  expect(detail.status).toBe(200)
  const body = await detail.json()
  expect(body.turns.map((turn: { position: number }) => turn.position)).toEqual([0, 1])
  expect(body.thread.turnCount).toBe(2)
  expect(body.turns[1].live).toEqual({ error: 'PROVIDER_UNAVAILABLE' })

  asA2()
  const foreignFinalize = await finalizeTurn(request('/api/studio', 'PATCH', { position: 1, live: { error: 'X' } }), { params: Promise.resolve({ clientId: brandA, threadId: data.thread.id }) })
  expect(foreignFinalize.status).toBe(404)
})

it('rejects unknown keys, oversize prompts and pending LIVE snapshots', async () => {
  const { data } = await create()
  expect((await append(brandA, data.thread.id, { ...turnBody, extra: true })).status).toBe(400)
  expect((await append(brandA, data.thread.id, { ...turnBody, prompt: 'x'.repeat(1001) })).status).toBe(400)
  expect((await append(brandA, data.thread.id, { ...turnBody, prompt: 'x'.repeat(200_000) })).status).toBe(400)
  const pending = await finalizeTurn(request('/api/studio', 'PATCH', { position: 0, live: { pending: true } }), { params: Promise.resolve({ clientId: brandA, threadId: data.thread.id }) })
  expect(pending.status).toBe(400)
  expect((await createThread(request('/api/studio', 'POST', { ...threadBody, extra: true }), { params: Promise.resolve({ clientId: brandA }) })).status).toBe(400)
})

it('returns an honest 409 when the thread reaches fifty turns', async () => {
  const { data } = await create()
  for (let position = 0; position < 50; position += 1) {
    await state.pg!.query(
      `insert into studio_thread_turns(thread_id,account_id,client_id,profile_id,position,prompt,reply)
       values($1,$2,$3,$4,$5,$6,$7)`,
      [data.thread.id, accountA, brandA, profileA, position, `Question ${position}`, JSON.stringify(reply)],
    )
  }
  const full = await append(brandA, data.thread.id)
  expect(full.status).toBe(409)
  expect(await full.json()).toEqual({ error: 'STUDIO_THREAD_FULL' })
})

it('fails closed with 401, 404, 503 and no-store headers', async () => {
  state.profile = null
  const unauth = await listThreads(request('/api/studio'), { params: Promise.resolve({ clientId: brandA }) })
  expect(unauth.status).toBe(401)
  expect(unauth.headers.get('Cache-Control')).toBe('no-store')

  asA()
  expect((await listThreads(request('/api/studio'), { params: Promise.resolve({ clientId: 'bad-id' }) })).status).toBe(404)
  expect((await getThread(request('/api/studio'), { params: Promise.resolve({ clientId: brandA, threadId: 'bad-id' }) })).status).toBe(404)
  expect((await append(brandA, missing)).status).toBe(404)
  expect((await listThreads(request('/api/studio'), { params: Promise.resolve({ clientId: brandB }) })).status).toBe(404)

  state.fail = true
  const down = await listThreads(request('/api/studio'), { params: Promise.resolve({ clientId: brandA }) })
  expect(down.status).toBe(503)
  expect(await down.json()).toEqual({ error: 'STUDIO_THREADS_UNAVAILABLE' })
  expect(down.headers.get('Cache-Control')).toBe('no-store')
})

it('cascades turns when the owning brand is deleted', async () => {
  const { data } = await create(brandA2)
  await append(brandA2, data.thread.id)
  expect((await state.pg!.query('select count(*)::int as n from studio_thread_turns')).rows).toEqual([{ n: 1 }])
  await state.pg!.query('delete from clients where id=$1', [brandA2])
  expect((await state.pg!.query('select count(*)::int as n from studio_threads')).rows).toEqual([{ n: 0 }])
  expect((await state.pg!.query('select count(*)::int as n from studio_thread_turns')).rows).toEqual([{ n: 0 }])
  await state.pg!.query('insert into clients(id, account_id) values($1,$2)', [brandA2, accountA])
})

it('tags each thread with the skill of its first turn, derived on read through the real statements', async () => {
  asA()
  const plain = (await create()).data.thread.id
  const skilled = (await create()).data.thread.id
  expect((await append(brandA, plain)).status).toBe(201)
  expect((await append(brandA, skilled, { ...turnBody, task: 'competitors' })).status).toBe(201)
  // A later turn with another task does not re-tag the thread.
  expect((await append(brandA, skilled, { ...turnBody, task: 'brief' })).status).toBe(201)
  const listed = await (await listThreads(request(`/api/studio/${brandA}/threads`), { params: Promise.resolve({ clientId: brandA }) })).json() as { threads: Array<{ id: string; skill: string | null }> }
  const skillOf = (id: string) => listed.threads.find(thread => thread.id === id)?.skill
  expect(skillOf(plain)).toBeNull()
  expect(skillOf(skilled)).toBe('compare_competitors')
  const detail = await (await getThread(request(`/api/studio/${brandA}/threads/${skilled}`), { params: Promise.resolve({ clientId: brandA, threadId: skilled }) })).json() as { thread: { skill: string | null } }
  expect(detail.thread.skill).toBe('compare_competitors')
  const fresh = await create()
  expect((fresh.data.thread as { skill?: unknown }).skill).toBeNull()
})

async function update(clientId: string, threadId: string, body: unknown) {
  return updateThread(request(`/api/studio/threads/${threadId}`, 'PATCH', body), { params: Promise.resolve({ clientId, threadId }) })
}

it('persists a validated registry skill on creation and rejects free text', async () => {
  const withSkill = await createThread(request(`/api/studio/${brandA}/threads`, 'POST', { ...threadBody, skill: 'visibility_now' }), { params: Promise.resolve({ clientId: brandA }) })
  expect(withSkill.status).toBe(201)
  expect((await withSkill.json() as { thread: { skill: string } }).thread.skill).toBe('visibility_now')
  const bad = await createThread(request(`/api/studio/${brandA}/threads`, 'POST', { ...threadBody, skill: 'Not A Skill' }), { params: Promise.resolve({ clientId: brandA }) })
  expect(bad.status).toBe(400)
})
it('keeps the persisted skill across reads, and derives it from the first turn for older threads', async () => {
  const created = await createThread(request(`/api/studio/${brandA}/threads`, 'POST', { ...threadBody, skill: 'compare_competitors' }), { params: Promise.resolve({ clientId: brandA }) })
  const { thread } = await created.json() as { thread: { id: string } }
  const read = await getThread(request(`/api/studio/${brandA}/threads/${thread.id}`), { params: Promise.resolve({ clientId: brandA, threadId: thread.id }) })
  expect((await read.json() as { thread: { skill: string } }).thread.skill).toBe('compare_competitors')
  // A pre-109 thread carries no column; the first turn's task still names its skill.
  const legacy = await create(brandA)
  await append(brandA, legacy.data.thread.id, { ...turnBody, task: 'pulse' })
  const legacyRead = await getThread(request(`/api/studio/${brandA}/threads/${legacy.data.thread.id}`), { params: Promise.resolve({ clientId: brandA, threadId: legacy.data.thread.id }) })
  expect((await legacyRead.json() as { thread: { skill: string } }).thread.skill).toBe('visibility_now')
})
it('lets the owner rename, pin and share a thread; a teammate reads it but cannot change it', async () => {
  const { data } = await create()
  await append(brandA, data.thread.id, { ...turnBody, task: 'pulse' })

  const renamed = await update(brandA, data.thread.id, { title: 'Renamed thread', pinned: true })
  expect(renamed.status).toBe(200)
  expect((await renamed.json()).thread).toMatchObject({ title: 'Renamed thread', pinned: true, mine: true, visibility: 'private' })

  const shared = await update(brandA, data.thread.id, { visibility: 'shared' })
  const sharedRecord = (await shared.json()).thread
  expect(sharedRecord.visibility).toBe('shared')
  const unpinned = await update(brandA, data.thread.id, { pinned: false })
  expect((await unpinned.json()).thread).toMatchObject({ pinned: false, updatedAt: sharedRecord.updatedAt })
  const pinned = await update(brandA, data.thread.id, { pinned: true })
  expect((await pinned.json()).thread).toMatchObject({ pinned: true, updatedAt: sharedRecord.updatedAt })

  asA2()
  const listed = await (await listThreads(request('/api/studio'), { params: Promise.resolve({ clientId: brandA }) })).json() as { threads: Array<{ id: string; mine: boolean; visibility: string }> }
  expect(listed.threads).toEqual([expect.objectContaining({ id: data.thread.id, mine: false, visibility: 'shared' })])
  const detail = await getThread(request('/api/studio'), { params: Promise.resolve({ clientId: brandA, threadId: data.thread.id }) })
  expect(detail.status).toBe(200)
  expect((await detail.json()).turns).toHaveLength(1)

  // Read-only for a teammate: no rename, no archive, no turns.
  expect((await update(brandA, data.thread.id, { title: 'Mine now' })).status).toBe(404)
  expect((await append(brandA, data.thread.id)).status).toBe(404)
  // Sharing does not cross the brand boundary.
  asB()
  expect((await getThread(request('/api/studio'), { params: Promise.resolve({ clientId: brandB, threadId: data.thread.id }) })).status).toBe(404)
})

it('hides an archived thread from every list while its owner can still open it, and restores it', async () => {
  const { data } = await create()
  await update(brandA, data.thread.id, { visibility: 'shared', archived: true })

  const ownList = await (await listThreads(request('/api/studio'), { params: Promise.resolve({ clientId: brandA }) })).json() as { threads: unknown[] }
  expect(ownList.threads).toEqual([])
  asA2()
  const sharedList = await (await listThreads(request('/api/studio'), { params: Promise.resolve({ clientId: brandA }) })).json() as { threads: unknown[] }
  expect(sharedList.threads).toEqual([])

  // The archived list is the viewer's own only: a teammate never sees a shared archived thread there.
  const archivedList = (url: string) => listThreads(request(url), { params: Promise.resolve({ clientId: brandA }) }).then(r => r.json() as Promise<{ threads: Array<{ id: string; archived: boolean }> }>)
  expect((await archivedList('/api/studio?archived=1')).threads).toEqual([])
  asA()
  expect((await archivedList('/api/studio?archived=1')).threads).toEqual([expect.objectContaining({ id: data.thread.id, archived: true })])
  asB()
  expect((await listThreads(request('/api/studio?archived=1'), { params: Promise.resolve({ clientId: brandA }) })).status).toBe(404)
  asA()
  const archived = await getThread(request('/api/studio'), { params: Promise.resolve({ clientId: brandA, threadId: data.thread.id }) })
  expect((await archived.json()).thread).toMatchObject({ archived: true, mine: true })
  await update(brandA, data.thread.id, { archived: false })
  const restored = await (await listThreads(request('/api/studio'), { params: Promise.resolve({ clientId: brandA }) })).json() as { threads: Array<{ archived: boolean }> }
  expect(restored.threads).toEqual([expect.objectContaining({ archived: false })])
  expect((await archivedList('/api/studio?archived=1')).threads).toEqual([])
})

function history(params: Record<string, string> = {}, clientId = brandA) {
  return listThreads(request(`/api/studio?${new URLSearchParams(params)}`), { params: Promise.resolve({ clientId }) })
}

it('searches through the active history with literal, case- and width-insensitive matches', async () => {
  await state.pg!.query(`insert into studio_threads(account_id, client_id, profile_id, kind, title, goal, updated_at)
    select $1, $2, $3, 'research', 'Conversation ' || n, case when n=55 then 'ＡＢＣ 100%_done' else 'goal' end,
      now() - n * interval '1 day' from generate_series(1,55) n`, [accountA, brandA, profileA])
  const first = await (await history()).json()
  expect(first.threads).toHaveLength(50)
  expect(first.truncated).toBe(true)
  expect(first.nextCursor).toEqual(expect.any(String))
  expect((await (await history({ cursor: first.nextCursor })).json()).threads).toHaveLength(5)
  for (const query of [' abc ', '100%_', '_done', 'CONVERSATION 55']) {
    expect(await (await history({ q: query })).json()).toMatchObject({ threads: [{ title: 'Conversation 55' }], truncated: false, nextCursor: null })
  }
  expect((await (await history({ q: '100X' })).json()).threads).toEqual([])
})

it('pages saved question matches and returns only the latest matching prompt excerpt per thread', async () => {
  await state.pg!.query(`insert into studio_threads(account_id,client_id,profile_id,kind,title,goal,updated_at)
    select $1,$2,$3,'research','Thread ' || n,'Goal',now() - n * interval '1 day' from generate_series(1,52) n`, [accountA, brandA, profileA])
  await state.pg!.query(`insert into studio_thread_turns(account_id,client_id,profile_id,thread_id,position,prompt,reply)
    select account_id,client_id,profile_id,id,0,'Where is ＡＢＣ 100%_?', $1::jsonb from studio_threads`, [JSON.stringify({ ...reply, note: 'private answer marker' })])
  const { rows: [last] } = await state.pg!.query<{id: string}>(`select id from studio_threads where title = 'Thread 52'`)
  const { rows: [match] } = await state.pg!.query<{id: string}>(`insert into studio_thread_turns(account_id,client_id,profile_id,thread_id,position,prompt,reply)
    values ($1,$2,$3,$4,1,$5,$6::jsonb) returning id`, [accountA, brandA, profileA, last.id, '📓'.repeat(220) + ' Latest ＡＢＣ 100%_?', JSON.stringify(reply)])
  await append(brandA, last.id, { ...turnBody, prompt: 'An unrelated last question' })
  await state.pg!.query(`update studio_threads set updated_at='2020-01-01' where id=$1`, [last.id])
  const search = { q: 'abc 100%_' }
  const first = await (await history(search)).json()
  expect(first.threads).toHaveLength(50)
  const second = await (await history({ ...search, cursor: first.nextCursor })).json()
  expect(second.threads).toHaveLength(2)
  expect(second.threads[1]).toMatchObject({ id: last.id, matchedTurn: { id: match.id, excerpt: expect.stringMatching(/Latest ＡＢＣ 100%_\?$/) } })
  expect(Array.from(second.threads[1].matchedTurn.excerpt).length).toBeLessThanOrEqual(160)
  expect(Object.keys(second.threads[1].matchedTurn).sort()).toEqual(['excerpt','id'])
  expect(JSON.stringify(first)).not.toContain('private answer marker')
  expect((await (await history({ q: 'private answer marker' })).json()).threads).toEqual([])
  const metadataOnly = (await (await history({ q: 'Thread 52' })).json()).threads
  expect(metadataOnly).toHaveLength(1)
  expect(metadataOnly[0]).not.toHaveProperty('matchedTurn')
  expect((await (await history()).json()).threads[0]).not.toHaveProperty('matchedTurn')
})

it('limits matching prompts to active, readable conversations in the viewer’s brand', async () => {
  async function withQuestion(clientId = brandA) {
    const id = (await create(clientId)).data.thread.id
    await append(clientId, id, { ...turnBody, prompt: 'Which delivery area?' })
    return id
  }
  const own = await withQuestion()
  const archived = await withQuestion()
  await update(brandA, archived, { archived: true })
  await withQuestion(brandA2)
  asB(); await withQuestion(brandB)
  asA2(); await withQuestion()
  const shared = await withQuestion()
  await update(brandA, shared, { visibility: 'shared' })
  asA()
  const rows = (await (await history({ q: 'delivery' })).json()).threads
  expect(rows.map((row: { id: string }) => row.id).sort()).toEqual([own, shared].sort())
  expect(rows.find((row: { id: string }) => row.id === shared)).toMatchObject({ mine: false, matchedTurn: { excerpt: 'Which delivery area?' } })
})

it('pages pinned, tied and submillisecond rows without skipping or repeating an id', async () => {
  const ids = ['7', '8', '9', 'a'].map(prefix => prefix + '0000000-0000-4000-8000-000000000001')
  for (const [index, id] of ids.entries()) {
    await state.pg!.query(`insert into studio_threads(id, account_id, client_id, profile_id, kind, title, goal, pinned_at, updated_at)
      values ($1,$2,$3,$4,'brief','match','goal', $5::timestamptz, $6::timestamptz)`,
    [id, accountA, brandA, profileA, index === 0 ? '2026-11-01' : null, `2026-11-01 12:00:00.00000${index < 2 ? 1 : 2}Z`])
  }
  const params = { q: 'match', limit: '1' }
  const first = await (await history(params)).json()
  expect(first.threads.map((row: { id: string }) => row.id)).toEqual([ids[0]])
  let page = first
  for (const id of [ids[3], ids[2], ids[1]]) {
    page = await (await history({ ...params, cursor: page.nextCursor })).json()
    expect(page.threads.map((row: { id: string }) => row.id)).toEqual([id])
  }
  expect(page.nextCursor).toBeNull()
  expect((await history({ q: 'other', cursor: first.nextCursor })).status).toBe(400)
  expect((await history({ ...params, locale: 'zh-HK', cursor: first.nextCursor })).status).toBe(400)
  asA2()
  expect((await history({ ...params, cursor: first.nextCursor })).status).toBe(400)
})

it('keeps private, archived and foreign brand matches outside search, including skill and legacy task matches', async () => {
  const own = await create()
  await append(brandA, own.data.thread.id, { ...turnBody, task: 'pulse' })
  const hidden = await create()
  await update(brandA, hidden.data.thread.id, { archived: true })
  await create(brandA2)
  asB(); await create(brandB)
  asA2(); await create()
  const shared = await createThread(request('/api/studio', 'POST', { ...threadBody, skill: 'visibility_now' }), { params: Promise.resolve({ clientId: brandA }) })
  const teammateId = (await shared.json()).thread.id
  await update(brandA, teammateId, { visibility: 'shared' })
  asA()
  const en = (await import('@/messages/en.json')).default.conversationStudio
  const zh = (await import('@/messages/zh-HK.json')).default.conversationStudio
  for (const [q, locale] of [['synthetic', 'en'], [en.templates.pulse.label, 'en'], [zh.templates.pulse.label, 'zh-HK']]) {
    const body = await (await history({ q, locale })).json()
    expect(body.threads.map((row: { id: string }) => row.id).sort()).toEqual([own.data.thread.id, teammateId].sort())
    expect(body.threads.find((row: { id: string }) => row.id === teammateId).mine).toBe(false)
  }
})

const invalidHistoryParameters: Record<string, string>[] = [{ q: 'x'.repeat(201) }, { q: '\0' }, { limit: '51' }, { limit: '-1' }, { cursor: '' }, { cursor: 'invalid' }, { locale: 'fr' }, { archived: '1', q: 'match' }]
it.each(invalidHistoryParameters)('rejects invalid history parameters %s', async params => {
  expect((await history(params)).status).toBe(400)
})

it('returns every archived thread of the viewer, past the 50-row main list limit', async () => {
  const ids: string[] = []
  for (let index = 0; index < 55; index++) {
    const { data } = await create()
    await update(brandA, data.thread.id, { archived: true })
    ids.push(data.thread.id)
  }
  const body = await (await listThreads(request('/api/studio?archived=1'), { params: Promise.resolve({ clientId: brandA }) })).json() as { threads: Array<{ id: string }>; truncated: boolean }
  expect(body.truncated).toBe(false)
  expect(body.threads.map(thread => thread.id).sort()).toEqual([...ids].sort())
})

it('validates a thread update body and refuses empty patches', async () => {
  const { data } = await create()
  for (const body of [{}, { title: '' }, { title: 'x'.repeat(201) }, { pinned: 'yes' }, { archived: 1 }, { visibility: 'public' }, { title: 'ok', extra: true }]) {
    expect((await update(brandA, data.thread.id, body)).status).toBe(400)
  }
  expect((await update(brandA, 'not-a-uuid', { pinned: true })).status).toBe(404)
  expect((await update(brandA, missing, { pinned: true })).status).toBe(404)
})
async function createWith(body: unknown, clientId = brandA) {
  const response = await createThread(request(`/api/studio/${clientId}/threads`, 'POST', body), { params: Promise.resolve({ clientId }) })
  return { response, data: await response.json() as { thread: { id: string; branchOf: { threadId: string; turnId: string } | null } } }
}

async function savedTurn(clientId: string, threadId: string): Promise<string> {
  const response = await append(clientId, threadId)
  const body = await response.json() as { turn: { id: string } }
  return body.turn.id
}

it('records branch lineage from an owned message and exposes it on read and list', async () => {
  const origin = await create()
  const turnId = await savedTurn(brandA, origin.data.thread.id)
  const branchTitle = 'Branch of Synthetic goal'
  const created = await createWith({ ...threadBody, title: branchTitle, branchOf: { threadId: origin.data.thread.id, turnId } })
  expect(created.response.status).toBe(201)
  expect(created.data.thread.branchOf).toEqual({ threadId: origin.data.thread.id, turnId })

  const detail = await getThread(request('/api/studio'), { params: Promise.resolve({ clientId: brandA, threadId: created.data.thread.id }) })
  expect((await detail.json()).thread.branchOf).toEqual({ threadId: origin.data.thread.id, turnId })
  const listed = await (await listThreads(request('/api/studio'), { params: Promise.resolve({ clientId: brandA }) })).json() as { threads: Array<{ id: string; branchOf: unknown }> }
  expect(listed.threads.find(thread => thread.id === created.data.thread.id)?.branchOf).toEqual({ threadId: origin.data.thread.id, turnId })
  // Fresh threads and the origin report no lineage.
  expect(listed.threads.find(thread => thread.id === origin.data.thread.id)?.branchOf).toBeNull()

  const rows = await state.pg!.query('select branched_from_thread_id::text, branched_from_turn_id::text from studio_threads where id = $1', [created.data.thread.id])
  expect(rows.rows[0]).toEqual({ branched_from_thread_id: origin.data.thread.id, branched_from_turn_id: turnId })
})

it('refuses a branch whose origin is not visible or whose turn is not in that thread', async () => {
  const origin = await create()
  const turnId = await savedTurn(brandA, origin.data.thread.id)
  const other = await create()
  const otherTurnId = await savedTurn(brandA, other.data.thread.id)
  const branchBody = { ...threadBody, branchOf: { threadId: origin.data.thread.id, turnId } }

  // A turn that belongs to a different thread is not a valid origin turn.
  expect((await createWith({ ...branchBody, branchOf: { threadId: origin.data.thread.id, turnId: otherTurnId } })).response.status).toBe(404)
  // Unknown ids are the same 404.
  expect((await createWith({ ...branchBody, branchOf: { threadId: missing, turnId: missing } })).response.status).toBe(404)
  // Malformed lineage is a 400, never a silently ignored field.
  expect((await createWith({ ...branchBody, branchOf: { threadId: 'not-a-uuid', turnId } })).response.status).toBe(400)
  expect((await createWith({ ...branchBody, branchOf: { threadId: origin.data.thread.id } })).response.status).toBe(400)

  asB()
  expect((await createWith({ ...branchBody, branchOf: { threadId: origin.data.thread.id, turnId } }, brandB)).response.status).toBe(404)
})

it('lets a teammate branch a shared thread but never an unshared one', async () => {
  const origin = await create()
  const turnId = await savedTurn(brandA, origin.data.thread.id)
  const branchBody = { ...threadBody, branchOf: { threadId: origin.data.thread.id, turnId } }

  asA2()
  expect((await createWith(branchBody)).response.status).toBe(404)

  asA()
  expect((await update(brandA, origin.data.thread.id, { visibility: 'shared' })).status).toBe(200)
  asA2()
  const shared = await createWith(branchBody)
  expect(shared.response.status).toBe(201)
  const own = await (await listThreads(request('/api/studio'), { params: Promise.resolve({ clientId: brandA }) })).json() as { threads: Array<{ id: string; mine: boolean; branchOf: unknown }> }
  expect(own.threads.find(thread => thread.id === shared.data.thread.id)?.mine).toBe(true)
  // The branch still belongs to the viewer; the origin stays read-only to them.
  expect((await update(brandA, origin.data.thread.id, { title: 'Mine now' })).status).toBe(404)
})

it('enforces the lineage pair at the database boundary', async () => {
  const origin = await create()
  await expect(state.pg!.query('update studio_threads set branched_from_turn_id = $1::uuid where id = $2', [missing, origin.data.thread.id]))
    .rejects.toThrow(/branch_pair_check/)
})

const composedReply = { ...reply, status: 'evidenced', template: 'brief' }
const receipt = { kind: 'compose', id: null, records: 0, truncated: false, digest: 'a'.repeat(64) }
const requestId = '40000000-0000-4000-8000-000000000001'

it('composes a B1 append on the server, stores the receipts and returns them on read', async () => {
  state.compose = { reply: composedReply, receipts: [receipt] }
  const { data } = await create()
  const response = await append(brandA, data.thread.id, { prompt: 'Synthetic question', task: 'brief', requestId, language: 'zh-HK' })
  expect(response.status).toBe(201)
  const body = await response.json() as { turn: { id: string; reply: unknown; receipts: unknown[] } }
  expect(body.turn.reply).toEqual(composedReply)
  expect(body.turn.receipts).toEqual([receipt])
  expect(state.composeCalls).toEqual([{
    accountId: accountA, clientId: brandA, language: 'zh-HK', prompt: 'Synthetic question', task: 'brief',
  }])
  const detail = await (await getThread(request('/api/studio'), { params: Promise.resolve({ clientId: brandA, threadId: data.thread.id }) })).json() as { turns: Array<{ receipts: unknown[] }> }
  expect(detail.turns[0]!.receipts).toEqual([receipt])
  const stored = await state.pg!.query('select request_id::text, receipts from studio_thread_turns where id = $1', [body.turn.id])
  expect(stored.rows[0]).toEqual({ request_id: requestId, receipts: [receipt] })
})

it('round-trips a bounded weekly Pulse snapshot through append, reopen and retry while reading older turns', async () => {
  const weeklyPulse = { status: 'ready', selectedWeek: '2026-10-26',
    current: { week: '2026-10-26', sovScore: 50, brandMentions: 15, totalQueries: 44 },
    previous: { week: '2026-10-19', sovScore: 40, brandMentions: 6, totalQueries: 19 },
    comparison: { status: 'matched', question: 'What is in the sample pack?', platform: 'gemini-flash',
      movement: { gained: 2, lost: 1, unchanged: 5 }, coverage: { matched: 8, currentOnly: 3, previousOnly: 1 },
      opposite: { question: 'Who delivers rye?', platform: 'gemini-flash',
        current: { id: '36000000-0000-4000-8000-000000000003', week: '2026-10-26', mentioned: false, excerpt: 'Rye is available locally.' },
        previous: { id: '36000000-0000-4000-8000-000000000004', week: '2026-10-19', mentioned: true, excerpt: 'Cove delivers.' } },
      current: { id: '36000000-0000-4000-8000-000000000001', week: '2026-10-26', mentioned: true, excerpt: 'Cove Bakery lists three loaves.' },
      previous: { id: '36000000-0000-4000-8000-000000000002', week: '2026-10-19', mentioned: false, excerpt: 'Ask a local bakery about samples.' } } }
  const { data } = await create()
  const payload = { prompt: 'Weekly Pulse change?', task: 'pulse', requestId }
  state.compose = { reply: { ...reply, template: 'pulse', weeklyPulse }, receipts: [receipt] }
  const first = await append(brandA, data.thread.id, payload)
  expect(first.status).toBe(201)
  expect((await first.json()).turn.reply.weeklyPulse).toEqual(weeklyPulse)
  state.compose = null
  expect((await (await append(brandA, data.thread.id, payload)).json()).turn.reply.weeklyPulse).toEqual(weeklyPulse)
  expect(state.composeCalls).toHaveLength(1)
  const reopen = async () => (await (await getThread(request('/api/studio'), { params: Promise.resolve({ clientId: brandA, threadId: data.thread.id }) })).json()).turns
  expect((await reopen())[0].reply.weeklyPulse).toEqual(weeklyPulse)
  expect((await append(brandA, data.thread.id, { ...turnBody, reply: { ...reply, weeklyPulse } })).status).toBe(400)
  expect((await append(brandA, data.thread.id, turnBody)).status).toBe(201)
  expect((await reopen())[1].reply).toEqual(reply)
  // A damaged optional snapshot never hides a saved question or its legacy sources.
  await state.pg!.query('update studio_thread_turns set reply = jsonb_set(reply,\'{weeklyPulse,current,sovScore}\',\'"missing"\') where thread_id = $1 and position = 0', [data.thread.id])
  expect((await reopen())[0].reply.weeklyPulse).toBeUndefined()
})

it.each([['是哪條問題？', 'question'], ['Which answers changed?', 'changes'], ['下一步應該點做？', 'action']])('binds %s only to the immediately preceding verified turn in this thread', async (prompt, focus) => {
  const current = { week: '2026-10-19', sovScore: 33, brandMentions: 1, totalQueries: 3 }
  const snapshot = { status: 'ready', selectedWeek: current.week, current, previous: null }
  const { data } = await create()
  state.compose = { reply: { ...reply, template: 'pulse', weeklyPulse: snapshot }, receipts: [receipt] }
  const first = await (await append(brandA, data.thread.id, { prompt: 'weekly report', task: 'pulse', requestId })).json()
  state.compose = { reply, receipts: [receipt] }
  const followup = { prompt, task: null, previousTurnId: first.turn.id, requestId: crypto.randomUUID() }
  const second = await append(brandA, data.thread.id, followup)
  expect(second.status).toBe(201)
  const saved = (await second.json()).turn
  expect(state.composeCalls.at(-1)?.followup).toEqual({ ...snapshot, focus })
  // Unknown acknowledgements can be retried even after the named predecessor is no longer last.
  expect((await (await append(brandA, data.thread.id, followup)).json()).turn.id).toBe(saved.id)
  const stale = await append(brandA, data.thread.id, { ...followup, requestId: crypto.randomUUID() })
  expect(stale.status).toBe(409)
  expect(await stale.json()).toEqual({ error: 'STUDIO_THREAD_CHANGED' })
  expect((await append(brandA, data.thread.id, { ...followup, requestId: crypto.randomUUID(), previousTurnId: saved.id })).status).toBe(201)
  expect(state.composeCalls.at(-1)?.followup).toBeUndefined()
  const other = await create()
  expect((await append(brandA, other.data.thread.id, followup)).status).toBe(409)
  expect((await append(brandA, other.data.thread.id, { ...followup, previousTurnId: null })).status).toBe(201)
  expect(state.composeCalls.at(-1)?.followup).toBeUndefined()
  expect((await append(brandA, other.data.thread.id, { ...followup, previousTurnId: null, requestId: crypto.randomUUID() })).status).toBe(409)
})

it('uses the selected historical snapshot, checks the latest position and binds idempotent replay to its source', async () => {
  const { data: { thread: { id } } } = await create()
  const current = { week: '2026-10-19', sovScore: 33, brandMentions: 1, totalQueries: 3 }
  const original = { status: 'ready', selectedWeek: current.week, current, previous: null }
  state.compose = { reply: { ...reply, template: 'pulse', weeklyPulse: original }, receipts: [receipt] }
  const first = (await (await append(brandA, id, { prompt: 'Weekly report', task: 'pulse', requestId })).json()).turn
  const latest = (await (await append(brandA, id)).json()).turn
  const input = { prompt: 'Show the weekly figures', task: null, requestId: crypto.randomUUID(), sourceTurnId: first.id, previousTurnId: latest.id }
  const snapshot = { ...original, sourceTurnId: first.id, focus: 'figures' }
  state.compose = { reply: { ...reply, template: 'pulse', weeklyPulse: snapshot }, receipts: [receipt] }
  const response = await append(brandA, id, input)
  expect(response.status).toBe(201)
  const saved = (await response.json()).turn
  expect(saved.reply.weeklyPulse).toEqual(snapshot)
  expect(state.composeCalls.at(-1)?.followup).toEqual(snapshot)
  expect((await (await append(brandA, id, input)).json()).turn.id).toBe(saved.id)
  for (const sourceTurnId of [latest.id, undefined]) expect((await append(brandA, id, { ...input, sourceTurnId })).status).toBe(409)
  expect((await append(brandA, id, { ...input, requestId: crypto.randomUUID() })).status).toBe(409)
  state.duringCompose = async () => { await append(brandA, id) }
  expect((await append(brandA, id, { ...input, previousTurnId: saved.id, requestId: crypto.randomUUID() })).status).toBe(409)
  expect((await state.pg!.query('select count(*)::int as n from studio_thread_turns')).rows).toEqual([{ n: 4 }])
})

it('cites a same-week observation from the selected saved reply when the report is missing', async () => {
  const { data: { thread: { id } } } = await create()
  const week = '2026-10-19'
  const observation = { id: '20000000-0000-4000-8000-000000000011', scanWeek: week, platform: 'chatgpt', question: 'Who sells rye?', excerpt: 'Recorded answer.', result: 'success' }
  const snapshot = { status: 'empty', selectedWeek: week }
  state.compose = { reply: { ...reply, template: 'pulse', weeklyPulse: snapshot, observations: [{ ...observation, scanWeek: '2026-10-12' }, observation] }, receipts: [receipt] }
  const first = (await (await append(brandA, id, { prompt: 'Weekly report', task: 'pulse', requestId })).json()).turn
  const input = { prompt: '針對上一個回答，請引用一條已保存的觀察作例子。', task: null, sourceTurnId: first.id, previousTurnId: first.id, requestId: crypto.randomUUID() }
  expect((await append(brandA, id, input)).status).toBe(201)
  expect(state.composeCalls.at(-1)?.followup).toMatchObject({ ...snapshot, sourceTurnId: first.id, citedObservation: {
    id: observation.id, week, platform: observation.platform, question: observation.question, excerpt: observation.excerpt,
  } })
})

it('requires a supported question and a verified weekly source owned in the same discussion', async () => {
  const { data: { thread: { id } } } = await create()
  const last = (await (await append(brandA, id)).json()).turn
  const input = { prompt: '當週提及率係幾多？', task: null, sourceTurnId: last.id, previousTurnId: last.id, requestId: crypto.randomUUID() }
  for (const patch of [{ previousTurnId: null }, { previousTurnId: undefined }, { requestId: undefined }, { sourceTurnId: 'bad' }, { task: 'brief' }, { prompt: 'Predict next month' }, { attached: { label: 'Doc', versionNumber: 1 } }]) {
    expect((await append(brandA, id, { ...input, ...patch })).status).toBe(400)
  }
  state.compose = { reply: { ...reply, template: 'pulse', weeklyPulse: { status: 'empty', selectedWeek: '2026-10-19' } }, receipts: [receipt] }
  for (const [brand, login] of [[brandA, asA], [brandA, asA2], [brandA2, asA], [brandB, asB]] as const) {
    login()
    const other = await create(brand)
    const source = (await (await append(brand, other.data.thread.id, { prompt: 'Week', task: 'pulse', requestId })).json()).turn
    asA()
    expect(await (await append(brandA, id, { ...input, sourceTurnId: source.id })).json()).toEqual({ error: 'STUDIO_SOURCE_UNAVAILABLE' })
  }
  expect((await append(brandA, id, input)).status).toBe(409)
  expect((await state.pg!.query('select count(*)::int as n from studio_thread_turns where thread_id = $1', [id])).rows).toEqual([{ n: 1 }])
  asA2()
  expect((await append(brandA, id, input)).status).toBe(404)
})

it('preserves a suggested follow-up for retry when saved composition is unavailable', async () => {
  const { data } = await create()
  const current = { week: '2026-10-19', sovScore: 33, brandMentions: 1, totalQueries: 3 }
  const snapshot = { status: 'ready', selectedWeek: current.week, current, previous: null }
  state.compose = { reply: { ...reply, template: 'pulse', weeklyPulse: snapshot }, receipts: [receipt] }
  const first = await (await append(brandA, data.thread.id, { prompt: 'Weekly report', task: 'pulse', requestId })).json()
  const followup = { prompt: 'What should I do next?', task: null, previousTurnId: first.turn.id, requestId: crypto.randomUUID() }
  state.compose = null
  expect((await append(brandA, data.thread.id, followup)).status).toBe(503)
  expect((await state.pg!.query('select count(*)::int as n from studio_thread_turns')).rows).toEqual([{ n: 1 }])
  state.compose = { reply: { ...reply, template: 'pulse', weeklyPulse: { ...snapshot, focus: 'action' } }, receipts: [receipt] }
  expect((await append(brandA, data.thread.id, followup)).status).toBe(201)
  expect((await append(brandA, data.thread.id, followup)).status).toBe(200)
})

it('deduplicates one append per (thread, request id) and never composes a retry twice', async () => {
  state.compose = { reply: composedReply, receipts: [receipt] }
  const { data } = await create()
  const body = { prompt: 'Synthetic question', task: null, requestId }
  const first = await append(brandA, data.thread.id, body)
  const retried = await append(brandA, data.thread.id, body)
  expect(first.status).toBe(201)
  expect(retried.status).toBe(200)
  const firstTurn = (await first.json() as { turn: { id: string } }).turn
  const retriedTurn = (await retried.json() as { turn: { id: string } }).turn
  expect(retriedTurn.id).toBe(firstTurn.id)
  expect(state.composeCalls).toHaveLength(1)
  expect((await state.pg!.query('select count(*)::int as n from studio_thread_turns')).rows).toEqual([{ n: 1 }])
  // A second explicit send is a different request id, so it is a second turn.
  const next = await append(brandA, data.thread.id, { ...body, requestId: '40000000-0000-4000-8000-000000000002' })
  expect(next.status).toBe(201)
  expect((await state.pg!.query('select count(*)::int as n from studio_thread_turns')).rows).toEqual([{ n: 2 }])
})

it('rejects a stale follow-up when another turn commits during composition', async () => {
  const { data } = await create()
  const { id } = data.thread
  const first = await (await append(brandA, id)).json()
  state.duringCompose = async () => {
    expect((await append(brandA, id, { ...turnBody, prompt: 'Answer from the other tab' })).status).toBe(201)
  }
  const collision = await append(brandA, id, { prompt: 'Which question?', task: null, previousTurnId: first.turn.id, requestId })
  expect(collision.status).toBe(409)
  expect(await collision.json()).toEqual({ error: 'STUDIO_THREAD_CHANGED' })
  const rows = await state.pg!.query('select prompt from studio_thread_turns order by position')
  expect(rows.rows).toEqual([{ prompt: turnBody.prompt }, { prompt: 'Answer from the other tab' }])
})

it('keeps older appends compatible without inheriting an unacknowledged week', async () => {
  const { data } = await create()
  state.compose = { reply: { ...reply, template: 'pulse', weeklyPulse: { status: 'empty', selectedWeek: '2026-10-19' } }, receipts: [receipt] }
  await append(brandA, data.thread.id, { prompt: 'Weekly report', task: 'pulse', requestId })
  const olderClient = { prompt: 'Which question?', task: null, requestId: crypto.randomUUID() }
  expect((await append(brandA, data.thread.id, olderClient)).status).toBe(201)
  expect(state.composeCalls.at(-1)).not.toHaveProperty('followup')
  expect((await append(brandA, data.thread.id, { ...olderClient, previousTurnId: 4 })).status).toBe(400)
  expect((await append(brandA, data.thread.id, { ...turnBody, previousTurnId: missing })).status).toBe(400)
})

it('retains a durable chat prompt when saved context is unavailable without inventing receipts', async () => {
  state.compose = null
  const { data } = await create()
  const saved = await append(brandA, data.thread.id, { prompt: 'Synthetic question', task: null, requestId })
  expect(saved.status).toBe(201)
  expect((await saved.json()).turn).toMatchObject({ requestId, receipts: null, reply: { status: 'insufficient', observations: [], scan: null, researchSteps: [], coverage: { pulse: 'missing', scan: 'missing' } } })
  expect((await state.pg!.query('select count(*)::int as n from studio_thread_turns')).rows).toEqual([{ n: 1 }])

  // No request id: the legacy path stores the supplied reply and no receipts.
  const legacy = await append(brandA, data.thread.id)
  expect(legacy.status).toBe(201)
  expect((await legacy.json() as { turn: { receipts: unknown } }).turn.receipts).toBeNull()
  // The failed compose attempt is the only compose call; the legacy append never composes.
  expect(state.composeCalls).toHaveLength(1)
})

it('rejects a malformed request id instead of silently appending', async () => {
  const { data } = await create()
  for (const bad of ['not-a-uuid', 42, null]) {
    expect((await append(brandA, data.thread.id, { prompt: 'Question', task: null, requestId: bad })).status).toBe(400)
  }
})

it('rejects private server-managed envelope fields in legacy finalize input', async () => {
  const { data } = await create()
  await append(brandA, data.thread.id)
  for (const answerState of ['pending', 'complete', 'failed', 'unknown']) {
    const response = await finalizeTurn(request('/api/studio', 'PATCH', { position: 0, live: {
      origin: 'studio-server.v1', signature: 'a'.repeat(64), token: requestId,
      state: answerState, startedAt: '2026-11-15T02:00:00Z',
    } }), { params: Promise.resolve({ clientId: brandA, threadId: data.thread.id }) })
    expect(response.status).toBe(400)
    expect((await state.pg!.query<{ live: unknown }>('select live from studio_thread_turns')).rows[0].live).toBeNull()
  }
})

it('never accepts a browser-invented provider completion on an unclaimed turn', async () => {
  const { data } = await create()
  await append(brandA, data.thread.id)
  const response = await finalizeTurn(request('/api/studio', 'PATCH', { position: 0, live: { reply: { answers: [], quota: { cap: 10, remaining: 9, scope: 'brand' } } } }), { params: Promise.resolve({ clientId: brandA, threadId: data.thread.id }) })
  expect(response.status).toBe(409)
  expect((await state.pg!.query<{ live: unknown }>('select live from studio_thread_turns')).rows[0].live).toBeNull()
})
it('executes the answer CAS, protects its completion, and only exposes request IDs to the owner', async () => {
  const { db } = await import('@/lib/db')
  const { readOwnedAnswerTurn, claimStudioAnswer, finishStudioAnswer, answerSignature } = await import('@/lib/conversation-studio/live-store')
  const { data } = await create()
  await append(brandA, data.thread.id, { prompt: 'Question', task: null, requestId })
  const access = { accountId: accountA, clientId: brandA, profileId: profileA, staffGrantId: null, sql: db() }
  const turn = (await readOwnedAnswerTurn(access, data.thread.id, 0))!
  expect(await readOwnedAnswerTurn({ ...access, profileId: profileA2 }, data.thread.id, 0)).toBeNull()
  const signature = answerSignature({ prompt: 'Question', platforms: ['gemini-flash'], language: 'en', attachedSourceId: null })
  const attempts = await Promise.all([claimStudioAnswer(access, turn, signature), claimStudioAnswer(access, turn, signature)])
  expect(attempts.filter(Boolean)).toHaveLength(1)
  const claim = attempts.find(value => value !== null)!
  const reply = { answers: [], quota: { cap: 10, remaining: 9, scope: 'brand' as const } }
  await expect(finishStudioAnswer(access, turn.id, { ...claim, token: missing }, { state: 'complete', response: reply, status: 200 })).rejects.toThrow()
  await finishStudioAnswer(access, turn.id, claim, { state: 'complete', response: reply, status: 200 })
  const exact = await finalizeTurn(request('/api/studio', 'PATCH', { position: 0, live: { reply } }), { params: Promise.resolve({ clientId: brandA, threadId: data.thread.id }) })
  expect(exact.status).toBe(200)
  const forged = await finalizeTurn(request('/api/studio', 'PATCH', { position: 0, live: { error: 'Replace the provider result' } }), { params: Promise.resolve({ clientId: brandA, threadId: data.thread.id }) })
  expect(forged.status).toBe(409)
  const own = await getThread(request('/api/studio'), { params: Promise.resolve({ clientId: brandA, threadId: data.thread.id }) })
  expect((await own.json()).turns[0]).toMatchObject({ requestId, answerState: 'complete', live: { reply } })
  await updateThread(request('/api/studio', 'PATCH', { visibility: 'shared' }), { params: Promise.resolve({ clientId: brandA, threadId: data.thread.id }) })
  asA2()
  const shared = await getThread(request('/api/studio'), { params: Promise.resolve({ clientId: brandA, threadId: data.thread.id }) })
  const sharedTurn = (await shared.json()).turns[0]
  expect(sharedTurn).not.toHaveProperty('requestId')
  expect(JSON.stringify(sharedTurn)).not.toContain(claim.token)
  expect(sharedTurn.live).toEqual({ reply })
})
