import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ pg: null as PGlite | null, real: null as PGlite | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => {
  const tag = (parts: TemplateStringsArray, ...values: unknown[]) => {
    const text = parts.reduce((sql, part, index) => sql + (index ? `$${index}` : '') + part, '')
    return {
      text, values,
      then: (ok: (rows: unknown[]) => unknown, fail: (error: unknown) => unknown) =>
        state.pg!.query(text, values).then(result => result.rows).then(ok, fail),
    }
  }
  return { db: () => tag }
})

import { readAnswerEvidence } from '@/lib/pulse/answer-evidence'

const ACCOUNT = '10000000-0000-4000-8000-000000000001'
const OTHER = '10000000-0000-4000-8000-000000000002'
const CLIENT = '20000000-0000-4000-8000-000000000001'
const FOREIGN = '20000000-0000-4000-8000-000000000002'
const PROMPT_A = '30000000-0000-4000-8000-000000000001'
const PROMPT_B = '30000000-0000-4000-8000-000000000002'
const WEEK = '2026-10-05'
const NEXT_WEEK = '2026-10-12'
const scope = { accountId: ACCOUNT, clientId: CLIENT }

async function reset() {
  const pg = state.pg!
  await pg.exec('truncate accounts cascade')
  await pg.query("insert into accounts(id,plan,status) values ($1,'pro','active'),($2,'pro','active')", [ACCOUNT, OTHER])
  await pg.query("insert into clients(id,account_id,brand_name,status) values ($1,$2,'Fixture Brand','active'),($3,$4,'Foreign Brand','active')", [CLIENT, ACCOUNT, FOREIGN, OTHER])
  for (const [id, client, question] of [[PROMPT_A, CLIENT, 'Question A?'], [PROMPT_B, CLIENT, 'Question B?']] as const) {
    await pg.query('insert into prompt_bank(id,client_id,question,language,market) values ($1,$2,$3,$4,$5)', [id, client, question, 'en', 'HK'])
  }
}

async function legacyRow(input: {
  id?: string; client?: string; prompt?: string; platform?: string; week?: string; at?: string
  answer?: string | null; mentioned?: boolean | null; status?: string; outcome?: string; method?: string
}) {
  const pg = state.pg!
  const id = input.id ?? crypto.randomUUID()
  await pg.query(`insert into pulse_metrics
    (id,client_id,prompt_id,platform,question,raw_answer,scan_week,created_at,brand_mentioned,classification_status,classifier_method,collection_outcome)
    values ($1,$2,$3,$4,'Question',$5,$6,$7,$8,$9,$10,$11)`,
  [id, input.client ?? CLIENT, input.prompt ?? PROMPT_A, input.platform ?? 'gemini', input.answer === undefined ? 'Saved answer.' : input.answer,
    input.week ?? WEEK, input.at ?? '2026-10-05T10:00:00Z', input.mentioned === undefined ? true : input.mentioned,
    input.status ?? 'classified', input.method ?? 'fixture', input.outcome ?? 'answered'])
  return id
}

async function ledgerRow(input: {
  runId?: string; client?: string; prompt?: string; platform?: string; week?: string; at?: string
  rawAnswer?: string | null; attemptAnswer?: string | null; mentioned?: boolean | null; status?: string
  itemStatus?: string; purpose?: string; outcome?: string; method?: string; accepted?: boolean
}) {
  const pg = state.pg!
  const runId = input.runId ?? crypto.randomUUID()
  const itemId = crypto.randomUUID()
  const attemptId = crypto.randomUUID()
  const client = input.client ?? CLIENT
  const platform = input.platform ?? 'gpt-4o'
  const week = input.week ?? WEEK
  const raw = input.rawAnswer === undefined ? 'Saved canonical answer.' : input.rawAnswer
  const itemStatus = input.itemStatus ?? 'succeeded'
  await pg.query('insert into pulse_runs(id,account_id,client_id,scan_week,purpose) values ($1,$2,$3,$4,$5)',
    [runId, client === FOREIGN ? OTHER : ACCOUNT, client, week, input.purpose ?? 'canonical'])
  await pg.query(`insert into pulse_run_items
    (id,run_id,account_id,client_id,prompt_snapshot_id,snapshot,platform,model_id,status,accepted_attempt_id)
    values ($1,$2,$3,$4,$5,$6,$7,'fixture-model',$8,$9)`,
  [itemId, runId, client === FOREIGN ? OTHER : ACCOUNT, client, input.prompt ?? PROMPT_A,
    JSON.stringify({ question: 'Question' }), platform, itemStatus, input.itemStatus === 'running' ? null : attemptId])
  await pg.query(`insert into pulse_item_attempts
    (id,item_id,account_id,client_id,raw_answer,accepted,collection_status,classification,classifier_method,attempt_number,fence)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,1,1)`,
  [attemptId, itemId, client === FOREIGN ? OTHER : ACCOUNT, client, input.attemptAnswer === undefined ? raw : input.attemptAnswer,
    input.accepted ?? true, itemStatus === 'succeeded' ? 'succeeded' : 'started',
    JSON.stringify({ brandMentioned: input.mentioned ?? true }), input.method ?? 'fixture'])
  const metricId = crypto.randomUUID()
  await pg.query(`insert into pulse_metrics
    (id,client_id,prompt_id,platform,question,raw_answer,scan_week,created_at,brand_mentioned,classification_status,classifier_method,collection_outcome,run_item_id)
    values ($1,$2,$3,$4,'Question',$5,$6,$7,$8,$9,$10,$11,$12)`,
  [metricId, client, input.prompt ?? PROMPT_A, platform, raw, week, input.at ?? '2026-10-05T10:01:00Z',
    input.mentioned === undefined ? true : input.mentioned, input.status ?? 'classified', input.method ?? 'fixture',
    input.outcome ?? 'answered', itemId])
  return { runId, metricId }
}

beforeAll(async () => {
  state.pg = await PGlite.create()
  const pg = state.pg
  await pg.exec(`
    create role aeo_app;
    create table accounts(id uuid primary key, plan text, status text);
    create table clients(id uuid primary key, account_id uuid references accounts(id), brand_name text, status text);
    create table client_entities(client_id uuid primary key references clients(id), account_id uuid references accounts(id),
      display_name text, aliases jsonb not null default '[]'::jsonb, revision int not null default 1);
    create table prompt_bank(id uuid primary key, client_id uuid references clients(id), question text, language text, market text);
    create table pulse_runs(id uuid primary key default gen_random_uuid(), account_id uuid references accounts(id),
      client_id uuid references clients(id), scan_week date not null, manifest jsonb not null default '{}'::jsonb,
      purpose text not null default 'canonical', created_at timestamptz not null default now());
    create table pulse_run_items(id uuid primary key default gen_random_uuid(), run_id uuid references pulse_runs(id),
      account_id uuid references accounts(id), client_id uuid references clients(id), prompt_snapshot_id uuid,
      snapshot jsonb not null default '{}'::jsonb, platform text not null, model_id text not null,
      status text not null default 'queued', accepted_attempt_id uuid);
    create table pulse_item_attempts(id uuid primary key default gen_random_uuid(), item_id uuid references pulse_run_items(id),
      account_id uuid references accounts(id), client_id uuid references clients(id), raw_answer text, accepted boolean not null default false,
      collection_status text not null default 'started', classification jsonb, classifier_method text, attempt_number int not null default 1,
      fence int not null default 0);
    create table pulse_metrics(id uuid primary key default gen_random_uuid(), client_id uuid references clients(id),
      prompt_id uuid references prompt_bank(id), platform text, question text, raw_answer text, scan_week date,
      created_at timestamptz default now(), brand_mentioned boolean, classification_status text,
      classifier_method text, collection_outcome text not null default 'answered', run_item_id uuid references pulse_run_items(id),
      brand_snapshot jsonb);
  `)
  await pg.exec(readFileSync('supabase/migrations/119_pulse_mention_conflicts.sql', 'utf8'))
  await pg.exec(readFileSync('supabase/migrations/123_pulse_usable_answers.sql', 'utf8'))
})
afterAll(async () => { await state.pg?.close() })
beforeEach(async () => {
  state.pg = state.real = state.pg
  await reset()
})

describe('pulse usable answer view', () => {
  it('returns first, latest and current references from eligible rows', async () => {
    const oldest = await legacyRow({ platform: 'gemini', at: '2026-10-05T10:00:00Z', mentioned: false })
    const canonical = await ledgerRow({ platform: 'gpt-4o', prompt: PROMPT_B, at: '2026-10-05T10:01:00Z', mentioned: true })
    const newest = await legacyRow({ week: NEXT_WEEK, platform: 'gemini', at: '2026-10-12T10:00:00Z', mentioned: true })

    const evidence = await readAnswerEvidence(scope, WEEK)
    expect(evidence?.first?.observationId).toBe(oldest)
    expect(evidence?.first?.runId).toBeNull()
    expect(evidence?.latest?.observationId).toBe(newest)
    expect(evidence?.latest?.week).toBe(NEXT_WEEK)
    expect(evidence?.current).toEqual({
      observationId: canonical.metricId, week: WEEK, runId: canonical.runId, recordedAt: '2026-10-05T10:01:00.000Z',
    })
  })

  it('ranks a superseding row before filtering usability and never revives a legacy verdict', async () => {
    await legacyRow({ platform: 'gpt-4o', at: '2026-10-05T9:00:00Z', mentioned: false })
    await ledgerRow({ platform: 'gpt-4o', at: '2026-10-05T10:00:00Z', mentioned: false,
      rawAnswer: 'Fixture Brand fees here.', attemptAnswer: 'Fixture Brand fees here.', method: 'literal-absence' })
    const evidence = await readAnswerEvidence(scope, WEEK)
    expect(evidence).toEqual({ first: null, latest: null, current: null })
  })

  it.each(['retest', 'outreach'])('does not let a newer %s mask the same canonical answer', async purpose => {
    const canonical = await ledgerRow({ mentioned: false })
    await ledgerRow({ purpose, at: '2026-10-05T10:02:00Z' })
    const evidence = await readAnswerEvidence(scope, WEEK)
    expect(evidence?.current?.observationId).toBe(canonical.metricId)
    expect(evidence?.latest?.runId).toBe(canonical.runId)
  })

  it('keeps valid references when a historical answer has no recorded timestamp', async () => {
    const old = await legacyRow({ platform: 'gemini' })
    await state.pg!.query('update pulse_metrics set created_at=null where id=$1', [old])
    const current = await ledgerRow({ platform: 'gpt-4o' })
    const evidence = await readAnswerEvidence(scope, WEEK)
    expect(evidence?.first?.observationId).toBe(current.metricId)
    expect(evidence?.latest?.observationId).toBe(current.metricId)
  })

  it('uses eligible legacy rows when the requested week has no canonical run', async () => {
    const id = await legacyRow({ week: NEXT_WEEK, platform: 'gemini', at: '2026-10-12T10:00:00Z', mentioned: false })
    expect((await readAnswerEvidence(scope, NEXT_WEEK))?.current).toEqual({
      observationId: id, week: NEXT_WEEK, runId: null, recordedAt: '2026-10-12T10:00:00.000Z',
    })
  })

  it('excludes retests, outreach, declined, blank, unclassified and incomplete ledger rows', async () => {
    await ledgerRow({ purpose: 'retest', prompt: PROMPT_A, platform: 'gpt-4o' })
    await ledgerRow({ purpose: 'outreach', prompt: PROMPT_B, platform: 'gpt-4o' })
    await legacyRow({ prompt: PROMPT_A, platform: 'gemini', outcome: 'declined', answer: '   ' })
    await legacyRow({ prompt: PROMPT_B, platform: 'gemini', mentioned: null })
    await ledgerRow({ prompt: PROMPT_B, platform: 'perplexity', status: 'fallback' })
    await ledgerRow({ prompt: PROMPT_B, platform: 'claude', itemStatus: 'running', accepted: false })
    await ledgerRow({ prompt: PROMPT_B, platform: 'openai', rawAnswer: '   ', attemptAnswer: '   ' })
    expect(await readAnswerEvidence(scope, WEEK)).toEqual({ first: null, latest: null, current: null })
  })

  it('returns null for a foreign or missing brand and throws on database failure', async () => {
    expect(await readAnswerEvidence({ accountId: ACCOUNT, clientId: '99999999-9999-4999-8999-999999999999' }, WEEK)).toBeNull()
    expect(await readAnswerEvidence({ accountId: OTHER, clientId: CLIENT }, WEEK)).toBeNull()

    const real = state.pg!
    state.pg = { query: vi.fn().mockRejectedValue(new Error('database unavailable')) } as unknown as PGlite
    try {
      await expect(readAnswerEvidence(scope, WEEK)).rejects.toThrow('database unavailable')
    } finally {
      state.pg = real
    }
  })

  it('exposes only the scoped reference columns and grants read-only access', async () => {
    const pg = state.pg!
    const { rows } = await pg.query<{ column_name: string }>(`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'pulse_usable_answers' order by ordinal_position`)
    expect(rows.map(row => row.column_name)).toEqual([
      'account_id', 'client_id', 'observation_id', 'run_id', 'scan_week', 'platform', 'prompt_id', 'recorded_at', 'brand_mentioned',
    ])
    const grants = await pg.query(`
      select grantee, privilege_type from information_schema.table_privileges
      where table_schema = 'public' and table_name = 'pulse_usable_answers' and grantee in ('aeo_app', 'PUBLIC')`)
    expect(grants.rows).toEqual([{ grantee: 'aeo_app', privilege_type: 'SELECT' }])
    const view = await pg.query(`select 'security_invoker=true' = any(reloptions) as invoker
      from pg_class where oid = 'public.pulse_usable_answers'::regclass`)
    expect(view.rows).toEqual([{ invoker: true }])
    const sql = readFileSync('supabase/migrations/123_pulse_usable_answers.sql', 'utf8')
    expect(sql).toMatch(/security_invoker\s*=\s*true/i)
    expect(sql).toMatch(/grant\s+select\s+on\s+public\.pulse_usable_answers\s+to\s+aeo_app/i)
    expect(sql).not.toMatch(/grant\s+(insert|update|delete)/i)
  })
})
