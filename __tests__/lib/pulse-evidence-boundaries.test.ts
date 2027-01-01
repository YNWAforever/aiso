import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Exercise the production SQL against local PostgreSQL. Only the provider and
// unrelated maintenance panel are replaced; no credentials or network are used.
const state = vi.hoisted(() => ({
  pg: null as PGlite | null,
  provider: vi.fn(),
  fanout: vi.fn(),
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
  callMultiPlatform: state.fanout,
}))
vi.mock('@/lib/pulse/analysis', () => ({ analyseAnswer: async () => ({ classificationStatus: 'classified',
  method: 'offline-fixture', version: 'fixture.v1', brandMentioned: false, sentiment: 'unknown',
  mentionPosition: null, competitorsMentioned: [], matchedText: [] }) }))
vi.mock('@/lib/pulse/runs/classification', () => ({ classifySavedAnswers: async () => 0 }))
// Google AI Overviews is collected outside the OpenRouter fan-out. Configured here
// with no overview, so it is neither an answer nor a failure for these runs.
vi.mock('@/lib/pulse/aio', async original => ({
  ...await original<typeof import('@/lib/pulse/aio')>(),
  aiOverviewCollectorConfig: () => ({ apiKey: 'fixture', locationCode: 2344, languageCode: 'zh-TW' }),
  collectAiOverview: async () => ({ kind: 'absent' as const }),
}))
vi.mock('@/lib/workspace/maintenance', () => ({ loadMaintenanceSnapshot: async () => null }))

import { readUserPulseRun, readUserPulseOptions } from '@/lib/pulse/runs/user-dispatch'
import { readAnswerEvidence } from '@/lib/pulse/answer-evidence'
import { readMonitoringRun, readMonitoringOptions } from '@/lib/pulse/runs/read-view'
import { loadRunTroubleshooting } from '@/lib/observations/run-troubleshooting'
import { buildDailyWorkSummary } from '@/lib/view-models/daily-work'
import { createOrResumeRun, readRunCoverage, claimDueItems, commitAttempt, recordClassification } from '@/lib/pulse/runs/store'
import { processLeasedItem,runPulseChunk } from '@/lib/pulse/runs/service'
import { pulseManifestFor } from '@/lib/pulse/manifest'
import { AIO_MODEL, AIO_PLATFORM } from '@/lib/pulse/aio-keys'
import { consumeDuePulseWork, pulseWorkerPorts } from '@/lib/pulse/runs/worker'
import { listPendingRunPage } from '@/lib/pulse/runs/queue'
import { modelVariantsFor } from '@/lib/openrouter'
import { computeWeeklySummary } from '@/lib/pulse/summary'
import { readWeeklyEvidence } from '@/lib/pulse/evidence-store'
import { alertVerdict, evidenceSentence, weeklyReason } from '@/lib/pulse/weekly-visibility'
import type { ModelVariant } from '@/lib/pulse/runs/schema'
import { periodOf } from '@/lib/brand-month/period'
import { readMonthPulseWeeks } from '@/lib/brand-month/store'
import { loadObservationSnapshot } from '@/lib/observations/store'
import { parseObservationQuery } from '@/lib/observations/query'
import { buildCompetitorBars, buildPlatformGrid } from '@/lib/view-models/monitor-signals'
import { buildPulseView } from '@/lib/view-models/pulse'
import { readShareOfVoice, ALL_PLATFORMS } from '@/lib/pulse/share-of-voice'
import { loadOwnedPulse } from '@/lib/workspace/load-owned-pulse'
import { loadOwnedWorkspace } from '@/lib/workspace/load-owned-workspace'
import { db } from '@/lib/db'
import { selectPendingClientPage } from '@/lib/pulse/schedule'
import { POST } from '@/app/api/pulse/run/route'
import { NextRequest } from 'next/server'
import { webSearchAllowance } from '@/lib/pulse/grounding'

const ACCOUNT = '10000000-0000-4000-8000-000000000001'
const CLIENT = '20000000-0000-4000-8000-000000000001'
const OTHER = '20000000-0000-4000-8000-000000000002'
const PROMPT = '30000000-0000-4000-8000-000000000001'
const WEEK = '2026-10-05'
const scope = { accountId: ACCOUNT, clientId: CLIENT }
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
      category text,language text,market text,is_active boolean default true,monitoring jsonb,purpose text not null default 'monitor');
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
    create table scans(id uuid primary key,client_id uuid references clients(id),account_id uuid references accounts(id),
      domain text,score numeric,grade text,created_at timestamptz,results jsonb,agent_status text);
    create table alert_configs(client_id uuid references clients(id),enabled_sov boolean,sov_threshold numeric,
      enabled_wow boolean,wow_threshold numeric);
    create table notifications(account_id uuid references accounts(id),client_id uuid references clients(id),created_at timestamptz);
    create table onboarding_progress(account_id uuid references accounts(id),client_id uuid references clients(id),prompt_status text);
  `)
  for (const file of ['057_pulse_run_ledger.sql', '058_pulse_classification_repair.sql', '060_provider_citations.sql', '061_competitors.sql', '062_pulse_grounding.sql', '063_search_execution_evidence.sql','065_pulse_run_identity_and_repair.sql','066_pulse_attempt_grounding_grant.sql','067_user_pulse_intents.sql','110_pulse_ai_overview_absent.sql','111_pulse_collection_outcome.sql','112_pulse_decline_run_scope.sql','113_pulse_legacy_aio_dispatch.sql']) {
    await state.pg.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'))
  }
  await state.pg.exec(readFileSync('supabase/migrations/119_pulse_mention_conflicts.sql', 'utf8'))
  await state.pg.exec(readFileSync('supabase/migrations/123_pulse_usable_answers.sql', 'utf8'))
  await state.pg.exec(readFileSync('supabase/migrations/132_grounded_search_reservations.sql', 'utf8'))
})
afterAll(async () => { await state.pg?.close() })
beforeEach(async () => {
  vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
  vi.stubEnv('OPENROUTER_API_KEY', 'offline-provider-fixture')
  state.provider.mockReset().mockResolvedValue(evidence)
  state.fanout.mockReset().mockResolvedValue([{ platform: 'gemini-flash', answer: 'An offline answer.' }])
  await state.pg!.exec('truncate accounts cascade')
  await state.pg!.query("insert into accounts(id,plan,status,stripe_subscription_id) values ($1,'pro','active','sub_fixture')", [ACCOUNT])
  await state.pg!.query("insert into clients(id,account_id,brand_name,status,competitors) values ($1,$2,'Fixture Brand','active','{}')", [CLIENT, ACCOUNT])
  await state.pg!.query("insert into prompt_bank(id,client_id,question,language,market) values ($1,$2,'Active question?','en','HK')", [PROMPT, CLIENT])
})

describe('compatibility Pulse target status', () => {
  it.each(['paused', 'removed'])('excludes %s targets from the flag-off schedule with an active control', async status => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '0')
    await state.pg!.query('insert into clients(id,account_id,brand_name,status) values ($1,$2,$3,$4)', [OTHER, ACCOUNT, 'Inactive brand', status])
    await state.pg!.query("insert into prompt_bank(id,client_id,question,language) values (gen_random_uuid(),$1,'Inactive question?','en')", [OTHER])
    const page = await selectPendingClientPage(db(), { limit: 5, scanWeek: WEEK, deadlineMs: Date.now() + 5_000 })
    expect(page.items.map(item => item.clientId)).toEqual([CLIENT])
  })

  it.each(['paused', 'removed'])('refuses a %s target before compatibility fan-out after an active control succeeds', async status => {
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '0')
    vi.stubEnv('CRON_SECRET', 'offline-fixture-secret')
    const request = () => new NextRequest('http://localhost/api/pulse/run', { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cron-secret': 'offline-fixture-secret' },
      body: JSON.stringify({ clientId: CLIENT }) })
    expect((await POST(request())).status).toBe(200)
    expect(state.fanout).toHaveBeenCalledTimes(1)
    await state.pg!.query('update clients set status=$1 where id=$2', [status, CLIENT])
    const denied = await POST(request())
    expect(denied.status).toBe(404)
    expect(await denied.json()).toEqual({ error: 'Client not found' })
    expect(state.fanout).toHaveBeenCalledTimes(1)
  })
})
afterEach(() => vi.unstubAllEnvs())

describe('compatibility Pulse search accounting', () => {
  it.each([
    { overlap: false, reserved: 0, used: 1 },
    { overlap: true, reserved: 1, used: 2 },
  ])('retains the search charge when another response wins the write: $overlap', async ({ overlap, reserved, used }) => {
    const secret = 'offline-pulse-budget-fixture'
    vi.stubEnv('CRON_SECRET', secret)
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '0')
    vi.stubEnv('FEATURE_PULSE_GROUNDING', '1')
    vi.stubEnv('PULSE_GROUNDED_ANSWERS_PER_WEEK', '2')
    await state.pg!.query("update accounts set plan='basic' where id=$1", [ACCOUNT])
    const { rows: [clock] } = await state.pg!.query<{ week: string }>(
      "select date_trunc('week', now() at time zone 'UTC')::date::text as week",
    )
    state.fanout.mockImplementationOnce(async () => {
      if (overlap) {
        await state.pg!.query(`insert into pulse_metrics(client_id, prompt_id, platform, question, scan_week, raw_answer, grounding)
          values($1,$2,'gemini-flash','Active question?',$3,'Earlier completed response.','web')`, [CLIENT, PROMPT, clock.week])
      }
      return [{ platform: 'gemini-flash', answer: 'Current grounded response.', grounding: 'web' }]
    })
    const response = await POST(new NextRequest('http://localhost/api/pulse/run', { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cron-secret': secret },
      body: JSON.stringify({ clientId: CLIENT }) }))
    expect(response.status).toBe(200)
    expect(state.fanout.mock.calls[0]?.[4]).toEqual({ webSearch: true })
    const metrics = await state.pg!.query('select raw_answer from pulse_metrics where client_id=$1 and prompt_id=$2 and scan_week=$3', [CLIENT, PROMPT, clock.week])
    expect(metrics.rows).toEqual([{ raw_answer: overlap ? 'Earlier completed response.' : 'Current grounded response.' }])
    const reservations = await state.pg!.query("select id from grounded_search_reservations where account_id=$1 and scan_week=$2 and source='legacy'", [ACCOUNT, clock.week])
    expect(reservations.rows).toHaveLength(reserved)
    expect(await webSearchAllowance(db(), ACCOUNT, clock.week)).toEqual({ allowed: !overlap, used, cap: 2 })
  })
})

describe('Pulse dispatch respects the current target', () => {
  it('freezes monitored intent and sampling for collection and exact-manifest retests',async()=>{
    vi.stubEnv('FEATURE_CLOSED_LOOP_VISIBILITY','1')
    const monitoring={locale:'en',market:'HK',persona:'Buyer',intent:'comparison',funnel:'consideration',topic:'Services',targetUrl:'https://example.com/a',priority:2,expectedAttributes:['Evidence'],competitorIds:[],sampling:{temperature:0.2,samplesPerRun:1,seed:null,version:'visibility-sampling.v1'}}
    await state.pg!.query('update prompt_bank set monitoring=$1 where id=$2',[JSON.stringify(monitoring),PROMPT])
    const original=await createOrResumeRun(scope,{scanWeek:WEEK,manifest:modelVariantsFor(['gemini-flash'])})
    expect((original!.manifest.items as {monitoring:unknown;contextVersion:string}[])[0]).toMatchObject({monitoring,contextVersion:'2026-10-26.v1'})
    await state.pg!.query('update prompt_bank set monitoring=$1 where id=$2',[JSON.stringify({...monitoring,persona:'Changed buyer'}),PROMPT])
    await runPulseChunk(scope,{runId:original!.id,scanWeek:WEEK,platforms:['gemini-flash'],limit:1,deadlineAt:Date.now()+45000})
    expect(state.provider.mock.calls[0][0]).toMatchObject({temperature:0.2})
    expect(JSON.stringify(state.provider.mock.calls[0][0])).toContain('Buyer')
    expect(JSON.stringify(state.provider.mock.calls[0][0])).not.toContain('Changed buyer')
    const retest=await createOrResumeRun(scope,{scanWeek:WEEK,manifest:modelVariantsFor(['gemini-flash']),intent:{kind:'retest',intentKey:'visibility:retest',sourceRunId:original!.id}})
    expect(retest!.manifest).toEqual(original!.manifest)
  })
  it('blocks old Pro manifest variants after a Basic downgrade without rewriting the manifest', async () => {
    const run = await createOrResumeRun(scope, { scanWeek: WEEK, manifest: modelVariantsFor(['gpt-4o', 'gemini-flash']) })
    await state.pg!.query("update accounts set plan='basic' where id=$1", [ACCOUNT])
    const result = await runPulseChunk(scope, { scanWeek: WEEK, platforms: ['gemini-flash'], limit: 5, deadlineAt: Date.now() + 45_000 })
    expect(state.provider.mock.calls.map(([options]) => options.model)).toEqual(['google/gemini-3.8-flash'])
    expect(result.coverage).toMatchObject({ expected: 2, succeeded: 1, blocked: 1, pending: 0 })
    const { rows } = await state.pg!.query<{ manifest: unknown }>('select manifest from pulse_runs where id=$1', [run!.id])
    expect(rows[0].manifest).toEqual(run!.manifest)
  })

  it('keeps paused targets out of repair dispatch while an active owned control still collects', async () => {
    await createOrResumeRun(scope, { scanWeek: WEEK, manifest: modelVariantsFor(['gemini-flash']) })
    await state.pg!.query("insert into clients(id,account_id,brand_name,status,competitors) values ($1,$2,'Paused Brand','active','{}')", [OTHER, ACCOUNT])
    await state.pg!.query("insert into prompt_bank(id,client_id,question,language) values (gen_random_uuid(),$1,'Paused question?','en')", [OTHER])
    await createOrResumeRun({ accountId: ACCOUNT, clientId: OTHER }, { scanWeek: WEEK, manifest: modelVariantsFor(['gemini-flash']) })
    await state.pg!.query("update clients set status='paused' where id=$1", [OTHER])
    await consumeDuePulseWork({ mode: 'repair', owner: 'offline-fixture', deadlineAt: Date.now() + 45_000 })
    expect(state.provider.mock.calls.map(([options]) => options.messages.at(-1).content)).toEqual(['Active question?'])
    expect((await listPendingRunPage(null)).runs.map(run => run.clientId)).toEqual([CLIENT])
    const { rows } = await state.pg!.query<{ count: number }>('select count(*)::int as count from pulse_item_attempts where client_id=$1', [OTHER])
    expect(rows[0].count).toBe(0)
  })

  it.each(['paused', 'removed'])('refuses a %s target before the direct chunk can spend', async status => {
    await createOrResumeRun(scope, { scanWeek: WEEK, manifest: modelVariantsFor(['gemini-flash']) })
    await state.pg!.query('update clients set status=$1 where id=$2', [status, CLIENT])
    await expect(runPulseChunk(scope, { scanWeek: WEEK, platforms: ['gemini-flash'], limit: 5, deadlineAt: Date.now() + 45_000 }))
      .rejects.toThrow('Run scope unavailable')
    expect(state.provider).not.toHaveBeenCalled()
  })
})

describe('confirmed missed opportunities', () => {
  it.each(['pulse', 'workspace'] as const)('%s excludes unknown classifications and foreign evidence', async surface => {
    for (const [question, status, answer, mentioned] of [
      ['Confirmed miss', 'classified', 'Rival is suggested.', false],
      ['Conflicting literal absence', 'classified', 'Fixture Brand fees.', false],
      ['Legacy unknown', 'legacy_unknown', 'An old answer.', false],
      ['Fallback unknown', 'fallback', 'An uncertain answer.', false],
      ['Failed classifier', 'failed', 'An unclassified answer.', false],
      ['Blank answer', 'classified', '   ', false],
      ['Brand mentioned', 'classified', 'Fixture Brand.', true],
    ] as const) {
      await state.pg!.query(`insert into pulse_metrics(client_id,prompt_id,platform,question,raw_answer,scan_week,brand_mentioned,classification_status)
        values ($1,$2,'gemini-flash',$3,$4,$5,$6,$7)`, [CLIENT, PROMPT, question, answer, WEEK, mentioned, status])
    }
    await state.pg!.query("insert into accounts(id,plan,status) values ($1,'pro','active')", [OTHER])
    await state.pg!.query("insert into clients(id,account_id,brand_name,status) values ($1,$2,'Foreign Brand','active')", [OTHER, OTHER])
    await state.pg!.query(`insert into pulse_metrics(client_id,platform,question,raw_answer,scan_week,brand_mentioned,classification_status)
      values ($1,'gemini-flash','Foreign miss','Foreign answer',$2,false,'classified')`, [OTHER, WEEK])
    const input = { clientId: CLIENT, profile: { account_id: ACCOUNT } }
    const result = surface === 'pulse' ? await loadOwnedPulse(input) : await loadOwnedWorkspace(input)
    expect(result?.missed.status).toBe('ok')
    expect(result?.missed.data.map(row => row.question)).toEqual(['Confirmed miss'])
  })
})

describe('recoverable Pulse rollups', () => {
  async function classifySavedFixture() {
    await state.pg!.query("update pulse_run_items set classification_status='classified',updated_at=now() where client_id=$1 and status='succeeded'", [CLIENT])
    await state.pg!.query("update pulse_metrics set classification_status='classified',brand_mentioned=false where client_id=$1", [CLIENT])
    const run=(await state.pg!.query<{id:string}>('select id from pulse_runs where client_id=$1',[CLIENT])).rows[0];await readRunCoverage(scope,String(run.id))
    return 1
  }
  const repair = () => ({ mode: 'repair' as const, owner: 'offline-rollup-fixture', deadlineAt: Date.now() + 45_000 })

  it('retries a failed final rollup on the next invocation without collecting the provider answer again', async () => {
    const run = await createOrResumeRun(scope, { scanWeek: WEEK, manifest: modelVariantsFor(['gemini-flash']) })
    const ports = pulseWorkerPorts()
    ports.classify = classifySavedFixture
    ports.summarize = async () => { throw new Error('Synthetic rollup outage') }
    expect(await consumeDuePulseWork(repair(), ports)).toMatchObject({ outcome: 'partial', errors: 1 })
    expect((await state.pg!.query('select status from pulse_runs where id=$1', [run!.id])).rows).toEqual([{ status: 'completed' }])
    expect((await state.pg!.query('select * from pulse_weekly_summary')).rows).toHaveLength(0)
    const retried = await consumeDuePulseWork(repair())
    expect(retried).toMatchObject({ outcome: 'complete', runIds: [run!.id], processed: 0 })
    expect((await state.pg!.query('select total_queries,brand_mentions from pulse_weekly_summary where platform is null')).rows)
      .toEqual([{ total_queries: 1, brand_mentions: 0 }])
    expect(state.provider).toHaveBeenCalledTimes(1)
    expect(await consumeDuePulseWork(repair())).toMatchObject({ outcome: 'complete', empty: true, processed: 0 })
  })

  it('refreshes an older rollup after the last classification and stops selecting it once current', async () => {
    const run = await createOrResumeRun(scope, { scanWeek: WEEK, manifest: modelVariantsFor(['gemini-flash']) })
    await consumeDuePulseWork(repair())
    await classifySavedFixture()
    await state.pg!.query("update pulse_weekly_summary set created_at='2000-01-01' where client_id=$1", [CLIENT])
    await state.pg!.query("update pulse_metrics set brand_mentioned=true,sentiment='positive' where client_id=$1", [CLIENT])
    expect(await consumeDuePulseWork(repair())).toMatchObject({ outcome: 'complete', runIds: [run!.id], processed: 0 })
    expect((await state.pg!.query('select brand_mentions,sov_score::int from pulse_weekly_summary where platform is null')).rows)
      .toEqual([{ brand_mentions: 1, sov_score: 100 }])
    expect((await listPendingRunPage(null)).runs).toEqual([])
    expect(state.provider).toHaveBeenCalledTimes(1)
  })
})

describe('a Google AI Overview with no overview', () => {
  it('is recorded as its own terminal status, with no answer and no share of voice', async () => {
    // The manifest gains an item that is not an OpenRouter model, so the ledger has to
    // hold an outcome the provider path never produces.
    const run = await createOrResumeRun(scope, { scanWeek: WEEK, manifest: pulseManifestFor(['gemini-flash', AIO_PLATFORM]) })
    expect(run).not.toBeNull()
    const leases = await claimDueItems(scope, run!.id, { owner: 'aio-absent-fixture', leaseUntil: new Date(Date.now() + 60_000), limit: 5 })
    const aio = leases.find(lease => lease.model === AIO_MODEL)
    expect(aio, 'the manifest created no AI Overview item').toBeDefined()

    // The collector is mocked as absent above: Google showed nothing for this query.
    expect(await processLeasedItem(aio!, Date.now() + 45_000)).toBe('committed')

    expect((await state.pg!.query('select status,accepted_attempt_id from pulse_run_items where id=$1', [aio!.id])).rows)
      .toEqual([{ status: 'absent', accepted_attempt_id: aio!.attemptId }])
    expect(await commitAttempt(aio!, { kind: 'absent' })).toBe('already-recorded')
    expect(await commitAttempt({ ...aio!, fence: aio!.fence + 1 }, { kind: 'absent' })).toBe('stale-lease')
    expect((await state.pg!.query('select collection_status,error_code from pulse_item_attempts where id=$1', [aio!.attemptId])).rows)
      .toEqual([{ collection_status: 'absent', error_code: null }])
    // One observation row records that Google was asked and showed nothing. It has
    // no answer, so every score must ignore it — but coverage counts it.
    expect((await state.pg!.query('select raw_answer,collection_outcome from pulse_metrics where platform=$1', [AIO_PLATFORM])).rows)
      .toEqual([{ raw_answer: null, collection_outcome: 'declined' }])

    const coverage = await readRunCoverage(scope, run!.id)
    expect(coverage).toMatchObject({ absent: 1, succeeded: 0, failed: 0 })
    // Settled but unanswered: the question is finished, not counted as coverage.
    expect(coverage.status).toBe('partial')
    expect(coverage.coverage).toBe(0)
  })

  it('shows all 15 checks through the monitoring and maintenance readers, with six mentions in 12 assessed answers', async () => {
    await state.pg!.query(`insert into prompt_bank(id,client_id,question,language,market)
      select gen_random_uuid(),$1,'Another question ' || n,'en','HK' from generate_series(1,2) n`, [CLIENT])
    const options = await readUserPulseOptions(scope)
    const run = (await createOrResumeRun(scope, { scanWeek: options.week, manifest: options.models }))!
    const claim = () => claimDueItems(scope, run.id, { owner: 'offline-status-test', leaseUntil: new Date(Date.now() + 60_000), limit: 15 })
    const leases = await claim()
    expect(leases).toHaveLength(15)
    let answers = 0
    for (const lease of leases) {
      if (lease.model === AIO_MODEL) {
        await commitAttempt(lease, { kind: 'absent' })
      } else {
        await commitAttempt(lease, { kind: 'succeeded', evidence })
        await recordClassification(lease, { status: 'classified', method: 'fixture', version: 'v1',
          brandMentioned: ++answers <= 6, sentiment: 'neutral', mentionPosition: null, competitorsMentioned: [] })
      }
    }
    const owner = readMonitoringRun(await readUserPulseRun(scope, run.id))
    expect(owner.coverage).toMatchObject({ expected: 15, succeeded: 12, classified: 12, absent: 3, mentioned: 6, mentionRate: 0.5, coverage: 0.8, status: 'completed' })
    expect(readMonitoringOptions(await readUserPulseOptions(scope)).latest).toEqual(owner)
    const models = owner.questions!.flatMap(q => q.models)
    const refs = await readAnswerEvidence(scope, options.week)
    expect(refs?.current?.runId).toBe(run.id)
    const usable = await state.pg!.query<{ observation_id: string; brand_mentioned: boolean }>(
      'select observation_id, brand_mentioned from pulse_usable_answers where account_id=$1 and client_id=$2 and run_id=$3',
      [ACCOUNT, CLIENT, run.id])
    expect(usable.rows).toHaveLength(12)
    expect(usable.rows.filter(row => !row.brand_mentioned)).toHaveLength(6)
    expect(models.filter(model => model.state !== 'no_overview').map(model => model.observationId)).toContain(refs?.current?.observationId)
    expect(models.filter(m => m.state === 'no_overview' && m.observationId)).toHaveLength(3)
    expect(models.filter(m => m.state === 'absent')).toHaveLength(6)
    const { loadMaintenanceSnapshot } = await vi.importActual<typeof import('@/lib/workspace/maintenance')>('@/lib/workspace/maintenance')
    const daily = buildDailyWorkSummary(await loadMaintenanceSnapshot(ACCOUNT, CLIENT, true))
    expect(daily).toMatchObject({ state: 'complete', coverage: owner.coverage, lastCompleteAt: expect.any(String) })
    expect(await loadRunTroubleshooting(ACCOUNT, CLIENT, run.id, 'unclassified')).toMatchObject({ expected: 15, absent: 3, total: 0 })
    expect(await claim()).toEqual([])
    expect(owner.retryable).toBe(false)
    expect(state.provider).not.toHaveBeenCalled()
  })

  it.each(['canonical', 'retest'])('keeps two terminal observations when %s finishes first', async first => {
    const manifest = pulseManifestFor([AIO_PLATFORM])
    const canonical = (await createOrResumeRun(scope, { scanWeek: WEEK, manifest }))!
    const retest = (await createOrResumeRun(scope, { scanWeek: WEEK, manifest,
      intent: { kind: 'retest', intentKey: 'absence-retest', sourceRunId: canonical.id } }))!
    const runs = first === 'canonical' ? [canonical, retest] : [retest, canonical]
    for (const run of runs) {
      const [lease] = await claimDueItems(scope, run.id, { owner: 'retest-fixture', leaseUntil: new Date(Date.now() + 60_000), limit: 1 })
      expect(await Promise.all([commitAttempt(lease, { kind: 'absent' }), commitAttempt(lease, { kind: 'absent' })])).toEqual(['committed', 'already-recorded'])
    }
    const results = await state.pg!.query(`select count(distinct run_item_id)::int as items, count(*)::int as rows
      from pulse_metrics where client_id=$1 and collection_outcome='declined'`, [CLIENT])
    expect(results.rows).toEqual([{ items: 2, rows: 2 }])
  })

  it('assigns each weekly AIO check to one producer across a collection-mode change', async () => {
    const { claimLegacyAio } = await import('@/lib/pulse/legacy-aio-dispatch')
    const { week, models } = await readUserPulseOptions(scope)
    const current = { ...scope, promptId: PROMPT, scanWeek: week }
    expect(await claimLegacyAio({ ...current, accountId: OTHER })).toBeNull()
    expect(await claimLegacyAio({ ...current, promptId: OTHER })).toBeNull()
    expect(await claimLegacyAio(current)).toEqual(expect.any(String))
    expect(await claimLegacyAio(current)).toBeNull()
    const options = await readUserPulseOptions(scope)
    expect(options).toMatchObject({ legacyCurrentWeek: false, legacyDispatchPending: true, availability: { canStart: false, action: 'wait' } })
    expect(readMonitoringOptions(options).legacyDispatchPending).toBe(true)
    expect(await createOrResumeRun(scope, { scanWeek: week, manifest: models })).toBeNull()
    const { startOrResumeUserPulse } = await import('@/lib/pulse/runs/user-dispatch')
    await expect(startOrResumeUserPulse(scope,{kind:'initial',intentKey:'legacy-overlap'})).rejects.toThrow('PULSE_LEGACY_DISPATCH_EXISTS')
    const otherWeek = new Date(Date.parse(week) - 7 * 86400000).toISOString().slice(0,10)
    expect(await createOrResumeRun(scope, { scanWeek: otherWeek, manifest: models })).not.toBeNull()
    expect(await claimLegacyAio({ ...current, scanWeek: otherWeek })).toBeNull()
    expect((await state.pg!.query('select attempts,state from pulse_legacy_aio_dispatch')).rows).toEqual([{ attempts: 1, state: 'started' }])
  })

  it('repairs a known balance refusal only after a successful free check, once per owner intent', async () => {
    const { startOrResumeUserPulse } = await import('@/lib/pulse/runs/user-dispatch')
    const run = (await createOrResumeRun(scope, { scanWeek: WEEK, manifest: [{platform:AIO_PLATFORM, model:'dataforseo-google-aio'}] }))!
    const claim = () => claimDueItems(scope,run.id,{owner:'balance-fixture',limit:1,leaseUntil:new Date(Date.now()+60_000)})
    const block = async () => { const [item] = await claim(); expect(await commitAttempt(item,{kind:'blocked',errorCode:'PROVIDER_BALANCE_LOW'})).toBe('committed') }
    let balance = 0
    const preflight = vi.spyOn(globalThis,'fetch').mockImplementation(async url => {
      expect(new URL(String(url)).origin + new URL(String(url)).pathname).toBe('https://serpapi.com/account.json')
      return Response.json({total_searches_left:balance})
    })
    const repair = (intentKey:string) => startOrResumeUserPulse(scope,{kind:'repair',sourceRunId:run.id,intentKey})
    try {
      await block()
      expect((await repair('repair-one')).coverage.blocked).toBe(1)
      expect((await state.pg!.query('select intent_key from pulse_user_intents')).rows).toHaveLength(0)
      balance = 1
      expect((await repair('repair-one')).coverage.pending).toBe(1)
      await block()
      expect((await repair('repair-one')).coverage.blocked).toBe(1)
      expect(preflight).toHaveBeenCalledTimes(2)
      expect((await repair('repair-two')).coverage.pending).toBe(1)
      await block()
      expect((await repair('repair-three')).run).toMatchObject({retryable:false,coverage:{blocked:1,expected:1}})
      expect(preflight).toHaveBeenCalledTimes(3)
      expect(await claim()).toHaveLength(0)
      expect((await state.pg!.query('select id from pulse_item_attempts')).rows).toHaveLength(3)
      expect((await state.pg!.query('select id from pulse_metrics')).rows).toHaveLength(0)
    } finally { preflight.mockRestore() }
  })

  it('leaves completed all-absence runs out of the repair inventory', async () => {
    const run = (await createOrResumeRun(scope, { scanWeek: WEEK, manifest: pulseManifestFor([AIO_PLATFORM]) }))!
    const [lease] = await claimDueItems(scope, run.id, { owner: 'all-absent', leaseUntil: new Date(Date.now() + 60_000), limit: 1 })
    await commitAttempt(lease, { kind: 'absent' })
    expect(await readRunCoverage(scope, run.id)).toMatchObject({ status: 'completed', succeeded: 0, absent: 1, mentionRate: null })
    expect((await listPendingRunPage(null)).runs).toEqual([])
  })

  it('migration 112 restores only fenced historical absences, including a suppressed retest after prompt deletion', async () => {
    const manifest = pulseManifestFor([AIO_PLATFORM])
    const canonical = (await createOrResumeRun(scope, { scanWeek: WEEK, manifest }))!
    const retest = (await createOrResumeRun(scope, { scanWeek: WEEK, manifest,
      intent: { kind: 'retest', intentKey: 'historical-retest', sourceRunId: canonical.id } }))!
    const unproven = (await createOrResumeRun(scope, { scanWeek: '2026-10-12', manifest }))!
    const stalePointer = (await createOrResumeRun(scope, { scanWeek: '2026-10-19', manifest }))!
    const [original, missing, stale, pointed] = await Promise.all([canonical, retest, unproven, stalePointer].map(async run => {
      const [item] = await claimDueItems(scope, run.id, { owner: 'historical', leaseUntil: new Date(Date.now() + 60_000), limit: 1 })
      await commitAttempt(item, { kind: 'absent' })
      return item
    }))
    // Restore the pre-112 schema and data in one transaction. A failed assertion rolls back the fixture.
    await state.pg!.transaction(async tx => {
      await tx.query('delete from pulse_metrics where run_item_id in ($1,$2,$3)', [missing.id, stale.id, pointed.id])
      await tx.exec(`drop index pulse_metrics_legacy_declined_once;
        create unique index pulse_metrics_declined_once on pulse_metrics(client_id,prompt_id,platform,scan_week) where collection_outcome='declined';
        update pulse_run_items set accepted_attempt_id=null;
        delete from prompt_bank;`)
      await tx.query('update pulse_item_attempts set fence=fence+1 where id in ($1,$2)', [stale.attemptId, pointed.attemptId])
      await tx.query('update pulse_run_items set accepted_attempt_id=$1 where id=$2', [pointed.attemptId, pointed.id])
      const historicalTime = '2026-10-06T08:00:00.000Z'
      await tx.query('update pulse_item_attempts set finished_at=$1 where id=$2', [historicalTime, missing.attemptId])
      const before = (await tx.query('select id,created_at from pulse_metrics where run_item_id=$1', [original.id])).rows
      await tx.exec(readFileSync('supabase/migrations/112_pulse_decline_run_scope.sql', 'utf8'))
      expect((await tx.query('select id,created_at from pulse_metrics where run_item_id=$1', [original.id])).rows).toEqual(before)
      const { rows } = await tx.query(`select i.accepted_attempt_id,m.prompt_id,m.question,m.raw_answer,m.created_at,m.collected_at
        from pulse_metrics m join pulse_run_items i on i.id=m.run_item_id where i.id=$1`, [missing.id])
      expect(rows).toEqual([{ accepted_attempt_id: missing.attemptId, prompt_id: null, question: 'Active question?', raw_answer: null,
        created_at: new Date(historicalTime), collected_at: new Date(historicalTime) }])
      expect((await tx.query('select accepted_attempt_id from pulse_run_items where id=$1', [stale.id])).rows).toEqual([{ accepted_attempt_id: null }])
      expect((await tx.query('select count(*)::int as n from pulse_metrics')).rows).toEqual([{ n: 2 }])
    })
  })

  it('keeps a legacy no-overview observation from starting another canonical collection', async () => {
    const { week, models } = await readUserPulseOptions(scope)
    await state.pg!.query(`insert into pulse_metrics(client_id,prompt_id,platform,scan_week,collection_outcome)
      values ($1,$2,$3,$4,'declined')`, [CLIENT, PROMPT, AIO_PLATFORM, week])
    expect(await readUserPulseOptions(scope)).toMatchObject({ legacyCurrentWeek: true, legacyObservationIds: [], currentCanonicalId: null })
    expect(await createOrResumeRun(scope, { scanWeek: week, manifest: models })).toBeNull()
  })
})

describe('provider-specific recovery and legacy AIO receipts', () => {
  const slot={...scope,promptId:PROMPT,scanWeek:WEEK}
  it('keeps a dispatched slot owned after interruption and terminal failure',async()=>{
    const {claimLegacyAio,finishLegacyAio}=await import('@/lib/pulse/legacy-aio-dispatch')
    const token=await claimLegacyAio(slot)
    expect(token).toBeTruthy()
    expect(await claimLegacyAio(slot)).toBeNull()
    expect(await finishLegacyAio(slot, crypto.randomUUID(), 'transport')).toHaveLength(0)
    expect(await finishLegacyAio({...slot,clientId:OTHER},token!, 'transport')).toHaveLength(0)
    expect(await finishLegacyAio(slot,token!,'transport')).toHaveLength(1)
    expect(await claimLegacyAio(slot)).toBeNull()
    expect((await state.pg!.query('select state,attempts,error_code from pulse_legacy_aio_dispatch')).rows).toEqual([{state:'blocked',attempts:1,error_code:'AIO_TRANSPORT_OUTCOME_UNKNOWN'}])
  })

  it('enforces provider backoff, fresh tokens, and three total attempts',async()=>{
    const {claimLegacyAio,finishLegacyAio}=await import('@/lib/pulse/legacy-aio-dispatch')
    const first=(await claimLegacyAio(slot))!
    const retryAt=new Date(Date.now()+86_400_000)
    await finishLegacyAio(slot,first,'rate_limit',retryAt)
    expect((await state.pg!.query<{next_attempt_at:Date}>('select next_attempt_at from pulse_legacy_aio_dispatch')).rows[0].next_attempt_at).toEqual(retryAt)
    expect(await claimLegacyAio(slot)).toBeNull()
    for(let attempt=2;attempt<=3;attempt++){
      await state.pg!.exec("update pulse_legacy_aio_dispatch set next_attempt_at=now()-interval '1 minute'")
      const token=await claimLegacyAio(slot); expect(token).toBeTruthy(); expect(token).not.toBe(first)
      expect(await finishLegacyAio(slot,first)).toHaveLength(0)
      await finishLegacyAio(slot,token!,'rate_limit')
    }
    expect(await claimLegacyAio(slot)).toBeNull()
    expect((await state.pg!.query('select attempts,state from pulse_legacy_aio_dispatch')).rows).toEqual([{attempts:3,state:'blocked'}])
  })

  it('reserves the lookup for an existing canonical item before any legacy dispatch',async()=>{
    const {claimLegacyAio}=await import('@/lib/pulse/legacy-aio-dispatch')
    await createOrResumeRun(scope,{scanWeek:WEEK,manifest:pulseManifestFor([AIO_PLATFORM])})
    expect(await claimLegacyAio(slot)).toBeNull()
    expect((await state.pg!.query('select token from pulse_legacy_aio_dispatch')).rows).toHaveLength(0)
  })

  it('reopens only the configured, entitled provider and leaves balance blocks for explicit repair',async()=>{
    const {unblockConfiguredItems}=await import('@/lib/pulse/runs/queue')
    const aio=await import('@/lib/pulse/aio')
    const platforms=[AIO_PLATFORM,'gemini-flash']
    const run=(await createOrResumeRun(scope,{scanWeek:WEEK,manifest:pulseManifestFor(platforms)}))!
    const target={...scope,id:run.id,scanWeek:WEEK,allowedPlatforms:platforms}
    const claim=()=>claimDueItems(scope,run.id,{owner:'provider-fixture',limit:5,leaseUntil:new Date(Date.now()+60_000)})
    for(const item of await claim()) await commitAttempt(item,{kind:'blocked',errorCode:'PROVIDER_NOT_CONFIGURED'})
    const config=vi.spyOn(aio,'aiOverviewCollectorConfig').mockReturnValue(null)
    try {
      await unblockConfiguredItems(target)
      const chat=await claim();expect(chat.length).toBeGreaterThan(0);expect(chat.every(item=>item.model!==AIO_MODEL)).toBe(true)
      for(const item of chat) await commitAttempt(item,{kind:'blocked',errorCode:'PROVIDER_NOT_CONFIGURED'})
      vi.stubEnv('OPENROUTER_API_KEY','')
      config.mockReturnValue({apiKey:'fixture',locationCode:2344,languageCode:'en'})
      await unblockConfiguredItems({...target,allowedPlatforms:['gemini-flash']})
      expect(await claim()).toHaveLength(0)
      await unblockConfiguredItems(target)
      const [item,...others]=await claim();expect(others).toHaveLength(0);expect(item.model).toBe(AIO_MODEL)
      await commitAttempt(item,{kind:'blocked',errorCode:'PROVIDER_BALANCE_LOW'})
      await unblockConfiguredItems(target);expect(await claim()).toHaveLength(0)
      expect((await listPendingRunPage(null)).runs).toHaveLength(0)
    } finally { config.mockRestore() }
  })
})

describe('weekly alert evidence', () => {
  const addPrompts = (count: number) => state.pg!.query(
    `insert into prompt_bank(id,client_id,question,language,market)
     select gen_random_uuid(),$1,'Another question ' || n,'en','HK' from generate_series(1,$2) n`,
    [CLIENT, count])
  const models = async () => (await readUserPulseOptions(scope)).models
  const seedWeek = async (week: string, manifest: ModelVariant[], options: { mentions?: number; skipLast?: number } = {}) => {
    const { mentions = 6, skipLast = 0 } = options
    const run = (await createOrResumeRun(scope, { scanWeek: week, manifest }))!
    const leases = []
    for (;;) {
      const batch = await claimDueItems(scope, run.id, { owner: `weekly-evidence-${week}`, leaseUntil: new Date(Date.now() + 60_000), limit: 15 })
      if (!batch.length) break
      leases.push(...batch)
    }
    const keep = leases.slice(0, leases.length - skipLast)
    let mentioned = 0
    for (const lease of keep) {
      if (lease.model === AIO_MODEL) { await commitAttempt(lease, { kind: 'absent' }); continue }
      await commitAttempt(lease, { kind: 'succeeded', evidence })
      await recordClassification(lease, { status: 'classified', method: 'fixture', version: 'v1',
        brandMentioned: ++mentioned <= mentions, sentiment: 'neutral', mentionPosition: null, competitorsMentioned: [] })
    }
    if (keep.some(lease => lease.model !== AIO_MODEL)) await computeWeeklySummary(db(), { accountId: ACCOUNT, clientId: CLIENT, scanWeek: week })
    return run
  }
  const weeksFor = async (account = ACCOUNT, clients: string[] = [CLIENT]) =>
    (await readWeeklyEvidence(db(), account, clients)).get(clients[0]) ?? []

  it('records a settled week with three no-overviews as complete and reconciles with the month', async () => {
    await addPrompts(2)
    await seedWeek(WEEK, await models())
    const weeks = await weeksFor()
    expect(weeks.map(week => week.week)).toEqual([WEEK])
    expect(weeks[0]).toMatchObject({ score: 50, aioFirstWeek: WEEK })
    expect(weeks[0].evidence).toMatchObject({ provenance: 'ledger', expected: 15, settled: 15, recorded: 15,
      answered: 12, noOverview: 3, classified: 12, mentioned: 6, state: 'complete' })
    expect(weeks[0].evidence.sample).toBeTruthy()
    expect(weeks[0].evidence.sampleSize).toBe(15)
    expect(weeklyReason(weeks[0].evidence)).toBeNull()
    expect(alertVerdict({ latest: weeks[0], previous: undefined, currentWeek: WEEK }))
      .toEqual({ week: { usable: true }, comparison: { comparable: false, reason: 'baseline_missing' } })
    expect(evidenceSentence(weeks[0].evidence, 'Fixture Brand'))
      .toBe('6 of 12 classified answers mentioned Fixture Brand; 12 of 15 checks had an answer; 3 had no AI Overview.')
    const { rows } = await state.pg!.query<{ answers: number; sov: number }>(
      `select total_queries as answers, sov_score::float8 as sov from pulse_weekly_summary
       where client_id=$1 and scan_week=$2 and platform is null`, [CLIENT, WEEK])
    expect(rows[0]).toEqual({ answers: 12, sov: 50 })
    const month = await readMonthPulseWeeks(ACCOUNT, CLIENT, periodOf('2026-10')!)
    expect(month.reduce((sum, row) => sum + (row.answers ?? 0), 0)).toBe(12)
    // Milestone 3: the page an alert links to reproduces the alert's own
    // numerator and denominator, from the same rows.
    const evidenceList = await loadObservationSnapshot(ACCOUNT, CLIENT,
      parseObservationQuery(new URLSearchParams({ week: WEEK, v: '2' })))
    expect(evidenceList?.schemaVersion).toBe(2)
    expect(evidenceList!.counts as { recordedRows: number; successfulRows: number; noOverviewRows: number })
      .toMatchObject({ recordedRows: 15, noOverviewRows: 3, successfulRows: 12 })
    expect(evidenceList!.items.filter(item => item.brandMentioned === true)).toHaveLength(6)
  })

  it('keeps a legacy-only week usable without inventing a denominator', async () => {
    await state.pg!.query(`insert into pulse_metrics(client_id,platform,question,raw_answer,scan_week,brand_mentioned,classification_status)
      values ($1,'gemini-flash','Legacy A','An old answer',$2,true,'classified'),
             ($1,'gemini-flash','Legacy B','Another old answer',$2,false,'classified'),
             ($1,'gemini-flash','Legacy C','A third old answer',$2,true,'classified'),
             ($1,'gemini-flash','Legacy D','A fourth old answer',$2,false,'classified')`, [CLIENT, WEEK])
    await computeWeeklySummary(db(), { accountId: ACCOUNT, clientId: CLIENT, scanWeek: WEEK })
    const [week] = await weeksFor()
    expect(week.evidence).toMatchObject({ provenance: 'legacy', expected: null, recorded: 4, answered: 4,
      classified: 4, mentioned: 2, state: 'complete' })
    expect(week.score).toBe(50)
    expect(alertVerdict({ latest: week, previous: undefined, currentWeek: WEEK }).week).toEqual({ usable: true })
  })

  it('ignores a retest when recording the week and the first Google week', async () => {
    await addPrompts(2)
    const canonical = await seedWeek(WEEK, await models())
    const retest = (await createOrResumeRun(scope, { scanWeek: '2026-09-28', manifest: await models(),
      intent: { kind: 'retest', intentKey: 'weekly-evidence-retest', sourceRunId: canonical.id } }))!
    const leases = await claimDueItems(scope, retest.id, { owner: 'weekly-evidence-retest', leaseUntil: new Date(Date.now() + 60_000), limit: 15 })
    for (const lease of leases) if (lease.model === AIO_MODEL) await commitAttempt(lease, { kind: 'absent' })
    const weeks = await weeksFor()
    expect(weeks.map(week => week.week)).toEqual([WEEK])
    expect(weeks[0]).toMatchObject({ score: 50, aioFirstWeek: WEEK })
    expect(weeks[0].evidence).toMatchObject({ expected: 15, answered: 12, noOverview: 3, state: 'complete', sampleSize: 15 })
  })

  it('refuses a week that has not settled and names the reason', async () => {
    await addPrompts(2)
    await seedWeek(WEEK, await models(), { skipLast: 1 })
    const [week] = await weeksFor()
    expect(week.evidence.state).toBe('partial')
    expect(week.evidence.settled).toBeLessThan(15)
    expect(weeklyReason(week.evidence)).toBe('partial')
    expect(alertVerdict({ latest: week, previous: undefined, currentWeek: WEEK }).week).toEqual({ usable: false, reason: 'partial' })
  })

  it('refuses a week written by both the legacy writer and the ledger', async () => {
    await addPrompts(2)
    await seedWeek(WEEK, await models())
    await state.pg!.query(`insert into pulse_metrics(client_id,platform,question,raw_answer,scan_week,brand_mentioned,classification_status)
      values ($1,'gemini-flash','Legacy-only question','An old answer',$2,false,'classified')`, [CLIENT, WEEK])
    const [week] = await weeksFor()
    expect(week.evidence).toMatchObject({ provenance: 'mixed', expected: null, state: 'mixed' })
    expect(weeklyReason(week.evidence)).toBe('mixed')
  })

  it('reports an all-no-overview week as settled with no alertable rate', async () => {
    await seedWeek(WEEK, pulseManifestFor([AIO_PLATFORM]))
    const [week] = await weeksFor()
    expect(week.score).toBeNull()
    expect(week.evidence).toMatchObject({ expected: 1, settled: 1, answered: 0, noOverview: 1, state: 'no_answers' })
    expect(weeklyReason(week.evidence)).toBe('no_answers')
  })

  it('refuses to compare two complete weeks that tracked different questions', async () => {
    const manifest = await models()
    await addPrompts(2)
    await seedWeek('2026-09-28', manifest)
    await addPrompts(2)
    await seedWeek(WEEK, await models())
    const weeks = await weeksFor()
    expect(weeks.map(week => week.week)).toEqual([WEEK, '2026-09-28'])
    expect(alertVerdict({ latest: weeks[0], previous: weeks[1], currentWeek: WEEK }).comparison)
      .toEqual({ comparable: false, reason: 'sample_changed' })
  })

  it('refuses only the comparison that straddles the first Google AI Overviews week', async () => {
    const chat = (await models()).filter(variant => variant.model !== AIO_MODEL)
    await seedWeek('2026-09-28', chat)
    await seedWeek(WEEK, await models())
    const weeks = await weeksFor()
    expect(weeks[0].aioFirstWeek).toBe(WEEK)
    expect(alertVerdict({ latest: weeks[0], previous: weeks[1], currentWeek: WEEK }).comparison)
      .toEqual({ comparable: false, reason: 'platform_changed' })
    // The pair after the boundary compares two weeks that both include Google.
    const next = { ...weeks[0], week: '2026-10-12' }
    expect(alertVerdict({ latest: next, previous: weeks[0], currentWeek: '2026-10-12' }).comparison)
      .toEqual({ comparable: true })
  })

  it('refuses a week whose rollup or answer log disagrees with its ledger', async () => {
    await addPrompts(2)
    await seedWeek(WEEK, await models())
    await state.pg!.query(`update pulse_weekly_summary set total_queries=11 where client_id=$1 and scan_week=$2 and platform is null`, [CLIENT, WEEK])
    const [mismatchedRollup] = await weeksFor()
    expect(mismatchedRollup.evidence.state).toBe('partial')
    expect(weeklyReason(mismatchedRollup.evidence)).toBe('partial')
    await state.pg!.query(`update pulse_weekly_summary set total_queries=12 where client_id=$1 and scan_week=$2 and platform is null`, [CLIENT, WEEK])
    await state.pg!.query(`delete from pulse_metrics where id=(select id from pulse_metrics where client_id=$1 and scan_week=$2 and run_item_id is not null limit 1)`, [CLIENT, WEEK])
    const [missingRow] = await weeksFor()
    expect(missingRow.evidence.state).toBe('partial')
  })

  it('refuses to compare two complete weeks collected in different markets', async () => {
    const manifest = await models()
    await seedWeek('2026-09-28', manifest)
    // The frozen snapshot carries the market each answer was collected for, so the
    // same questions promised in a different market are not the same sample.
    await state.pg!.query(`update prompt_bank set market='US' where client_id=$1`, [CLIENT])
    await seedWeek(WEEK, await models())
    const weeks = await weeksFor()
    expect(weeks[0].evidence.state).toBe('complete')
    expect(weeks[1].evidence.state).toBe('complete')
    expect(weeks[0].evidence.sample).not.toBe(weeks[1].evidence.sample)
    expect(alertVerdict({ latest: weeks[0], previous: weeks[1], currentWeek: WEEK }).comparison)
      .toEqual({ comparable: false, reason: 'sample_changed' })
  })

  it('never reads another account or another brand', async () => {
    await addPrompts(2)
    await seedWeek(WEEK, await models())
    expect((await readWeeklyEvidence(db(), crypto.randomUUID(), [CLIENT])).size).toBe(0)
    expect((await readWeeklyEvidence(db(), ACCOUNT, [crypto.randomUUID()])).size).toBe(0)
  })
})

it('counts each competitor once per answer and distinguishes unclassified answers from missing weeks', async () => {
  vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '0')
  await state.pg!.query(`insert into pulse_metrics(client_id,platform,question,raw_answer,scan_week,brand_mentioned,classification_status,competitors_mentioned)
    values ($1,'gpt-4o','Which vendors?','Northstar and Rival',date_trunc('week',current_date),false,'classified',array['Northstar',' NORTHSTAR ','Rival']),
           ($1,'gpt-4o','Which services?','NORTHSTAR',date_trunc('week',current_date),false,'classified',array['NORTHSTAR']),
           ($1,'gemini-flash','Which vendors?','A saved answer',date_trunc('week',current_date),null,'failed',null),
           ($1,'gpt-4o','Last week?','Brand',date_trunc('week',current_date)-interval '7 days',null,'failed',null)`, [CLIENT])
  const owned = await loadOwnedPulse({ clientId: CLIENT, withSignals: true, profile: { account_id: ACCOUNT } })
  const bars = buildCompetitorBars(owned?.competitors?.data.rows)
  expect(bars?.map(bar => [bar.name?.toLowerCase(), bar.mentions, bar.share])).toEqual([[undefined,0,0],['northstar',2,100],['rival',1,50]])
  const benchmark = await readShareOfVoice(db(), ACCOUNT, CLIENT)
  const ranked = benchmark!.subjects.filter(subject => subject.kind !== 'brand').map(subject => {
    const { mentions, answers, share } = subject.cells[benchmark!.weeks[0]][ALL_PLATFORMS]
    return [subject.label.toLowerCase(), mentions, answers, share]
  })
  expect(ranked).toEqual([['northstar',2,2,100],['rival',1,2,50]])
  const grid = buildPlatformGrid(buildPulseView(owned!).observations.series)
  expect(grid?.cells['gemini-flash']).toEqual(['notRun','unclassified'])
  expect(grid?.cells['gpt-4o']).toEqual(['unclassified','absent'])
})
