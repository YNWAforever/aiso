import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { readFile } from 'node:fs/promises'

/**
 * Runs migration 110 verbatim against a local PostgreSQL.
 *
 * The migration drops constraints by the names PostgreSQL generated in 057 and
 * re-adds them with one more allowed value. Both halves can be wrong in ways no
 * typecheck sees: a guessed constraint name makes the ALTER a silent no-op (hence
 * `if exists`), and a typo in the value list rejects the status the code writes.
 * So the file itself is executed, not a paraphrase of it.
 */

const MIGRATION = 'supabase/migrations/110_pulse_ai_overview_absent.sql'

// The shape 057 created, including the CHECKs whose generated names 110 drops.
const BEFORE_110 = `
  create table public.pulse_run_items (
    id uuid primary key,
    status text not null default 'queued'
      check (status in ('queued','running','retry_wait','succeeded','failed','blocked'))
  );
  create table public.pulse_item_attempts (
    id uuid primary key,
    collection_status text not null default 'started'
      check (collection_status in ('started','succeeded','failed','blocked','interrupted'))
  );
`

let pg: PGlite

beforeAll(async () => {
  pg = new PGlite()
  await pg.exec(BEFORE_110)
  await pg.exec(await readFile(MIGRATION, 'utf8'))
})
afterAll(async () => { await pg?.close() })

const insertItem = (status: string, id = crypto.randomUUID()) =>
  pg.query('insert into public.pulse_run_items (id, status) values ($1, $2)', [id, status])
const insertAttempt = (status: string, id = crypto.randomUUID()) =>
  pg.query('insert into public.pulse_item_attempts (id, collection_status) values ($1, $2)', [id, status])

describe('migration 110 lets the ledger record an absence', () => {
  it('accepts the new terminal status on both tables', async () => {
    await expect(insertItem('absent')).resolves.toBeDefined()
    await expect(insertAttempt('absent')).resolves.toBeDefined()
  })

  it('keeps every status the code already wrote', async () => {
    for (const status of ['queued', 'running', 'retry_wait', 'succeeded', 'failed', 'blocked']) {
      await expect(insertItem(status), status).resolves.toBeDefined()
    }
    for (const status of ['started', 'succeeded', 'failed', 'blocked', 'interrupted']) {
      await expect(insertAttempt(status), status).resolves.toBeDefined()
    }
  })

  it('still rejects a status outside the closed vocabulary', async () => {
    await expect(insertItem('answered')).rejects.toThrow()
    await expect(insertAttempt('skipped')).rejects.toThrow()
  })

  it('re-added both constraints rather than leaving the columns unconstrained', async () => {
    const rows = await pg.query<{ conname: string }>(
      `select conname from pg_constraint where conname in
        ('pulse_run_items_status_check','pulse_item_attempts_collection_status_check') order by conname`)
    expect(rows.rows.map(row => row.conname)).toEqual([
      'pulse_item_attempts_collection_status_check',
      'pulse_run_items_status_check',
    ])
  })
})
