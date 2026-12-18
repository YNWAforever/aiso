import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { db as Database } from '@/lib/db'
import type { Client, LocalTrustProfile, PulseWeeklySummary, Scan } from '@/lib/types'

const state = vi.hoisted(() => ({ pg: null as PGlite | null }))

vi.mock('@/lib/db', () => ({
  db: () => {
    const sql = (async (parts: TemplateStringsArray, ...values: unknown[]) => {
      const text = parts.reduce((query, part, index) => query + (index ? `$${index}` : '') + part, '')
      return (await state.pg!.query(text, values)).rows
    }) as unknown as ReturnType<typeof Database>
    return sql
  },
}))

import { db } from '@/lib/db'
import { calculateLocalTrust } from '@/lib/localTrust'
import { getOrCreateLocalTrustSnapshot } from '@/lib/localTrust/store'
import { computeWeeklySummary } from '@/lib/pulse/summary'

const sql = db()
const ACCOUNT = '10000000-0000-4000-8000-000000000011'
const CLIENT = '20000000-0000-4000-8000-000000000011'
const PROMPT = '30000000-0000-4000-8000-000000000011'
const WEEK = '2026-10-05'
const WEEKLY_SCOPE = { accountId: ACCOUNT, clientId: CLIENT, scanWeek: WEEK }

const client: Client = {
  id: CLIENT, brand_name: 'Fixture Brand', domain: 'fixture.example', industry: 'legal',
  competitors: [], status: 'active', created_at: '2026-01-01T00:00:00.000Z',
}
const profile: LocalTrustProfile = {
  id: 'profile-1', client_id: CLIENT, account_id: ACCOUNT,
  primary_services: ['tax advisory', 'company secretary'], service_area: 'Hong Kong',
  average_lead_value: 8000, close_rate: 0.2, competitors: [],
  created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
}
const scan = {
  id: crypto.randomUUID(), url: 'https://fixture.example', domain: 'fixture.example',
  score: 78, grade: 'B', industry: 'legal', region: 'HK', account_id: ACCOUNT,
  created_at: '2026-09-20T00:00:00.000Z', results: {},
} as unknown as Scan

type SnapshotResult = Awaited<ReturnType<typeof getOrCreateLocalTrustSnapshot>>
const summarize = (result: SnapshotResult) => ({
  market: result.draft.bucket_scores.find(bucket => bucket.key === 'market_authority')!.score,
  score: result.draft.local_trust_score,
  roi: result.roi,
  storedRoi: result.snapshot.roi_estimate,
})

beforeAll(async () => {
  state.pg = await PGlite.create()
  await state.pg.exec(`
    create table accounts(id uuid primary key);
    create table clients(id uuid primary key, account_id uuid references accounts(id), brand_name text, competitors text[], status text default 'active');
    create table client_entities(client_id uuid primary key references clients(id), account_id uuid references accounts(id),
      display_name text, aliases jsonb not null default '[]');
    create table prompt_bank(id uuid primary key, client_id uuid references clients(id));
    create table competitors(id uuid primary key default gen_random_uuid(), account_id uuid references accounts(id),
      client_id uuid references clients(id), name text, aliases text[] default '{}',
      created_at timestamptz default now(), archived_at timestamptz);
    create table pulse_runs(id uuid primary key, account_id uuid references accounts(id), client_id uuid references clients(id),
      scan_week date, purpose text, manifest jsonb default '{}');
    create table pulse_run_items(id uuid primary key, run_id uuid references pulse_runs(id),
      account_id uuid references accounts(id), client_id uuid references clients(id), prompt_snapshot_id uuid,
      status text, accepted_attempt_id uuid);
    create table pulse_item_attempts(id uuid primary key, item_id uuid references pulse_run_items(id),
      account_id uuid references accounts(id), client_id uuid references clients(id), raw_answer text,
      accepted boolean, collection_status text, classification jsonb, classifier_method text);
    create table pulse_metrics(id uuid primary key default gen_random_uuid(), client_id uuid references clients(id),
      prompt_id uuid, platform text, question text, raw_answer text, scan_week date, created_at timestamptz default now(),
      brand_mentioned boolean, sentiment text, classification_status text, classifier_method text, collection_outcome text,
      run_item_id uuid references pulse_run_items(id), brand_snapshot jsonb, competitors_mentioned text[]);
    create table pulse_weekly_summary(client_id uuid references clients(id), scan_week date not null, platform text,
      total_queries int, brand_mentions int, sov_score numeric(5,2), avg_sentiment_score numeric(3,2),
      top_competitors jsonb, created_at timestamptz default now(),
      unique nulls not distinct (client_id, scan_week, platform));
    create table local_trust_snapshots(id uuid primary key default gen_random_uuid(), client_id uuid not null,
      account_id uuid not null, snapshot_month date not null, local_trust_score numeric not null,
      bucket_scores jsonb not null default '[]', trust_gaps jsonb not null default '[]', roi_estimate jsonb,
      source_scan_id uuid, source_pulse_week date, created_at timestamptz not null default now(),
      unique (client_id, snapshot_month));
    create table local_trust_actions(id uuid primary key default gen_random_uuid(), client_id uuid not null,
      snapshot_id uuid not null, stable_key text not null, title text not null, bucket text not null,
      impact text not null, effort text not null, status text not null default 'open',
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
      unique (snapshot_id, stable_key));
  `)
  for (const migration of ['119_pulse_mention_conflicts', '123_pulse_usable_answers', '124_pulse_competitor_evidence']) {
    await state.pg.exec(readFileSync(`supabase/migrations/${migration}.sql`, 'utf8'))
  }
})

afterAll(async () => { await state.pg?.close() })

beforeEach(async () => {
  await state.pg!.exec(`
    truncate local_trust_actions, local_trust_snapshots, pulse_weekly_summary, pulse_metrics,
      pulse_item_attempts, pulse_run_items, pulse_runs, competitors, client_entities, prompt_bank,
      clients, accounts cascade;
  `)
  await sql`insert into accounts(id) values (${ACCOUNT})`
  await sql`insert into clients(id, account_id, brand_name) values (${CLIENT}, ${ACCOUNT}, 'Fixture Brand')`
  await sql`insert into prompt_bank(id, client_id) values (${PROMPT}, ${CLIENT})`
  await sql`insert into local_trust_snapshots(client_id, account_id, snapshot_month, local_trust_score)
    values (${CLIENT}, ${ACCOUNT}, '2026-09-01', 10)`
})

afterEach(() => vi.unstubAllEnvs())

async function answer(
  mentions: string[],
  options: { platform?: string; mentioned?: boolean; at?: string; purpose?: 'canonical' } = {},
) {
  const platform = options.platform ?? 'gpt-4o'
  const at = options.at ?? `${WEEK}T09:00:00.000Z`
  let item: string | null = null
  if (options.purpose === 'canonical') {
    const run = crypto.randomUUID()
    item = crypto.randomUUID()
    const attempt = crypto.randomUUID()
    await sql`insert into pulse_runs(id, account_id, client_id, scan_week, purpose)
      values (${run}, ${ACCOUNT}, ${CLIENT}, ${WEEK}, 'canonical')`
    await sql`insert into pulse_run_items(id, run_id, account_id, client_id, prompt_snapshot_id, status, accepted_attempt_id)
      values (${item}, ${run}, ${ACCOUNT}, ${CLIENT}, ${PROMPT}, 'succeeded', ${attempt})`
    await sql`insert into pulse_item_attempts(id, item_id, account_id, client_id, raw_answer, accepted, collection_status, classification)
      values (${attempt}, ${item}, ${ACCOUNT}, ${CLIENT}, 'Saved answer.', true, 'succeeded', '{}'::jsonb)`
  }
  await sql`insert into pulse_metrics(client_id, prompt_id, platform, question, raw_answer, scan_week, created_at,
      brand_mentioned, sentiment, classification_status, classifier_method, collection_outcome, run_item_id,
      competitors_mentioned)
    values (${CLIENT}, ${PROMPT}, ${platform}, 'Which rival?', 'Saved answer.', ${WEEK}, ${at},
      ${options.mentioned ?? false}, 'neutral', 'classified', 'fixture', 'answered', ${item}, ${mentions})`
}

const rawMentionRows = () => sql`
  select id, competitors_mentioned from pulse_metrics
  where client_id = ${CLIENT} order by id
`
const summaryRows = async () => sql`
  select * from pulse_weekly_summary where client_id = ${CLIENT} order by platform nulls last
` as unknown as PulseWeeklySummary[]
const aggregateSummary = async () => (await summaryRows()).find(row => !row.platform)!
const readSnapshot = async (pulseSummary?: PulseWeeklySummary[]) => getOrCreateLocalTrustSnapshot({
  client, accountId: ACCOUNT, latestScan: scan, profile,
  pulseSummary: pulseSummary ?? await summaryRows(), missed: [], competitors: [],
})

describe('Local Trust legacy raw competitor pressure', () => {
  it('keeps the same score and ROI for raw/canonical maps and flag rollback', async () => {
    await sql`insert into competitors(account_id, client_id, name) values (${ACCOUNT}, ${CLIENT}, 'Rival')`
    await answer(['Rival'], { platform: 'gpt-4o', mentioned: true, at: '2026-10-05T09:00:00.000Z' })
    await answer(['rival'], {
      platform: 'gemini-flash', mentioned: false, at: '2026-10-05T10:00:00.000Z', purpose: 'canonical',
    })
    const rawBefore = await rawMentionRows()

    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '0')
    await computeWeeklySummary(sql, WEEKLY_SCOPE)
    expect((await aggregateSummary()).top_competitors).toEqual({ Rival: 1, rival: 1 })
    expect((await aggregateSummary()).brand_mentions).toBe(1)
    const legacy = summarize(await readSnapshot())

    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '1')
    const flagOnWithRawMap = summarize(await readSnapshot())
    expect(flagOnWithRawMap).toEqual(legacy)

    await computeWeeklySummary(sql, WEEKLY_SCOPE)
    expect((await aggregateSummary()).top_competitors).toEqual({ Rival: 2 })
    const canonical = summarize(await readSnapshot())
    expect(canonical).toEqual(legacy)

    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '0')
    expect((await aggregateSummary()).top_competitors).toEqual({ Rival: 2 })
    const rolledBack = summarize(await readSnapshot())
    expect(rolledBack).toEqual(legacy)
    expect(legacy.roi.estimate).not.toBeNull()
    expect(legacy.storedRoi).toEqual(legacy.roi.estimate)
    expect(await rawMentionRows()).toEqual(rawBefore)
  })

  it('uses the raw maximum for an ambiguity-only canonical map without throwing', async () => {
    await sql`insert into competitors(account_id, client_id, name, aliases, created_at) values
      (${ACCOUNT}, ${CLIENT}, 'Alpha', array['Shared'], '2026-01-01'),
      (${ACCOUNT}, ${CLIENT}, 'Beta', array['Shared'], '2026-01-02')`
    await answer(['Shared'], { mentioned: false })

    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '0')
    await computeWeeklySummary(sql, WEEKLY_SCOPE)
    expect((await aggregateSummary()).top_competitors).toEqual({ Shared: 1 })
    const legacy = summarize(await readSnapshot())

    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '1')
    await computeWeeklySummary(sql, WEEKLY_SCOPE)
    expect((await aggregateSummary()).top_competitors).toBeNull()
    const canonical = summarize(await readSnapshot())
    expect(canonical).toEqual(legacy)
  })

  it('propagates a raw pressure failure without writing a snapshot', async () => {
    await answer(['Rival'], { mentioned: true })
    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '0')
    await computeWeeklySummary(sql, WEEKLY_SCOPE)

    await state.pg!.exec('alter table pulse_metrics rename to pulse_metrics_unavailable')
    try {
      await expect(readSnapshot()).rejects.toThrow(/pulse_metrics/)
    } finally {
      await state.pg!.exec('alter table pulse_metrics_unavailable rename to pulse_metrics')
    }

    expect(await sql`select count(*)::int as count from local_trust_snapshots`)
      .toEqual([{ count: 1 }])
    expect(await sql`select count(*)::int as count from local_trust_actions`)
      .toEqual([{ count: 0 }])
  })

  it('falls back to the saved aggregate map when no matching raw source rows exist', async () => {
    await sql`insert into pulse_weekly_summary(client_id, scan_week, platform, total_queries, brand_mentions,
        sov_score, avg_sentiment_score, top_competitors, created_at)
      values (${CLIENT}, ${WEEK}, null, 1, 1, 100, 1, ${JSON.stringify({ Rival: 3 })}::jsonb,
        '2026-10-06T00:00:00.000Z')`

    const rows = await summaryRows()
    const stored = summarize(await readSnapshot(rows))
    const input = (topCompetitors: PulseWeeklySummary['top_competitors']) => ({
      accountId: ACCOUNT, client, profile, scan, missed: [], competitors: [],
      pulseSummary: rows.map(row => ({ ...row, top_competitors: topCompetitors })),
      previous: { score: 10, month: '2026-09-01' },
    })
    expect(stored.market).toBe(calculateLocalTrust(input({ Rival: 3 })).bucket_scores
      .find(bucket => bucket.key === 'market_authority')!.score)
    expect(stored.market).not.toBe(calculateLocalTrust(input(null)).bucket_scores
      .find(bucket => bucket.key === 'market_authority')!.score)
  })

  it('resolves raw rows from the stored aggregate generation cutoff', async () => {
    await sql`insert into pulse_weekly_summary(client_id, scan_week, platform, total_queries, brand_mentions,
        sov_score, avg_sentiment_score, top_competitors, created_at)
      values (${CLIENT}, ${WEEK}, null, 4, 1, 25, 0, ${JSON.stringify({ Rival: 99 })}::jsonb,
        '2026-10-06T00:00:00.000Z')`
    await answer(['Rival'], { mentioned: true, at: '2026-10-05T09:00:00.000Z' })
    for (const [index, platform] of ['gpt-4o', 'gemini-flash', 'claude-haiku'].entries()) {
      await answer(['Rival'], {
        platform, mentioned: false, at: `2026-10-07T0${index + 1}:00:00.000Z`,
      })
    }

    const rows = await summaryRows()
    const stored = summarize(await readSnapshot(rows))
    const marketFor = (topCompetitors: PulseWeeklySummary['top_competitors']) => calculateLocalTrust({
      accountId: ACCOUNT, client, profile, scan, missed: [], competitors: [],
      pulseSummary: rows.map(row => ({ ...row, top_competitors: topCompetitors })),
      previous: { score: 10, month: '2026-09-01' },
    }).bucket_scores.find(bucket => bucket.key === 'market_authority')!.score

    expect(stored.market).toBe(marketFor({ Rival: 1 }))
    expect(stored.market).not.toBe(marketFor({ Rival: 4 }))
  })
})
