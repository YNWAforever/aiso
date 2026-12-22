import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { db } from '@/lib/db'
import { readCompetitorEvidence, type CompetitorEvidence } from '@/lib/pulse/competitor-evidence'
import { ALL_PLATFORMS, readShareOfVoice, shareOfVoiceCsv } from '@/lib/pulse/share-of-voice'
import { computeWeeklySummary } from '@/lib/pulse/summary'
import { listCompetitors, mergeCompetitor } from '@/lib/competitors/store'

const ACCOUNT = '10000000-0000-4000-8000-000000000001'
const OTHER = '10000000-0000-4000-8000-000000000002'
const CLIENT = '20000000-0000-4000-8000-000000000001'
const FOREIGN = '20000000-0000-4000-8000-000000000002'
const PROMPT = '30000000-0000-4000-8000-000000000001'
const WEEK = '2026-10-05'
const scope = { accountId: ACCOUNT, clientId: CLIENT }
let pg: PGlite

function sqlText(parts: TemplateStringsArray) {
  return parts.reduce((query, part, index) => query + (index ? `$${index}` : '') + part, '')
}

type PendingQuery = { text: string; values: unknown[] }
const sql = Object.assign(
  (parts: TemplateStringsArray, ...values: unknown[]) => {
    const query: PendingQuery = { text: sqlText(parts), values }
    return {
      ...query,
      then: (resolve: (rows: unknown[]) => unknown, reject: (error: unknown) => unknown) =>
        pg.query(query.text, query.values).then(result => result.rows).then(resolve, reject),
    }
  },
  {
    transaction: async (queries: PendingQuery[]) => pg.transaction(async tx => {
      const results: unknown[][] = []
      for (const query of queries) results.push((await tx.query(query.text, query.values)).rows)
      return results
    }),
  },
) as unknown as ReturnType<typeof db>

type ExplainNode = {
  'Node Type': string
  'Actual Rows': number
  'Actual Loops': number
  Plans?: ExplainNode[]
}

function windowInputRows(node: ExplainNode): number[] {
  const children = node.Plans ?? []
  const inputs = node['Node Type'] === 'WindowAgg'
    ? children.map(child => child['Actual Rows'] * child['Actual Loops'])
    : []
  return [...inputs, ...children.flatMap(windowInputRows)]
}

beforeAll(async () => {
  pg = await PGlite.create()
  await pg.exec(`
    create role aeo_app;
    create table accounts(id uuid primary key);
    create table clients(id uuid primary key, account_id uuid references accounts(id), brand_name text, competitors text[]);
    create table client_entities(client_id uuid primary key references clients(id), account_id uuid references accounts(id),
      display_name text, aliases jsonb not null default '[]');
    create table prompt_bank(id uuid primary key, client_id uuid references clients(id));
    create table competitors(id uuid primary key default gen_random_uuid(), account_id uuid references accounts(id),
      client_id uuid references clients(id), name text, aliases text[] default '{}',
      domains text[] not null default '{}', created_at timestamptz default now(),
      updated_at timestamptz default now(), archived_at timestamptz);
    create table pulse_runs(id uuid primary key, account_id uuid references accounts(id), client_id uuid references clients(id),
      scan_week date, purpose text, manifest jsonb default '{}');
    create table pulse_run_items(id uuid primary key, run_id uuid references pulse_runs(id),
      account_id uuid references accounts(id), client_id uuid references clients(id), prompt_snapshot_id uuid,
      status text, accepted_attempt_id uuid);
    create table pulse_item_attempts(id uuid primary key, item_id uuid references pulse_run_items(id),
      account_id uuid references accounts(id), client_id uuid references clients(id), raw_answer text,
      accepted boolean, collection_status text, classification jsonb, classifier_method text);
    create table pulse_metrics(id uuid primary key default gen_random_uuid(), client_id uuid references clients(id),
      prompt_id uuid, platform text, question text, raw_answer text, scan_week date, created_at timestamptz,
      brand_mentioned boolean, sentiment text, classification_status text, classifier_method text, collection_outcome text,
      run_item_id uuid references pulse_run_items(id), brand_snapshot jsonb, competitors_mentioned text[]);
    create table pulse_weekly_summary(client_id uuid references clients(id), scan_week date not null, platform text,
      total_queries int, brand_mentions int, sov_score numeric(5,2), avg_sentiment_score numeric(3,2),
      top_competitors jsonb, created_at timestamptz default now(),
      unique nulls not distinct (client_id, scan_week, platform));
    alter default privileges grant all on tables to aeo_app, public;
  `)
  for (const migration of ['119_pulse_mention_conflicts', '123_pulse_usable_answers', '124_pulse_competitor_evidence']) {
    await pg.exec(readFileSync(`supabase/migrations/${migration}.sql`, 'utf8'))
  }
})
afterAll(async () => { await pg?.close() })
beforeEach(async () => {
  await pg.exec('truncate accounts cascade')
  await sql`insert into accounts values (${ACCOUNT}), (${OTHER})`
  await sql`insert into clients(id, account_id, brand_name) values
    (${CLIENT}, ${ACCOUNT}, 'Fixture Brand'), (${FOREIGN}, ${OTHER}, 'Foreign Brand')`
})

async function answer(mentions: string[], options: {
  platform?: string; week?: string; at?: string; purpose?: string; conflict?: boolean
  incomplete?: boolean; declined?: boolean; client?: string; noPrompt?: boolean; mentioned?: boolean
  promptId?: string; sentiment?: string
} = {}) {
  const week = options.week ?? WEEK
  const client = options.client ?? CLIENT
  const account = client === FOREIGN ? OTHER : ACCOUNT
  const promptId = options.promptId ?? PROMPT
  const method = options.conflict ? 'literal-absence' : 'fixture'
  const raw = options.conflict ? 'Fixture Brand fees.' : 'Saved answer.'
  const item = options.purpose ? crypto.randomUUID() : null
  if (item) {
    const run = crypto.randomUUID()
    const attempt = crypto.randomUUID()
    await sql`insert into pulse_runs(id, account_id, client_id, scan_week, purpose)
      values (${run}, ${account}, ${client}, ${week}, ${options.purpose})`
    await sql`insert into pulse_run_items(id, run_id, account_id, client_id, prompt_snapshot_id, status, accepted_attempt_id)
      values (${item}, ${run}, ${account}, ${client}, ${promptId}, ${options.incomplete ? 'running' : 'succeeded'},
        ${options.incomplete ? null : attempt})`
    await sql`insert into pulse_item_attempts(id, item_id, account_id, client_id, raw_answer, accepted, collection_status, classifier_method)
      values (${attempt}, ${item}, ${account}, ${client}, ${raw}, ${!options.incomplete},
        ${options.incomplete ? 'started' : 'succeeded'}, ${method})`
  }
  const id = crypto.randomUUID()
  await sql`insert into pulse_metrics(id, client_id, prompt_id, platform, question, raw_answer, scan_week,
    created_at, brand_mentioned, sentiment, classification_status, classifier_method, collection_outcome, run_item_id, competitors_mentioned)
    values (${id}, ${client}, ${options.noPrompt ? null : promptId}, ${options.platform ?? 'gemini'},
      ${options.noPrompt ? null : 'Saved question?'}, ${raw}, ${week}, ${options.at ?? week}, ${options.mentioned ?? !options.conflict},
      ${options.sentiment ?? null}, 'classified', ${method}, ${options.declined ? 'declined' : 'answered'}, ${item}, ${mentions})`
  return id
}

const rawMentionArrays = () => sql`
  select m.id, m.competitors_mentioned from pulse_metrics m join clients c on c.id = m.client_id
  where c.account_id = ${ACCOUNT} and m.client_id = ${CLIENT} order by m.id`
const setCompetitorAliases = (aliases: string[]) => sql`update competitors set aliases = ${aliases}
  where account_id = ${ACCOUNT} and client_id = ${CLIENT} and name = 'Morgan Stanley'`

function configuredMentionCounts(evidence: CompetitorEvidence | null, label: string) {
  return evidence?.answers.map(answer => answer.competitors.filter(c => c.label === label).length)
}

describe('weekly competitor rollup', () => {
  const weeklyScope = { ...scope, scanWeek: WEEK }
  const summaryRows = () => sql`
    select s.* from pulse_weekly_summary s join clients c on c.id = s.client_id
    where c.account_id = ${ACCOUNT} and s.client_id = ${CLIENT} and s.scan_week = ${WEEK}
    order by s.platform nulls last`
  const brandMetrics = () => sql`
    select s.platform, s.total_queries, s.brand_mentions, s.sov_score, s.avg_sentiment_score
    from pulse_weekly_summary s join clients c on c.id = s.client_id
    where c.account_id = ${ACCOUNT} and s.client_id = ${CLIENT} and s.scan_week = ${WEEK}
    order by s.platform nulls last`

  afterEach(() => vi.unstubAllEnvs())

  async function seedRollupAnswers() {
    await sql`insert into competitors(account_id, client_id, name, aliases) values
      (${ACCOUNT}, ${CLIENT}, 'Morgan Stanley', array['摩根士丹利', 'Shared']),
      (${ACCOUNT}, ${CLIENT}, 'HSBC', array['Shared'])`
    await answer(['Morgan Stanley', '摩根士丹利'], { purpose: 'canonical', sentiment: 'positive' })
    await answer(['摩根士丹利'], { platform: 'claude', sentiment: 'negative' })
    await answer(['Shared'], { promptId: crypto.randomUUID(), mentioned: false })
    await answer(['Conflict only'], { purpose: 'canonical', conflict: true, promptId: crypto.randomUUID() })
    await answer(['Retest only'], { purpose: 'retest', platform: 'claude' })
  }

  it('counts canonical subjects per platform and upserts one aggregate', async () => {
    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '1')
    await seedRollupAnswers()

    const result = await computeWeeklySummary(sql, { ...weeklyScope, scanWeek: '2026-10-07' })
    expect(result).toEqual({ scanWeek: WEEK, platformRows: 2, aggregateRows: 1 })
    expect((await summaryRows()).map(({ platform, top_competitors }) => ({ platform, top_competitors }))).toEqual([
      { platform: 'claude', top_competitors: { 'Morgan Stanley': 1 } },
      { platform: 'gemini', top_competitors: { 'Morgan Stanley': 1 } },
      { platform: null, top_competitors: { 'Morgan Stanley': 2 } },
    ])

    await computeWeeklySummary(sql, weeklyScope)
    expect((await summaryRows()).filter(row => row.platform === null)).toHaveLength(1)
  })

  it('limits canonical evidence ranking to the scoped client among 30 clients', async () => {
    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '1')
    await sql`insert into clients (id, account_id, brand_name)
      select gen_random_uuid(), case when n = 1 then ${ACCOUNT}::uuid else ${OTHER}::uuid end, 'Fixture ' || n
      from generate_series(1, 28) n`
    await sql`insert into pulse_metrics
      (client_id, prompt_id, platform, question, raw_answer, scan_week, created_at, brand_mentioned,
        classification_status, classifier_method, collection_outcome, competitors_mentioned)
      select c.id, gen_random_uuid(), 'gemini', 'Fixture question ' || n, 'Saved answer.',
        ${WEEK}::date, ${WEEK}::date, true, 'classified', 'fixture', 'answered',
        array[case when c.id = ${CLIENT}::uuid then 'Scoped Rival' else 'Unrelated Rival' end]
      from clients c cross join generate_series(1, 50) n`

    const plans: ExplainNode[] = []
    const explainSql = (async (parts: TemplateStringsArray, ...values: unknown[]) => {
      const { rows } = await pg.query<{ 'QUERY PLAN': [{ Plan: ExplainNode }] }>(
        `explain (analyze, format json) ${sqlText(parts)}`, values,
      )
      plans.push(rows[0]['QUERY PLAN'][0].Plan)
      return []
    }) as unknown as ReturnType<typeof db>

    await computeWeeklySummary(explainSql, weeklyScope)

    expect(plans).toHaveLength(1)
    expect(Math.max(...windowInputRows(plans[0]))).toBe(50)
    expect((await summaryRows()).at(-1)).toMatchObject({
      platform: null, total_queries: 50, top_competitors: { 'Scoped Rival': 50 },
    })
  })

  it('preserves all brand metrics when the flag changes', async () => {
    await seedRollupAnswers()
    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '0')
    await computeWeeklySummary(sql, weeklyScope)
    const legacy = await brandMetrics()
    expect(legacy).toHaveLength(3)
    expect(legacy.at(-1)).toMatchObject({
      platform: null, total_queries: 4, brand_mentions: 2, sov_score: '50.00', avg_sentiment_score: '0.00',
    })
    expect((await summaryRows()).at(-1)?.top_competitors).toEqual({
      'Morgan Stanley': 1, '摩根士丹利': 2, 'Shared': 1, 'Conflict only': 1,
    })

    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '1')
    await computeWeeklySummary(sql, weeklyScope)
    expect(await brandMetrics()).toEqual(legacy)
  })

  it('replaces the saved competitor map raw -> canonical -> raw across 0 -> 1 -> 0', async () => {
    await seedRollupAnswers()
    const raw = { 'Morgan Stanley': 1, '摩根士丹利': 2, 'Shared': 1, 'Conflict only': 1 }
    const canonical = { 'Morgan Stanley': 2 }
    const savedMap = async () => (await summaryRows()).at(-1)?.top_competitors

    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '0')
    await computeWeeklySummary(sql, weeklyScope)
    expect(await savedMap()).toEqual(raw)
    const metrics = await brandMetrics()

    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '1')
    await computeWeeklySummary(sql, weeklyScope)
    expect(await savedMap()).toEqual(canonical)
    expect(await brandMetrics()).toEqual(metrics)

    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '0')
    await computeWeeklySummary(sql, weeklyScope)
    expect(await savedMap()).toEqual(raw)
    expect(await brandMetrics()).toEqual(metrics)
  })

  it.each(['1', '0'])('a wrong account cannot create or refresh any rows with flag %s', async flag => {
    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', flag)
    await seedRollupAnswers()
    const wrongScope = { ...weeklyScope, accountId: OTHER }
    const noRows = { scanWeek: WEEK, platformRows: 0, aggregateRows: 0 }

    expect(await computeWeeklySummary(sql, wrongScope)).toEqual(noRows)
    expect(await summaryRows()).toEqual([])

    await computeWeeklySummary(sql, weeklyScope)
    await sql`update pulse_weekly_summary s set created_at = '2000-01-01'
      from clients c where c.id = s.client_id and c.account_id = ${ACCOUNT}
        and s.client_id = ${CLIENT} and s.scan_week = ${WEEK}`
    const before = await summaryRows()
    expect(before).toHaveLength(3)
    expect(await computeWeeklySummary(sql, wrongScope)).toEqual(noRows)
    expect(await summaryRows()).toEqual(before)
  })
})

describe('share of voice reader', () => {
  afterEach(() => vi.unstubAllEnvs())

  it.each(['1', '0'])('reads the scoped count and CSV for flag %s', async flag => {
    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', flag)
    await sql`insert into competitors(account_id, client_id, name, aliases, created_at) values
      (${ACCOUNT}, ${CLIENT}, 'Morgan Stanley', array['摩根士丹利', 'Shared'], '2026-01-01'),
      (${ACCOUNT}, ${CLIENT}, 'HSBC', array['Shared', 'Morgan Stanley'], '2026-01-02')`
    await answer(['Morgan Stanley', '摩根士丹利'])
    await answer(['Shared'], { platform: 'claude' })
    await answer(['摩根士丹利'], { platform: 'gpt-4o', purpose: 'canonical', conflict: true })
    const queries: string[] = []
    const recordingSql = ((parts: TemplateStringsArray, ...values: unknown[]) => {
      queries.push(parts.join('?'))
      return sql(parts, ...values)
    }) as typeof sql

    const view = await readShareOfVoice(recordingSql, ACCOUNT, CLIENT)
    expect(view).not.toBeNull()
    if (!view) throw new Error('expected share of voice for owned brand')
    const queryText = queries.join('\n')
    const morganStanley = view.subjects.find(subject => subject.label === 'Morgan Stanley')
    if (flag === '1') {
      expect(view.ambiguous).toBe(true)
      expect(view.ambiguousWeeks).toEqual([WEEK])
      expect(morganStanley?.cells[WEEK]).toEqual({
        [ALL_PLATFORMS]: { mentions: 1, answers: 2, share: 50 },
        gemini: { mentions: 1, answers: 1, share: 100 },
        claude: { mentions: 0, answers: 1, share: 0 },
      })
      expect(view.subjects.find(subject => subject.label === 'HSBC')?.cells[WEEK][ALL_PLATFORMS])
        .toEqual({ mentions: 0, answers: 2, share: 0 })
      expect(shareOfVoiceCsv(view)).toContain('2026-10-05,all,Morgan Stanley,competitor,1,2,50')
      expect(queryText).toMatch(/pulse_competitor_forms/)
      expect(queryText).toMatch(/pulse_answer_competitors/)
      queries.length = 0
      expect(await readShareOfVoice(recordingSql, OTHER, CLIENT)).toBeNull()
      expect(queries).toHaveLength(1)
      expect(queries[0]).toMatch(/from clients/)
    } else {
      expect(view).not.toHaveProperty('ambiguous')
      expect(view).not.toHaveProperty('ambiguousWeeks')
      expect(morganStanley?.cells[WEEK][ALL_PLATFORMS]).toEqual({ mentions: 2, answers: 3, share: 66.7 })
      expect(queryText).toMatch(/from pulse_metrics/)
      expect(queryText).not.toMatch(/pulse_answer_competitors|pulse_competitor_forms/)
    }
  })
})

describe('scoped competitor evidence', () => {
  it('folds a bilingual alias once per answer and leaves raw arrays untouched', async () => {
    await sql`insert into competitors(account_id, client_id, name, aliases)
      values (${ACCOUNT}, ${CLIENT}, 'Morgan Stanley', array['摩根士丹利'])`
    await answer(['Morgan Stanley', '摩根士丹利', 'MORGAN STANLEY'], { purpose: 'canonical', at: '2026-10-05T09:00:00Z' })
    await answer(['摩根士丹利'], { platform: 'claude', at: '2026-10-05T10:00:00Z' })
    await answer([], { platform: 'gpt-4o', at: '2026-10-05T11:00:00Z', noPrompt: true })
    const before = await rawMentionArrays()
    const evidence = await readCompetitorEvidence(sql, scope, 4)
    expect(evidence?.configured).toContainEqual({ key: 'competitor:morgan stanley', label: 'Morgan Stanley' })
    expect(evidence?.answers).toHaveLength(3)
    expect(configuredMentionCounts(evidence, 'Morgan Stanley')).toEqual([1, 1, 0])
    expect(evidence?.answers[2]).toMatchObject({ question: null, promptId: null, competitors: [] })
    await setCompetitorAliases(['摩根士丹利'])
    expect(configuredMentionCounts(await readCompetitorEvidence(sql, scope, 4), 'Morgan Stanley')).toEqual([1, 1, 0])
    await setCompetitorAliases([])
    const split = await readCompetitorEvidence(sql, scope, 4)
    expect(configuredMentionCounts(split, 'Morgan Stanley')).toEqual([1, 0, 0])
    expect(configuredMentionCounts(split, '摩根士丹利')).toEqual([1, 1, 0])
    expect(split?.answers[1].competitors).toEqual([{ key: 'other:摩根士丹利', label: '摩根士丹利', kind: 'other' }])
    expect(await rawMentionArrays()).toEqual(before)
  })

  it('applies self, exact-name, alias, legacy and unconfigured priority', async () => {
    await sql`insert into client_entities values (${CLIENT}, ${ACCOUNT}, 'Display Brand', '["FB"]')`
    await sql`update clients set competitors = array['Legacy Name','Legacy Only','legacy only','Shared','FB']
      where id = ${CLIENT} and account_id = ${ACCOUNT}`
    await sql`insert into competitors(account_id,client_id,name,aliases,created_at) values
      (${ACCOUNT},${CLIENT},'Acme Group',array['Acme','Legacy Name','Shared','FB','Common'],'2026-01-01'),
      (${ACCOUNT},${CLIENT},'Acme',array['Shared','Common','Solo',' SOLO '],'2026-01-02'),
      (${ACCOUNT},${CLIENT},'ＦＢ',array['Ignored'],'2026-01-03'),
      (${ACCOUNT},${CLIENT},'ＡＣＭＥ',array['Duplicate'],'2026-01-04')`
    const first = await answer(['Ａcme', 'Shared', 'Common', 'FB', 'Fixture Brand', 'Display Brand', ' '])
    await answer(['Legacy Name', 'Legacy Only', 'Solo'], { platform: 'claude', at: '2026-10-05T10:00:00Z' })
    await answer(['Ignored', 'Duplicate'], { platform: 'gpt-4o', at: '2026-10-05T11:00:00Z' })

    const evidence = await readCompetitorEvidence(sql, scope, 4)
    expect(evidence?.configured.map(c => c.label)).toEqual(['Acme Group', 'Acme', 'Legacy Only'])
    expect(evidence?.answers).toHaveLength(3)
    expect(evidence?.answers[0].competitors).toEqual([{ key: 'competitor:acme', label: 'Acme', kind: 'competitor' }])
    expect(evidence?.answers[1].competitors.map(c => c.label).sort()).toEqual(['Acme', 'Acme Group', 'Legacy Only'])
    expect(evidence?.answers[2].competitors.map(c => c.key).sort()).toEqual(['other:duplicate', 'other:ignored'])
    expect(evidence?.ambiguous).toBe(true)
    expect(evidence?.answers.map(a => a.ambiguous)).toEqual([true, false, false])
    expect(await sql`select subject_key, label from pulse_answer_competitors
      where account_id = ${ACCOUNT} and client_id = ${CLIENT} and observation_id = ${first} and kind = 'ambiguous'`)
      .toEqual([{ subject_key: null, label: null }])
    expect(await sql`select form_key, kind, subject_key, label, subject_order from pulse_competitor_forms
      where account_id = ${ACCOUNT} and client_id = ${CLIENT} and form_key in ('fb','legacy name','shared','solo')
      order by form_key`).toEqual([
      { form_key: 'fb', kind: 'self', subject_key: null, label: 'Fixture Brand', subject_order: null },
      { form_key: 'legacy name', kind: 'alias', subject_key: 'competitor:acme group', label: 'Acme Group', subject_order: 1 },
      { form_key: 'shared', kind: 'ambiguous', subject_key: null, label: null, subject_order: null },
      { form_key: 'solo', kind: 'alias', subject_key: 'competitor:acme', label: 'Acme', subject_order: 2 },
    ])
  })

  it('caps active and legacy names together and ignores aliases outside the first ten', async () => {
    await sql`insert into competitors(account_id,client_id,name,aliases,created_at)
      select ${ACCOUNT}, ${CLIENT}, 'Name ' || n, array['Alias ' || n], date '2026-01-01' + n
      from generate_series(1, 11) n`
    await sql`update clients set competitors = array[' ', 'Name 1', 'Alias 1', 'Last', 'Extra']
      where id = ${CLIENT} and account_id = ${ACCOUNT}`
    await answer(['Alias 11'])
    const full = await readCompetitorEvidence(sql, scope, 4)
    expect(full?.configured).toHaveLength(10)
    expect(full?.configured.at(-1)?.label).toBe('Name 10')
    expect(full?.answers[0].competitors[0].key).toBe('other:alias 11')
    await sql`update competitors set archived_at = now()
      where account_id = ${ACCOUNT} and client_id = ${CLIENT} and name in ('Name 10', 'Name 11')`
    const legacy = await readCompetitorEvidence(sql, scope, 4)
    expect(legacy?.configured).toHaveLength(10)
    expect(legacy?.configured.at(-1)).toEqual({ key: 'competitor:last', label: 'Last' })
  })

  it('ignores archived and foreign aliases and excludes ineligible answers before resolving labels', async () => {
    await sql`insert into competitors(account_id,client_id,name,aliases,archived_at) values
      (${ACCOUNT},${CLIENT},'Archived',array['Local'],now()),
      (${OTHER},${FOREIGN},'Foreign',array['Local'],null)`
    await answer(['LOCAL', 'HIDDEN'], { client: FOREIGN, week: '2026-09-07' })
    await answer(['LOCAL'], { week: '2026-09-28' })
    await answer(['LOCAL'], { week: '2026-09-28', purpose: 'canonical', conflict: true, at: '2026-09-28T10:00:00Z' })
    const id = await answer(['Local'], { purpose: 'canonical', mentioned: false })
    await answer(['RETEST'], { purpose: 'retest', at: '2026-10-05T11:00:00Z' })
    await answer(['OUTREACH'], { purpose: 'outreach', platform: 'claude' })
    await answer(['INCOMPLETE'], { purpose: 'canonical', platform: 'gpt-4o', incomplete: true })
    await answer(['DECLINED'], { week: '2026-10-12', declined: true })
    expect(await readCompetitorEvidence(sql, scope, 4)).toEqual({
      brandName: 'Fixture Brand', configured: [], weeks: [WEEK], ambiguous: false,
      answers: [{
        observationId: id, week: WEEK, platform: 'gemini', promptId: PROMPT, question: 'Saved question?',
        brandMentioned: false, competitors: [{ key: 'other:local', label: 'Local', kind: 'other' }], ambiguous: false,
      }],
    })
    expect(await sql`select observation_id from pulse_answer_competitors
      where account_id = ${ACCOUNT} and client_id = ${CLIENT}`).toEqual([{ observation_id: id }])
  })

  it('lists zero-hit configured names and bounds both windows', async () => {
    await sql`insert into competitors(account_id,client_id,name,aliases) values
      (${ACCOUNT},${CLIENT},'Hang Seng Bank',array['Shared']), (${ACCOUNT},${CLIENT},'Acme',array['Shared'])`
    const weeks = ['2026-10-05', '2026-09-28', '2026-09-21', '2026-09-14',
      '2026-09-07', '2026-08-31', '2026-08-24', '2026-08-17']
    await answer([' zebra ', ' Zebra '], { week: '2026-08-03' })
    for (const week of weeks) await answer(week === '2026-09-07' ? ['Shared'] : ['ZEBRA', 'zebra'], { week })
    await answer([], { platform: 'claude' })
    const four = await readCompetitorEvidence(sql, scope, 4)
    const eight = await readCompetitorEvidence(sql, scope, 8)
    expect(four?.weeks).toEqual(weeks.slice(0, 4))
    expect(eight?.weeks).toEqual(weeks)
    expect(four?.answers).toHaveLength(5)
    expect(eight?.answers).toHaveLength(9)
    expect(four?.configured.map(c => c.label)).toContain('Hang Seng Bank')
    expect(four?.ambiguous).toBe(false)
    expect(eight?.ambiguous).toBe(true)
    const zebra = { key: 'other:zebra', kind: 'other', label: 'Zebra' }
    expect(four?.answers.flatMap(a => a.competitors)).toEqual(Array(4).fill(zebra))
    expect(eight?.answers.flatMap(a => a.competitors)).toEqual(Array(7).fill(zebra))
  })

  it.each([4, 8] as const)('keeps configured names without eligible answers over %i weeks', async window => {
    await sql`update clients set competitors = array['Legacy Only'] where id = ${CLIENT} and account_id = ${ACCOUNT}`
    await answer(['Legacy Only'], { declined: true })
    expect(await readCompetitorEvidence(sql, scope, window)).toEqual({
      brandName: 'Fixture Brand', configured: [{ key: 'competitor:legacy only', label: 'Legacy Only' }],
      weeks: [], answers: [], ambiguous: false,
    })
  })

  it('returns null for a foreign brand and throws on a failed read', async () => {
    expect(await readCompetitorEvidence(sql, { accountId: OTHER, clientId: CLIENT }, 4)).toBeNull()
    expect(await readCompetitorEvidence(sql, { accountId: ACCOUNT, clientId: crypto.randomUUID() }, 4)).toBeNull()
    const failingSql = (() => { throw new Error('database unavailable') }) as unknown as typeof sql
    await expect(readCompetitorEvidence(failingSql, scope, 4)).rejects.toThrow('database unavailable')
    await pg.exec('begin; drop view pulse_answer_competitors')
    try {
      await expect(readCompetitorEvidence(sql, scope, 4)).rejects.toThrow(/pulse_answer_competitors/)
    } finally {
      await pg.exec('rollback')
    }
  })

  it('reads the brand, configured identities and answers in one scoped statement', async () => {
    await sql`insert into competitors(account_id, client_id, name, aliases)
      values (${ACCOUNT}, ${CLIENT}, 'Rival', array['Rival Co'])`
    await answer(['Rival'], { platform: 'gpt-4o' })
    await answer(['Rival Co'], { platform: 'gemini' })
    const statements: string[] = []
    const recordingSql = ((parts: TemplateStringsArray, ...values: unknown[]) => {
      statements.push(sqlText(parts))
      return sql(parts, ...values)
    }) as unknown as typeof sql

    const evidence = await readCompetitorEvidence(recordingSql, scope, 4)

    expect(evidence).toMatchObject({
      brandName: 'Fixture Brand',
      configured: [{ key: 'competitor:rival', label: 'Rival' }],
      weeks: [WEEK],
      ambiguous: false,
    })
    expect(evidence?.answers).toHaveLength(2)
    expect(statements).toHaveLength(1)
    expect(statements[0]).toMatch(/pulse_competitor_forms/)
    expect(statements[0]).toMatch(/pulse_answer_competitors/)
    expect(statements[0]).toMatch(/f\.account_id\s*=/)
    expect(statements[0]).toMatch(/f\.client_id\s*=/)
    expect(statements[0]).toMatch(/s\.account_id\s*=/)
    expect(statements[0]).toMatch(/s\.client_id\s*=/)
  })

  it('keeps configured identities and answers on one snapshot when an archive lands between reads', async () => {
    await sql`insert into competitors(account_id, client_id, name)
      values (${ACCOUNT}, ${CLIENT}, 'Rival')`
    await answer(['Rival'])
    let releaseArchive!: (task: Promise<void>) => void
    const archiveStarted = new Promise<Promise<void>>(resolve => { releaseArchive = resolve })
    let calls = 0
    const archiveRival = () => sql`update competitors set archived_at = now()
      where account_id = ${ACCOUNT} and client_id = ${CLIENT} and name = 'Rival'`.then(() => undefined)
    const archivingSql = (async (parts: TemplateStringsArray, ...values: unknown[]) => {
      calls += 1
      const text = sqlText(parts)
      const hasForms = text.includes('pulse_competitor_forms')
      const hasAnswers = text.includes('pulse_answer_competitors')
      if (hasForms && !hasAnswers) {
        const rows = await sql(parts, ...values)
        const archive = archiveRival()
        releaseArchive(archive)
        await archive
        return rows
      }
      if (hasAnswers && !hasForms) {
        await (await archiveStarted)
        return sql(parts, ...values)
      }
      const rows = await sql(parts, ...values)
      if (hasForms && hasAnswers) {
        const archive = archiveRival()
        releaseArchive(archive)
        await archive
      }
      return rows
    }) as unknown as typeof sql

    const evidence = await readCompetitorEvidence(archivingSql, scope, 4)

    expect(calls).toBe(1)
    expect(evidence?.configured).toEqual([{ key: 'competitor:rival', label: 'Rival' }])
    expect(evidence?.answers[0].competitors).toEqual([
      { key: 'competitor:rival', label: 'Rival', kind: 'competitor' },
    ])
    const afterArchive = await readCompetitorEvidence(sql, scope, 4)
    expect(afterArchive?.configured).toEqual([])
    expect(afterArchive?.answers[0].competitors).toEqual([
      { key: 'other:rival', label: 'Rival', kind: 'other' },
    ])
  })

  it.each([
    ['pulse_competitor_forms', ['account_id', 'client_id', 'form_key', 'subject_key', 'label', 'kind', 'subject_order']],
    ['pulse_answer_competitors', ['account_id', 'client_id', 'observation_id', 'scan_week', 'platform', 'subject_key', 'label', 'kind']],
  ] as const)('exposes only scoped columns and invoker SELECT on %s', async (view, columns) => {
    const rows = await sql`select column_name from information_schema.columns
      where table_schema = 'public' and table_name = ${view} order by ordinal_position`
    expect(rows.map(row => row.column_name)).toEqual(columns)
    expect(await sql`select 'security_invoker=true' = any(reloptions) as invoker
      from pg_class where oid = ${`public.${view}`}::regclass`).toEqual([{ invoker: true }])
    expect(await sql`select grantee, privilege_type from information_schema.table_privileges
      where table_schema = 'public' and table_name = ${view} and grantee in ('aeo_app', 'PUBLIC')`)
      .toEqual([{ grantee: 'aeo_app', privilege_type: 'SELECT' }])
  })
})

describe('reviewed competitor merge', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('merges two script rows into one canonical competitor and counts once per answer', async () => {
    vi.stubEnv('FEATURE_PULSE_COMPETITOR_TRUST', '1')
    const [target] = await sql`insert into competitors(account_id, client_id, name, aliases, domains, created_at)
      values (${ACCOUNT}, ${CLIENT}, 'Morgan Stanley', array['MS'], array['morganstanley.com'], '2026-01-01')
      returning id` as Array<{ id: string }>
    const [source] = await sql`insert into competitors(account_id, client_id, name, aliases, domains, created_at)
      values (${ACCOUNT}, ${CLIENT}, '摩根士丹利', array['大摩'], array['morganstanley.com.cn'], '2026-01-02')
      returning id` as Array<{ id: string }>
    await sql`update clients set competitors = array['Morgan Stanley', '摩根士丹利']
      where id = ${CLIENT} and account_id = ${ACCOUNT}`
    await answer(['Morgan Stanley', '摩根士丹利', 'MORGAN STANLEY'], { purpose: 'canonical', at: '2026-10-05T09:00:00Z' })
    await answer(['摩根士丹利'], { platform: 'claude', at: '2026-10-05T10:00:00Z' })
    await answer([], { platform: 'gpt-4o', at: '2026-10-05T11:00:00Z', noPrompt: true })

    const before = await readCompetitorEvidence(sql, scope, 4)
    expect(before?.configured.map(c => c.label)).toEqual(['Morgan Stanley', '摩根士丹利'])
    expect(configuredMentionCounts(before, 'Morgan Stanley')).toEqual([1, 0, 0])
    expect(configuredMentionCounts(before, '摩根士丹利')).toEqual([1, 1, 0])
    const rawBefore = await rawMentionArrays()

    const merged = await mergeCompetitor(sql, ACCOUNT, CLIENT, source!.id, target!.id)
    expect(merged).toMatchObject({
      status: 'merged',
      archivedId: source!.id,
      competitor: {
        id: target!.id,
        name: 'Morgan Stanley',
        aliases: ['MS', '摩根士丹利', '大摩'],
        domains: ['morganstanley.com', 'morganstanley.com.cn'],
      },
    })
    expect(await sql`select archived_at from competitors where id = ${source!.id}`)
      .not.toEqual([{ archived_at: null }])
    expect((await listCompetitors(sql, ACCOUNT, CLIENT))?.map(c => c.name)).toEqual(['Morgan Stanley'])
    expect(await sql`select competitors from clients where id = ${CLIENT}`)
      .toEqual([{ competitors: ['Morgan Stanley'] }])

    const after = await readCompetitorEvidence(sql, scope, 4)
    expect(after?.configured).toEqual([{ key: 'competitor:morgan stanley', label: 'Morgan Stanley' }])
    expect(configuredMentionCounts(after, 'Morgan Stanley')).toEqual([1, 1, 0])
    expect(after?.answers[0].competitors).toEqual([
      { key: 'competitor:morgan stanley', label: 'Morgan Stanley', kind: 'competitor' },
    ])
    expect(await rawMentionArrays()).toEqual(rawBefore)

    const share = await readShareOfVoice(sql, ACCOUNT, CLIENT)
    expect(share?.subjects.filter(subject => subject.kind === 'competitor').map(subject => subject.label))
      .toEqual(['Morgan Stanley'])
    expect(share?.ambiguous).toBe(false)
    expect(shareOfVoiceCsv(share!)).toContain('Morgan Stanley,competitor,2,3,66.7')

    await computeWeeklySummary(sql, { ...scope, scanWeek: WEEK })
    const [aggregate] = await sql`select top_competitors from pulse_weekly_summary
      where client_id = ${CLIENT} and scan_week = ${WEEK} and platform is null`
    expect(aggregate?.top_competitors).toEqual({ 'Morgan Stanley': 2 })
  })

  it('rejects alias and domain cap overflow atomically without archiving or changing the target', async () => {
    const [target] = await sql`insert into competitors(account_id, client_id, name, aliases, domains, created_at)
      values (${ACCOUNT}, ${CLIENT}, 'Acme', array['A1','A2','A3','A4','A5'], array['a.com','b.com','c.com','d.com','e.com'], '2026-01-01')
      returning id` as Array<{ id: string }>
    const [aliasSource] = await sql`insert into competitors(account_id, client_id, name, created_at)
      values (${ACCOUNT}, ${CLIENT}, 'Rival', '2026-01-02') returning id` as Array<{ id: string }>
    expect(await mergeCompetitor(sql, ACCOUNT, CLIENT, aliasSource!.id, target!.id))
      .toEqual({ status: 'limit', field: 'aliases' })
    expect(await sql`select aliases, archived_at from competitors where id = ${target!.id}`)
      .toEqual([{ aliases: ['A1', 'A2', 'A3', 'A4', 'A5'], archived_at: null }])
    expect(await sql`select archived_at from competitors where id = ${aliasSource!.id}`)
      .toEqual([{ archived_at: null }])

    const [domainTarget] = await sql`insert into competitors(account_id, client_id, name, domains, created_at)
      values (${ACCOUNT}, ${CLIENT}, 'Beta', array['a.com','b.com','c.com','d.com','e.com'], '2026-01-03')
      returning id` as Array<{ id: string }>
    const [domainSource] = await sql`insert into competitors(account_id, client_id, name, domains, created_at)
      values (${ACCOUNT}, ${CLIENT}, 'Beta HK', array['f.com'], '2026-01-04') returning id` as Array<{ id: string }>
    expect(await mergeCompetitor(sql, ACCOUNT, CLIENT, domainSource!.id, domainTarget!.id))
      .toEqual({ status: 'limit', field: 'domains' })
    expect(await sql`select aliases, domains, archived_at from competitors where id = ${domainTarget!.id}`)
      .toEqual([{ aliases: [], domains: ['a.com', 'b.com', 'c.com', 'd.com', 'e.com'], archived_at: null }])
    expect(await sql`select archived_at from competitors where id = ${domainSource!.id}`)
      .toEqual([{ archived_at: null }])
  })

  it('refuses self, foreign, archived and missing rows', async () => {
    const [target] = await sql`insert into competitors(account_id, client_id, name)
      values (${ACCOUNT}, ${CLIENT}, 'Acme') returning id` as Array<{ id: string }>
    const [source] = await sql`insert into competitors(account_id, client_id, name)
      values (${ACCOUNT}, ${CLIENT}, 'Acme HK') returning id` as Array<{ id: string }>
    const [foreign] = await sql`insert into competitors(account_id, client_id, name)
      values (${OTHER}, ${FOREIGN}, 'Foreign Rival') returning id` as Array<{ id: string }>
    expect(await mergeCompetitor(sql, ACCOUNT, CLIENT, source!.id, source!.id)).toEqual({ status: 'invalid' })
    expect(await mergeCompetitor(sql, ACCOUNT, CLIENT, foreign!.id, target!.id)).toEqual({ status: 'not_found' })
    expect(await mergeCompetitor(sql, OTHER, CLIENT, source!.id, target!.id)).toEqual({ status: 'not_found' })
    expect(await mergeCompetitor(sql, ACCOUNT, CLIENT, source!.id, crypto.randomUUID())).toEqual({ status: 'not_found' })
    await sql`update competitors set archived_at = now() where id = ${target!.id}`
    expect(await mergeCompetitor(sql, ACCOUNT, CLIENT, source!.id, target!.id)).toEqual({ status: 'not_found' })
  })

  it('deduplicates reviewed aliases and domains by NFKC and case', async () => {
    const [target] = await sql`insert into competitors(account_id, client_id, name, aliases, domains)
      values (${ACCOUNT}, ${CLIENT}, 'Acme', array['ＨＳＢＣ', 'Acme Co'], array['acme.com']) returning id` as Array<{ id: string }>
    const [source] = await sql`insert into competitors(account_id, client_id, name, aliases, domains)
      values (${ACCOUNT}, ${CLIENT}, 'hsbc', array['HSBC', 'Acme Co', '  '], array['ACME.com', 'hk.example']) returning id` as Array<{ id: string }>
    const result = await mergeCompetitor(sql, ACCOUNT, CLIENT, source!.id, target!.id)
    expect(result).toMatchObject({
      status: 'merged',
      competitor: { aliases: ['ＨＳＢＣ', 'Acme Co'], domains: ['acme.com', 'hk.example'] },
    })
  })
})
