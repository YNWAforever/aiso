import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { readFile } from 'node:fs/promises'

/**
 * Runs migration 111 verbatim. The column, the closed vocabulary and the partial
 * unique index are all load-bearing: the index is what stops a retried chunk from
 * stacking duplicate declined observations, because `pulse_metrics` has no general
 * unique key and every other writer dedupes in application code.
 */

const MIGRATION = 'supabase/migrations/111_pulse_collection_outcome.sql'
const BEFORE_111 = `
  create table public.pulse_metrics (
    id uuid primary key default gen_random_uuid(),
    client_id uuid not null,
    prompt_id uuid,
    platform text,
    question text,
    raw_answer text,
    scan_week date not null
  );
`
let pg: PGlite

beforeAll(async () => {
  pg = new PGlite()
  await pg.exec(BEFORE_111)
  await pg.exec(await readFile(MIGRATION, 'utf8'))
})
afterAll(async () => { await pg?.close() })

const client = '10000000-0000-4000-8000-000000000001'
const prompt = '30000000-0000-4000-8000-000000000001'
const insert = (over: Record<string, unknown> = {}) => {
  const row = { client_id: client, prompt_id: prompt, platform: 'google-aio', question: 'q', scan_week: '2026-11-23', ...over }
  return pg.query(
    'insert into public.pulse_metrics (client_id,prompt_id,platform,question,scan_week,raw_answer,collection_outcome) values ($1,$2,$3,$4,$5,$6,$7)',
    [row.client_id, row.prompt_id, row.platform, row.question, row.scan_week,
      'raw_answer' in over ? over.raw_answer : null, 'collection_outcome' in over ? over.collection_outcome : 'declined'])
}

describe('migration 111 records a declined observation', () => {
  it('accepts a declined row with no answer and keeps answers as the default', async () => {
    await expect(insert()).resolves.toBeDefined()
    const answered = await pg.query<{ collection_outcome: string }>(
      'insert into public.pulse_metrics (client_id,prompt_id,platform,question,scan_week,raw_answer) values ($1,$2,$3,$4,$5,$6) returning collection_outcome',
      [client, prompt, 'gpt-4o', 'q', '2026-11-23', 'An answer.'])
    expect(answered.rows).toEqual([{ collection_outcome: 'answered' }])
  })

  it('refuses a second declined row for the same question, platform and week', async () => {
    await expect(insert()).rejects.toThrow()
  })

  it('still allows the same question to have an answered row beside it', async () => {
    await expect(insert({ collection_outcome: 'answered', raw_answer: 'An answer.' })).resolves.toBeDefined()
  })

  it('rejects an outcome outside the closed vocabulary', async () => {
    await expect(insert({ collection_outcome: 'skipped', platform: 'claude-haiku' })).rejects.toThrow()
  })
})
