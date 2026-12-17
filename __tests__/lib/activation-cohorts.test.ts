import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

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

import { cohortRates, decodeActivationCohorts } from '@/lib/admin/activation-cohorts-model'
import { readActivationCohorts } from '@/lib/telemetry/activation-cohorts'

const ACCOUNT = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const EMPTY = '33333333-3333-4333-8333-333333333333'
const UNKNOWN = '99999999-9999-4999-8999-999999999999'
const OBSERVED = new Date('2026-12-14T00:00:00.000Z')
const WEEK = '2026-11-30'
const OLD_WEEK = '2026-10-12'
const NEW_WEEK = '2026-12-07'
const EVIDENCE_WEEK = '2026-11-23'
const EMPTY_WEEK = '2026-11-16'
const SECRET_ANSWER = 'secret-answer-text'
const SECRET_QUESTION = 'secret-question-text'
const SECRET_ERROR = 'provider-error-SECRET'
const BILLING = 'sub_secret_billing'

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
function atWeek(week: string, hours = 0) {
  const date = new Date(`${week}T00:00:00.000Z`)
  date.setUTCHours(date.getUTCHours() + hours)
  return date.toISOString()
}
function weekRow(rows: Awaited<ReturnType<typeof readActivationCohorts>>, week: string) {
  const row = rows?.find(entry => entry.week === week)
  expect(row).toBeDefined()
  return row!
}

async function seedAccount(id: string) {
  await exec(
    'insert into accounts(id, plan, status, stripe_subscription_id) values ($1,$2,$3,$4)',
    [id, 'basic', 'active', BILLING],
  )
}

async function seedBrand(input: {
  id: string; accountId: string; name: string; status?: string; createdAt?: string
}) {
  await exec(
    'insert into clients(id, account_id, brand_name, status, created_at) values ($1,$2,$3,$4,$5)',
    [input.id, input.accountId, input.name, input.status ?? 'active', input.createdAt ?? atWeek(WEEK)],
  )
}

async function seedPrompt(clientId: string, question = SECRET_QUESTION) {
  const id = crypto.randomUUID()
  await exec(
    'insert into prompt_bank(id, client_id, question, language, market, is_active, purpose) values ($1,$2,$3,$4,$5,$6,$7)',
    [id, clientId, question, 'en', 'HK', true, 'monitor'],
  )
  return id
}

async function seedLegacy(input: {
  clientId: string; at: string; week?: string; mentioned?: boolean | null
  status?: string; outcome?: string; method?: string; answer?: string | null
  question?: string; platform?: string
}) {
  const promptId = await seedPrompt(input.clientId, input.question ?? SECRET_QUESTION)
  await exec(
    `insert into pulse_metrics
      (id, client_id, prompt_id, platform, question, raw_answer, scan_week, created_at, brand_mentioned,
       classification_status, classifier_method, collection_outcome)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      crypto.randomUUID(), input.clientId, promptId, input.platform ?? 'gemini',
      input.question ?? SECRET_QUESTION,
      input.answer === undefined ? SECRET_ANSWER : input.answer,
      input.week ?? WEEK, input.at,
      input.mentioned === undefined ? true : input.mentioned,
      input.status ?? 'classified', input.method ?? 'fixture',
      input.outcome ?? 'answered',
    ],
  )
}

async function seedRun(input: {
  id?: string; accountId: string; clientId: string; week?: string; purpose?: string
  items?: number | unknown; createdAt?: string
}) {
  const id = input.id ?? crypto.randomUUID()
  const items = typeof input.items === 'number' ? Array.from({ length: input.items }, () => ({})) : input.items
  const manifest = items === undefined ? {} : { items }
  await exec(
    `insert into pulse_runs(id, account_id, client_id, scan_week, purpose, manifest, created_at)
     values ($1,$2,$3,$4,$5,$6::jsonb,$7)`,
    [
      id, input.accountId, input.clientId, input.week ?? WEEK, input.purpose ?? 'canonical',
      JSON.stringify(manifest), input.createdAt ?? atWeek(WEEK, 2),
    ],
  )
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
  const promptId = input.promptId ?? (input.metric ? await seedPrompt(input.clientId) : crypto.randomUUID())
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
        'succeeded',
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
        input.week ?? WEEK, input.at ?? atWeek(WEEK, 3),
        input.mentioned ?? true, classified, input.method ?? 'fixture',
        input.outcome ?? 'answered', itemId,
      ],
    )
  }
  return { itemId, promptId }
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
    create index pulse_runs_scope on pulse_runs(account_id, client_id, scan_week);
    create unique index pulse_run_canonical_week on pulse_runs(client_id, scan_week) where purpose = 'canonical';
  `)
  await db.exec(readFileSync('supabase/migrations/032_pulse_metrics_indexes.sql', 'utf8'))
  await db.exec(readFileSync('supabase/migrations/119_pulse_mention_conflicts.sql', 'utf8'))
  await db.exec(readFileSync('supabase/migrations/123_pulse_usable_answers.sql', 'utf8'))
})
afterAll(async () => { await state.pg?.close() })
beforeEach(async () => {
  state.statements = []
  await pg().exec('truncate accounts cascade')
})

describe('readActivationCohorts', () => {
  it('uses mature creation weeks and retained account membership', async () => {
    await seedAccount(ACCOUNT)
    await seedAccount(OTHER)
    await seedAccount(EMPTY)
    await seedBrand({ id: brandId(1), accountId: ACCOUNT, name: 'Active One', createdAt: atWeek(WEEK, 1) })
    await seedBrand({ id: brandId(2), accountId: ACCOUNT, name: 'Active Two', createdAt: atWeek(WEEK, 2) })
    await seedBrand({ id: brandId(3), accountId: ACCOUNT, name: 'Inactive', status: 'inactive', createdAt: atWeek(WEEK, 3) })
    await seedBrand({ id: brandId(4), accountId: ACCOUNT, name: 'Deferred', status: 'deferred', createdAt: atWeek(WEEK, 4) })
    await seedBrand({ id: brandId(5), accountId: ACCOUNT, name: 'Blocked', status: 'blocked', createdAt: atWeek(WEEK, 5) })
    await seedBrand({ id: brandId(6), accountId: ACCOUNT, name: 'Too New', createdAt: atWeek(NEW_WEEK, 1) })
    await seedBrand({ id: brandId(7, 'b'), accountId: OTHER, name: 'Foreign Twin', createdAt: atWeek(WEEK, 6) })
    await seedBrand({ id: brandId(8), accountId: ACCOUNT, name: 'Oldest Eligible', createdAt: atWeek(OLD_WEEK, 1) })

    const rows = await readActivationCohorts(ACCOUNT, OBSERVED)
    expect(rows?.map(row => row.week)).toEqual([WEEK, OLD_WEEK])
    expect(weekRow(rows, WEEK).brands).toBe(5)
    expect(weekRow(rows, OLD_WEEK).brands).toBe(1)
    expect(rows?.some(row => row.week === NEW_WEEK)).toBe(false)
    expect(JSON.stringify(rows)).not.toContain('Foreign Twin')
    expect(JSON.stringify(rows)).not.toContain(OTHER)

    expect(await readActivationCohorts(UNKNOWN, OBSERVED)).toBeNull()
    expect(await readActivationCohorts(EMPTY, OBSERVED)).toEqual([])
  })

  it('counts first useful answers in the half-open 168-hour window', async () => {
    await seedAccount(ACCOUNT)
    const plus1 = brandId(1)
    const plus3 = brandId(2)
    const plus168 = brandId(3)
    const never = brandId(4)
    await seedBrand({ id: plus1, accountId: ACCOUNT, name: 'Plus One', createdAt: atWeek(WEEK) })
    await seedBrand({ id: plus3, accountId: ACCOUNT, name: 'Plus Three', createdAt: atWeek(WEEK) })
    await seedBrand({ id: plus168, accountId: ACCOUNT, name: 'Plus 168', createdAt: atWeek(WEEK) })
    await seedBrand({ id: never, accountId: ACCOUNT, name: 'Never', createdAt: atWeek(WEEK) })
    await seedLegacy({ clientId: plus1, at: atWeek(WEEK, 1), week: WEEK })
    await seedLegacy({ clientId: plus3, at: atWeek(WEEK, 3), week: WEEK })
    await seedLegacy({ clientId: plus168, at: atWeek(WEEK, 168), week: NEW_WEEK })

    const negative = brandId(1, 'c')
    const retest = brandId(2, 'c')
    const outreach = brandId(3, 'c')
    const recheck = brandId(4, 'c')
    const declined = brandId(5, 'c')
    const noOverview = brandId(6, 'c')
    const conflicted = brandId(7, 'c')
    const blank = brandId(8, 'c')
    const unclassified = brandId(9, 'c')
    await seedBrand({ id: negative, accountId: ACCOUNT, name: 'Quiet Brand', createdAt: atWeek(EVIDENCE_WEEK) })
    await seedBrand({ id: retest, accountId: ACCOUNT, name: 'Retest Only', createdAt: atWeek(EVIDENCE_WEEK) })
    await seedBrand({ id: outreach, accountId: ACCOUNT, name: 'Outreach Only', createdAt: atWeek(EVIDENCE_WEEK) })
    await seedBrand({ id: recheck, accountId: ACCOUNT, name: 'Recheck Only', createdAt: atWeek(EVIDENCE_WEEK) })
    await seedBrand({ id: declined, accountId: ACCOUNT, name: 'Declined', createdAt: atWeek(EVIDENCE_WEEK) })
    await seedBrand({ id: noOverview, accountId: ACCOUNT, name: 'No Overview', createdAt: atWeek(EVIDENCE_WEEK) })
    await seedBrand({ id: conflicted, accountId: ACCOUNT, name: 'Conflicted', createdAt: atWeek(EVIDENCE_WEEK) })
    await seedBrand({ id: blank, accountId: ACCOUNT, name: 'Blank', createdAt: atWeek(EVIDENCE_WEEK) })
    await seedBrand({ id: unclassified, accountId: ACCOUNT, name: 'Unclassified', createdAt: atWeek(EVIDENCE_WEEK) })
    await seedLegacy({
      clientId: negative, at: atWeek(EVIDENCE_WEEK, 1), week: EVIDENCE_WEEK,
      mentioned: false, method: 'fixture', answer: 'The market is competitive.',
    })
    const retestRun = await seedRun({
      accountId: ACCOUNT, clientId: retest, purpose: 'retest', items: 1,
      week: EVIDENCE_WEEK, createdAt: atWeek(EVIDENCE_WEEK, 2),
    })
    await seedItem({
      runId: retestRun, accountId: ACCOUNT, clientId: retest, status: 'succeeded',
      metric: true, at: atWeek(EVIDENCE_WEEK, 2), week: EVIDENCE_WEEK,
    })
    const outreachRun = await seedRun({
      accountId: ACCOUNT, clientId: outreach, purpose: 'outreach', items: 1,
      week: EVIDENCE_WEEK, createdAt: atWeek(EVIDENCE_WEEK, 2),
    })
    await seedItem({
      runId: outreachRun, accountId: ACCOUNT, clientId: outreach, status: 'succeeded',
      metric: true, at: atWeek(EVIDENCE_WEEK, 2), week: EVIDENCE_WEEK,
    })
    const recheckRun = await seedRun({
      accountId: ACCOUNT, clientId: recheck, purpose: 'recheck', items: 1,
      week: EVIDENCE_WEEK, createdAt: atWeek(EVIDENCE_WEEK, 2),
    })
    await seedItem({
      runId: recheckRun, accountId: ACCOUNT, clientId: recheck, status: 'succeeded',
      metric: true, at: atWeek(EVIDENCE_WEEK, 2), week: EVIDENCE_WEEK,
    })
    await seedLegacy({
      clientId: declined, at: atWeek(EVIDENCE_WEEK, 2), week: EVIDENCE_WEEK,
      answer: '   ', outcome: 'declined', mentioned: null, status: 'unknown',
    })
    const absentRun = await seedRun({
      accountId: ACCOUNT, clientId: noOverview, items: 1,
      week: EVIDENCE_WEEK, createdAt: atWeek(EVIDENCE_WEEK, 2),
    })
    await seedItem({ runId: absentRun, accountId: ACCOUNT, clientId: noOverview, status: 'absent' })
    await seedLegacy({
      clientId: conflicted, at: atWeek(EVIDENCE_WEEK, 2), week: EVIDENCE_WEEK,
      mentioned: false, method: 'literal-absence',
      answer: 'Conflicted showed up in the overview.',
    })
    await seedLegacy({
      clientId: blank, at: atWeek(EVIDENCE_WEEK, 2), week: EVIDENCE_WEEK,
      answer: '   ', mentioned: null, status: 'unknown',
    })
    await seedLegacy({
      clientId: unclassified, at: atWeek(EVIDENCE_WEEK, 2), week: EVIDENCE_WEEK,
      status: 'unknown', mentioned: true,
    })

    await seedBrand({ id: brandId(1, 'd'), accountId: ACCOUNT, name: 'Empty A', createdAt: atWeek(EMPTY_WEEK) })
    await seedBrand({ id: brandId(2, 'd'), accountId: ACCOUNT, name: 'Empty B', createdAt: atWeek(EMPTY_WEEK) })

    const rows = await readActivationCohorts(ACCOUNT, OBSERVED)
    expect(weekRow(rows, WEEK)).toMatchObject({ brands: 4, usefulWithin7d: 2, medianHours: 2 })
    expect(weekRow(rows, EVIDENCE_WEEK)).toMatchObject({ brands: 9, usefulWithin7d: 1, medianHours: 1 })
    expect(weekRow(rows, EMPTY_WEEK)).toMatchObject({ brands: 2, usefulWithin7d: 0, medianHours: null })
  })

  it('reconciles missing starts, maturing runs and completed all-absent outcomes', async () => {
    await seedAccount(ACCOUNT)
    const emptyOnly = brandId(1, 'e')
    const maturing = brandId(2, 'e')
    const allAbsent = brandId(3, 'e')
    const partial = brandId(4, 'e')
    const laterRetest = brandId(5, 'e')
    const noRun = brandId(6, 'e')
    const malformed = brandId(7, 'e')
    const malformedThenValid = brandId(8, 'e')
    const matureZeroA = brandId(1, 'f')
    const matureZeroB = brandId(2, 'f')
    await seedBrand({ id: emptyOnly, accountId: ACCOUNT, name: 'Empty Manifest', createdAt: atWeek(WEEK) })
    await seedBrand({ id: maturing, accountId: ACCOUNT, name: 'Still Maturing', createdAt: atWeek(WEEK) })
    await seedBrand({ id: allAbsent, accountId: ACCOUNT, name: 'All Absent', createdAt: atWeek(WEEK) })
    await seedBrand({ id: partial, accountId: ACCOUNT, name: 'Partial Run', createdAt: atWeek(WEEK) })
    await seedBrand({ id: laterRetest, accountId: ACCOUNT, name: 'Later Retest', createdAt: atWeek(WEEK) })
    await seedBrand({ id: noRun, accountId: ACCOUNT, name: 'No Run', createdAt: atWeek(WEEK) })
    await seedBrand({ id: malformed, accountId: ACCOUNT, name: 'Malformed', createdAt: atWeek(WEEK) })
    await seedBrand({ id: malformedThenValid, accountId: ACCOUNT, name: 'Malformed Then Valid', createdAt: atWeek(WEEK) })
    await seedBrand({ id: matureZeroA, accountId: ACCOUNT, name: 'Zero Mature A', createdAt: atWeek(EMPTY_WEEK) })
    await seedBrand({ id: matureZeroB, accountId: ACCOUNT, name: 'Zero Mature B', createdAt: atWeek(EMPTY_WEEK) })

    await seedRun({ accountId: ACCOUNT, clientId: emptyOnly, items: [], createdAt: atWeek(WEEK, 2) })

    const maturingRun = await seedRun({
      accountId: ACCOUNT, clientId: maturing, items: 2, createdAt: '2026-12-13T00:00:00.000Z',
    })
    await seedItem({ runId: maturingRun, accountId: ACCOUNT, clientId: maturing, status: 'absent', platform: 'gpt-4o' })
    await seedItem({ runId: maturingRun, accountId: ACCOUNT, clientId: maturing, status: 'absent', platform: 'gemini-flash' })

    const absentRun = await seedRun({
      accountId: ACCOUNT, clientId: allAbsent, items: 2, createdAt: atWeek(WEEK, 2),
    })
    await seedItem({ runId: absentRun, accountId: ACCOUNT, clientId: allAbsent, status: 'absent', platform: 'gpt-4o' })
    await seedItem({ runId: absentRun, accountId: ACCOUNT, clientId: allAbsent, status: 'absent', platform: 'gemini-flash' })

    const partialRun = await seedRun({
      accountId: ACCOUNT, clientId: partial, items: 2, createdAt: atWeek(WEEK, 2),
    })
    await seedItem({
      runId: partialRun, accountId: ACCOUNT, clientId: partial, status: 'succeeded',
      mentioned: true, platform: 'gpt-4o',
    })
    await seedItem({ runId: partialRun, accountId: ACCOUNT, clientId: partial, status: 'failed', platform: 'gemini-flash' })
    const ignoredRetest = await seedRun({
      accountId: ACCOUNT, clientId: partial, purpose: 'retest', items: 2,
      createdAt: '2026-12-10T00:00:00.000Z',
    })
    await seedItem({ runId: ignoredRetest, accountId: ACCOUNT, clientId: partial, status: 'succeeded', platform: 'retest-a' })
    await seedItem({ runId: ignoredRetest, accountId: ACCOUNT, clientId: partial, status: 'succeeded', platform: 'retest-b' })

    const completedRun = await seedRun({
      accountId: ACCOUNT, clientId: laterRetest, items: 1, createdAt: atWeek(WEEK, 2),
    })
    await seedItem({
      runId: completedRun, accountId: ACCOUNT, clientId: laterRetest, status: 'succeeded',
      mentioned: true, platform: 'gpt-4o',
    })
    const later = await seedRun({
      accountId: ACCOUNT, clientId: laterRetest, purpose: 'retest', items: 1,
      createdAt: '2026-12-10T00:00:00.000Z',
    })
    await seedItem({ runId: later, accountId: ACCOUNT, clientId: laterRetest, status: 'succeeded', platform: 'retest' })

    await seedRun({
      accountId: ACCOUNT, clientId: malformed, items: { nope: true }, createdAt: atWeek(WEEK, 2),
    })

    await seedRun({
      accountId: ACCOUNT, clientId: malformedThenValid, items: { nope: true }, createdAt: atWeek(WEEK, 1),
    })
    const laterValid = await seedRun({
      accountId: ACCOUNT, clientId: malformedThenValid, items: 2,
      week: NEW_WEEK, createdAt: atWeek(WEEK, 4),
    })
    await seedItem({
      runId: laterValid, accountId: ACCOUNT, clientId: malformedThenValid, status: 'succeeded',
      mentioned: true, platform: 'gpt-4o',
    })
    await seedItem({
      runId: laterValid, accountId: ACCOUNT, clientId: malformedThenValid, status: 'failed',
      platform: 'gemini-flash',
    })

    const rows = await readActivationCohorts(ACCOUNT, OBSERVED)
    const row = weekRow(rows, WEEK)
    expect(row).toEqual({
      week: WEEK,
      brands: 8,
      usefulWithin7d: 0,
      medianHours: null,
      noStart: 2,
      matureRuns: 5,
      maturingRuns: 1,
      completed: 2,
      allAbsent: 1,
      pending: 0,
      partial: 1,
      failed: 0,
      blocked: 0,
      unknown: 2,
    })
    expect(row.brands).toBe(row.noStart + row.matureRuns + row.maturingRuns)
    expect(row.completed + row.pending + row.partial + row.failed + row.blocked + row.unknown).toBe(row.matureRuns)
    expect(row.allAbsent).toBeLessThanOrEqual(row.completed)
    expect(cohortRates(row).completion).toBeNull()

    const zeroMature = weekRow(rows, EMPTY_WEEK)
    expect(zeroMature).toMatchObject({ brands: 2, noStart: 2, matureRuns: 0, maturingRuns: 0, unknown: 0 })
    expect(cohortRates(zeroMature).completion).toBeNull()
  })

  it('uses one scoped set-based read and handles failures', async () => {
    await seedAccount(ACCOUNT)
    await seedAccount(OTHER)
    const usable = brandId(1, '9')
    const malformed = brandId(2, '9')
    const foreign = brandId(3, 'b')
    await seedBrand({ id: usable, accountId: ACCOUNT, name: 'Usable', createdAt: atWeek(WEEK) })
    await seedBrand({ id: malformed, accountId: ACCOUNT, name: 'Malformed', createdAt: atWeek(WEEK) })
    await seedBrand({ id: foreign, accountId: OTHER, name: 'Foreign Twin', createdAt: atWeek(WEEK) })
    const completed = await seedRun({ accountId: ACCOUNT, clientId: usable, items: 2, createdAt: atWeek(WEEK, 2) })
    await seedItem({ runId: completed, accountId: ACCOUNT, clientId: usable, status: 'absent', platform: 'gpt-4o' })
    await seedItem({ runId: completed, accountId: ACCOUNT, clientId: usable, status: 'absent', platform: 'gemini-flash' })
    await seedRun({ accountId: ACCOUNT, clientId: malformed, items: { nope: true }, createdAt: atWeek(WEEK, 2) })
    const foreignRun = await seedRun({ accountId: OTHER, clientId: foreign, items: 1, createdAt: atWeek(WEEK, 2) })
    await seedItem({
      runId: foreignRun, accountId: OTHER, clientId: foreign, status: 'succeeded', mentioned: true,
    })

    state.statements = []
    const rows = await readActivationCohorts(ACCOUNT, OBSERVED)
    expect(statementCount()).toBe(1)
    expect(weekRow(rows, WEEK)).toMatchObject({
      brands: 2, matureRuns: 2, completed: 1, allAbsent: 1, unknown: 1, noStart: 0,
    })
    expect(cohortRates(weekRow(rows, WEEK)).completion).toBeNull()
    expect(decodeActivationCohorts({
      view: 'activation-cohorts',
      observedAt: OBSERVED.toISOString(),
      rows: rows!,
    })).toEqual({
      view: 'activation-cohorts',
      observedAt: OBSERVED.toISOString(),
      rows,
    })
    const serialized = JSON.stringify(rows)
    expect(serialized).not.toContain(SECRET_ANSWER)
    expect(serialized).not.toContain(SECRET_QUESTION)
    expect(serialized).not.toContain(BILLING)
    expect(serialized).not.toContain(SECRET_ERROR)
    expect(serialized).not.toContain('Foreign Twin')
    expect(serialized).not.toMatch(/raw_answer|stripe_subscription|error_code/)

    const { text, values } = lastStatement()
    expect(text).not.toContain(ACCOUNT)
    expect(text).not.toContain(OTHER)
    expect(values).toContain(ACCOUNT)
    expect(values).not.toContain(OTHER)
    expect(text).toMatch(/^\s*(with|select)\b/i)
    expect(text).not.toMatch(/\b(insert|update|delete|truncate)\b/i)
    expect(text).toMatch(/pulse_usable_answers/i)
    expect(text).toMatch(/purpose\s*=\s*'canonical'/i)

    const explained = await exec(`explain (analyze, format json) ${text}`, values)
    const plan = explainPlan(explained.rows[0] as Record<string, unknown>)
    const nodes = planNodes(plan)
    expect(nodes.length).toBeGreaterThan(0)
    expect(nodes.some(node => (node['Actual Rows'] ?? 0) > 0)).toBe(true)

    const real = state.pg!
    state.pg = { query: vi.fn().mockRejectedValue(new Error('database unavailable')) } as unknown as PGlite
    try {
      await expect(readActivationCohorts(ACCOUNT, OBSERVED)).rejects.toThrow('database unavailable')
    } finally {
      state.pg = real
    }
  })
})
