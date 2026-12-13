import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadWeeklyPulseComparison } from '@/lib/conversation-studio/weekly-sources'
import { loadImprovementHome, loadImprovementStarts, resolvePulseImprovement } from '@/lib/conversation-studio/improvement-starts'
import { readImprovement } from '@/lib/conversation-studio/page-improvements'
import { loadObservationDetail, loadObservationSnapshot } from '@/lib/observations/store'
import { parseObservationQuery } from '@/lib/observations/query'
import { loadOwnedOpportunitySources } from '@/lib/opportunities/store'
import { deriveSuggestions } from '@/lib/opportunities/rules'

const state = vi.hoisted(() => ({ pg: null as PGlite | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({
  db:
    () =>
    async (parts: TemplateStringsArray, ...values: unknown[]) => {
      const text = parts.reduce((out, part, i) => out + (i ? `$${i}` : '') + part, '')
      return (await state.pg!.query(text, values)).rows
    },
}))
const scope = { accountId: randomUUID(), clientId: randomUUID() }
const sibling = { accountId: scope.accountId, clientId: randomUUID() }
const foreign = { accountId: randomUUID(), clientId: randomUUID() }
const domain = 'example.com',
  page = `https://${domain}/a`,
  second = `https://${domain}/b`,
  connection = randomUUID()
const utcDay = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10)
const starts = (search = true) => loadImprovementStarts(scope, domain, search)
const home = () => loadImprovementHome(scope, domain, true)

beforeAll(async () => {
  const pg = (state.pg = await PGlite.create())
  await pg.exec(`set time zone 'Asia/Hong_Kong'; create role aeo_app;
    create table clients(id uuid primary key,account_id uuid,domain text,unique(id,account_id));
    create table google_connections(id uuid,account_id uuid,status text);
    create table search_console_bindings(account_id uuid,client_id uuid,connection_id uuid,site_url text,permission_level text,bound_domain text,backfill_pending boolean,bound_at timestamptz);
    create table search_console_page_queries(account_id uuid,client_id uuid,page_url text,date date,synced_at timestamptz,query text,clicks int,impressions int);
    create table pulse_runs(id uuid,client_id uuid,account_id uuid,purpose text,scan_week date);
    create table pulse_run_items(id uuid,run_id uuid,client_id uuid,account_id uuid,snapshot jsonb,platform text,accepted_attempt_id uuid);
    create table pulse_item_attempts(id uuid,item_id uuid,client_id uuid,account_id uuid,finished_at timestamptz,accepted boolean,collection_status text,
      requested_model text,actual_model text,grounding text,search_evidence jsonb,collector text,collector_version text,raw_answer text);
    create table pulse_metrics(id uuid,run_item_id uuid,client_id uuid,question text,scan_week date,brand_mentioned boolean,classification_status text,raw_answer text,created_at timestamptz,platform text,
      prompt_snapshot jsonb,requested_model text,actual_model text,grounding text,search_evidence jsonb,collected_at timestamptz);
    create table outcome_events(account_id uuid,client_id uuid,kind text,conversions int);`)
  await pg.exec(`alter table clients add brand_name text;
    create table client_entities(client_id uuid,account_id uuid,display_name text,aliases jsonb);
    alter table pulse_metrics add classifier_method text,add brand_snapshot jsonb,
      add prompt_id uuid, add collection_outcome text, add provider_request_id text, add provider_citations jsonb,
      add provider_finish_reason text, add classifier_version text, add sentiment text, add matched_text jsonb;
    create table prompt_bank(id uuid,client_id uuid,question text,category text,language text,is_active boolean, purpose text not null default 'monitor');
    alter table pulse_runs add manifest jsonb;
    alter table pulse_run_items add prompt_snapshot_id uuid;
    alter table pulse_item_attempts add classification jsonb,add classifier_method text,
      add provider_request_id text,add provider_citations jsonb,add provider_finish_reason text;`)
  for (const name of [
    '115_studio_page_improvements',
    '116_studio_buyer_sections',
    '117_studio_offer_reviews',
    '118_studio_goal_results',
    '119_pulse_mention_conflicts',
  ]) {
    await pg.exec(readFileSync(`supabase/migrations/${name}.sql`, 'utf8'))
  }
})
afterAll(async () => {
  await state.pg?.close()
})
beforeEach(async () => {
  const pg = state.pg!
  await pg.exec(
    `truncate clients cascade; truncate client_entities,search_console_bindings,google_connections,search_console_page_queries,pulse_metrics,pulse_run_items,pulse_runs,pulse_item_attempts`,
  )
  for (const owner of [scope, sibling, foreign])
    await pg.query('insert into clients values($1,$2,$3)', [owner.clientId, owner.accountId, domain])
  await pg.query(`insert into google_connections values ($1,$2,'active')`, [connection, scope.accountId])
  await pg.query(
    `insert into search_console_bindings values ($1,$2,$3,'sc-domain:example.com','siteOwner',$4,false,now()-interval '2 days')`,
    [scope.accountId, scope.clientId, connection, domain],
  )
})
async function searchRow(
  question: string,
  impressions: number,
  clicks: number,
  { url = page, day = -1, synced = 0, owner = scope } = {},
) {
  await state.pg!.query(
    "insert into search_console_page_queries values($1,$2,$3,$4::date,now()+$5::int*interval '1 day',$6,$7,$8)",
    [owner.accountId, owner.clientId, url, utcDay(day), synced, question, clicks, impressions],
  )
}
async function saved(question: string, inspection: Record<string, unknown> = {}, owner = scope) {
  const id = randomUUID()
  await state.pg!.query(
    `insert into studio_page_improvements(id,account_id,client_id,goal,question,inspection) values($1,$2,$3,'orders',$4,$5)`,
    [id, owner.accountId, owner.clientId, question, JSON.stringify(inspection)],
  )
  return id
}
async function pulse(
  question: string,
  date: string,
  {
    owner = scope,
    purpose = 'legacy',
    accepted = true,
    collection = 'succeeded',
    classification = 'classified',
    mention = false,
    raw = 'A saved answer',
    snapshot = question,
    platform = 'AI',
    market = 'HK',
    language = 'en',
    contextVersion = '2026-10-26.v1',
    persona = 'buyer',
    requestedModel = 'model',
    actualModel = 'model-v1',
    grounding = 'none',
    execution = 'unknown',
    location = 2344,
    legacyContext = false,
    week = '2026-02-02',
    collector = 'openrouter',
    collectorVersion = '1',
  } = {},
) {
  const pg = state.pg!,
    id = randomUUID(),
    run = randomUUID(),
    item = randomUUID(),
    attempt = randomUUID(),
    legacy = purpose === 'legacy'
  const promptSnapshot = JSON.stringify({ question: snapshot, market, language, contextVersion, monitoring: { persona } })
  const evidence = JSON.stringify({ requested: grounding, execution, aioContext: { locationCode: location } })
  if (!legacy) {
    await pg.query('insert into pulse_runs values($1,$2,$3,$4,$5)', [
      run,
      owner.clientId,
      owner.accountId,
      purpose,
      week,
    ])
    await pg.query('insert into pulse_run_items values($1,$2,$3,$4,$5,$6,$7)', [
      item,
      run,
      owner.clientId,
      owner.accountId,
      promptSnapshot,
      platform,
      attempt,
    ])
    await pg.query('insert into pulse_item_attempts values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)', [
      attempt,
      item,
      owner.clientId,
      owner.accountId,
      date,
      accepted,
      collection,
      requestedModel,
      actualModel,
      grounding,
      evidence,
      collector,
      collectorVersion,
      raw,
    ])
  }
  await pg.query(`insert into pulse_metrics values ($1,$2,$3,$4,$10::date,$5,$6,$7,$8,$9)`, [
    id,
    legacy ? null : item,
    owner.clientId,
    question,
    mention,
    classification,
    raw,
    legacy ? date : '2026-02-02',
    platform,
    week,
  ])
  if (legacy && legacyContext) {
    await pg.query(`update pulse_metrics set prompt_snapshot=$2,requested_model=$3,actual_model=$4,
      grounding=$5,search_evidence=$6,collected_at=$7 where id=$1`, [id, promptSnapshot, requestedModel, actualModel, grounding, evidence, date])
  }
  return id
}

describe('weekly comparisons of accepted canonical answers', () => {
  const previous = { week: '2026-02-02', sovScore: 60, brandMentions: 12, totalQueries: 26 }
  const current = { week: '2026-02-09', sovScore: 50, brandMentions: 8, totalQueries: 20 }
  const question = 'Can I order a rye loaf?'
  const prior = { purpose: 'canonical', week: previous.week, mention: true }
  const later = { purpose: 'canonical', week: current.week, mention: false }
  const compare = () => loadWeeklyPulseComparison(scope, current, previous)

  it('chooses the eligible lost mention even when the headline gained and the question is outside home suggestions', async () => {
    await pulse('A constant?', previous.week, prior)
    await pulse('A constant?', current.week, { ...later, mention: true })
    const oldGain = await pulse('B gain?', previous.week, { ...prior, mention: false })
    const newGain = await pulse('B gain?', current.week, { ...later, mention: true })
    const old = await pulse(question, previous.week, { ...prior, raw: 'Cove offers rye.' })
    const next = await pulse(question, current.week, { ...later, raw: 'Ask about rye. '.repeat(30) })
    for (let i=0; i<7; i++) await pulse(`Other question ${i}?`, '2026-02-10', later)
    expect((await starts(false)).candidates).not.toContainEqual(expect.objectContaining({ observation: next }))
    const result = await compare()
    expect(result).toMatchObject({ status: 'matched', question, improvement: 'start', previous: { id: old, week: previous.week, mentioned: true }, current: { id: next, week: current.week, mentioned: false } })
    if (result.status !== 'matched') throw new Error('expected a matched pair')
    expect(Array.from(result.current.excerpt)).toHaveLength(140)
    expect(result.movement).toEqual({ gained: 1, lost: 1, unchanged: 1 })
    expect(result.opposite).toMatchObject({ question: 'B gain?', previous: { id: oldGain, week: previous.week, mentioned: false }, current: { id: newGain, week: current.week, mentioned: true } })
    const gain = await loadWeeklyPulseComparison(scope, { ...current, sovScore: 75 }, previous)
    const flat = await loadWeeklyPulseComparison(scope, { ...current, sovScore: 60 }, previous)
    for (const headline of [gain, flat]) expect(headline).toMatchObject({ status: 'matched', question: 'B gain?', improvement: 'start', improvementTarget: 'opposite',
      opposite: { question, current: { id: next } } })
    const open = await resolvePulseImprovement(scope, next)
    expect(open).toMatchObject({ kind: 'start', origin: { observation: next } })
    expect(await resolvePulseImprovement(sibling, next)).toBeNull()
    expect(await resolvePulseImprovement(foreign, next)).toBeNull()
    await state.pg!.query('update clients set domain=null where id=$1', [scope.clientId])
    expect(await compare()).not.toHaveProperty('improvement')
    expect(await resolvePulseImprovement(scope, next)).toBeNull()
    await state.pg!.query('update clients set domain=$2 where id=$1', [scope.clientId, domain])
    await pulse(question, '2026-02-16', { ...later, week: '2026-02-16', mention: true })
    expect(await resolvePulseImprovement(scope, next)).toBeNull()
    expect(await compare()).toMatchObject({ status: 'matched', current: { id: next } })
    expect(await compare()).not.toHaveProperty('improvement')
    if (open?.kind !== 'start') throw new Error('expected a start')
    const id = await saved(question, { origin: open.origin })
    expect(await resolvePulseImprovement(scope, next)).toEqual({ kind: 'resume', id })
    expect(await compare()).toMatchObject({ improvement: 'resume' })
  })

  it('prefers existing work for either example over a new improvement, and keeps ownership scoped', async () => {
    const gained = 'Does the bakery deliver?'
    await pulse(question, previous.week, prior)
    await pulse(question, current.week, later)
    await pulse(gained, previous.week, { ...prior, mention: false })
    const currentGain = await pulse(gained, current.week, { ...later, mention: true })
    const source = { origin: { kind: 'pulse', question: gained, observation: currentGain } }
    await saved(gained, source, sibling)
    expect(await compare()).toMatchObject({ improvement: 'start', question })
    await saved(gained, source)
    expect(await compare()).toMatchObject({ improvement: 'resume', question, improvementTarget: 'opposite', opposite: { current: { id: currentGain } } })
    const rising = await loadWeeklyPulseComparison(scope, { ...current, sovScore: 75 }, previous)
    expect(rising).toMatchObject({ improvement: 'resume', current: { id: currentGain } })
    expect(rising).not.toHaveProperty('improvementTarget')
  })

  it('keeps a failed comparison read distinct from a successful read with no matching pairs', async () => {
    const query = vi.spyOn(state.pg!, 'query').mockRejectedValueOnce(new Error('read unavailable'))
    try {
      expect(await compare()).toEqual({ status: 'unavailable' })
      expect(await compare()).toEqual({ status: 'unmatched', coverage: { matched: 0, currentOnly: 0, previousOnly: 0 } })
    } finally { query.mockRestore() }
  })

  it('counts distinct comparable pairs across contexts before selecting examples', async () => {
    // Both contexts ask the same question and each contributes exactly one pair.
    for (const language of ['en', 'zh-HK']) {
      await pulse(question, previous.week, { ...prior, language })
      await pulse(question, current.week, { ...later, language })
      await pulse(question, current.week, { ...later, language })
    }
    await pulse('Prior only', previous.week, prior)
    await pulse('New only', current.week, later)
    await pulse('Never mentioned?', previous.week, { ...prior, mention: false })
    await pulse('Never mentioned?', current.week, later)
    const result = await compare()
    expect(result).toMatchObject({ status: 'matched', movement: { gained: 0, lost: 2, unchanged: 1 }, coverage: { matched: 3, currentOnly: 1, previousOnly: 1 } })
    expect(result).not.toHaveProperty('opposite')
  })

  it.each([
    { wording: 'Can I order a rye LOAF?' }, { platform: 'other' }, { market: 'US' }, { language: 'zh-HK' },
    { requestedModel: 'other' }, { actualModel: 'other' }, { contextVersion: 'different' },
    { persona: 'seller' }, { grounding: 'native' }, { execution: 'confirmed' }, { location: 2840 }, { collector: 'different' },
    { collectorVersion: '2' },
  ])('counts two eligible, incompatible collection keys as one for each week (%j)', async change => {
    await pulse(question, previous.week, prior)
    await pulse('wording' in change ? change.wording! : question, current.week, { ...later, ...change })
    expect(await compare()).toEqual({ status: 'unmatched', coverage: { matched: 0, currentOnly: 1, previousOnly: 1 } })
  })

  it.each([
    { wording: '   ' }, { platform: '  ' }, { actualModel: '' }, { market: '' }, { purpose: 'retest' }, { purpose: 'legacy', legacyContext: true },
    { accepted: false }, { collection: 'failed' }, { classification: 'failed' }, { raw: '  ' }, { snapshot: 'Different snapshot' },
    { owner: sibling }, { owner: foreign },
  ])('excludes a later ineligible or unowned record from coverage (%j)', async change => {
    await pulse(question, previous.week, prior)
    await pulse('wording' in change ? change.wording! : question, current.week, { ...later, ...change })
    expect(await compare()).toEqual({ status: 'unmatched', coverage: { matched: 0, currentOnly: 0, previousOnly: 1 } })
  })

  it('reads unilateral coverage from one snapshot even with an empty earlier rollup, and skips a gap', async () => {
    await pulse(question, current.week, later)
    await pulse(question, current.week, later)
    const query = vi.spyOn(state.pg!, 'query')
    try {
      expect(await loadWeeklyPulseComparison(scope, current, { ...previous, totalQueries: 0, brandMentions: 0 })).toEqual({
        status: 'unmatched', coverage: { matched: 0, currentOnly: 1, previousOnly: 0 },
      })
      expect(query).toHaveBeenCalledTimes(1)
      expect(await loadWeeklyPulseComparison(scope, current, { ...previous, week: '2026-01-26' })).toEqual({ status: 'unmatched' })
      expect(query).toHaveBeenCalledTimes(1)
    } finally { query.mockRestore() }
  })
})

describe('evidence-backed improvement starts', () => {
  it('ranks grouped query/page pairs by impressions, clicks, question and page URL across exactly 28 complete UTC days', async () => {
    await searchRow('A pottery question', 50, 1, { day: -28 })
    await searchRow('A pottery question', 50, 2)
    await searchRow('Z question', 100, 2)
    await searchRow('A pottery question', 100, 3, { url: second })
    await searchRow('Most views', 101, 0)
    for (const [name, day] of [
      ['Today', 0],
      ['Previous period', -29],
    ] as const)
      await searchRow(name, 500, 30, { day })
    await searchRow('Stale sync', 3000, 25, { synced: -3 })
    await searchRow('Off site', 4000, 26, { url: 'https://other.example/offer' })
    await searchRow('Foreign account', 5000, 31, { owner: foreign })
    await searchRow('Sibling brand', 6000, 31, { owner: sibling })
    await searchRow('Previously used', 7000, 31)
    await saved('Earlier edit', { origin: { kind: 'search', question: 'Previously used', page } })
    const first = await starts()
    expect(first.partial).toBe(false)
    expect(first.candidates).toEqual([
      expect.objectContaining({ question: 'Most views', impressions: 101, clicks: 0 }),
      expect.objectContaining({
        question: 'A pottery question',
        page,
        impressions: 100,
        clicks: 3,
        start: utcDay(-28),
        end: utcDay(-1),
      }),
      expect.objectContaining({ question: 'A pottery question', page: second, impressions: 100, clicks: 3 }),
    ])
    expect(await starts()).toEqual(first)
    await saved('Used one URL', { origin: { kind: 'search', question: 'A pottery question', page } })
    await searchRow('B question', 100, 2)
    expect((await starts()).candidates.map((x) => x.question)).toEqual([
      'Most views',
      'A pottery question',
      'B question',
    ])
  })

  it('requires active, matching Search Console credentials; ignores previous-binding data and scopes saved origins to this brand', async () => {
    const pg = state.pg!
    await searchRow('Where to order?', 50, 3, { synced: -1 })
    await saved('Foreign edit', { origin: { kind: 'search', question: 'Where to order?', page } }, foreign)
    await saved('Sibling edit', { origin: { kind: 'search', question: 'Where to order?', page } }, sibling)
    const [initial] = (await starts()).candidates
    expect(initial).toMatchObject({ kind: 'search', question: 'Where to order?' })
    expect((await starts(false)).candidates).toEqual([])
    await pg.exec(`update google_connections set status='revoked'`)
    expect((await starts()).candidates).toEqual([])
    await pg.exec(
      `update google_connections set status='active'; update search_console_bindings set bound_at=now()-interval '12 hours'`,
    )
    expect((await starts()).candidates).toEqual([])
    await searchRow('Where to order?', 50, 3)
    const [rebound] = (await starts()).candidates
    expect(rebound.question).toBe(initial.question)
    expect(rebound.key).not.toBe(initial.key)
    await pg.exec(`update search_console_bindings set permission_level='siteUnverifiedUser'`)
    expect((await starts()).candidates).toEqual([])
    await pg.exec(
      `update search_console_bindings set permission_level='siteOwner', bound_domain='other.example'`,
    )
    expect((await starts()).candidates).toEqual([])
  })

  it('withholds a previous domain’s query when the brand domain changes between authorization and loading the binding', async () => {
    await searchRow('Old domain question', 50, 2)
    await state.pg!.query(`update clients set domain='changed.example' where id=$1`, [scope.clientId])
    expect((await starts()).candidates).toEqual([])
  })

  it('fills unused search slots with distinct newest classified absent answers from accepted canonical and preserved legacy rows', async () => {
    await searchRow('Can I book?', 30, 2)
    await pulse('  CAN I BOOK?  ', '2026-02-12T15:00:00Z', { purpose: 'canonical' })
    const older = await pulse('What does it cost?', '2026-02-09T01:00:00Z')
    const latest = await pulse(' WHAT DOES IT COST? ', '2026-02-10T23:45:00Z', { purpose: 'canonical' })
    const legacy = await pulse('Who can join?', '2026-02-08T23:30:00Z')
    await saved('Previous investigation', { origin: { kind: 'pulse', question: '  Prior question ' } })
    await pulse('PRIOR QUESTION', '2026-02-15T01:00:00Z')
    for (const options of [
      { purpose: 'diagnostic' },
      { purpose: 'canonical', accepted: false },
      { purpose: 'canonical', collection: 'failed' },
      { purpose: 'canonical', snapshot: 'An unrelated question' },
      { classification: 'unknown' },
      { mention: true },
      { raw: '  ' },
      { owner: foreign },
      { owner: sibling },
    ]) {
      await pulse('Should be excluded', '2026-02-16T01:00:00Z', options)
    }
    const { candidates, partial } = await starts()
    expect(partial).toBe(false)
    expect(candidates).toEqual([
      expect.objectContaining({ kind: 'search', question: 'Can I book?' }),
      expect.objectContaining({
        kind: 'pulse',
        observation: latest,
        week: '2026-02-02',
        observed: '2026-02-10',
        platform: 'AI',
      }),
      expect.objectContaining({ kind: 'pulse', observation: legacy, observed: '2026-02-08' }),
    ])
    expect(candidates.filter((row) => row.kind === 'pulse').map((row) => row.observation)).not.toContain(
      older,
    )
    expect((await starts(false)).candidates[0]).toMatchObject({ kind: 'pulse', question: '  CAN I BOOK?  ' })
  })

  it('retires a Pulse miss after a comparable mention and suggests it again after a later miss', async () => {
    const question = 'Do you deliver?'
    const canonical = { purpose: 'canonical' }
    const missed = await pulse(question, '2026-02-10', canonical)
    await pulse(' DO YOU DELIVER? ', '2026-02-11', { ...canonical, mention: true })
    expect(await starts(false)).toEqual({ candidates: [], partial: false })
    expect(await home()).toEqual({ suggestions: [], partial: false })
    const latest = await pulse(question, '2026-02-12', canonical)
    const [candidate] = (await starts(false)).candidates
    expect(candidate).toMatchObject({ observation: latest })
    const id = await saved(question, { origin: candidate })
    await pulse(question, '2026-02-13', { ...canonical, mention: true })
    expect(await starts(false)).toEqual({ candidates: [], partial: false })
    expect((await readImprovement(scope, id))?.inspection.origin).toEqual(candidate)
    expect((await state.pg!.query('select id from pulse_metrics where id=$1', [missed])).rows).toEqual([{ id: missed }])
  })

  it('keeps contradictory fees answers off the home, source form and direct link, filling the next slot', async () => {
    const brand = '光大證券國際 (Everbright Securities International)'
    const answer = '香港光大證券國際的手續費及佣金'
    await state.pg!.query('update clients set brand_name=$1 where id=$2', [brand, scope.clientId])
    const realMiss = await pulse('Are weekend services available?', '2026-02-01')
    const reviewed = await pulse('An unrelated name?', '2026-02-02', { raw: answer })
    await state.pg!.query("update pulse_metrics set classifier_method='openrouter-json-literal-guard' where id=$1", [reviewed])
    const stale = []
    for (let i=0;i<8;i++) {
      const id = await pulse(`手續費 ${i}?`, '2026-02-04', { raw: answer, purpose: i % 2 ? 'canonical' : 'legacy' })
      await state.pg!.query("update pulse_metrics set classifier_method='literal-absence' where id=$1", [id])
      stale.push(id)
    }
    for (const result of [(await starts(false)).candidates, (await home()).suggestions]) {
      expect(result?.map(row => row.kind === 'pulse' && row.observation)).toEqual([reviewed, realMiss])
    }
    expect(await resolvePulseImprovement(scope, stale[0])).toBeNull()
    const filtered = (mention: string) => loadObservationSnapshot(scope.accountId, scope.clientId, parseObservationQuery(new URLSearchParams({v:'2', mention})))
    expect((await filtered('absent'))?.items.map(row=>row.id).sort()).toEqual([reviewed, realMiss].sort())
    expect((await filtered('unknown'))?.counts).toMatchObject({recordedRows:8, successfulRows:0})
    expect((await filtered('mentioned'))?.counts.recordedRows).toBe(0)
    for (const id of [stale[0], stale[1]]) {
      expect(await loadObservationDetail(scope.accountId,scope.clientId,id)).toMatchObject({
        result:'incomplete',brandMentioned:null,rawAnswer:answer,links:[],
        classification:{status:'fallback',brandMentioned:null,sentiment:'unknown',matchedText:['光大證券國際']},
        limitations:expect.arrayContaining(['mention-identity-unverified']),
      })
    }
    const sources = await loadOwnedOpportunitySources(scope.accountId,scope.clientId)
    expect(sources?.sources.flatMap(source=>deriveSuggestions(source)).map(item=>item.source.id).sort()).toEqual([realMiss,reviewed].sort())
    expect((await state.pg!.query('select brand_mentioned from pulse_metrics where id=$1', [stale[0]])).rows)
      .toEqual([{brand_mentioned:false}])
  })

  it('uses the accepted identity and visible names, while preserving semantic decisions and unresolved classifications', async () => {
    const pg = state.pg!
    await pg.query('update clients set brand_name=$1 where id=$2', ['New owner',scope.clientId])
    const saved = { name:'舊品牌（Old Company）', aliases:['Original Agent'] }
    const check = async (answer:string, expected:string|null, method:string|null='literal-absence', classification='classified') => {
      const id=await pulse('Identity check?', '2026-02-10', {raw:answer,purpose:'canonical',classification})
      await pg.query(`update pulse_item_attempts a set classification=$2 where a.item_id=(select run_item_id from pulse_metrics where id=$1)`,[id,JSON.stringify({identity:saved,method})])
      const result=await loadObservationDetail(scope.accountId,scope.clientId,id)
      expect(result?.classification.matchedText).toEqual(expected ? [expected] : [])
      expect(result?.brandMentioned).toBe(expected || classification !== 'classified' ? null : false)
    }
    await check('The Original Agent says hello.', 'Original Agent')
    await check('Old Company fees', 'Old Company', null)
    await check('See [舊品牌](https://example.com)', '舊品牌')
    await check('See [fees](https://example.com/舊品牌) or https://example.com/Old-Company.', null)
    await check('Original Agentry and Old CompanyX are different.', null)
    await check('New owner fees.', null)
    await check('舊品牌', null, 'openrouter-json-literal-guard')
    await check('舊品牌', null, 'human-review')
    await check('舊品牌', null, 'literal-absence', 'fallback')
  })

  it.each([
    { platform: 'Other AI' }, { market: 'US' }, { language: 'zh-HK' }, { requestedModel: 'other' },
    { actualModel: 'model-v2' }, { contextVersion: '2026-10-03.v1' }, { persona: 'seller' },
    { grounding: 'web', execution: 'confirmed' }, { execution: 'confirmed' }, { location: 2840 },
    { purpose: 'legacy' }, { purpose: 'retest' }, { accepted: false }, { classification: 'unknown' },
    { collection: 'failed' }, { raw: ' ' }, { snapshot: 'Different question' }, { owner: sibling }, { owner: foreign },
  ])('preserves a current miss when a newer mention has a different context or is ineligible (%j)', async (different) => {
    const question = 'Can I order a sample?'
    const missed = await pulse(question, '2026-02-09', { purpose: 'canonical' })
    await pulse(question, '2026-02-10', { purpose: 'canonical', ...different, mention: true })
    expect(await starts(false)).toEqual({ candidates: [expect.objectContaining({ observation: missed })], partial: false })
  })

  it('compares legacy collection receipts by their frozen context and collection time', async () => {
    const question = 'How much is the trial?'
    const missed = await pulse(question, '2026-02-10', { legacyContext: true })
    await pulse(question, '2026-02-11', { legacyContext: true, actualModel: 'other', mention: true })
    await pulse(question, '2026-02-12', { legacyContext: true, market: 'US', mention: true })
    await pulse(question, '2026-02-13', { mention: true })
    const older = await pulse(question, '2026-02-09', { legacyContext: true, mention: true })
    await state.pg!.query(`update pulse_metrics set created_at='2026-02-14Z' where id=$1`, [older])
    expect((await starts(false)).candidates).toEqual([expect.objectContaining({ observation: missed })])
    await pulse(question, '2026-02-15', { purpose: 'canonical', mention: true })
    expect(await starts(false)).toEqual({ candidates: [], partial: false })
  })

  it('keeps an unresolved platform after another platform recovers, including legacy observations', async () => {
    const question = 'What are the delivery fees?'
    const other = await pulse(question, '2026-02-09', { platform: 'Other AI' })
    await pulse(question, '2026-02-10')
    await pulse(question, '2026-02-11', { mention: true })
    expect((await starts(false)).candidates).toEqual([expect.objectContaining({ observation: other })])
    await pulse(question, '2026-02-12', { mention: true, platform: 'Other AI' })
    expect(await starts(false)).toEqual({ candidates: [], partial: false })
  })

  it('breaks equal Pulse observation times by ID both within repeated questions and across distinct questions', async () => {
    const at = '2026-02-14T23:30:00Z'
    const repeated = [await pulse('Price?', at), await pulse(' PRICE? ', at, { purpose: 'canonical' })]
      .sort()
      .reverse()[0]
    const other = await pulse('Booking?', at)
    const observations = (await starts(false)).candidates.flatMap((row) =>
      row.kind === 'pulse' ? [row.observation] : [],
    )
    expect(observations).toEqual([repeated, other].sort().reverse())
  })

  it('returns usable evidence and partial status when either source fails, and distinguishes two successful empty reads', async () => {
    const pg = state.pg!
    expect(await starts()).toEqual({ candidates: [], partial: false })
    await searchRow('Order size?', 3, 1)
    await pulse('Gift orders?', '2026-02-07T10:00:00Z')
    await pg.exec('alter table search_console_page_queries rename to unavailable_queries')
    try {
      expect(await starts()).toEqual({
        candidates: [expect.objectContaining({ kind: 'pulse' })],
        partial: true,
      })
    } finally {
      await pg.exec('alter table unavailable_queries rename to search_console_page_queries')
    }
    await pg.exec('alter table pulse_metrics rename to unavailable_answers')
    try {
      expect(await starts()).toEqual({
        candidates: [expect.objectContaining({ kind: 'search' })],
        partial: true,
      })
    } finally {
      await pg.exec('alter table unavailable_answers rename to pulse_metrics')
    }
  })
})

describe('next saved improvement', () => {
  it('breaks equal-action ties by creation time and then stable ID', async () => {
    const older = await saved('Old draft', { section: {} })
    const newer = await saved('New draft', { section: {} })
    const tied = await saved('Tied draft', { section: {} })
    await state.pg!.query(
      `update studio_page_improvements set created_at=case when id=$1 then now() - interval '1 day' else now() end`,
      [older],
    )
    const [first, secondId] = [newer, tied].sort().reverse()
    expect((await home()).next).toMatchObject({ action: 'draft', id: first })
    await state.pg!.query('delete from studio_page_improvements where id=$1', [first])
    expect((await home()).next).toMatchObject({ action: 'draft', id: secondId })
  })

  it('marks home suggestions partial when saved improvements cannot be prioritized', async () => {
    await searchRow('What is available?', 10, 1)
    const pg = state.pg!
    await pg.exec(
      'alter table studio_page_improvements rename column results_reviewed_at to unavailable_review_date',
    )
    try {
      expect(await home()).toMatchObject({
        suggestions: [expect.objectContaining({ question: 'What is available?' })],
        partial: true,
      })
    } finally {
      await pg.exec(
        'alter table studio_page_improvements rename column unavailable_review_date to results_reviewed_at',
      )
    }
  })

  it('prioritizes correction, recheck, actionable draft, verification and mature results, then suggestions', async () => {
    const pg = state.pg!
    await searchRow('What next?', 20, 3)
    const reviewed = await saved('Already reviewed'),
      early = await saved('Still collecting'),
      due = await saved('Review counts'),
      verify = await saved('Check publication'),
      recheck = await saved('Check again'),
      correct = await saved('Correct terms'),
      superseded = await saved('Old changed offer')
    const actor = randomUUID(),
      section = JSON.stringify({ answer: 'Order online', linkLabel: 'See order options' })
    await pg.query(
      `update studio_page_improvements set selection=0,approved_by=$1,approved_text='Order online',draft_section=$2,approved_section=$2,approved_at=now()-interval '60 days'`,
      [actor, section],
    )
    await pg.query(
      `update studio_page_improvements set first_verified_at=(now() at time zone 'UTC')::date - 16 where id=any($1::uuid[])`,
      [[due, reviewed]],
    )
    await pg.query(
      `update studio_page_improvements set first_verified_at=((now() at time zone 'UTC')::date - 14)::timestamp at time zone 'UTC' where id=$1`,
      [early],
    )
    await pg.query(`update studio_page_improvements set results_reviewed_at=now() where id=$1`, [reviewed])
    await pg.query(
      `update studio_page_improvements set checked_at=now(),check_status='missing',section_check='missing' where id=$1`,
      [recheck],
    )
    await pg.query(
      `update studio_page_improvements set checked_at=now(),check_status='found',section_check='found',offer_review='{"state":"changed","passages":["New price"]}' where id=any($1::uuid[])`,
      [[correct, superseded]],
    )
    await pg.query(`update studio_page_improvements set replaces_id=$1,inspection=$2 where id=$3`, [
      superseded,
      JSON.stringify({ replaces: { id: superseded, answer: 'Order online' } }),
      reviewed,
    ])
    await saved('Unresolved page choice', { discovery: true, findings: [] })
    await saved('Foreign draft', { section: {} }, foreign)
    await saved('Sibling draft', { section: {} }, sibling)
    const draft = await saved('Complete the draft', { choices: ['target'] })
    for (const [action, id] of [
      ['correct', correct],
      ['recheck', recheck],
      ['draft', draft],
      ['verify', verify],
      ['results', due],
    ]) {
      expect(await home()).toEqual({ next: { action, id, question: expect.any(String) } })
      await pg.query('delete from studio_page_improvements where id=$1', [id])
    }
    expect(await home()).toEqual({
      suggestions: [expect.objectContaining({ question: 'What next?' })],
      partial: false,
    })
  })
})
