import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ pg: null as PGlite | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => {
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.reduce((result, part, index) => result + (index ? `$${index}` : '') + part, '')
    return { then: (resolve: (rows: unknown[]) => unknown, reject: (error: unknown) => unknown) =>
      state.pg!.query(text, values).then(result => result.rows).then(resolve, reject) }
  }
  return { db: () => sql }
})

import { db } from '@/lib/db'
import { loadOutreachTargets, rankTargets, type OutreachTarget } from '@/lib/outreach/targets'

const target = (over: Partial<OutreachTarget> & { url: string }): OutreachTarget => ({
  domain: 'x.example', title: null, pageType: 'listicle', questions: [{ id: 'q1', question: 'Q1' }], activeQuestions: 3,
  platforms: ['gpt4o'], competitorsNamed: [], brandNamed: false, excerpt: null, outcome: 'read', checkedAt: null, group: 'neither', ...over,
})

describe('rankTargets', () => {
  it('orders groups gap, neither, unread, listed whatever the input order', () => {
    const rows = [
      target({ url: 'https://e.example/listed', brandNamed: true, group: 'listed' }),
      target({ url: 'https://e.example/unread', outcome: 'timeout', brandNamed: null, pageType: null, group: 'unread' }),
      target({ url: 'https://e.example/neither', group: 'neither' }),
      target({ url: 'https://e.example/gap', competitorsNamed: ['Rival'], group: 'gap' }),
    ]
    for (const shuffled of [rows, [...rows].reverse(), [rows[2], rows[0], rows[3], rows[1]]]) {
      expect(rankTargets(shuffled).map(r => r.group)).toEqual(['gap', 'neither', 'unread', 'listed'])
    }
  })

  it('puts a disallowed or unchecked page in unread, never neither', () => {
    const rows = rankTargets([
      target({ url: 'https://a.example/d', outcome: 'disallowed', brandNamed: null, pageType: null }),
      target({ url: 'https://a.example/u', outcome: 'unchecked', brandNamed: null, pageType: null }),
    ])
    expect(rows.map(r => r.group)).toEqual(['unread', 'unread'])
  })

  it('removes homepage, owned and competitor pages', () => {
    const rows = rankTargets([
      target({ url: 'https://a.example/h', pageType: 'homepage' }),
      target({ url: 'https://a.example/o', pageType: 'owned' }),
      target({ url: 'https://a.example/c', pageType: 'competitor' }),
      target({ url: 'https://a.example/keep', pageType: 'review' }),
    ])
    expect(rows.map(r => r.url)).toEqual(['https://a.example/keep'])
  })

  it('removes skipped pages (decided from the URL, never read)', () => {
    const rows = rankTargets([
      target({ url: 'https://a.example/s', outcome: 'skipped', pageType: null, brandNamed: null }),
      target({ url: 'https://a.example/keep' }),
    ])
    expect(rows.map(r => r.url)).toEqual(['https://a.example/keep'])
  })

  it('breaks ties by questions, then platforms, then url', () => {
    const q = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `q${i}`, question: `Q${i}` }))
    const rows = rankTargets([
      target({ url: 'https://a.example/z', questions: q(1), platforms: ['a'] }),
      target({ url: 'https://a.example/b', questions: q(2), platforms: ['a'] }),
      target({ url: 'https://a.example/a', questions: q(2), platforms: ['a'] }),
      target({ url: 'https://a.example/p', questions: q(2), platforms: ['a', 'b'] }),
    ])
    expect(rows.map(r => r.url)).toEqual(['https://a.example/p', 'https://a.example/a', 'https://a.example/b', 'https://a.example/z'])
  })
})

const ACCOUNT = '10000000-0000-4000-8000-000000000001'
const OTHER_ACCOUNT = '10000000-0000-4000-8000-000000000002'
const CLIENT = '20000000-0000-4000-8000-000000000001'
const OTHER_CLIENT = '20000000-0000-4000-8000-000000000002'
const SCOPE = { accountId: ACCOUNT, clientId: CLIENT }
const NOW = new Date('2026-12-16T03:00:00Z')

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
})

let seq = 0
async function makeRun(scanWeek: string, purpose = 'outreach', status = 'completed', accountId = ACCOUNT, clientId = CLIENT) {
  const { rows } = await state.pg!.query<{ id: string }>(
    `insert into pulse_runs(account_id,client_id,scan_week,manifest,purpose,status) values ($1,$2,$3::date,'{}'::jsonb,$4,$5) returning id`,
    [accountId, clientId, scanWeek, purpose, status])
  return rows[0].id
}
async function addAnswer(runId: string, urls: string[], promptId: string, question: string, platform = 'gpt4o', accountId = ACCOUNT, clientId = CLIENT) {
  seq++
  const { rows: [item] } = await state.pg!.query<{ id: string }>(
    `insert into pulse_run_items(run_id,account_id,client_id,prompt_snapshot_id,snapshot,platform,model_id,status,attempt_count,classification_status)
     values ($1,$2,$3,$4,$5::jsonb,$6,$7,'succeeded',1,'classified') returning id`,
    [runId, accountId, clientId, promptId, JSON.stringify({ question }), platform, `model-${seq}`])
  const { rows: [attempt] } = await state.pg!.query<{ id: string }>(
    `insert into pulse_item_attempts(item_id,account_id,client_id,attempt_number,lease_token,fence,requested_model,raw_answer,provider_citations,collection_status)
     values ($1,$2,$3,1,gen_random_uuid(),1,'m','a',$4::jsonb,'succeeded') returning id`,
    [item.id, accountId, clientId, JSON.stringify(urls.map(url => ({ url })))])
  await state.pg!.query('update pulse_run_items set accepted_attempt_id=$1 where id=$2', [attempt.id, item.id])
}
const P1 = '30000000-0000-4000-8000-000000000001'
const P2 = '30000000-0000-4000-8000-000000000002'
async function addPrompt(id: string, question: string, active = true) {
  await state.pg!.query(`insert into prompt_bank(id,client_id,question,is_active,purpose,outreach_shape) values ($1,$2,$3,$4,'outreach','best_for')`,
    [id, CLIENT, question, active])
}
async function addCheck(url: string, over: { outcome?: string; pageType?: string | null; brandNamed?: boolean | null; competitors?: string[]; accountId?: string; clientId?: string } = {}) {
  const outcome = over.outcome ?? 'read'
  await state.pg!.query(`insert into outreach_page_checks(account_id,client_id,url,domain,outcome,page_type,brand_named,competitors_named,title)
    values ($1,$2,$3,'reviews.example',$4,$5,$6,$7::text[],'T')`,
    [over.accountId ?? ACCOUNT, over.clientId ?? CLIENT, url, outcome,
      outcome === 'read' ? (over.pageType === undefined ? 'listicle' : over.pageType) : null,
      outcome === 'read' ? (over.brandNamed === undefined ? false : over.brandNamed) : null, over.competitors ?? []])
}

describe('loadOutreachTargets', () => {
  it('groups cited pages by check outcome, counting distinct questions and platforms', async () => {
    await addPrompt(P1, 'best crm'); await addPrompt(P2, 'crm alternatives')
    const run = await makeRun('2026-12-14')
    await addAnswer(run, ['https://reviews.example/gap', 'https://reviews.example/timeout', 'https://reviews.example/new'], P1, 'best crm', 'gpt4o')
    await addAnswer(run, ['https://reviews.example/gap'], P2, 'crm alternatives', 'claude')
    await addCheck('https://reviews.example/gap', { competitors: ['Rival'] })
    await addCheck('https://reviews.example/timeout', { outcome: 'timeout' })
    const result = await loadOutreachTargets(db(), SCOPE, NOW)
    expect(result.activeQuestions).toBe(2)
    expect(result.runsCompleted).toBe(1)
    expect(result.weeks).toEqual(['2026-12-14'])
    const byUrl = Object.fromEntries(result.targets.map(t => [t.url, t]))
    expect(byUrl['https://reviews.example/gap']).toMatchObject({ group: 'gap', platforms: ['claude', 'gpt4o'], outcome: 'read' })
    expect(byUrl['https://reviews.example/gap'].questions.map(q => q.question).sort()).toEqual(['best crm', 'crm alternatives'])
    expect(byUrl['https://reviews.example/timeout']).toMatchObject({ group: 'unread', outcome: 'timeout', brandNamed: null })
    expect(byUrl['https://reviews.example/new']).toMatchObject({ group: 'unread', outcome: 'unchecked', checkedAt: null })
    expect(result.targets[0].url).toBe('https://reviews.example/gap')
  })

  it('ignores canonical runs, runs older than 8 weeks and other accounts', async () => {
    const canonical = await makeRun('2026-12-14', 'canonical')
    await addAnswer(canonical, ['https://c.example/canonical'], P1, 'q')
    const old = await makeRun('2026-10-12') // 9 weeks before the current week
    await addAnswer(old, ['https://c.example/old'], P1, 'q')
    const other = await makeRun('2026-12-14', 'outreach', 'completed', OTHER_ACCOUNT, OTHER_CLIENT)
    await addAnswer(other, ['https://c.example/other'], P1, 'q', 'gpt4o', OTHER_ACCOUNT, OTHER_CLIENT)
    await addCheck('https://c.example/other', { accountId: OTHER_ACCOUNT, clientId: OTHER_CLIENT })
    const edge = await makeRun('2026-10-26') // 7 weeks back: still inside
    await addAnswer(edge, ['https://c.example/edge'], P1, 'q')
    const result = await loadOutreachTargets(db(), SCOPE, NOW)
    expect(result.targets.map(t => t.url)).toEqual(['https://c.example/edge'])
    expect(result.weeks).toEqual(['2026-10-26'])
  })

  it('leaves out a skipped (owned, competitor or homepage) citation', async () => {
    const run = await makeRun('2026-12-14')
    await addAnswer(run, ['https://acme.example/pricing', 'https://reviews.example/list'], P1, 'q')
    await addCheck('https://acme.example/pricing', { outcome: 'skipped' })
    expect((await loadOutreachTargets(db(), SCOPE, NOW)).targets.map(t => t.url)).toEqual(['https://reviews.example/list'])
  })

  it('counts a terminal run as finished even when its status is not completed (M2)', async () => {
    const partial = await makeRun('2026-12-14', 'outreach', 'partial')
    await addAnswer(partial, [], P1, 'q')
    const running = await makeRun('2026-12-07', 'outreach', 'running')
    await state.pg!.query(`insert into pulse_run_items(run_id,account_id,client_id,prompt_snapshot_id,snapshot,platform,model_id,status)
      values ($1,$2,$3,gen_random_uuid(),'{}'::jsonb,'gpt4o','m-q','queued')`, [running, ACCOUNT, CLIENT])
    await makeRun('2026-11-30', 'outreach', 'partial') // nothing saved: not finished
    expect((await loadOutreachTargets(db(), SCOPE, NOW)).runsCompleted).toBe(1)
  })

  it('counts only cited URLs, not links written in an answer', async () => {
    const run = await makeRun('2026-12-14')
    await addAnswer(run, [], P1, 'q')
    expect((await loadOutreachTargets(db(), SCOPE, NOW)).targets).toEqual([])
  })
})
