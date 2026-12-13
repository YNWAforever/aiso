import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// M5: bulk import counts buying questions towards the bank's MAX_PROMPTS total; the
// per-purpose active cap stays monitor-only. Real SQL (PGlite), not a mock.
const state = vi.hoisted(() => ({ pg: null as PGlite | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => {
  const sql = Object.assign((strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.reduce((result, part, index) => result + (index ? `$${index}` : '') + part, '')
    const run = () => state.pg!.query(text, values).then(result => result.rows)
    return { run, then: (resolve: (rows: unknown[]) => unknown, reject: (error: unknown) => unknown) => run().then(resolve, reject) }
  }, {
    transaction: async (queries: { run: () => Promise<unknown[]> }[]) => {
      const out: unknown[][] = []
      for (const q of queries) out.push(await q.run() as unknown[])
      return out
    },
  })
  return { db: () => sql }
})

import { applyPromptBatch, previewPromptImport, readPromptBatch } from '@/lib/prompts/bulk-store'
import { previewPromptRows } from '@/lib/prompts/bulk'
import { MAX_PROMPTS } from '@/lib/pulse/limits'

const ACCOUNT = '10000000-0000-4000-8000-000000000001'
const CLIENT = '20000000-0000-4000-8000-000000000001'
const SCOPE = { accountId: ACCOUNT, clientId: CLIENT }

beforeAll(async () => {
  state.pg = await PGlite.create()
  await state.pg.exec(`
    create table accounts(id uuid primary key, plan text, status text, stripe_subscription_id text, trial_ends_at timestamptz,
      override_plan text, override_expires_at timestamptz);
    create table clients(id uuid primary key, account_id uuid references accounts(id));
    create table prompt_bank(id uuid primary key default gen_random_uuid(), client_id uuid references clients(id), question text,
      category text, language text, market text, is_active boolean default true, source text,
      purpose text not null default 'monitor', outreach_shape text);
    create table pulse_runs(id uuid primary key, account_id uuid, client_id uuid, scan_week date, purpose text, created_at timestamptz);
    create table pulse_run_items(id uuid primary key, run_id uuid, account_id uuid, client_id uuid, prompt_snapshot_id uuid,
      status text, classification_status text);
    create table prompt_batch_intents(account_id uuid, client_id uuid, intent_key text, request_hash text, result jsonb);
  `)
})
afterAll(async () => { await state.pg?.close() })
beforeEach(async () => {
  await state.pg!.exec('truncate prompt_batch_intents, prompt_bank, clients, accounts')
  await state.pg!.query("insert into accounts(id,plan,status,stripe_subscription_id) values ($1,'pro','active','sub_fixture')", [ACCOUNT])
  await state.pg!.query('insert into clients(id,account_id) values ($1,$2)', [CLIENT, ACCOUNT])
})

async function seed(monitor: number, outreach: number) {
  for (let i = 0; i < monitor; i++) {
    await state.pg!.query("insert into prompt_bank(client_id,question,category,language,market,is_active) values ($1,$2,'brand_query','en','HK',false)", [CLIENT, `monitor ${i}`])
  }
  for (let i = 0; i < outreach; i++) {
    await state.pg!.query(`insert into prompt_bank(client_id,question,category,language,market,is_active,purpose,outreach_shape)
      values ($1,$2,'category_query','en','HK',true,'outreach','best_for')`, [CLIENT, `buying ${i}`])
  }
}
const newRow = (question: string) => ({ question, category: 'brand_query', language: 'en', market: 'HK', is_active: false })

describe('bulk import and the bank total', () => {
  it('previewPromptRows counts other-purpose rows towards MAX_PROMPTS', () => {
    const existing = Array.from({ length: 45 }, (_, i) => ({ id: `m${i}`, ...newRow(`m ${i}`) }))
    expect(previewPromptRows(existing, [newRow('one more')], 4).errors).toEqual([])
    expect(previewPromptRows(existing, [newRow('one more')], 5).errors.map(e => e.code)).toEqual(['PROMPT_LIMIT_REACHED'])
  })

  it('reads how many buying questions the bank holds, while listing monitor questions only', async () => {
    await seed(3, 2)
    const batch = await readPromptBatch(SCOPE)
    expect(batch.prompts).toHaveLength(3)
    expect(batch.outreachCount).toBe(2)
  })

  it('refuses a bulk add that would pass MAX_PROMPTS once buying questions are counted', async () => {
    await seed(MAX_PROMPTS - 5, 5)
    const preview = await previewPromptImport(SCOPE, [newRow('one too many')])
    expect(preview.errors.map(e => e.code)).toEqual(['PROMPT_LIMIT_REACHED'])
    const { version } = await readPromptBatch(SCOPE)
    await expect(applyPromptBatch(SCOPE, { intentKey: 'bulk-total-1', expectedVersion: version, changes: [newRow('one too many')] }))
      .rejects.toThrow('INVALID_PROMPT_ROWS')
    const { rows } = await state.pg!.query<{ n: number }>('select count(*)::int as n from prompt_bank')
    expect(rows[0].n).toBe(MAX_PROMPTS)
  })

  it('still applies a bulk add that fits, and buying questions never count against the monitor active cap', async () => {
    await seed(10, 10)
    const { version } = await readPromptBatch(SCOPE)
    const changes = Array.from({ length: 10 }, (_, i) => ({ ...newRow(`active ${i}`), is_active: true }))
    const result = await applyPromptBatch(SCOPE, { intentKey: 'bulk-total-2', expectedVersion: version, changes })
    expect(result).toMatchObject({ activeCount: 10 })
  })
})
