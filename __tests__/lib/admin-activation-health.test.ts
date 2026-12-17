import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  pg: null as PGlite | null,
  statements: [] as { text: string; values: unknown[] }[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => {
  const tag = (parts: TemplateStringsArray, ...values: unknown[]) => {
    const text = parts.reduce((sql, part, index) => sql + (index ? `$${index}` : '') + part, '')
    const run = () => {
      state.statements.push({ text, values })
      return state.pg!.query(text, values).then(result => result.rows)
    }
    return {
      text,
      values,
      then: (ok: (rows: unknown[]) => unknown, fail?: (error: unknown) => unknown) => run().then(ok, fail),
    }
  }
  return { db: () => tag }
})

import { readActivationHealth } from '@/lib/admin/activation-health'
import type { ActivationHealthRow } from '@/lib/admin/activation-health-model'
import { readAnswerEvidence } from '@/lib/pulse/answer-evidence'
import { coverageFromCounts } from '@/lib/pulse/runs/schema'
import { currentScanWeek } from '@/lib/pulse/schedule'
import {
  deriveMonitoringGuidance,
  type MonitoringFacts,
  type MonitoringSetup,
} from '@/lib/view-models/monitoring-guidance'
import type { PulseAvailability } from '@/lib/pulse/runs/availability'
import type { AnswerEvidence, AnswerRef } from '@/lib/pulse/answer-evidence'

const ACCOUNT = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const EMPTY = '33333333-3333-4333-8333-333333333333'
const WORK = '44444444-4444-4444-8444-444444444444'
const BUDGET = '55555555-5555-4555-8555-555555555555'
const UNKNOWN = '99999999-9999-4999-8999-999999999999'
const FREE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const EXPIRED = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const DISPATCH = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'
const DECLINE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4'
const SETUP = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5'
const NOW = new Date('2026-12-16T12:00:00.000Z')
const WEEK = '2026-12-14'
const PREV_WEEK = '2026-12-07'
const BILLING = 'sub_secret_billing'
const SECRET_ANSWER = 'secret-answer-text'
const SECRET_QUESTION = 'secret-question-text'
const SECRET_ERROR = 'provider-error-SECRET'
const CREATED = '2026-12-01T00:00:00.000Z'

const query = (accountId: string, page = 1, q = '') => ({
  view: 'activation' as const, accountId, page, q,
})
function brandId(n: number, hex = 'a') {
  const h = hex[0]!
  return `${h.repeat(8)}-${h.repeat(4)}-4${h.repeat(3)}-8${h.repeat(3)}-${String(n).padStart(12, '0')}`
}
const pg = () => state.pg!
const statementCount = () => state.statements.length
const lastStatement = () => state.statements[state.statements.length - 1]
type PlanNode = {
  'Node Type'?: string
  'Actual Rows'?: number
  'Actual Loops'?: number
  Plans?: PlanNode[]
}
function planNodes(node: PlanNode): PlanNode[] {
  return [node, ...(node.Plans ?? []).flatMap(planNodes)]
}
function explainPlan(row: Record<string, unknown>): PlanNode {
  const raw = row['QUERY PLAN']
  const parsed = typeof raw === 'string' ? JSON.parse(raw) as unknown : raw
  const entry = Array.isArray(parsed) ? parsed[0] : parsed
  if (!entry || typeof entry !== 'object' || !('Plan' in entry)) throw new Error('missing query plan')
  return (entry as { Plan: PlanNode }).Plan
}
async function exec(text: string, values: unknown[] = []) {
  return pg().query(text, values)
}

async function seedAccount(id: string, patch: Record<string, unknown> = {}) {
  await exec(
    `insert into accounts(id, plan, status, stripe_subscription_id, trial_ends_at, override_plan, override_expires_at)
     values ($1,$2,$3,$4,$5,$6,$7)`,
    [
      id,
      patch.plan ?? 'basic',
      patch.status ?? 'active',
      patch.stripe_subscription_id === undefined ? BILLING : patch.stripe_subscription_id,
      patch.trial_ends_at ?? null,
      patch.override_plan ?? null,
      patch.override_expires_at ?? null,
    ],
  )
}

async function seedBrand(input: {
  id: string; accountId: string; name: string; status?: string; createdAt?: string
}) {
  await exec(
    'insert into clients(id, account_id, brand_name, status, created_at) values ($1,$2,$3,$4,$5)',
    [input.id, input.accountId, input.name, input.status ?? 'active', input.createdAt ?? CREATED],
  )
}

async function seedPrompt(input: {
  id?: string; clientId: string; language?: string; market?: string
  active?: boolean; purpose?: string; question?: string
}) {
  const id = input.id ?? crypto.randomUUID()
  await exec(
    `insert into prompt_bank(id, client_id, question, language, market, is_active, purpose)
     values ($1,$2,$3,$4,$5,$6,$7)`,
    [
      id, input.clientId, input.question ?? SECRET_QUESTION,
      input.language ?? 'en', input.market ?? 'HK',
      input.active ?? true, input.purpose ?? 'monitor',
    ],
  )
  return id
}

async function seedPrompts(clientId: string, count: number) {
  const ids: string[] = []
  for (let i = 0; i < count; i++) ids.push(await seedPrompt({ clientId, question: `${SECRET_QUESTION} ${i}` }))
  return ids
}

async function seedOnboarding(clientId: string, accountId: string, promptStatus: string) {
  await exec(
    'insert into onboarding_progress(client_id, account_id, prompt_status) values ($1,$2,$3)',
    [clientId, accountId, promptStatus],
  )
}

async function seedRun(input: {
  id?: string; accountId: string; clientId: string; week?: string; purpose?: string
  items?: number | unknown; reservedUnits?: number; createdAt?: string
}) {
  const id = input.id ?? crypto.randomUUID()
  const week = input.week ?? WEEK
  const items = typeof input.items === 'number' ? Array.from({ length: input.items }, () => ({})) : input.items
  const manifest = items === undefined ? {} : { items }
  await exec(
    `insert into pulse_runs(id, account_id, client_id, scan_week, purpose, manifest, created_at)
     values ($1,$2,$3,$4,$5,$6::jsonb,$7)`,
    [id, input.accountId, input.clientId, week, input.purpose ?? 'canonical', JSON.stringify(manifest), input.createdAt ?? `${WEEK}T00:00:00Z`],
  )
  if (input.reservedUnits != null) {
    await exec(
      `insert into pulse_run_reservations(run_id, account_id, client_id, scan_week, reserved_units)
       values ($1,$2,$3,$4,$5)`,
      [id, input.accountId, input.clientId, week, input.reservedUnits],
    )
  }
  return id
}

async function seedItem(input: {
  runId: string; accountId: string; clientId: string; status: string
  classificationStatus?: string; mentioned?: boolean | null; answer?: string | null
  platform?: string; promptId?: string; metric?: boolean; at?: string; week?: string
  method?: string; outcome?: string
}) {
  const itemId = crypto.randomUUID()
  const attemptId = crypto.randomUUID()
  const promptId = input.promptId ?? crypto.randomUUID()
  const platform = input.platform ?? 'gpt-4o'
  const status = input.status
  const classified = input.classificationStatus ?? (status === 'succeeded' ? 'classified' : 'unknown')
  const answer = input.answer === undefined ? SECRET_ANSWER : input.answer
  const needsAttempt = status === 'succeeded'
  await exec(
    `insert into pulse_run_items
      (id, run_id, account_id, client_id, prompt_snapshot_id, snapshot, platform, model_id, status,
       attempt_count, accepted_attempt_id, classification_status)
     values ($1,$2,$3,$4,$5,$6::jsonb,$7,'model',$8,$9,$10,$11)`,
    [
      itemId, input.runId, input.accountId, input.clientId, promptId,
      JSON.stringify({ question: SECRET_QUESTION }), platform, status,
      needsAttempt ? 1 : 0, needsAttempt ? attemptId : null, classified,
    ],
  )
  if (needsAttempt) {
    await exec(
      `insert into pulse_item_attempts
        (id, item_id, account_id, client_id, raw_answer, accepted, collection_status, classification,
         classifier_method, attempt_number, fence, error_code)
       values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,1,1,$10)`,
      [
        attemptId, itemId, input.accountId, input.clientId, answer, true,
        status === 'succeeded' ? 'succeeded' : 'started',
        JSON.stringify({ brandMentioned: input.mentioned ?? true }),
        input.method ?? 'fixture', input.status === 'failed' ? SECRET_ERROR : null,
      ],
    )
  }
  if (input.metric) {
    await exec(
      `insert into pulse_metrics
        (id, client_id, prompt_id, platform, question, raw_answer, scan_week, created_at, brand_mentioned,
         classification_status, classifier_method, collection_outcome, run_item_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        crypto.randomUUID(), input.clientId, promptId, platform, SECRET_QUESTION, answer,
        input.week ?? WEEK, input.at ?? `${WEEK}T10:00:00Z`,
        input.mentioned ?? true, classified, input.method ?? 'fixture',
        input.outcome ?? 'answered', itemId,
      ],
    )
  }
  return { itemId, promptId }
}

async function seedLegacy(input: {
  clientId: string; promptId?: string; platform?: string; week?: string; at?: string
  answer?: string | null; mentioned?: boolean | null; status?: string; outcome?: string; method?: string
}) {
  const id = crypto.randomUUID()
  const promptId = input.promptId ?? await seedPrompt({ clientId: input.clientId })
  await exec(
    `insert into pulse_metrics
      (id, client_id, prompt_id, platform, question, raw_answer, scan_week, created_at, brand_mentioned,
       classification_status, classifier_method, collection_outcome)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      id, input.clientId, promptId, input.platform ?? 'gemini', SECRET_QUESTION,
      input.answer === undefined ? SECRET_ANSWER : input.answer,
      input.week ?? WEEK, input.at ?? `${WEEK}T09:00:00Z`,
      input.mentioned === undefined ? true : input.mentioned,
      input.status ?? 'classified', input.method ?? 'fixture', input.outcome ?? 'answered',
    ],
  )
  return id
}

async function seedDispatch(accountId: string, clientId: string, promptId: string) {
  await exec(
    `insert into pulse_legacy_aio_dispatch(account_id, client_id, prompt_id, scan_week, token, attempts, state)
     values ($1,$2,$3,$4,gen_random_uuid(),1,'started')`,
    [accountId, clientId, promptId, WEEK],
  )
}

function rowNamed(page: { rows: ActivationHealthRow[] }, brand: string): ActivationHealthRow {
  const row = page.rows.find(entry => entry.brand === brand)
  expect(row).toBeDefined()
  return row!
}

beforeAll(async () => {
  state.pg = await PGlite.create()
  const db = state.pg
  await db.exec(`
    create role aeo_app;
    create table accounts(
      id uuid primary key, plan text, status text, stripe_subscription_id text,
      trial_ends_at timestamptz, override_plan text, override_expires_at timestamptz,
      created_at timestamptz default now()
    );
    create table clients(
      id uuid primary key, account_id uuid references accounts(id) on delete cascade,
      brand_name text, status text, created_at timestamptz default now(),
      unique (id, account_id)
    );
    create table client_entities(
      client_id uuid primary key references clients(id) on delete cascade,
      account_id uuid references accounts(id) on delete cascade,
      display_name text, aliases jsonb not null default '[]'::jsonb, revision int not null default 1
    );
    create table prompt_bank(
      id uuid primary key, client_id uuid references clients(id) on delete cascade,
      question text not null, language text, market text,
      is_active boolean not null default true, purpose text not null default 'monitor'
    );
    create table onboarding_progress(
      client_id uuid not null, account_id uuid references accounts(id) on delete cascade,
      prompt_status text, unique (account_id, client_id)
    );
    create table pulse_runs(
      id uuid primary key default gen_random_uuid(),
      account_id uuid references accounts(id) on delete cascade,
      client_id uuid references clients(id) on delete cascade,
      scan_week date not null, manifest jsonb not null default '{}'::jsonb,
      purpose text not null default 'canonical', created_at timestamptz not null default now()
    );
    create table pulse_run_items(
      id uuid primary key default gen_random_uuid(),
      run_id uuid references pulse_runs(id) on delete cascade,
      account_id uuid, client_id uuid, prompt_snapshot_id uuid,
      snapshot jsonb not null default '{}'::jsonb, platform text not null, model_id text not null,
      status text not null default 'queued', attempt_count int not null default 0,
      next_attempt_at timestamptz not null default now(), accepted_attempt_id uuid,
      classification_status text not null default 'unknown',
      classification_attempt_count int not null default 0, classification_lease_until timestamptz
    );
    create table pulse_item_attempts(
      id uuid primary key default gen_random_uuid(),
      item_id uuid references pulse_run_items(id) on delete cascade,
      account_id uuid, client_id uuid, raw_answer text, accepted boolean not null default false,
      collection_status text not null default 'started', classification jsonb, classifier_method text,
      attempt_number int not null default 1, fence int not null default 0, error_code text
    );
    create table pulse_metrics(
      id uuid primary key default gen_random_uuid(),
      client_id uuid references clients(id) on delete cascade,
      prompt_id uuid references prompt_bank(id), platform text, question text, raw_answer text,
      scan_week date, created_at timestamptz default now(), brand_mentioned boolean,
      classification_status text, classifier_method text,
      collection_outcome text not null default 'answered',
      run_item_id uuid references pulse_run_items(id), brand_snapshot jsonb
    );
    create table pulse_run_reservations(
      run_id uuid primary key references pulse_runs(id) on delete cascade,
      account_id uuid references accounts(id) on delete cascade, client_id uuid,
      scan_week date, reserved_units int
    );
    create table pulse_legacy_aio_dispatch(
      account_id uuid not null, client_id uuid not null, prompt_id uuid not null, scan_week date not null,
      token uuid not null default gen_random_uuid(), attempts smallint not null default 1,
      state text not null default 'started',
      primary key (account_id, client_id, prompt_id, scan_week),
      foreign key (client_id, account_id) references clients(id, account_id) on delete cascade
    );
  `)
  await db.exec(readFileSync('supabase/migrations/032_pulse_metrics_indexes.sql', 'utf8'))
  await db.exec(readFileSync('supabase/migrations/119_pulse_mention_conflicts.sql', 'utf8'))
  await db.exec(readFileSync('supabase/migrations/123_pulse_usable_answers.sql', 'utf8'))
})
afterAll(async () => { await state.pg?.close() })
beforeEach(async () => {
  state.statements = []
  vi.unstubAllEnvs()
  vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
  await pg().exec('truncate accounts cascade')
})
afterEach(() => { vi.unstubAllEnvs() })

describe('readActivationHealth', () => {
  it('pages the account before expanding facts', async () => {
    await seedAccount(ACCOUNT)
    await seedAccount(OTHER)
    await seedAccount(EMPTY)
    for (let i = 0; i < 26; i++) {
      const name = i === 0 ? '100% Fit'
        : i === 1 ? 'under_score'
        : i === 2 ? 'back\\slash'
        : i === 3 ? 'MiXeD Case'
        : i === 4 || i === 5 ? 'Twin'
        : `Brand ${String(i).padStart(2, '0')}`
      await seedBrand({ id: brandId(i), accountId: ACCOUNT, name })
    }
    await seedBrand({ id: brandId(99, 'c'), accountId: ACCOUNT, name: 'Inactive', status: 'inactive', createdAt: '2026-12-31T00:00:00.000Z' })
    await seedBrand({ id: brandId(99, 'b'), accountId: OTHER, name: 'Foreign Twin', createdAt: '2026-12-31T00:00:00.000Z' })

    state.statements = []
    const page1 = await readActivationHealth(query(ACCOUNT, 1), NOW)
    expect(statementCount()).toBe(1)
    const page2 = await readActivationHealth(query(ACCOUNT, 2), NOW)
    const pages = [page1!, page2!]
    expect(pages.map(page => page.rows.length)).toEqual([25, 1])
    const expectedIds = Array.from({ length: 26 }, (_, i) => brandId(25 - i))
    expect(page1!.rows.map(row => row.id)).toEqual(expectedIds.slice(0, 25))
    expect(page2!.rows.map(row => row.id)).toEqual(expectedIds.slice(25))
    const ids = pages.flatMap(page => page.rows.map(row => row.id))
    expect(new Set(ids).size).toBe(26)
    expect(ids).not.toContain(brandId(99, 'c'))
    expect(ids).not.toContain(brandId(99, 'b'))
    expect(pages.every(page => page.rows.every(row => row.account_id === ACCOUNT))).toBe(true)
    expect(page1!.hasMore).toBe(true)
    expect(page2!.hasMore).toBe(false)
    expect(page2!.rows[0]?.brand).toBe('100% Fit')

    state.statements = []
    const one = await readActivationHealth(query(ACCOUNT, 1, 'Brand 10'), NOW)
    expect(statementCount()).toBe(1)
    expect(one?.rows).toHaveLength(1)
    expect(one?.rows[0]?.brand).toBe('Brand 10')

    expect((await readActivationHealth(query(ACCOUNT, 1, '%'), NOW))?.rows.map(row => row.brand)).toEqual(['100% Fit'])
    expect((await readActivationHealth(query(ACCOUNT, 1, '_'), NOW))?.rows.map(row => row.brand)).toEqual(['under_score'])
    expect((await readActivationHealth(query(ACCOUNT, 1, '\\'), NOW))?.rows.map(row => row.brand)).toEqual(['back\\slash'])
    expect((await readActivationHealth(query(ACCOUNT, 1, 'mixed case'), NOW))?.rows.map(row => row.brand)).toEqual(['MiXeD Case'])
    expect((await readActivationHealth(query(ACCOUNT, 1, 'Twin'), NOW))?.rows).toHaveLength(2)

    expect(await readActivationHealth(query(UNKNOWN), NOW)).toBeNull()
    expect(await readActivationHealth(query(EMPTY), NOW)).toEqual({
      view: 'activation', rows: [], page: 1, hasMore: false,
    })
    expect(await readActivationHealth(query(ACCOUNT, 3), NOW)).toEqual({
      view: 'activation', rows: [], page: 3, hasMore: false,
    })

    state.statements = []
    await readActivationHealth(query(ACCOUNT, 1, '%'), NOW)
    const { text, values } = lastStatement()
    expect(text).not.toContain(ACCOUNT)
    expect(values).toContain(ACCOUNT)
    expect(text).not.toContain('100% Fit')
    expect(values.some(value => typeof value === 'string' && value.includes('\\%'))).toBe(true)
    expect(text).toMatch(/^\s*(with|select)\b/i)
    expect(text).not.toMatch(/\b(insert|update|delete|truncate)\b/i)
  })

  it('uses the frozen current workload', async () => {
    await seedAccount(WORK)
    const harbour = brandId(1, 'd')
    const orchid = brandId(2, 'd')
    const acme = brandId(3, 'd')
    const legacyAnswer = brandId(4, 'd')
    const blank = brandId(5, 'd')
    const declined = brandId(6, 'd')
    const conflicted = brandId(7, 'd')
    const superseded = brandId(8, 'd')
    const negative = brandId(9, 'd')
    await seedBrand({ id: harbour, accountId: WORK, name: 'Harbour', createdAt: '2026-12-20T00:00:00Z' })
    await seedBrand({ id: orchid, accountId: WORK, name: 'Orchid', createdAt: '2026-12-19T00:00:00Z' })
    await seedBrand({ id: acme, accountId: WORK, name: 'Acme', createdAt: '2026-12-18T00:00:00Z' })
    await seedBrand({ id: legacyAnswer, accountId: WORK, name: 'Legacy Answer', createdAt: '2026-12-17T00:00:00Z' })
    await seedBrand({ id: blank, accountId: WORK, name: 'Blank', createdAt: '2026-12-16T00:00:00Z' })
    await seedBrand({ id: declined, accountId: WORK, name: 'Declined', createdAt: '2026-12-15T00:00:00Z' })
    await seedBrand({ id: conflicted, accountId: WORK, name: 'Conflicted', createdAt: '2026-12-14T00:00:00Z' })
    await seedBrand({ id: superseded, accountId: WORK, name: 'Superseded', createdAt: '2026-12-13T00:00:00Z' })
    await seedBrand({ id: negative, accountId: WORK, name: 'Negative', createdAt: '2026-12-12T00:00:00Z' })

    expect(currentScanWeek(new Date('2026-12-13T23:59:59.999Z'))).toBe('2026-12-07')
    expect(currentScanWeek(new Date('2026-12-14T00:00:00.000Z'))).toBe('2026-12-14')
    const sunday = await readActivationHealth(query(WORK), new Date('2026-12-13T23:59:59.999Z'))
    expect(sunday?.rows.every(row => row.week === '2026-12-07')).toBe(true)
    const monday = await readActivationHealth(query(WORK), new Date('2026-12-14T00:00:00.000Z'))
    expect(monday?.rows.every(row => row.week === '2026-12-14')).toBe(true)

    const harbourPrompts = await seedPrompts(harbour, 3)
    await seedPrompt({ clientId: harbour, purpose: 'outreach', question: SECRET_QUESTION })
    await seedOnboarding(acme, WORK, 'ready')
    await seedPrompts(orchid, 1)
    await seedPrompts(legacyAnswer, 2)
    await seedPrompts(blank, 2)
    await seedPrompts(declined, 2)
    await seedPrompts(conflicted, 1)
    const supersededPrompt = await seedPrompt({ clientId: superseded })
    const [negativePrompt] = await seedPrompts(negative, 1)

    const canonical = await seedRun({
      accountId: WORK, clientId: harbour, items: 5, createdAt: '2026-12-14T01:00:00Z',
    })
    await seedItem({
      runId: canonical, accountId: WORK, clientId: harbour, status: 'succeeded', mentioned: true,
      metric: true, at: '2026-12-16T09:10:00Z', promptId: harbourPrompts[0], platform: 'gpt-4o',
    })
    await seedItem({
      runId: canonical, accountId: WORK, clientId: harbour, status: 'succeeded', mentioned: false,
      promptId: harbourPrompts[1], platform: 'gemini-flash',
    })
    await seedItem({
      runId: canonical, accountId: WORK, clientId: harbour, status: 'succeeded',
      classificationStatus: 'unknown', mentioned: null, promptId: harbourPrompts[2], platform: 'claude-haiku',
    })
    await seedItem({ runId: canonical, accountId: WORK, clientId: harbour, status: 'failed', platform: 'perplexity-sonar' })
    await seedItem({ runId: canonical, accountId: WORK, clientId: harbour, status: 'failed', platform: 'google-aio' })
    await seedLegacy({
      clientId: harbour, promptId: harbourPrompts[0], platform: 'gemini', week: PREV_WEEK,
      at: '2026-12-08T08:04:00Z', mentioned: false,
    })
    const retest = await seedRun({
      accountId: WORK, clientId: harbour, purpose: 'retest', items: 5, createdAt: '2026-12-16T18:00:00Z',
    })
    for (let i = 0; i < 5; i++) {
      await seedItem({ runId: retest, accountId: WORK, clientId: harbour, status: 'succeeded', mentioned: true, platform: `retest-${i}` })
    }
    const outreach = await seedRun({
      accountId: WORK, clientId: harbour, purpose: 'outreach', items: 8, createdAt: '2026-12-16T20:00:00Z',
    })
    await seedItem({ runId: outreach, accountId: WORK, clientId: harbour, status: 'succeeded', platform: 'outreach' })
    const recheck = await seedRun({
      accountId: WORK, clientId: harbour, purpose: 'recheck', items: 8, createdAt: '2026-12-16T21:00:00Z',
    })
    await seedItem({ runId: recheck, accountId: WORK, clientId: harbour, status: 'succeeded', platform: 'recheck' })

    const orchidRun = await seedRun({ accountId: WORK, clientId: orchid, items: 2 })
    await seedItem({ runId: orchidRun, accountId: WORK, clientId: orchid, status: 'absent', platform: 'gpt-4o' })
    await seedItem({ runId: orchidRun, accountId: WORK, clientId: orchid, status: 'absent', platform: 'gemini-flash' })

    await seedLegacy({ clientId: legacyAnswer, at: '2026-12-15T08:35:00Z', mentioned: true, platform: 'gemini' })
    await seedLegacy({ clientId: blank, answer: '   ', mentioned: null, status: 'unknown', platform: 'gemini' })
    await seedLegacy({ clientId: declined, answer: '   ', outcome: 'declined', mentioned: null, status: 'unknown', platform: 'gemini' })
    await seedLegacy({
      clientId: conflicted, mentioned: false, method: 'literal-absence',
      answer: 'Conflicted showed up in the overview.', platform: 'gemini',
    })
    await seedLegacy({
      clientId: superseded, promptId: supersededPrompt, platform: 'gpt-4o',
      at: '2026-12-14T09:00:00Z', mentioned: true,
    })
    const supersededRun = await seedRun({ accountId: WORK, clientId: superseded, items: 1, createdAt: '2026-12-14T10:00:00Z' })
    await seedItem({
      runId: supersededRun, accountId: WORK, clientId: superseded, status: 'succeeded',
      classificationStatus: 'unknown', mentioned: null, metric: true, at: '2026-12-14T10:00:00Z',
      promptId: supersededPrompt, platform: 'gpt-4o', answer: SECRET_ANSWER,
    })
    const negativeRun = await seedRun({ accountId: WORK, clientId: negative, items: 1 })
    await seedItem({
      runId: negativeRun, accountId: WORK, clientId: negative, status: 'succeeded', mentioned: false,
      metric: true, at: '2026-12-15T11:00:00Z', method: 'fixture', promptId: negativePrompt,
    })

    state.statements = []
    const page = await readActivationHealth(query(WORK), NOW)
    expect(statementCount()).toBe(1)
    expect(page?.rows.every(row => row.week === WEEK)).toBe(true)

    const harbourRow = rowNamed(page!, 'Harbour')
    expect(harbourRow).toMatchObject({
      state: 'incomplete', expected: 5, saved: 3, classified: 2, unresolved: 1, active: 3,
      first_useful_at: '2026-12-08T08:04:00.000Z', last_useful_at: '2026-12-16T09:10:00.000Z',
    })
    const harbourEvidence = await readAnswerEvidence({ accountId: WORK, clientId: harbour }, WEEK)
    expect(harbourRow.first_useful_at).toBe(harbourEvidence?.first?.recordedAt ?? null)
    expect(harbourRow.last_useful_at).toBe(harbourEvidence?.latest?.recordedAt ?? null)

    expect(rowNamed(page!, 'Orchid')).toMatchObject({ state: 'absent', expected: 2, saved: 0, classified: 0, unresolved: 0 })
    expect(rowNamed(page!, 'Acme')).toMatchObject({ state: 'configure', active: 0, expected: null })
    expect(rowNamed(page!, 'Legacy Answer')).toMatchObject({
      state: 'answer', expected: null, saved: null, classified: null, unresolved: null,
      last_useful_at: '2026-12-15T08:35:00.000Z',
    })
    expect(rowNamed(page!, 'Blank')).toMatchObject({ state: 'ready', first_useful_at: null, last_useful_at: null })
    expect(rowNamed(page!, 'Declined')).toMatchObject({ state: 'existing', first_useful_at: null })
    expect(rowNamed(page!, 'Conflicted')).toMatchObject({ first_useful_at: null, last_useful_at: null })
    expect(rowNamed(page!, 'Superseded')).toMatchObject({ first_useful_at: null, last_useful_at: null })
    expect(rowNamed(page!, 'Negative')).toMatchObject({ state: 'answer' })

    const facts = (patch: Partial<MonitoringFacts> = {}): MonitoringFacts => ({
      week: WEEK,
      setup: { active: 2, contextConfirmed: true, canEditPrompts: false, unfinishedOnboarding: false } satisfies MonitoringSetup,
      availability: { canStart: true, reasons: [], action: 'start' } satisfies PulseAvailability,
      currentCanonicalId: null, run: null,
      evidence: { first: null, latest: null, current: null },
      ...patch,
    })
    const currentRef: AnswerRef = {
      observationId: harbourEvidence!.current!.observationId, week: WEEK, runId: canonical,
      recordedAt: '2026-12-16T09:10:00.000Z',
    }
    const previousRef: AnswerRef = {
      observationId: harbourEvidence!.first!.observationId, week: PREV_WEEK, runId: null,
      recordedAt: '2026-12-08T08:04:00.000Z',
    }
    const harbourFacts = facts({
      setup: { active: 3, contextConfirmed: true, canEditPrompts: false, unfinishedOnboarding: false },
      currentCanonicalId: canonical,
      run: {
        id: canonical, week: WEEK, purpose: 'canonical',
        coverage: coverageFromCounts({ expected: 5, succeeded: 3, failed: 2, pending: 0, blocked: 0, absent: 0, classified: 2, mentioned: 1 }),
      },
      evidence: { first: previousRef, latest: currentRef, current: currentRef } satisfies AnswerEvidence,
    })
    expect(harbourRow.state).toBe(deriveMonitoringGuidance(harbourFacts).state)
    expect(rowNamed(page!, 'Orchid').state).toBe(deriveMonitoringGuidance(facts({
      setup: { active: 1, contextConfirmed: true, canEditPrompts: false, unfinishedOnboarding: false },
      currentCanonicalId: orchidRun,
      run: {
        id: orchidRun, week: WEEK, purpose: 'canonical',
        coverage: coverageFromCounts({ expected: 2, succeeded: 0, failed: 0, pending: 0, blocked: 0, absent: 2, classified: 0, mentioned: 0 }),
      },
    })).state)
  })

  it('counts the weekly allowance once outside the page filter', async () => {
    vi.stubEnv('PULSE_USER_ANSWERS_PER_WEEK', '10')
    await seedAccount(BUDGET)
    const ready = brandId(1, 'e')
    const blocked = brandId(2, 'e')
    const offReserve = brandId(3, 'e')
    const offRetest = brandId(4, 'e')
    const outreach = brandId(5, 'e')
    const recheck = brandId(6, 'e')
    await seedBrand({ id: ready, accountId: BUDGET, name: 'Ready Three', createdAt: '2026-12-22T00:00:00Z' })
    await seedBrand({ id: blocked, accountId: BUDGET, name: 'Blocked Four', createdAt: '2026-12-21T00:00:00Z' })
    for (let i = 0; i < 23; i++) {
      await seedBrand({ id: brandId(i, 'f'), accountId: BUDGET, name: `Dummy ${i}`, createdAt: '2026-12-20T00:00:00Z' })
    }
    await seedBrand({ id: offReserve, accountId: BUDGET, name: 'Off Reserve', createdAt: '2026-12-01T00:00:00Z' })
    await seedBrand({ id: offRetest, accountId: BUDGET, name: 'Off Retest', createdAt: '2026-12-01T00:00:01Z' })
    await seedBrand({ id: outreach, accountId: BUDGET, name: 'Outreach', createdAt: '2026-12-01T00:00:02Z' })
    await seedBrand({ id: recheck, accountId: BUDGET, name: 'Recheck', createdAt: '2026-12-01T00:00:03Z' })
    await seedPrompts(ready, 3)
    await seedPrompts(blocked, 4)
    await seedRun({ accountId: BUDGET, clientId: offReserve, purpose: 'canonical', items: 40, reservedUnits: 4 })
    await seedRun({ accountId: BUDGET, clientId: offRetest, purpose: 'retest', items: 3 })
    await seedRun({ accountId: BUDGET, clientId: outreach, purpose: 'outreach', items: 20 })
    await seedRun({ accountId: BUDGET, clientId: recheck, purpose: 'recheck', items: 20 })

    const page1 = await readActivationHealth(query(BUDGET, 1), NOW)
    expect(page1?.hasMore).toBe(true)
    expect(rowNamed(page1!, 'Ready Three')).toMatchObject({ state: 'ready', reason: null, active: 3 })
    expect(rowNamed(page1!, 'Blocked Four')).toMatchObject({ state: 'blocked', reason: 'quota_exceeded', active: 4 })
    const searched = await readActivationHealth(query(BUDGET, 1, 'Ready Three'), NOW)
    expect(searched?.rows).toHaveLength(1)
    expect(rowNamed(searched!, 'Ready Three').state).toBe('ready')
    const page2 = await readActivationHealth(query(BUDGET, 2), NOW)
    expect(page2?.rows.some(row => row.brand === 'Off Reserve')).toBe(true)
    expect(rowNamed((await readActivationHealth(query(BUDGET, 1), NOW))!, 'Ready Three').state).toBe('ready')

    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '0')
    expect(rowNamed((await readActivationHealth(query(BUDGET, 1, 'Ready Three'), NOW))!, 'Ready Three'))
      .toMatchObject({ state: 'blocked', reason: 'paused' })
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')

    await seedAccount(FREE, { plan: 'basic', stripe_subscription_id: null })
    await seedBrand({ id: brandId(1, '1'), accountId: FREE, name: 'Zero Platforms' })
    await seedPrompts(brandId(1, '1'), 2)
    expect(rowNamed((await readActivationHealth(query(FREE), NOW))!, 'Zero Platforms'))
      .toMatchObject({ state: 'blocked', reason: 'no_models' })

    await seedAccount(EXPIRED, {
      plan: 'basic', stripe_subscription_id: null, override_plan: 'pro', override_expires_at: '2020-01-01T00:00:00Z',
    })
    await seedBrand({ id: brandId(1, '2'), accountId: EXPIRED, name: 'Expired Override' })
    await seedPrompts(brandId(1, '2'), 2)
    expect(rowNamed((await readActivationHealth(query(EXPIRED), NOW))!, 'Expired Override'))
      .toMatchObject({ state: 'blocked', reason: 'no_models' })

    await seedAccount(DISPATCH)
    await seedBrand({ id: brandId(1, '3'), accountId: DISPATCH, name: 'Dispatch' })
    const dispatchPrompt = await seedPrompt({ clientId: brandId(1, '3') })
    await seedPrompt({ clientId: brandId(1, '3') })
    await seedDispatch(DISPATCH, brandId(1, '3'), dispatchPrompt)
    expect(rowNamed((await readActivationHealth(query(DISPATCH), NOW))!, 'Dispatch').state).toBe('existing')

    await seedAccount(DECLINE)
    await seedBrand({ id: brandId(1, '4'), accountId: DECLINE, name: 'Legacy Decline' })
    await seedPrompts(brandId(1, '4'), 2)
    await seedLegacy({ clientId: brandId(1, '4'), answer: '   ', outcome: 'declined', mentioned: null, status: 'unknown' })
    expect(rowNamed((await readActivationHealth(query(DECLINE), NOW))!, 'Legacy Decline').state).toBe('existing')

    vi.unstubAllEnvs()
    vi.stubEnv('FEATURE_PULSE_ATTEMPTS', '1')
    await seedAccount(SETUP)
    await seedBrand({ id: brandId(1, '5'), accountId: SETUP, name: 'Resume', createdAt: '2026-12-24T00:00:00Z' })
    await seedBrand({ id: brandId(2, '5'), accountId: SETUP, name: 'Configure Zero', createdAt: '2026-12-23T00:00:00Z' })
    await seedBrand({ id: brandId(3, '5'), accountId: SETUP, name: 'Fifty', createdAt: '2026-12-22T00:00:00Z' })
    await seedBrand({ id: brandId(4, '5'), accountId: SETUP, name: 'Fifty One', createdAt: '2026-12-21T00:00:00Z' })
    await seedOnboarding(brandId(1, '5'), SETUP, 'pending')
    await seedOnboarding(brandId(2, '5'), SETUP, 'ready')
    await seedPrompts(brandId(3, '5'), 50)
    await seedPrompts(brandId(4, '5'), 51)
    const setupPage = await readActivationHealth(query(SETUP), NOW)
    expect(rowNamed(setupPage!, 'Resume').state).toBe('resume')
    expect(rowNamed(setupPage!, 'Configure Zero').state).toBe('configure')
    expect(rowNamed(setupPage!, 'Fifty').state).toBe('ready')
    expect(rowNamed(setupPage!, 'Fifty One').state).toBe('configure')
  })

  it('isolates row failures without concealing shared outages', async () => {
    vi.stubEnv('PULSE_USER_ANSWERS_PER_WEEK', '10')
    await seedAccount(ACCOUNT)
    const usable = brandId(1, '9')
    const mismatch = brandId(2, '9')
    const reservedBad = brandId(3, '9')
    await seedBrand({ id: usable, accountId: ACCOUNT, name: 'Usable', createdAt: '2026-12-20T00:00:00Z' })
    await seedBrand({ id: mismatch, accountId: ACCOUNT, name: 'Mismatch', createdAt: '2026-12-19T00:00:00Z' })
    await seedBrand({ id: reservedBad, accountId: ACCOUNT, name: 'Reserved Bad', createdAt: '2026-12-18T00:00:00Z' })
    await seedPrompts(usable, 2)
    await seedPrompts(mismatch, 2)
    await seedPrompts(reservedBad, 2)
    const mismatchRun = await seedRun({ accountId: ACCOUNT, clientId: mismatch, items: 2, reservedUnits: 2 })
    await seedItem({ runId: mismatchRun, accountId: ACCOUNT, clientId: mismatch, status: 'succeeded' })
    await seedRun({ accountId: ACCOUNT, clientId: reservedBad, items: { nope: true }, reservedUnits: 1 })

    const page = await readActivationHealth(query(ACCOUNT), NOW)
    expect(rowNamed(page!, 'Usable').state).toBe('ready')
    expect(rowNamed(page!, 'Mismatch')).toMatchObject({
      state: 'unavailable', reason: 'unknown', active: null, expected: null, saved: null,
      classified: null, unresolved: null, first_useful_at: null, last_useful_at: null,
    })
    expect(rowNamed(page!, 'Reserved Bad')).toMatchObject({ state: 'unavailable', reason: 'unknown', active: null })
    const serialized = JSON.stringify(page)
    expect(serialized).not.toContain(SECRET_ANSWER)
    expect(serialized).not.toContain(SECRET_QUESTION)
    expect(serialized).not.toContain(BILLING)
    expect(serialized).not.toContain(SECRET_ERROR)
    expect(serialized).not.toMatch(/raw_answer|stripe_subscription|error_code/)
    expect(lastStatement().text).toMatch(/^\s*(with|select)\b/i)
    expect(lastStatement().text).not.toMatch(/\b(insert|update|delete|truncate)\b/i)

    await seedRun({ accountId: ACCOUNT, clientId: usable, purpose: 'retest', items: { nope: true } })
    await expect(readActivationHealth(query(ACCOUNT), NOW)).rejects.toThrow('PULSE_BUDGET_UNAVAILABLE')

    vi.stubEnv('PULSE_USER_ANSWERS_PER_WEEK', 'nope')
    await expect(readActivationHealth(query(ACCOUNT), NOW)).rejects.toThrow('PULSE_BUDGET_UNAVAILABLE')
    vi.stubEnv('PULSE_USER_ANSWERS_PER_WEEK', '10')

    const real = state.pg!
    state.pg = { query: vi.fn().mockRejectedValue(new Error('database unavailable')) } as unknown as PGlite
    try {
      await expect(readActivationHealth(query(ACCOUNT), NOW)).rejects.toThrow('database unavailable')
    } finally {
      state.pg = real
    }
  })

  it('fails closed when brand rows or key count cannot be trusted', async () => {
    await seedAccount(ACCOUNT)
    await seedBrand({ id: brandId(1), accountId: ACCOUNT, name: 'Ok' })
    expect((await readActivationHealth(query(ACCOUNT), NOW))?.rows).toHaveLength(1)
    const real = state.pg!
    const account = {
      plan: 'basic', status: 'active', stripe_subscription_id: BILLING,
      trial_ends_at: null, override_plan: null, override_expires_at: null,
    }
    const base = {
      account_exists: true, account, reserved_units: 0, unreserved_units: 0, unreserved_invalid: 0,
    }
    try {
      for (const row of [
        { ...base, key_count: 0, brands: { nope: true } },
        { ...base, key_count: 0, brands: '{' },
        { ...base, key_count: 0, brands: null },
        { ...base, key_count: 'nope', brands: [] },
        { ...base, key_count: 1.5, brands: [] },
        { ...base, key_count: -1, brands: [] },
      ]) {
        state.pg = { query: vi.fn().mockResolvedValue({ rows: [row] }) } as unknown as PGlite
        await expect(readActivationHealth(query(ACCOUNT), NOW)).rejects.toThrow('DIRECTORY_UNAVAILABLE')
      }
    } finally {
      state.pg = real
    }
  })

  it('expands usable answers only for the selected page', async () => {
    await seedAccount(ACCOUNT)
    await exec(`
      insert into clients(id, account_id, brand_name, status, created_at)
      select ('a0000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, $1, 'Plan Brand ' || g, 'active',
        timestamptz '2026-12-20 00:00:00+00' - (g || ' seconds')::interval
      from generate_series(1, 100) g
    `, [ACCOUNT])
    await exec(`
      insert into prompt_bank(id, client_id, question, language, market, is_active, purpose)
      select gen_random_uuid(), id, 'Question', 'en', 'HK', true, 'monitor' from clients where account_id = $1
    `, [ACCOUNT])
    await exec(`
      insert into pulse_metrics(
        id, client_id, prompt_id, platform, question, raw_answer, scan_week, created_at,
        brand_mentioned, classification_status, classifier_method, collection_outcome
      )
      select gen_random_uuid(), c.id, p.id, 'p' || n, 'Question', 'Usable answer ' || n, $2,
        timestamptz '2026-12-14 10:00:00+00' + (n || ' seconds')::interval,
        true, 'classified', 'fixture', 'answered'
      from clients c
      join prompt_bank p on p.client_id = c.id
      cross join generate_series(1, 100) n
      where c.account_id = $1
    `, [ACCOUNT, WEEK])
    const counted = await exec(
      'select (select count(*)::int from clients where account_id=$1) as brands, (select count(*)::int from pulse_usable_answers where account_id=$1) as usable',
      [ACCOUNT],
    )
    expect(counted.rows[0]).toEqual({ brands: 100, usable: 10000 })

    state.statements = []
    const page = await readActivationHealth(query(ACCOUNT), NOW)
    expect(statementCount()).toBe(1)
    expect(page?.rows).toHaveLength(25)
    expect(page?.hasMore).toBe(true)
    expect(page?.rows.every(row => row.account_id === ACCOUNT)).toBe(true)

    const { text, values } = lastStatement()
    const explained = await exec(`explain (analyze, format json) ${text}`, values)
    const windows = planNodes(explainPlan(explained.rows[0] as Record<string, unknown>))
      .filter(node => node['Node Type'] === 'WindowAgg')
      .map(node => ({ rows: node['Actual Rows'] ?? 0, loops: node['Actual Loops'] ?? 0 }))
    const evidenceWindows = windows.filter(window => window.rows >= 50)
    expect(windows.every(window => window.rows <= 100)).toBe(true)
    expect(evidenceWindows).toEqual([
      { rows: 100, loops: 25 },
      { rows: 100, loops: 25 },
      { rows: 100, loops: 25 },
    ])
  }, 30_000)
})
