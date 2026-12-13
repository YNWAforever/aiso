import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// The weekly ledger path against local PostgreSQL with the real migrations.
// Only the providers are replaced; no credentials or network are used.
const state = vi.hoisted(() => ({
  pg: null as PGlite | null,
  provider: vi.fn(),
  claim: null as null | ((...args: unknown[]) => unknown),
  claims: [] as unknown[][],
  exhaustOneClassification: false,
  after: vi.fn(),
  pageCheck: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => {
  type Query = { text: string; values: unknown[] }
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.reduce((result, part, index) => result + (index ? `$${index}` : '') + part, '')
    return { text, values, then: (resolve: (rows: unknown[]) => unknown, reject: (error: unknown) => unknown) =>
      state.pg!.query(text, values).then(result => result.rows).then(resolve, reject) }
  }
  sql.transaction = (queries: Query[]) => state.pg!.transaction(async tx => {
    const rows = []
    for (const query of queries) rows.push((await tx.query(query.text, query.values)).rows)
    return rows
  })
  return { db: () => sql }
})
vi.mock('@/lib/openrouter', async original => ({
  ...await original<typeof import('@/lib/openrouter')>(),
  callOpenRouterWithEvidence: state.provider,
}))
// Classification is its own subsystem; here it only marks saved answers classified
// so a run can reach `completed`.
vi.mock('@/lib/pulse/runs/classification', () => ({
  classifySavedAnswers: async (_scope: unknown, runId: string) => {
    // Ruling R4 fixture: one saved answer whose classification ran out of attempts.
    if (state.exhaustOneClassification) await state.pg!.query(`update pulse_run_items set classification_status='failed',classification_attempt_count=3
      where id=(select id from pulse_run_items where run_id=$1 and status='succeeded' and classification_status<>'classified' order by id limit 1)`, [runId])
    const result = await state.pg!.query("update pulse_run_items set classification_status='classified' where run_id=$1 and status='succeeded' and classification_status<>'failed' returning id", [runId])
    return result.rows.length
  },
}))
vi.mock('@/lib/pulse/aio', async original => ({
  ...await original<typeof import('@/lib/pulse/aio')>(),
  aiOverviewCollectorConfig: () => ({ apiKey: 'fixture', locationCode: 2344, languageCode: 'zh-TW' }),
  collectAiOverview: async () => ({ kind: 'absent' as const }),
}))
vi.mock('@/lib/outreach/allowance', async original => {
  const real = await original<typeof import('@/lib/outreach/allowance')>()
  return { ...real, claimOutreachSearchSlot: (...args: Parameters<typeof real.claimOutreachSearchSlot>) => {
    state.claims.push(args)
    return state.claim ? state.claim(...args) : real.claimOutreachSearchSlot(...args)
  } }
})

vi.mock('next/server', async original => ({ ...await original<typeof import('next/server')>(), after: state.after }))
vi.mock('@/lib/outreach/page-checks', () => ({ checkOutreachPages: state.pageCheck }))

import { consumeDuePulseWork, isOutreachRunTerminal, pulseWorkerPorts } from '@/lib/pulse/runs/worker'
import type { DueRun } from '@/lib/pulse/runs/queue'
import { currentScanWeek, selectPendingClientPage } from '@/lib/pulse/schedule'
import { db } from '@/lib/db'

const ACCOUNT = '10000000-0000-4000-8000-000000000001'
const CLIENT = '20000000-0000-4000-8000-000000000001'
const MONITOR = ['30000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000003']
const OUTREACH = ['30000000-0000-4000-8000-000000000011', '30000000-0000-4000-8000-000000000012']
const evidence = { answer: 'A saved answer.', actualModel: 'fixture/model', requestId: 'fixture-request',
  promptTokens: 1, completionTokens: 2, costUsd: null, httpStatus: 200 }

beforeAll(async () => {
  state.pg = await PGlite.create()
  await state.pg.exec(`
    create role aeo_app;
    create table accounts(id uuid primary key,plan text,status text,stripe_subscription_id text,
      trial_ends_at timestamptz,override_plan text,override_expires_at timestamptz);
    create table clients(id uuid primary key,account_id uuid references accounts(id),brand_name text,
      domain text,industry text,status text,competitors text[],created_at timestamptz default now(),unique(id,account_id));
    create table client_entities(client_id uuid primary key references clients(id),account_id uuid references accounts(id),
      display_name text,aliases jsonb not null default '[]'::jsonb,revision int not null default 1);
    create table prompt_bank(id uuid primary key,client_id uuid references clients(id),question text,
      category text,language text,market text,is_active boolean default true,monitoring jsonb);
    create table pulse_metrics(id uuid primary key default gen_random_uuid(),client_id uuid references clients(id),
      prompt_id uuid constraint pulse_metrics_prompt_id_fkey references prompt_bank(id),platform text,question text,
      raw_answer text,scan_week date,created_at timestamptz default now(),brand_mentioned boolean,
      sentiment text,mention_position integer,competitors_mentioned text[]);
    create table pulse_weekly_summary(id uuid primary key default gen_random_uuid(),client_id uuid references clients(id),
      scan_week date,platform text,total_queries integer,brand_mentions integer,sov_score numeric,
      avg_sentiment_score numeric,top_competitors jsonb,created_at timestamptz default now(),
      unique nulls not distinct(client_id,scan_week,platform));
    create table ai_citation_log(id uuid primary key default gen_random_uuid(),pulse_run_id uuid,client_id uuid references clients(id),
      cited_url text not null,cited_domain text not null,platform text not null,prompt_industry text,prompt_region text,
      prompt_topic text,prompt_text text,cited_at timestamptz default now());
  `)
  for (const file of ['057_pulse_run_ledger.sql', '058_pulse_classification_repair.sql', '060_provider_citations.sql', '061_competitors.sql',
    '062_pulse_grounding.sql', '063_search_execution_evidence.sql', '065_pulse_run_identity_and_repair.sql', '066_pulse_attempt_grounding_grant.sql',
    '067_user_pulse_intents.sql', '110_pulse_ai_overview_absent.sql', '111_pulse_collection_outcome.sql', '112_pulse_decline_run_scope.sql',
    '113_pulse_legacy_aio_dispatch.sql', '119_pulse_mention_conflicts.sql', '121_citation_outreach.sql']) {
    await state.pg.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'))
  }
})
afterAll(async () => { await state.pg?.close() })
beforeEach(async () => {
  vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
  vi.stubEnv('FEATURE_CITATION_OUTREACH', '1')
  vi.stubEnv('OPENROUTER_API_KEY', 'offline-provider-fixture')
  state.provider.mockReset().mockResolvedValue(evidence)
  state.claim = null
  state.claims = []
  state.exhaustOneClassification = false
  state.after.mockReset()
  state.pageCheck.mockReset().mockResolvedValue({ checked: 0, skipped: 0, deferred: 0, ceilingReached: false })
  await state.pg!.exec('truncate accounts cascade')
  await state.pg!.query("insert into accounts(id,plan,status,stripe_subscription_id) values ($1,'pro','active','sub_fixture')", [ACCOUNT])
  await state.pg!.query("insert into clients(id,account_id,brand_name,status,competitors) values ($1,$2,'Fixture Brand','active','{}')", [CLIENT, ACCOUNT])
  for (const [index, id] of MONITOR.entries())
    await state.pg!.query("insert into prompt_bank(id,client_id,question,language,market) values ($1,$2,$3,'en','HK')", [id, CLIENT, `Monitor question ${index}?`])
  for (const [index, id] of OUTREACH.entries())
    await state.pg!.query("insert into prompt_bank(id,client_id,question,language,market,purpose,outreach_shape) values ($1,$2,$3,'en','HK','outreach','best_for')", [id, CLIENT, `Buying question ${index}?`])
})
afterEach(() => vi.unstubAllEnvs())

type RunRow = { id: string; purpose: string; items: number; prompts: string[] }
async function runs(): Promise<RunRow[]> {
  const { rows } = await state.pg!.query<RunRow>(`select r.id,r.purpose,count(i.id)::int as items,
      coalesce(array_agg(distinct i.prompt_snapshot_id::text) filter (where i.id is not null),'{}') as prompts
    from pulse_runs r left join pulse_run_items i on i.run_id=r.id where r.client_id=$1 group by r.id,r.purpose order by r.purpose`, [CLIENT])
  return rows
}
const initialize = () => pulseWorkerPorts().initialize(Date.now() + 45_000)
const weekly = (checkOutreachPages = vi.fn(async (_run: DueRun) => ({}))) =>
  consumeDuePulseWork({ mode: 'weekly', owner: 'offline-fixture', deadlineAt: Date.now() + 45_000 }, { ...pulseWorkerPorts(), checkOutreachPages })
const deactivateMonitor = () => state.pg!.query("update prompt_bank set is_active=false where purpose='monitor'")
const providerCallsFor = (question: string) => state.provider.mock.calls.map(([options]) => options)
  .filter(options => options.messages.at(-1).content === question)

describe('weekly initialisation', () => {
  it('creates a monitor-only canonical run and a 2x5 outreach run, once per week', async () => {
    const first = await initialize()
    expect(first.runs.map(run => run.purpose).sort()).toEqual(['canonical', 'outreach'])
    const created = await runs()
    expect(created.map(({ purpose, items }) => ({ purpose, items }))).toEqual([
      { purpose: 'canonical', items: 15 }, { purpose: 'outreach', items: 10 },
    ])
    expect(created[0].prompts.sort()).toEqual([...MONITOR].sort())
    expect(created[1].prompts.sort()).toEqual([...OUTREACH].sort())
    await initialize()
    expect(await runs()).toEqual(created)
  })

  it('gives a brand with buying questions but no monitor questions only the outreach run', async () => {
    await deactivateMonitor()
    await initialize()
    expect((await runs()).map(({ purpose, items }) => ({ purpose, items }))).toEqual([{ purpose: 'outreach', items: 10 }])
  })

  it.each([
    ['a Basic plan', async () => { await state.pg!.query("update accounts set plan='basic' where id=$1", [ACCOUNT]) }],
    ['the flag off', async () => { vi.stubEnv('FEATURE_CITATION_OUTREACH', '0') }],
  ])('creates no outreach run with %s', async (_label, arrange) => {
    await arrange()
    await initialize()
    expect((await runs()).map(run => run.purpose)).toEqual(['canonical'])
  })

  it('does not schedule an outreach-only brand at all with the flag off', async () => {
    await deactivateMonitor()
    vi.stubEnv('FEATURE_CITATION_OUTREACH', '0')
    expect((await initialize()).runs).toEqual([])
    expect(await runs()).toEqual([])
  })
})

describe('the searched-only outreach collector', () => {
  it('asks gpt-4o with web search, records Perplexity as native, and leaves monitor answers unsearched', async () => {
    await weekly()
    const outreachGpt = providerCallsFor('Buying question 0?').filter(options => options.model === 'openai/gpt-4o')
    expect(outreachGpt).toHaveLength(1)
    expect(outreachGpt[0].webSearch).toBe(true)
    for (const options of providerCallsFor('Buying question 1?')) {
      expect(options.webSearch).toBe(!/perplexity/.test(options.model))
    }
    for (const options of providerCallsFor('Monitor question 0?')) expect(options.webSearch).toBe(false)
    const { rows } = await state.pg!.query<{ platform: string; grounding: string; purpose: string }>(`select i.platform,a.grounding,r.purpose
      from pulse_item_attempts a join pulse_run_items i on i.id=a.item_id join pulse_runs r on r.id=i.run_id where r.purpose='outreach'`)
    expect(rows.filter(row => row.platform === 'perplexity-sonar').map(row => row.grounding)).toEqual(['native', 'native'])
    expect(rows.filter(row => ['gpt-4o', 'claude-haiku', 'gemini-flash'].includes(row.platform)).every(row => row.grounding === 'web')).toBe(true)
  })

  it('claims one search slot per requested web search, and none for a native platform', async () => {
    await deactivateMonitor()
    await weekly()
    const searched = state.provider.mock.calls.filter(([options]) => options.webSearch === true)
    expect(searched.length).toBeGreaterThan(0)
    expect(state.claims).toHaveLength(searched.length)
    expect(state.claims.every(([, accountId, clientId]) => accountId === ACCOUNT && clientId === CLIENT)).toBe(true)
    const { rows } = await state.pg!.query<{ used: number }>('select used from outreach_search_slots where client_id=$1', [CLIENT])
    expect(rows).toEqual([{ used: searched.length }])
  })

  it('makes no requested web search once the slot table says the week is spent', async () => {
    await deactivateMonitor()
    await initialize()
    await state.pg!.query('insert into outreach_search_slots(account_id,client_id,week_start,used) values ($1,$2,$3,30)', [ACCOUNT, CLIENT, currentScanWeek()])
    await weekly()
    expect(state.provider.mock.calls.filter(([options]) => options.webSearch === true)).toEqual([])
    const { rows } = await state.pg!.query<{ n: number }>(`select count(*)::int as n from pulse_item_attempts a join pulse_run_items i on i.id=a.item_id
      where i.platform='gpt-4o' and a.error_code='SEARCH_ALLOWANCE_EXHAUSTED'`)
    expect(rows[0].n).toBeGreaterThan(0)
  })

  it('blocks an outreach item with SEARCH_ALLOWANCE_EXHAUSTED and no provider call once the allowance is spent', async () => {
    await deactivateMonitor()
    state.claim = async () => false
    await weekly()
    expect(state.provider.mock.calls.map(([options]) => options.model).filter(model => !/perplexity/.test(model))).toEqual([])
    const { rows } = await state.pg!.query<{ platform: string; status: string; error_code: string | null; collection_status: string }>(`select i.platform,i.status,a.error_code,a.collection_status
      from pulse_run_items i join pulse_item_attempts a on a.item_id=i.id where i.platform='claude-haiku'`)
    expect(rows).toEqual([
      { platform: 'claude-haiku', status: 'blocked', error_code: 'SEARCH_ALLOWANCE_EXHAUSTED', collection_status: 'blocked' },
      { platform: 'claude-haiku', status: 'blocked', error_code: 'SEARCH_ALLOWANCE_EXHAUSTED', collection_status: 'blocked' },
    ])
    // A native platform still answers: the allowance is for requested web search only.
    expect(state.provider.mock.calls.filter(([options]) => /perplexity/.test(options.model))).toHaveLength(2)
  })

  it('counts a failed web-searched attempt against the allowance', async () => {
    await deactivateMonitor()
    state.provider.mockImplementation(async (options: { model: string }) => {
      if (options.model === 'openai/gpt-4o') throw new Error('provider exploded')
      return evidence
    })
    await weekly()
    const { rows } = await state.pg!.query<{ grounding: string | null; collection_status: string }>(`select a.grounding,a.collection_status
      from pulse_item_attempts a join pulse_run_items i on i.id=a.item_id where i.platform='gpt-4o'`)
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every(row => row.grounding === 'web' && row.collection_status === 'failed')).toBe(true)
  })

  it.each([
    ['a downgrade to Basic', async () => { await state.pg!.query("update accounts set plan='basic' where id=$1", [ACCOUNT]) }],
    ['the flag turned off', async () => { vi.stubEnv('FEATURE_CITATION_OUTREACH', '0') }],
  ])('stops all outreach spend after %s, keeping the saved questions', async (_label, change) => {
    await initialize()
    await change()
    await consumeDuePulseWork({ mode: 'repair', owner: 'offline-fixture', deadlineAt: Date.now() + 45_000 }, { ...pulseWorkerPorts(), checkOutreachPages: vi.fn() })
    expect(state.provider.mock.calls.filter(([options]) => /^Buying/.test(options.messages.at(-1).content))).toEqual([])
    const { rows } = await state.pg!.query<{ n: number }>("select count(*)::int as n from prompt_bank where purpose='outreach' and is_active")
    expect(rows[0].n).toBe(2)
  })
})

describe('completion', () => {
  it('a completed outreach run writes no weekly summary and checks its pages once', async () => {
    await deactivateMonitor()
    const check = vi.fn(async (_run: DueRun) => ({}))
    await weekly(check)
    const [outreach] = await runs()
    const { rows: status } = await state.pg!.query<{ status: string }>('select status from pulse_runs where id=$1', [outreach.id])
    expect(status[0].status).toBe('completed')
    expect(check).toHaveBeenCalledTimes(1)
    expect(check).toHaveBeenCalledWith(expect.objectContaining({ id: outreach.id, purpose: 'outreach' }), expect.any(Number))
    const { rows } = await state.pg!.query<{ n: number }>('select count(*)::int as n from pulse_weekly_summary where client_id=$1', [CLIENT])
    expect(rows[0].n).toBe(0)
  })

  it('a completed canonical run still summarises and never checks pages', async () => {
    await state.pg!.query("delete from prompt_bank where purpose='outreach'")
    const check = vi.fn(async (_run: DueRun) => ({}))
    await weekly(check)
    const { rows } = await state.pg!.query<{ n: number }>('select count(*)::int as n from pulse_weekly_summary where client_id=$1 and platform is null', [CLIENT])
    expect(rows[0].n).toBe(1)
    expect(check).not.toHaveBeenCalled()
  })
})

describe('a terminal outreach run that is not completed', () => {
  const pending = async () => (await selectPendingClientPage(db(), { limit: 5, scanWeek: currentScanWeek(), deadlineMs: Date.now() + 5_000 })).items
  const failOne = async (purpose: string) => {
    const { rows } = await state.pg!.query<{ id: string }>(`update pulse_run_items set status='failed',attempt_count=3 where id=(
      select i.id from pulse_run_items i join pulse_runs r on r.id=i.run_id where r.purpose=$1 and i.platform='gpt-4o' order by i.id limit 1) returning id`, [purpose])
    expect(rows).toHaveLength(1)
  }

  it('checks pages once when the search allowance runs out, and is no longer pending', async () => {
    await deactivateMonitor()
    expect((await pending()).map(item => item.outreachPending)).toEqual([true])
    state.claim = async () => false
    const check = vi.fn(async (_run: DueRun) => ({}))
    await weekly(check)
    const [outreach] = await runs()
    const { rows } = await state.pg!.query<{ status: string }>('select status from pulse_runs where id=$1', [outreach.id])
    expect(rows[0].status).toBe('partial')
    expect(check).toHaveBeenCalledTimes(1)
    expect(check).toHaveBeenCalledWith(expect.objectContaining({ id: outreach.id, purpose: 'outreach' }), expect.any(Number))
    expect(await pending()).toEqual([])
  })

  it('checks pages once with one failed item and the rest saved and classified', async () => {
    await deactivateMonitor()
    await initialize()
    await failOne('outreach')
    const check = vi.fn(async (_run: DueRun) => ({}))
    await weekly(check)
    expect(check).toHaveBeenCalledTimes(1)
    expect(await pending()).toEqual([])
  })

  it('checks nothing when no outreach answer was saved, and stays pending', async () => {
    await deactivateMonitor()
    state.claim = async () => false
    state.provider.mockRejectedValue(Object.assign(new Error('rejected'), { name: 'ProviderRejected' }))
    await initialize()
    await state.pg!.exec(`update pulse_run_items set status='blocked' where platform<>'claude-haiku'`)
    const check = vi.fn(async (_run: DueRun) => ({}))
    await weekly(check)
    expect(check).not.toHaveBeenCalled()
    expect((await pending()).map(item => item.outreachPending)).toEqual([true])
  })

  it('leaves canonical runs on completed-only summaries: one failed item, no summary', async () => {
    await state.pg!.query("delete from prompt_bank where purpose='outreach'")
    await initialize()
    await failOne('canonical')
    const check = vi.fn(async (_run: DueRun) => ({}))
    await weekly(check)
    const { rows } = await state.pg!.query<{ n: number }>('select count(*)::int as n from pulse_weekly_summary where client_id=$1', [CLIENT])
    expect(rows[0].n).toBe(0)
    expect(check).not.toHaveBeenCalled()
    expect((await pending()).map(item => item.monitorPending)).toEqual([true])
  })
})

describe('an outreach item whose classification ran out of attempts (ruling R4)', () => {
  const pending = async () => (await selectPendingClientPage(db(), { limit: 5, scanWeek: currentScanWeek(), deadlineMs: Date.now() + 5_000 })).items
  const coverage = { expected: 4, succeeded: 4, failed: 0, pending: 0, blocked: 0, absent: 0, classified: 3, mentioned: 0,
    status: 'partial' as const, coverage: 1, mentionRate: 0 }

  it('counts as settled in the worker predicate', () => {
    expect(isOutreachRunTerminal(coverage)).toBe(false)
    expect(isOutreachRunTerminal({ ...coverage, classificationExhausted: 1 })).toBe(true)
    expect(isOutreachRunTerminal({ ...coverage, classified: 0, succeeded: 0, expected: 0, classificationExhausted: 0 })).toBe(false)
    expect(isOutreachRunTerminal({ ...coverage, pending: 1, expected: 5, classificationExhausted: 1 })).toBe(false)
  })

  it('still checks the run pages once and leaves the brand no longer pending', async () => {
    await deactivateMonitor()
    state.exhaustOneClassification = true
    const check = vi.fn(async (_run: DueRun) => ({}))
    await weekly(check)
    const { rows } = await state.pg!.query<{ n: number }>("select count(*)::int as n from pulse_run_items where classification_status='failed' and classification_attempt_count=3")
    expect(rows[0].n).toBe(1)
    expect(check).toHaveBeenCalledTimes(1)
    expect(await pending()).toEqual([])
  })

  it('does not change canonical runs: an exhausted monitor classification keeps the brand pending', async () => {
    await state.pg!.query("delete from prompt_bank where purpose='outreach'")
    state.exhaustOneClassification = true
    const check = vi.fn(async (_run: DueRun) => ({}))
    await weekly(check)
    expect(check).not.toHaveBeenCalled()
    expect((await pending()).map(item => item.monitorPending)).toEqual([true])
  })
})

describe('the default page-check port', () => {
  it('schedules the page check inside after() for outreach runs only', async () => {
    const callbacks: Array<() => unknown> = []
    state.after.mockImplementation((callback: () => unknown) => { callbacks.push(callback) })
    const deadlineAt = Date.now() + 45_000
    await consumeDuePulseWork({ mode: 'weekly', owner: 'offline-fixture', deadlineAt }, pulseWorkerPorts())
    const all = await runs()
    const outreach = all.find(run => run.purpose === 'outreach')!
    expect(all.map(run => run.purpose).sort()).toEqual(['canonical', 'outreach'])
    expect(state.after).toHaveBeenCalledTimes(1)
    expect(state.pageCheck).not.toHaveBeenCalled()
    await Promise.all(callbacks.map(callback => callback()))
    expect(state.pageCheck).toHaveBeenCalledTimes(1)
    expect(state.pageCheck).toHaveBeenCalledWith({ accountId: ACCOUNT, clientId: CLIENT }, outreach.id, { deadlineAt: expect.any(Number) })
    // The hook stops on the worker's budget plus the after() grace inside the route's 60 s maxDuration.
    const [, , { deadlineAt: hookDeadline }] = state.pageCheck.mock.calls[0] as [unknown, string, { deadlineAt: number }]
    expect(hookDeadline).toBe(deadlineAt + 15_000)
  })

  it('ignores a non-outreach run handed to it', async () => {
    await pulseWorkerPorts().checkOutreachPages!({ id: 'x', accountId: ACCOUNT, clientId: CLIENT, scanWeek: currentScanWeek(), allowedPlatforms: [], purpose: 'canonical' }, Date.now() + 45_000)
    expect(state.after).not.toHaveBeenCalled()
  })
})
