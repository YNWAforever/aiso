import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { citationOutreachTab, isOutreachEntitled, outreachSearchAllowance } from '@/lib/outreach/allowance'
import { OUTREACH_GROUNDED_ANSWERS_PER_BRAND_PER_WEEK } from '@/lib/pulse/limits'

const ACCOUNT = '10000000-0000-4000-8000-000000000001'
const CLIENT = '20000000-0000-4000-8000-000000000001'
const OTHER_CLIENT = '20000000-0000-4000-8000-000000000002'
const WEEK = '2026-10-05'
let pg: PGlite

// The production query against real PostgreSQL. A minimal shape of the ledger
// tables: only the columns the allowance reads.
const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
  const text = strings.reduce((out, part, index) => out + (index ? `$${index}` : '') + part, '')
  return pg.query(text, values).then(result => result.rows)
}) as never

beforeAll(async () => {
  pg = await PGlite.create()
  await pg.exec(`
    create table pulse_runs(id uuid primary key, account_id uuid, client_id uuid, scan_week date, purpose text);
    create table pulse_run_items(id uuid primary key, account_id uuid, client_id uuid, run_id uuid, platform text);
    create table pulse_item_attempts(id uuid primary key default gen_random_uuid(), account_id uuid, client_id uuid, item_id uuid,
      grounding text, collection_status text not null default 'succeeded');
  `)
})
afterAll(async () => { await pg.close() })
beforeEach(async () => { await pg.exec('truncate pulse_runs, pulse_run_items, pulse_item_attempts') })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

let seq = 0
async function run(purpose: string, clientId = CLIENT, week = WEEK) {
  const id = `30000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`
  await pg.query('insert into pulse_runs values($1,$2,$3,$4,$5)', [id, ACCOUNT, clientId, week, purpose])
  return id
}
async function attempts(runId: string, count: number, grounding: string | null, options: { platform?: string; status?: string; clientId?: string } = {}) {
  const itemId = `40000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`
  const clientId = options.clientId ?? CLIENT
  await pg.query('insert into pulse_run_items values($1,$2,$3,$4,$5)', [itemId, ACCOUNT, clientId, runId, options.platform ?? 'claude-haiku'])
  for (let i = 0; i < count; i++) {
    await pg.query('insert into pulse_item_attempts(account_id,client_id,item_id,grounding,collection_status) values($1,$2,$3,$4,$5)',
      [ACCOUNT, clientId, itemId, grounding, options.status ?? 'succeeded'])
  }
}

describe('outreachSearchAllowance', () => {
  it('allows the 30th web-searched attempt after 29', async () => {
    await attempts(await run('outreach'), 29, 'web')
    expect(await outreachSearchAllowance(sql, ACCOUNT, CLIENT, WEEK))
      .toEqual({ allowed: true, used: 29, cap: OUTREACH_GROUNDED_ANSWERS_PER_BRAND_PER_WEEK })
  })

  it('refuses a 31st web-searched attempt once 30 are used', async () => {
    await attempts(await run('outreach'), 30, 'web')
    expect(await outreachSearchAllowance(sql, ACCOUNT, CLIENT, WEEK)).toEqual({ allowed: false, used: 30, cap: 30 })
  })

  it('fails closed when the usage query throws', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = (() => Promise.reject(new Error('db down'))) as never
    expect(await outreachSearchAllowance(broken, ACCOUNT, CLIENT, WEEK)).toEqual({ allowed: false, used: null, cap: 30 })
    expect(error).toHaveBeenCalled()
  })

  it('does not count canonical or retest web attempts, native answers, other brands or other weeks', async () => {
    const outreach = await run('outreach')
    await attempts(outreach, 5, 'web')
    await attempts(outreach, 4, 'native', { platform: 'perplexity-sonar' })
    await attempts(await run('canonical'), 30, 'web')
    await attempts(await run('retest'), 30, 'web')
    await attempts(await run('outreach', OTHER_CLIENT), 30, 'web', { clientId: OTHER_CLIENT })
    await attempts(await run('outreach', CLIENT, '2026-09-28'), 30, 'web')
    expect(await outreachSearchAllowance(sql, ACCOUNT, CLIENT, WEEK)).toMatchObject({ allowed: true, used: 5 })
  })

  it('counts in-flight searched attempts claimed before this one, so a batch cannot overshoot', async () => {
    const outreach = await run('outreach')
    await attempts(outreach, 28, 'web')
    // Four concurrent web attempts, still started; the caller is one of them.
    for (let i = 0; i < 4; i++) await attempts(outreach, 1, null, { status: 'started' })
    const { rows } = await pg.query<{ id: string }>("select id from pulse_item_attempts where collection_status='started' order by id")
    const verdicts = await Promise.all(rows.map(row => outreachSearchAllowance(sql, ACCOUNT, CLIENT, WEEK, row.id)))
    // Exactly the two remaining slots are granted, never more.
    expect(verdicts.map(v => v.allowed)).toEqual([true, true, false, false])
    // Native in-flight attempts never consume the allowance.
    await attempts(outreach, 1, null, { status: 'started', platform: 'perplexity-sonar' })
    expect((await outreachSearchAllowance(sql, ACCOUNT, CLIENT, WEEK, rows[0].id)).used).toBe(28)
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
