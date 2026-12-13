import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// The page-check store against local PostgreSQL with the real migrations.
const state = vi.hoisted(() => ({ pg: null as PGlite | null, statements: [] as { text: string; values: unknown[] }[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => {
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.reduce((result, part, index) => result + (index ? `$${index}` : '') + part, '')
    state.statements.push({ text, values })
    return { text, values, then: (resolve: (rows: unknown[]) => unknown, reject: (error: unknown) => unknown) =>
      state.pg!.query(text, values).then(result => result.rows).then(resolve, reject) }
  }
  return { db: () => sql }
})

import { db } from '@/lib/db'
import {
  citedUrlsForRun, claimPageCheckSlot, listRecentOutreachRuns, loadPageCheckContext, pageChecksThisWeek, upsertPageCheck, urlsNeedingCheck,
  type PageCheckRow,
} from '@/lib/outreach/page-check-store'
import { checkOutreachPages, sweepOutreachPageChecks } from '@/lib/outreach/page-checks'

const ACCOUNT = '10000000-0000-4000-8000-000000000001'
const OTHER_ACCOUNT = '10000000-0000-4000-8000-000000000002'
const CLIENT = '20000000-0000-4000-8000-000000000001'
const OTHER_CLIENT = '20000000-0000-4000-8000-000000000002'
const SCOPE = { accountId: ACCOUNT, clientId: CLIENT }
const NOW = new Date('2026-12-16T03:00:00Z')
const WEEK = '2026-12-14'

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
    create table client_domain_verifications(id uuid primary key default gen_random_uuid(),client_id uuid,account_id uuid,
      domain text,verified_at timestamptz);
    create table prompt_bank(id uuid primary key,client_id uuid references clients(id),question text,
      category text,language text,market text,is_active boolean default true,monitoring jsonb);
    create table pulse_metrics(id uuid primary key default gen_random_uuid(),client_id uuid references clients(id),
      prompt_id uuid constraint pulse_metrics_prompt_id_fkey references prompt_bank(id),platform text,question text,
      raw_answer text,scan_week date,created_at timestamptz default now(),brand_mentioned boolean,
      sentiment text,mention_position integer,competitors_mentioned text[]);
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
  await state.pg!.exec('truncate accounts cascade')
  for (const [account, client] of [[ACCOUNT, CLIENT], [OTHER_ACCOUNT, OTHER_CLIENT]]) {
    await state.pg!.query("insert into accounts(id,plan,status,stripe_subscription_id) values ($1,'pro','active','sub_fixture')", [account])
    await state.pg!.query("insert into clients(id,account_id,brand_name,domain,status,competitors) values ($1,$2,'Acme','acme.example','active','{}')", [client, account])
  }
  state.statements.length = 0
})
afterEach(() => vi.unstubAllEnvs())

let seq = 0
async function makeRun(opts: { accountId?: string; clientId?: string; purpose?: string; status?: string; updatedAt?: string; scanWeek?: string } = {}) {
  const { rows } = await state.pg!.query<{ id: string }>(
    `insert into pulse_runs(account_id,client_id,scan_week,manifest,purpose,status,updated_at)
     values ($1,$2,$3::date,'{}'::jsonb,$4,$5,$6::timestamptz) returning id`,
    [opts.accountId ?? ACCOUNT, opts.clientId ?? CLIENT, opts.scanWeek ?? WEEK, opts.purpose ?? 'outreach', opts.status ?? 'completed',
      opts.updatedAt ?? NOW.toISOString()])
  return rows[0].id
}
async function addAnswer(runId: string, opts: { citations: unknown; raw?: string; status?: string; accept?: boolean; accountId?: string; clientId?: string }) {
  const accountId = opts.accountId ?? ACCOUNT, clientId = opts.clientId ?? CLIENT
  seq++
  const { rows: [item] } = await state.pg!.query<{ id: string }>(
    `insert into pulse_run_items(run_id,account_id,client_id,prompt_snapshot_id,snapshot,platform,model_id,status,attempt_count,classification_status)
     values ($1,$2,$3,gen_random_uuid(),'{"question":"q"}'::jsonb,'gpt-4o',$4,$5,1,'classified') returning id`,
    [runId, accountId, clientId, `model-${seq}`, opts.status ?? 'succeeded'])
  const { rows: [attempt] } = await state.pg!.query<{ id: string }>(
    `insert into pulse_item_attempts(item_id,account_id,client_id,attempt_number,lease_token,fence,requested_model,raw_answer,provider_citations,collection_status)
     values ($1,$2,$3,1,gen_random_uuid(),1,'m',$4,$5::jsonb,'succeeded') returning id`,
    [item.id, accountId, clientId, opts.raw ?? 'An answer.', opts.citations === null ? null : JSON.stringify(opts.citations)])
  if (opts.accept ?? true) await state.pg!.query('update pulse_run_items set accepted_attempt_id=$1 where id=$2', [attempt.id, item.id])
}
const row = (over: Partial<PageCheckRow> = {}): PageCheckRow => ({
  url: 'https://reviews.example/best-crm', domain: 'reviews.example', outcome: 'read', pageType: 'listicle', brandNamed: false,
  competitorsNamed: ['Rival Co'], title: 'Best CRM', excerpt: 'Rival Co is great', model: 'openai/gpt-4o-mini', costUsd: 0.0002,
  promptVersion: 'v1', ...over,
})
async function insertCheck(url: string, checkedAt: Date, over: { clientId?: string; accountId?: string; pageType?: string | null } = {}) {
  await state.pg!.query(`insert into outreach_page_checks(account_id,client_id,url,outcome,page_type,brand_named,checked_at)
    values ($1,$2,$3,'read',$4,false,$5)`, [over.accountId ?? ACCOUNT, over.clientId ?? CLIENT, url,
    over.pageType === undefined ? 'listicle' : over.pageType, checkedAt.toISOString()])
}
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000)
// No unit test reaches the network: robots.txt always allows.
const robots = async () => 'allowed' as const

describe('citedUrlsForRun', () => {
  it('returns provider-cited URLs only, normalised and deduped, ordered by answers then url', async () => {
    const run = await makeRun()
    await addAnswer(run, { citations: [{ url: 'https://www.a.example/page?utm_source=x' }, { url: 'https://b.example/top/' }, { url: 'https://a.example/page' }],
      raw: 'See https://mentioned-only.example/in-text for more.' })
    await addAnswer(run, { citations: [{ url: 'https://b.example/top' }] })
    await addAnswer(run, { citations: [{ url: 'https://b.example/top#frag' }, { url: 'https://c.example/x' }, { url: 'not a url' }] })
    await addAnswer(run, { citations: [{ url: 'https://failed.example/x' }], status: 'failed', accept: false })
    await addAnswer(run, { citations: null })
    expect(await citedUrlsForRun(db(), SCOPE, run)).toEqual([
      { url: 'https://b.example/top', domain: 'b.example', answers: 3 },
      { url: 'https://a.example/page', domain: 'a.example', answers: 1 },
      { url: 'https://c.example/x', domain: 'c.example', answers: 1 },
    ])
  })

  it('reads nothing from a canonical run or from another account', async () => {
    const canonical = await makeRun({ purpose: 'canonical', scanWeek: '2026-12-07' })
    await addAnswer(canonical, { citations: [{ url: 'https://canonical.example/x' }] })
    expect(await citedUrlsForRun(db(), SCOPE, canonical)).toEqual([])
    const theirs = await makeRun({ accountId: OTHER_ACCOUNT, clientId: OTHER_CLIENT })
    await addAnswer(theirs, { citations: [{ url: 'https://theirs.example/x' }], accountId: OTHER_ACCOUNT, clientId: OTHER_CLIENT })
    expect(await citedUrlsForRun(db(), SCOPE, theirs)).toEqual([])
    expect(await citedUrlsForRun(db(), { accountId: ACCOUNT, clientId: OTHER_CLIENT }, theirs)).toEqual([])
  })
})

describe('urlsNeedingCheck', () => {
  it('rechecks a page checked 31 days ago but not one checked 29 days ago', async () => {
    await insertCheck('https://old.example/x', daysAgo(31))
    await insertCheck('https://fresh.example/x', daysAgo(29))
    await insertCheck('https://new.example/x', daysAgo(1), { accountId: OTHER_ACCOUNT, clientId: OTHER_CLIENT })
    expect(await urlsNeedingCheck(db(), SCOPE, ['https://new.example/x', 'https://old.example/x', 'https://fresh.example/x'], NOW))
      .toEqual(['https://new.example/x', 'https://old.example/x'])
    expect(await urlsNeedingCheck(db(), SCOPE, [], NOW)).toEqual([])
  })
})

describe('pageChecksThisWeek and the slot counter', () => {
  it('reads the slots this brand claimed this week: 0 before any, never another week or account', async () => {
    expect(await pageChecksThisWeek(db(), SCOPE, WEEK)).toBe(0)
    for (let i = 0; i < 3; i++) expect(await claimPageCheckSlot(db(), SCOPE, WEEK)).toBe(true)
    expect(await claimPageCheckSlot(db(), SCOPE, '2026-12-07')).toBe(true)
    expect(await claimPageCheckSlot(db(), { accountId: OTHER_ACCOUNT, clientId: OTHER_CLIENT }, WEEK)).toBe(true)
    expect(await pageChecksThisWeek(db(), SCOPE, WEEK)).toBe(3)
  })

  it('never grants more than 60 slots a week, however many claims race', async () => {
    const grants = await Promise.all(Array.from({ length: 75 }, () => claimPageCheckSlot(db(), SCOPE, WEEK)))
    expect(grants.filter(Boolean)).toHaveLength(60)
    expect(await pageChecksThisWeek(db(), SCOPE, WEEK)).toBe(60)
  })

  it('cannot claim a slot for a brand outside the account', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await claimPageCheckSlot(db(), { accountId: ACCOUNT, clientId: OTHER_CLIENT }, WEEK)).toBe(false)
    const { rows } = await state.pg!.query('select * from outreach_page_check_slots where account_id=$1', [ACCOUNT])
    expect(rows).toEqual([])
  })

  it('returns null when the count cannot be read', async () => {
    const broken = (() => Promise.reject(new Error('down'))) as unknown as ReturnType<typeof db>
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await pageChecksThisWeek(broken, SCOPE, WEEK)).toBeNull()
  })
})

describe('upsertPageCheck', () => {
  it('inserts, then updates the same brand and url on a recheck', async () => {
    await upsertPageCheck(db(), SCOPE, row())
    await upsertPageCheck(db(), SCOPE, row({ outcome: 'timeout', pageType: null, brandNamed: null, competitorsNamed: [], excerpt: null, model: null, costUsd: null }))
    const { rows } = await state.pg!.query('select account_id,outcome,page_type,brand_named,competitors_named,excerpt,domain,title from outreach_page_checks')
    expect(rows).toEqual([{ account_id: ACCOUNT, outcome: 'timeout', page_type: null, brand_named: null, competitors_named: [], excerpt: null,
      domain: 'reviews.example', title: 'Best CRM' }])
  })

  it('cannot write a row for a brand outside the account', async () => {
    await expect(upsertPageCheck(db(), { accountId: ACCOUNT, clientId: OTHER_CLIENT }, row())).rejects.toThrow()
  })
})

describe('tenancy', () => {
  it('every account-scoped store query filters by the scope account', async () => {
    const run = await makeRun()
    await citedUrlsForRun(db(), SCOPE, run)
    await urlsNeedingCheck(db(), SCOPE, ['https://x.example/a'], NOW)
    await pageChecksThisWeek(db(), SCOPE, WEEK)
    await upsertPageCheck(db(), SCOPE, row())
    await claimPageCheckSlot(db(), SCOPE, WEEK)
    await loadPageCheckContext(db(), SCOPE)
    expect(state.statements.length).toBeGreaterThanOrEqual(6)
    for (const statement of state.statements) {
      expect(statement.text).toMatch(/account_id\s*=\s*\$\d+/)
      expect(statement.values).toContain(ACCOUNT)
    }
  })
})

describe('loadPageCheckContext', () => {
  it('gathers the brand, its aliases, owned domains and competitors with domains', async () => {
    await state.pg!.query("insert into client_entities(client_id,account_id,display_name,aliases) values ($1,$2,'Acme Ltd','[\"愛克美\"]')", [CLIENT, ACCOUNT])
    await state.pg!.query("insert into client_domain_verifications(client_id,account_id,domain,verified_at) values ($1,$2,'acme.hk',now())", [CLIENT, ACCOUNT])
    await state.pg!.query("insert into competitors(account_id,client_id,name,aliases,domains) values ($1,$2,'Rival Co','{Rival}','{rival.example}')", [ACCOUNT, CLIENT])
    await state.pg!.query("update clients set competitors='{Legacy Rival}' where id=$1", [CLIENT])
    expect(await loadPageCheckContext(db(), SCOPE)).toEqual({
      brand: { name: 'Acme Ltd', aliases: ['愛克美'] },
      ownedDomains: ['acme.example', 'acme.hk'],
      competitors: [{ name: 'Rival Co', aliases: ['Rival'], domains: ['rival.example'] }, { name: 'Legacy Rival', aliases: [], domains: [] }],
    })
    expect(await loadPageCheckContext(db(), { accountId: OTHER_ACCOUNT, clientId: CLIENT })).toBeNull()
  })
})

describe('the repair sweep', () => {
  it('lists terminal outreach runs from the last 7 days across accounts', async () => {
    const yesterday = await makeRun({ updatedAt: daysAgo(1).toISOString() })
    await addAnswer(yesterday, { citations: [{ url: 'https://y.example/a' }] })
    const old = await makeRun({ updatedAt: daysAgo(8).toISOString(), scanWeek: '2026-12-07' })
    await addAnswer(old, { citations: [{ url: 'https://old.example/a' }] })
    const canonical = await makeRun({ purpose: 'canonical', scanWeek: '2026-11-23' })
    await addAnswer(canonical, { citations: [{ url: 'https://c.example/a' }] })
    const partial = await makeRun({ accountId: OTHER_ACCOUNT, clientId: OTHER_CLIENT, status: 'partial' })
    await addAnswer(partial, { citations: [{ url: 'https://p.example/a' }], accountId: OTHER_ACCOUNT, clientId: OTHER_CLIENT })
    const running = await makeRun({ status: 'running', scanWeek: '2026-11-30' })
    await state.pg!.query(`insert into pulse_run_items(run_id,account_id,client_id,prompt_snapshot_id,snapshot,platform,model_id,status)
      values ($1,$2,$3,gen_random_uuid(),'{}'::jsonb,'gpt-4o','m','queued')`, [running, ACCOUNT, CLIENT])
    const runs = await listRecentOutreachRuns(db(), NOW, 50)
    expect(runs.map(r => r.runId).sort()).toEqual([yesterday, partial].sort())
    expect(runs.find(r => r.runId === partial)).toEqual({ runId: partial, accountId: OTHER_ACCOUNT, clientId: OTHER_CLIENT })
  })

  it('leaves out a run whose every cited URL already has a fresh check, or that cited nothing', async () => {
    const checked = await makeRun({ updatedAt: daysAgo(1).toISOString() })
    await addAnswer(checked, { citations: [{ url: 'https://done.example/a' }, { url: 'https://done.example/b' }] })
    await insertCheck('https://done.example/a', daysAgo(2))
    await insertCheck('https://done.example/b', daysAgo(2))
    const nothing = await makeRun({ updatedAt: daysAgo(1).toISOString(), scanWeek: '2026-12-07' })
    await addAnswer(nothing, { citations: [] })
    const stale = await makeRun({ updatedAt: daysAgo(1).toISOString(), scanWeek: '2026-11-30' })
    await addAnswer(stale, { citations: [{ url: 'https://stale.example/a' }] })
    await insertCheck('https://stale.example/a', daysAgo(31))
    expect((await listRecentOutreachRuns(db(), NOW, 50)).map(r => r.runId)).toEqual([stale])
  })

  it('reaches an older run with unchecked pages ahead of a fully checked newer one', async () => {
    const newer = await makeRun({ updatedAt: daysAgo(1).toISOString() })
    await addAnswer(newer, { citations: [{ url: 'https://newer.example/a' }] })
    await insertCheck('https://newer.example/a', daysAgo(1))
    const older = await makeRun({ accountId: OTHER_ACCOUNT, clientId: OTHER_CLIENT, updatedAt: daysAgo(6).toISOString() })
    await addAnswer(older, { citations: [{ url: 'https://older.example/a' }], accountId: OTHER_ACCOUNT, clientId: OTHER_CLIENT })
    expect((await listRecentOutreachRuns(db(), NOW, 1)).map(r => r.runId)).toEqual([older])
  })

  it('orders least recently swept brands first, so a busy newer brand cannot starve an older one', async () => {
    const busy = await makeRun({ updatedAt: daysAgo(1).toISOString() })
    await addAnswer(busy, { citations: [{ url: 'https://busy.example/new' }] })
    await insertCheck('https://busy.example/other', daysAgo(0.5))
    const quiet = await makeRun({ accountId: OTHER_ACCOUNT, clientId: OTHER_CLIENT, updatedAt: daysAgo(6).toISOString() })
    await addAnswer(quiet, { citations: [{ url: 'https://quiet.example/a' }], accountId: OTHER_ACCOUNT, clientId: OTHER_CLIENT })
    expect((await listRecentOutreachRuns(db(), NOW, 50)).map(r => r.runId)).toEqual([quiet, busy])
  })

  it('picks up an outreach run completed yesterday with no checks and records its pages', async () => {
    vi.stubEnv('FEATURE_CITATION_OUTREACH', '1')
    const run = await makeRun({ updatedAt: daysAgo(1).toISOString() })
    await addAnswer(run, { citations: [{ url: 'https://reviews.example/best-crm' }, { url: 'https://acme.example/pricing' }] })
    const readPage = vi.fn(async () => ({ outcome: 'read' as const, title: 'Best CRM', text: 'Best CRM: Rival Co' }))
    const judge = vi.fn(async () => ({ pageType: 'listicle' as const, competitorsNamed: [], brandNamed: false, excerpt: '', model: 'm', costUsd: null }))
    const result = await sweepOutreachPageChecks({ deadlineAt: Date.now() + 45_000, now: () => NOW },
      { check: (scope, runId, deadlineAt) => checkOutreachPages(scope, runId, { readPage, judge, robots, deadlineAt }) })
    expect(result).toMatchObject({ runs: 1, checked: 1, skipped: 1 })
    const { rows } = await state.pg!.query<{ url: string; outcome: string; page_type: string | null; brand_named: boolean | null }>(
      'select url,outcome,page_type,brand_named from outreach_page_checks order by url')
    expect(rows).toEqual([
      { url: 'https://acme.example/pricing', outcome: 'skipped', page_type: null, brand_named: null },
      { url: 'https://reviews.example/best-crm', outcome: 'read', page_type: 'listicle', brand_named: false },
    ])
  })

  it('does nothing with the flag off', async () => {
    vi.stubEnv('FEATURE_CITATION_OUTREACH', '0')
    await makeRun({ updatedAt: daysAgo(1).toISOString() })
    const check = vi.fn()
    expect(await sweepOutreachPageChecks({ deadlineAt: Date.now() + 45_000 }, { check })).toEqual({ runs: 0, checked: 0, skipped: 0, deferred: 0, failures: 0 })
    expect(check).not.toHaveBeenCalled()
  })
})

describe('spend across passes (real SQL)', () => {
  const judgement = { pageType: 'listicle' as const, competitorsNamed: [], brandNamed: false, excerpt: '', model: 'm', costUsd: null }
  const readPage = async () => ({ outcome: 'read' as const, title: 'T', text: 'Page text' })
  beforeEach(() => { vi.stubEnv('FEATURE_CITATION_OUTREACH', '1') })

  it('saves a judge failure as error and does not judge the page again on the next pass', async () => {
    const run = await makeRun()
    await addAnswer(run, { citations: [{ url: 'https://reviews.example/best-crm' }] })
    const judge = vi.fn(async () => { throw new Error('page judge returned an unreadable verdict') })
    await checkOutreachPages(SCOPE, run, { readPage, judge, robots })
    await checkOutreachPages(SCOPE, run, { readPage, judge, robots })
    expect(judge).toHaveBeenCalledTimes(1)
    const { rows } = await state.pg!.query('select outcome,page_type,brand_named from outreach_page_checks')
    expect(rows).toEqual([{ outcome: 'error', page_type: null, brand_named: null }])
  })

  it('two concurrent passes for one brand never claim more than 60 slots', async () => {
    const run = await makeRun()
    await addAnswer(run, { citations: Array.from({ length: 50 }, (_, i) => ({ url: `https://site${i}.example/a` })) })
    await addAnswer(run, { citations: Array.from({ length: 50 }, (_, i) => ({ url: `https://site${i + 50}.example/a` })) })
    const reads = vi.fn(readPage)
    const judge = vi.fn(async () => judgement)
    const [one, two] = await Promise.all([
      checkOutreachPages(SCOPE, run, { readPage: reads, judge, robots }),
      checkOutreachPages(SCOPE, run, { readPage: reads, judge, robots }),
    ])
    expect(await pageChecksThisWeek(db(), SCOPE, (await import('@/lib/pulse/schedule')).currentScanWeek())).toBe(60)
    expect(reads.mock.calls.length).toBe(60)
    expect(one.checked + two.checked).toBe(60)
    expect(one.ceilingReached && two.ceilingReached).toBe(true)
  })
})
