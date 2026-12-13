import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { readMissedAnswers } from '@/lib/pulse/missed-answers'

// Ruling R9: only outreach (buying-question) answers leave the dashboard's missed list;
// canonical, retest and legacy answers stay, and another account's never appear.
const ACCOUNT = '10000000-0000-4000-8000-000000000001'
const OTHER_ACCOUNT = '10000000-0000-4000-8000-000000000002'
const CLIENT = '20000000-0000-4000-8000-000000000001'
let pg: PGlite
const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
  const text = strings.reduce((out, part, index) => out + (index ? `$${index}` : '') + part, '')
  return pg.query(text, values).then(result => result.rows)
}) as never

beforeAll(async () => {
  pg = await PGlite.create()
  await pg.exec(`
    create table clients(id uuid primary key, account_id uuid);
    create table pulse_runs(id uuid primary key default gen_random_uuid(), account_id uuid, client_id uuid, purpose text);
    create table pulse_run_items(id uuid primary key default gen_random_uuid(), run_id uuid, account_id uuid, client_id uuid);
    create table pulse_metrics(id uuid primary key default gen_random_uuid(), client_id uuid, run_item_id uuid, platform text,
      question text, competitors_mentioned text[], scan_week date, brand_mentioned boolean);
  `)
})
afterAll(async () => { await pg.close() })
beforeEach(async () => {
  await pg.exec('truncate pulse_metrics, pulse_run_items, pulse_runs, clients')
  await pg.query('insert into clients(id,account_id) values ($1,$2)', [CLIENT, ACCOUNT])
})

async function missed(question: string, purpose: string | null) {
  let itemId: string | null = null
  if (purpose) {
    const { rows: [run] } = await pg.query<{ id: string }>('insert into pulse_runs(account_id,client_id,purpose) values ($1,$2,$3) returning id', [ACCOUNT, CLIENT, purpose])
    const { rows: [item] } = await pg.query<{ id: string }>('insert into pulse_run_items(run_id,account_id,client_id) values ($1,$2,$3) returning id', [run.id, ACCOUNT, CLIENT])
    itemId = item.id
  }
  await pg.query(`insert into pulse_metrics(client_id,run_item_id,platform,question,competitors_mentioned,scan_week,brand_mentioned)
    values ($1,$2,'gpt4o',$3,'{}','2026-12-14',false)`, [CLIENT, itemId, question])
}

describe('readMissedAnswers', () => {
  it('keeps canonical, retest and legacy answers and drops outreach answers', async () => {
    await missed('canonical q', 'canonical')
    await missed('retest q', 'retest')
    await missed('legacy q', null)
    await missed('outreach q', 'outreach')
    const rows = await readMissedAnswers(sql, ACCOUNT, CLIENT) as { question: string }[]
    expect(rows.map(r => r.question).sort()).toEqual(['canonical q', 'legacy q', 'retest q'])
  })

  it('returns nothing to another account', async () => {
    await missed('canonical q', 'canonical')
    expect(await readMissedAnswers(sql, OTHER_ACCOUNT, CLIENT)).toEqual([])
  })
})
