import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Client, Scan } from '@/lib/types'

/**
 * Where the enquiry-value baseline actually comes from.
 *
 * `estimateRoi` used to invent it — `previousScore ?? Math.max(0, score - 5)`,
 * with no caller supplying the left side. The arithmetic downstream was fine; the
 * input was fiction, and the figure was identical for every client. These tests
 * cover the read that replaced it, and the two things about that read which are
 * easy to get silently wrong: the tenancy filter, and the fact that
 * `local_trust_score` is a `numeric` column that arrives as a **string**.
 *
 * A string baseline would not throw. `50 - '45.00'` is 5, so the figure would look
 * plausible and only `assumptions.previousScore` — which the panel prints — would
 * carry the tell. That is the class of bug this file exists for.
 */

type Query = { text: string; values: unknown[] }
const queries: Query[] = []
let previousRows: unknown[] = []
let rawFailure: Error | null = null

const mockSql = vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
  const text = strings.join('?')
  queries.push({ text, values })

  if (rawFailure && text.includes('pulse_metrics')) return Promise.reject(rawFailure)
  if (text.includes('select local_trust_score, to_char(snapshot_month')) return Promise.resolve(previousRows)
  if (text.includes('insert into local_trust_snapshots')) {
    return Promise.resolve([{ id: 'snapshot-1', client_id: 'client-1', local_trust_score: 61 }])
  }
  return Promise.resolve([])
})

vi.mock('@/lib/db', () => ({ db: () => mockSql }))

import { getOrCreateLocalTrustSnapshot, getPreviousLocalTrustBaseline } from '@/lib/localTrust/store'

const client = { id: 'client-1', industry: 'legal', domain: 'harbour.example' } as Client
const scan = { id: 'scan-1', created_at: '2026-06-20T00:00:00.000Z', results: {} } as unknown as Scan
const profile = { average_lead_value: '8000.00', close_rate: '0.20' } as never

const snapshotFor = (over: Record<string, unknown> = {}) => getOrCreateLocalTrustSnapshot({
  client,
  accountId: 'account-1',
  latestScan: scan,
  profile,
  pulseSummary: [],
  missed: [],
  competitors: [],
  ...over,
})

beforeEach(() => {
  queries.length = 0
  previousRows = []
  rawFailure = null
  mockSql.mockClear()
})

describe('getPreviousLocalTrustBaseline', () => {
  it('reads the newest row strictly before the month being written, scoped to the account', () => {
    // There is no database-level tenancy backstop — migration 036 disabled RLS —
    // so a missing account_id here would read another account's score into this
    // account's figure. `<` rather than `<=` keeps the row about to be upserted
    // for this month out of its own baseline.
    void getPreviousLocalTrustBaseline({
      clientId: 'client-1',
      accountId: 'account-1',
      beforeMonth: '2026-06-01',
    })

    const query = queries.at(-1)!
    expect(query.text).toContain('from local_trust_snapshots')
    expect(query.text).toContain('client_id')
    expect(query.text).toContain('account_id')
    expect(query.text).toContain('snapshot_month <')
    expect(query.text).toContain('order by local_trust_snapshots.snapshot_month desc')
    expect(query.text).toContain('limit 1')
    expect(query.values).toEqual(['client-1', 'account-1', '2026-06-01'])
  })

  it('coerces the numeric column, which the driver hands back as a string', async () => {
    previousRows = [{ local_trust_score: '45.00', snapshot_month: '2026-05-01' }]

    const result = await getPreviousLocalTrustBaseline({
      clientId: 'client-1', accountId: 'account-1', beforeMonth: '2026-06-01',
    })

    expect(result).toEqual({ score: 45, month: '2026-05-01' })
    expect(typeof result!.score).toBe('number')
  })

  it('has Postgres format the month, so no timezone can shift it', async () => {
    // This case used to feed a UTC-midnight Date and pass. The real driver
    // returns LOCAL midnight, and toISOString() then read 2026-08-01 as
    // 2026-07-31 east of UTC. A mock cannot reproduce that; the integration
    // suite does. What a unit test can pin is that the date never reaches JS.
    await getPreviousLocalTrustBaseline({ clientId: 'client-1', accountId: 'account-1', beforeMonth: '2026-06-01' })
    expect(queries[0]!.text).toContain("to_char(snapshot_month, 'YYYY-MM-DD') as snapshot_month")
  })

  it.each([
    ['there is no earlier month', [] as unknown[]],
    ['the stored score cannot be read as a number', [{ local_trust_score: 'n/a', snapshot_month: '2026-05-01' }]],
  ])('returns null when %s', async (_label, rows) => {
    previousRows = rows

    expect(await getPreviousLocalTrustBaseline({
      clientId: 'client-1', accountId: 'account-1', beforeMonth: '2026-06-01',
    })).toBeNull()
  })
})

describe('getOrCreateLocalTrustSnapshot', () => {
  it('resolves the month, then reads the baseline, before it computes anything', async () => {
    await snapshotFor()

    // The month has to exist before the lookup can be scoped, and the lookup has
    // to happen before the score is computed — this is the ordering that makes the
    // real baseline possible at all.
    expect(queries[0]!.text).toContain('select local_trust_score, to_char(snapshot_month')
    expect(queries[0]!.values).toEqual(['client-1', 'account-1', '2026-06-01'])
    expect(queries[1]!.text).toContain('insert into local_trust_snapshots')
  })

  it('does not read raw competitor rows when there is no aggregate summary', async () => {
    await snapshotFor()

    expect(queries.some(query => query.text.includes('pulse_metrics'))).toBe(false)
  })

  it('propagates a raw pressure read failure before writing any snapshot', async () => {
    rawFailure = new Error('raw competitor read failed')
    const summary = {
      id: 'summary-1', client_id: 'client-1', scan_week: '2026-06-22', platform: null,
      total_queries: 20, brand_mentions: 1, sov_score: 40, avg_sentiment_score: 0.2,
      top_competitors: { Rival: 3 }, created_at: '2026-06-22T00:00:00.000Z',
    }

    await expect(snapshotFor({ pulseSummary: [summary] })).rejects.toThrow('raw competitor read failed')

    const rawQuery = queries.find(query => query.text.includes('pulse_metrics'))!
    expect(rawQuery.values).toContain('account-1')
    expect(rawQuery.values).toContain('client-1')
    expect(rawQuery.values).toContain('2026-06-22')
    expect(rawQuery.values.some(value => value instanceof Date)).toBe(false)
    expect(rawQuery.text).toMatch(/pulse_weekly_summary/)
    expect(rawQuery.text).toMatch(/created_at/)
    expect(queries.some(query => /insert into local_trust_|update local_trust_/i.test(query.text))).toBe(false)
  })

  it('keys the figure to the stored score and reports how it got there', async () => {
    previousRows = [{ local_trust_score: '4.00', snapshot_month: '2026-05-01' }]

    const { draft, roi } = await snapshotFor()

    expect(roi.unavailable).toBeNull()
    expect(draft.roi_estimate).not.toBeNull()
    expect(draft.roi_estimate!.assumptions).toMatchObject({
      previousScore: 4,
      scoreDelta: draft.local_trust_score - 4,
      comparedToMonth: '2026-05-01',
      // The profile arrives from `numeric` columns as strings; what is stored must
      // not be '8000.00', because the panel and the CSV read these back.
      averageLeadValue: 8000,
      closeRate: 0.2,
    })
  })

  it('reports a first month as a first month, not as missing assumptions', async () => {
    // The owner has entered both figures. Telling them to enter them is the lie
    // this reason code exists to prevent.
    const { draft, roi } = await snapshotFor()

    expect(draft.roi_estimate).toBeNull()
    expect(roi).toEqual({ estimate: null, unavailable: 'no_earlier_snapshot' })
  })

  it('reports a score that did not rise as exactly that', async () => {
    const { draft } = await snapshotFor()
    previousRows = [{ local_trust_score: String(draft.local_trust_score), snapshot_month: '2026-05-01' }]
    queries.length = 0

    const { roi } = await snapshotFor()

    expect(roi).toEqual({ estimate: null, unavailable: 'no_increase' })
  })

  it('writes the same figure it explains', async () => {
    previousRows = [{ local_trust_score: '4.00', snapshot_month: '2026-05-01' }]

    const { draft, roi } = await snapshotFor()

    // The column and the explanation are computed by one function for exactly this
    // reason: a panel that says "no earlier month" over a stored figure, or the
    // reverse, is worse than either alone.
    const insert = queries.find(query => query.text.includes('insert into local_trust_snapshots'))!
    const written = insert.values.find(value => typeof value === 'string' && value.includes('"currency"'))

    expect(JSON.parse(written as string)).toEqual(roi.estimate)
    expect(roi.estimate).toEqual(draft.roi_estimate)
  })
})

describe('date columns as the Neon driver actually returns them', () => {
  // `@neondatabase/serverless` parses `timestamptz` and `date` into Date objects.
  // The scorer keyed months off string prefixes, so a Date fell through to its
  // '1970-01' fallback and every snapshot was filed — and upserted — under
  // 1970-01-01. The owner saw "January 1970" above their enquiry-value scenario.
  const writtenMonth = () => queries.find(query => query.text.includes('insert into local_trust_snapshots'))!.values[2]

  it('files a snapshot under the scan month when created_at is a Date', async () => {
    const { draft } = await snapshotFor({ latestScan: { ...scan, created_at: new Date('2026-06-20T00:00:00.000Z') } })

    expect(draft.snapshot_month).toBe('2026-06-01')
    expect(writtenMonth()).toBe('2026-06-01')
    expect(queries[0].values).toEqual(['client-1', 'account-1', '2026-06-01'])
  })

  it('reads Date scan_weeks — the driver builds a `date` at local midnight — and picks the newest', async () => {
    const week = (y: number, m: number, d: number) => ({
      platform: null, scan_week: new Date(y, m - 1, d), sov_score: '10.00', avg_sentiment_score: null, top_competitors: {},
    })

    // Two weeks also exercises the sort, which called .localeCompare on a Date.
    const { draft } = await snapshotFor({ pulseSummary: [week(2026, 8, 31), week(2026, 7, 6)] })

    expect(draft.snapshot_month).toBe('2026-08-01')
    expect(draft.source_pulse_week).toBe('2026-08-31')
  })
})
