import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { citationOutreachTab, claimOutreachSearchSlot, isOutreachEntitled } from '@/lib/outreach/allowance'
import { OUTREACH_GROUNDED_ANSWERS_PER_BRAND_PER_WEEK } from '@/lib/pulse/limits'

const ACCOUNT = '10000000-0000-4000-8000-000000000001'
const OTHER_ACCOUNT = '10000000-0000-4000-8000-000000000002'
const CLIENT = '20000000-0000-4000-8000-000000000001'
const OTHER_CLIENT = '20000000-0000-4000-8000-000000000002'
const WEEK = '2026-10-05'
let pg: PGlite

// The production claim against real PostgreSQL with the real migrations.
const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
  const text = strings.reduce((out, part, index) => out + (index ? `$${index}` : '') + part, '')
  return pg.query(text, values).then(result => result.rows)
}) as never

beforeAll(async () => {
  pg = await PGlite.create()
  await pg.exec(`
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
    create table ai_citation_log(id uuid primary key default gen_random_uuid(),pulse_run_id uuid,client_id uuid references clients(id),
      cited_url text not null,cited_domain text not null,platform text not null,prompt_industry text,prompt_region text,
      prompt_topic text,prompt_text text,cited_at timestamptz default now());
  `)
  for (const file of ['057_pulse_run_ledger.sql', '058_pulse_classification_repair.sql', '060_provider_citations.sql', '061_competitors.sql',
    '062_pulse_grounding.sql', '063_search_execution_evidence.sql', '065_pulse_run_identity_and_repair.sql', '066_pulse_attempt_grounding_grant.sql',
    '067_user_pulse_intents.sql', '110_pulse_ai_overview_absent.sql', '111_pulse_collection_outcome.sql', '112_pulse_decline_run_scope.sql',
    '113_pulse_legacy_aio_dispatch.sql', '119_pulse_mention_conflicts.sql', '121_citation_outreach.sql']) {
    await pg.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'))
  }
})
afterAll(async () => { await pg.close() })
beforeEach(async () => {
  await pg.exec('truncate accounts cascade')
  for (const [account, client] of [[ACCOUNT, CLIENT], [OTHER_ACCOUNT, OTHER_CLIENT]]) {
    await pg.query("insert into accounts(id,plan,status) values ($1,'pro','active')", [account])
    await pg.query("insert into clients(id,account_id,brand_name,status,competitors) values ($1,$2,'Acme','active','{}')", [client, account])
  }
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

const setUsed = (used: number, accountId = ACCOUNT, clientId = CLIENT, week = WEEK) =>
  pg.query('insert into outreach_search_slots(account_id,client_id,week_start,used) values ($1,$2,$3,$4)', [accountId, clientId, week, used])
const used = async (week = WEEK) => (await pg.query<{ used: number }>(
  'select used from outreach_search_slots where account_id=$1 and client_id=$2 and week_start=$3', [ACCOUNT, CLIENT, week])).rows[0]?.used ?? 0

describe('claimOutreachSearchSlot', () => {
  it('claims the first slot of the week from nothing', async () => {
    expect(await claimOutreachSearchSlot(sql, ACCOUNT, CLIENT, WEEK)).toBe(true)
    expect(await used()).toBe(1)
  })

  it('grants exactly one of two concurrent claims at 29 used', async () => {
    await setUsed(OUTREACH_GROUNDED_ANSWERS_PER_BRAND_PER_WEEK - 1)
    const grants = await Promise.all([claimOutreachSearchSlot(sql, ACCOUNT, CLIENT, WEEK), claimOutreachSearchSlot(sql, ACCOUNT, CLIENT, WEEK)])
    expect(grants.filter(Boolean)).toHaveLength(1)
    expect(await used()).toBe(30)
  })

  it('refuses a claim once 30 are used', async () => {
    await setUsed(30)
    expect(await claimOutreachSearchSlot(sql, ACCOUNT, CLIENT, WEEK)).toBe(false)
    expect(await used()).toBe(30)
  })

  it('never grants more than 30 a week, however many claims race', async () => {
    const grants = await Promise.all(Array.from({ length: 40 }, () => claimOutreachSearchSlot(sql, ACCOUNT, CLIENT, WEEK)))
    expect(grants.filter(Boolean)).toHaveLength(OUTREACH_GROUNDED_ANSWERS_PER_BRAND_PER_WEEK)
  })

  it('keeps each brand and week separate', async () => {
    await setUsed(30)
    await setUsed(30, OTHER_ACCOUNT, OTHER_CLIENT)
    expect(await claimOutreachSearchSlot(sql, ACCOUNT, CLIENT, '2026-10-12')).toBe(true)
    expect(await used('2026-10-12')).toBe(1)
  })

  it('cannot claim for a brand outside the account (fails closed)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await claimOutreachSearchSlot(sql, ACCOUNT, OTHER_CLIENT, WEEK)).toBe(false)
    expect((await pg.query('select * from outreach_search_slots where account_id=$1', [ACCOUNT])).rows).toEqual([])
  })

  it('fails closed when the claim throws', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = (() => Promise.reject(new Error('db down'))) as never
    expect(await claimOutreachSearchSlot(broken, ACCOUNT, CLIENT, WEEK)).toBe(false)
    expect(error).toHaveBeenCalled()
  })
})

describe('isOutreachEntitled', () => {
  it('needs both the flag and the plan feature', () => {
    expect(isOutreachEntitled({ citationOutreach: true })).toBe(false)
    vi.stubEnv('FEATURE_CITATION_OUTREACH', '1')
    expect(isOutreachEntitled({ citationOutreach: true })).toBe(true)
    expect(isOutreachEntitled({ citationOutreach: false })).toBe(false)
    expect(isOutreachEntitled(null)).toBe(false)
  })
})

// Ruling R8: the flag decides whether the tab exists; the plan decides what it shows.
describe('citationOutreachTab', () => {
  it('shows no tab with the flag off, whatever the plan', () => {
    vi.stubEnv('FEATURE_CITATION_OUTREACH', '')
    expect(citationOutreachTab({ citation_outreach: true })).toEqual({ show: false, entitled: true })
    expect(citationOutreachTab({ citation_outreach: false }).show).toBe(false)
  })

  it('shows the tab with the flag on, entitled only on a plan with the feature', () => {
    vi.stubEnv('FEATURE_CITATION_OUTREACH', '1')
    expect(citationOutreachTab({ citation_outreach: true })).toEqual({ show: true, entitled: true })
    expect(citationOutreachTab({ citation_outreach: false })).toEqual({ show: true, entitled: false })
    expect(citationOutreachTab({})).toEqual({ show: true, entitled: false })
  })
})
