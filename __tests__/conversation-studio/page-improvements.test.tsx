import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createTranslator } from 'next-intl'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'
import { renderWithIntl } from '@/__tests__/helpers/intl'
import { comparePages, inspectHtml, matchesChange, handoff } from '@/lib/conversation-studio/page-inspection'
import {
  loadPublishingCohort,
  readImprovement,
  startImprovement,
} from '@/lib/conversation-studio/page-improvements'
import { inspectJourney } from '@/lib/conversation-studio/section-actions'
import { loadImprovementStarts, resolvePulseImprovement } from '@/lib/conversation-studio/improvement-starts'
import { loadPageQueries, loadPageResults } from '@/lib/conversation-studio/page-results'
import { AssistantImprovementsScreen as StudioPage } from '@/components/conversation-studio/AssistantImprovementsScreen'
import { changeImprovement } from '@/lib/conversation-studio/improvement-actions'

const state = vi.hoisted(() => ({
  pg: null as PGlite | null,
  fetch: vi.fn(),
  allowance: vi.fn(),
  model: vi.fn(),
  paid: true,
}))
vi.mock('@/lib/fix/guard', () => ({
  authorizeAiTool: async () => ({ ok: state.paid, accountId }),
  consumeAiToolAllowance: state.allowance,
}))
vi.mock('@/lib/openrouter', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  callOpenRouter: state.model,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/security/public-url', () => ({
  createPublicUrlFetcher: () => state.fetch,
}))
vi.mock('@/lib/db', () => ({
  db:
    () =>
    async (parts: TemplateStringsArray, ...values: unknown[]) =>
      (
        await state.pg!.query(
          parts.reduce((q, p, i) => q + (i ? `$${i}` : '') + p, ''),
          values,
        )
      ).rows,
}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`go ${url}`)
  },
  notFound: () => {
    throw new Error('not found')
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('next-intl/server', () => ({
  getTranslations: async ({ locale }: { locale: string }) =>
    createTranslator({
      locale,
      messages: locale === 'en' ? en : zh,
      namespace: 'studioImprovements',
    }),
}))
vi.mock('@/lib/auth', () => ({
  requireAuth: async () => ({
    id: actor,
    account_id: accountId,
    accounts: { override_plan: 'pro' },
  }),
}))
vi.mock('@/lib/work-items/service', async (original) => ({
  ...(await original<object>()),
  listAuthenticatedDrafts: async () => ({ items: [], nextCursor: null }),
}))
const clientId = randomUUID(),
  accountId = randomUUID(),
  actor = randomUUID(),
  scope = { accountId, clientId }
const target = 'https://example.com/',
  source = target + 'trial/',
  question = 'How do I start a trial?'
const offer = 'The first trial pack is free per household. Delivery costs HK$40.'
const initial =
  '<title>Home</title><h1>Choose fresh food</h1><p>How to order your trial pack.</p><div><h2>Meals delivered</h2><span id="mealCount">0</span></div>'
const form = (v: Record<string, string>) => {
  const f = new FormData()
  for (const [k, x] of Object.entries(v)) f.set(k, x)
  return f
}
function render(lang: string, id?: string) {
  return StudioPage({
    params: Promise.resolve({ lang, clientId }),
    searchParams: Promise.resolve({ id }),
  }).then((page) => renderWithIntl(page, lang))
}
beforeAll(async () => {
  vi.stubEnv('FEATURE_CONVERSATION_STUDIO', '1')
  state.pg = await PGlite.create()
  await state.pg
    .exec(`set time zone 'UTC'; create role aeo_app; create table clients(id uuid, account_id uuid, brand_name text, domain text, status text, unique(id,account_id));
    create table prompt_bank(client_id uuid,question text,is_active boolean);
    create table pulse_runs(id uuid,client_id uuid,account_id uuid,purpose text);
    create table pulse_run_items(id uuid,run_id uuid,client_id uuid,account_id uuid,snapshot jsonb,platform text,accepted_attempt_id uuid);
    create table pulse_item_attempts(id uuid,item_id uuid,client_id uuid,account_id uuid,grounding text,actual_model text,requested_model text,raw_answer text,accepted boolean,collection_status text,search_evidence jsonb,finished_at timestamptz,provider_citations jsonb);
    create table pulse_metrics(id uuid,run_item_id uuid,client_id uuid,question text,scan_week date,brand_mentioned boolean,classification_status text,platform text,raw_answer text,created_at timestamptz,prompt_snapshot jsonb,requested_model text,actual_model text,grounding text,search_evidence jsonb,collected_at timestamptz);
    create table outcome_events(account_id uuid,client_id uuid,kind text,page_url text,occurred_at timestamptz,conversions integer,sessions integer);
    create table google_connections(id uuid,account_id uuid,status text);
    create table search_console_bindings(account_id uuid,client_id uuid,connection_id uuid,site_url text,permission_level text,bound_domain text,backfill_pending boolean,bound_at timestamptz);
    create table search_console_daily(account_id uuid,client_id uuid,scope text,page_url text,date date,synced_at timestamptz,clicks integer,impressions integer);
    create table search_console_page_queries(account_id uuid,client_id uuid,page_url text,date date,synced_at timestamptz,query text,clicks integer,impressions integer);`)
  await state.pg.exec(readFileSync('supabase/migrations/115_studio_page_improvements.sql', 'utf8'))
  await state.pg.exec(readFileSync('supabase/migrations/116_studio_buyer_sections.sql', 'utf8'))
  await state.pg.exec(readFileSync('supabase/migrations/117_studio_offer_reviews.sql', 'utf8'))
  await state.pg.exec(readFileSync('supabase/migrations/118_studio_goal_results.sql', 'utf8'))
  await state.pg.exec(`create table client_entities(client_id uuid,account_id uuid,display_name text,aliases jsonb);
    alter table pulse_metrics add classifier_method text, add brand_snapshot jsonb;
    alter table pulse_runs add manifest jsonb;
    alter table pulse_item_attempts add classification jsonb, add classifier_method text;`)
  await state.pg.exec(readFileSync('supabase/migrations/119_pulse_mention_conflicts.sql', 'utf8'))
  await state.pg.query("insert into clients values ($1,$2,'Example','example.com','active')", [
    clientId,
    accountId,
  ])
}, 30000)
afterAll(async () => {
  vi.unstubAllEnvs()
  await state.pg?.close()
})

it('resolves a saved query before inspecting, rejects foreign or changed selections, and preserves its receipt on retry', async () => {
  vi.stubEnv('FEATURE_SEARCH_CONSOLE', '1')
  const pg = state.pg!,
    otherBrand = randomUUID(),
    connection = randomUUID(),
    id = randomUUID()
  const owner = { accountId, clientId: otherBrand }
  await pg.query("insert into clients values($1,$2,'Shop','example.com','active')", [otherBrand, accountId])
  await pg.query("insert into google_connections values($1,$2,'active')", [connection, accountId])
  await pg.query(
    "insert into search_console_bindings values($1,$2,$3,'sc-domain:example.com','siteOwner','example.com',false,now()-interval '3 days')",
    [accountId, otherBrand, connection],
  )
  await pg.query(
    "insert into search_console_page_queries values($1,$2,$3,current_date-1,now(),'trial fee',2,10)",
    [accountId, otherBrand, target],
  )
  const candidates = async () => (await loadImprovementStarts(owner, 'example.com', true)).candidates
  const [original] = await candidates()
  const fields = { action: 'inspect', id, question, goal: 'trials', source, target }
  const submit = (brand: string, from: string) =>
    changeImprovement('en', brand, '', form({ ...fields, from }))
  state.fetch.mockClear()
  expect(await submit(clientId, original.key)).toBe('demandChanged')
  expect(await submit(otherBrand, '0'.repeat(64))).toBe('demandChanged')
  await pg.query('update search_console_page_queries set impressions=12 where client_id=$1', [otherBrand])
  expect(await submit(otherBrand, original.key)).toBe('demandChanged')
  expect(state.fetch).not.toHaveBeenCalled()
  const [latest] = await candidates()
  state.fetch.mockImplementation(
    async () => new Response(initial, { headers: { 'content-type': 'text/html' } }),
  )
  await expect(submit(otherBrand, latest.key)).rejects.toThrow(
    `go /en/dashboard/${otherBrand}/assistant/improvements?id=${id}`,
  )
  expect((await readImprovement(owner, id))?.inspection.origin).toEqual(latest)
  expect(await candidates()).toEqual([])
  state.fetch.mockClear()
  await expect(submit(otherBrand, latest.key)).rejects.toThrow(
    `go /en/dashboard/${otherBrand}/assistant/improvements?id=${id}`,
  )
  expect(await submit(otherBrand, original.key)).toBe('conflict')
  expect(state.fetch).not.toHaveBeenCalled()
})

it('revalidates an exact Pulse handoff on page load and submit, avoids stale inspections, and resumes the saved work', async () => {
  const pg = state.pg!, brand = randomUUID(), observation = randomUUID()
  const owner = { accountId, clientId: brand }, buyingQuestion = 'Can I reserve the Friday bake?'
  const route = (lang: string, selectedBrand = brand) => StudioPage({ params: Promise.resolve({ lang, clientId: selectedBrand }), searchParams: Promise.resolve({ observation }) }).then(page => renderWithIntl(page, lang))
  await pg.query("insert into clients values($1,$2,'Cove Bakery','example.com','active')", [brand, accountId])
  const row = (id: string, day: string, mentioned: boolean) => pg.query(`insert into pulse_metrics (id,client_id,question,scan_week,brand_mentioned,classification_status,platform,raw_answer,created_at) values($1,$2,$3,$4,$5,'classified','AI','A recorded bakery answer',$4::date)`, [id, brand, buyingQuestion, day, mentioned])
  await row(observation, '2026-10-19', false)
  const eligible = await resolvePulseImprovement(owner, observation)
  if (eligible?.kind !== 'start') throw new Error('expected eligible observation')
  const fields = { action: 'inspect', question: buyingQuestion, goal: 'orders', target, source, id: observation, from: eligible.origin.key, observation }
  expect(await route('en')).toContain(`name="observation" value="${observation}"`)
  expect(await route('zh-HK')).toContain(buyingQuestion)
  expect(await route('en', clientId)).not.toContain(buyingQuestion)
  const submit = (overrides = {}) => changeImprovement('en', brand, '', form({ ...fields, ...overrides }))
  state.fetch.mockClear()
  expect(await submit({ question: 'Unrelated question' })).toBe('demandChanged')
  expect(await submit({ from: '0'.repeat(64) })).toBe('demandChanged')
  const recovered = randomUUID()
  await row(recovered, '2026-10-26', true)
  const stale = await route('en')
  expect(stale).toContain(en.studioImprovements.error.demandChanged)
  expect(stale).not.toContain('name="target"')
  expect(await submit()).toBe('demandChanged')
  expect(state.fetch).not.toHaveBeenCalled()
  await pg.query('delete from pulse_metrics where id=$1', [recovered])
  state.fetch.mockImplementation(async () => new Response(initial, { headers: { 'content-type': 'text/html' } }))
  await expect(submit()).rejects.toThrow(`go /en/dashboard/${brand}/assistant/improvements?id=${observation}`)
  expect((await readImprovement(owner, observation))?.inspection.origin).toEqual(eligible.origin)
  state.fetch.mockClear()
  await expect(route('zh-HK')).rejects.toThrow(`go /zh-HK/dashboard/${brand}/assistant/improvements?id=${observation}`)
  await expect(submit({ id: randomUUID() })).rejects.toThrow(`go /en/dashboard/${brand}/assistant/improvements?id=${observation}`)
  expect(state.fetch).not.toHaveBeenCalled()
})

it('inspects only relevant visible passages and verifies the exact destination and counter', () => {
  const page = inspectHtml(
    initial + '<script>trial unseen</script><p hidden>secret trial</p>',
    target,
    question,
  )
  const src = inspectHtml(
    `<h1>Trial pack</h1><p>Unrelated filler paragraph.</p><p>${offer}</p>`,
    source,
    question,
  )
  const result = comparePages(page, src)
  expect(result.findings.map((f) => f.kind)).toEqual(['content', 'counter', 'link'])
  expect(result.facts).toEqual([offer])
  expect(page.body).not.toMatch(/unseen|secret/)
  expect(
    comparePages(inspectHtml(initial + `<p>${offer}</p>`, target, question), src).findings.some(
      (f) => f.kind === 'content',
    ),
  ).toBe(false)
  const link = result.findings[2],
    counter = result.findings[1]
  expect(handoff(link, 'A & B', source)).toContain('A &amp; B')
  expect(
    matchesChange(inspectHtml('<a href="/">Trial pack</a>', target, question), link, 'Trial pack', source),
  ).toBe(false)
  expect(
    matchesChange(
      inspectHtml(initial.replace('>0<', '>4,000,000<'), target, question),
      counter,
      '4,000,000',
      source,
    ),
  ).toBe(true)
})

it('runs the owner journey with actual actions and SQL, scopes results and keeps the first verification', async () => {
  const id = randomUUID(),
    destination = `/en/dashboard/${clientId}/assistant/improvements?id=${id}`
  let live: string | null = initial
  state.fetch.mockImplementation(
    async (url: string) =>
      new Response(url === source ? `<h1>Trial pack</h1><p>${offer}</p>` : live, {
        status: live === null ? 503 : 200,
        headers: { 'content-type': 'text/html' },
      }),
  )
  const mutate = (fields: Record<string, string>) =>
    changeImprovement('en', clientId, '', form({ id, ...fields }))
  const inspect = {
    action: 'inspect',
    target,
    source,
    question,
    goal: 'trials',
  }
  await expect(mutate({ ...inspect, target: 'https://outside.example/' })).resolves.toBe('invalid')
  expect(state.fetch).not.toHaveBeenCalled()
  // Saved pre-section inspections retain their single-finding approval and verification contract.
  await startImprovement(
    scope,
    id,
    'trials',
    question,
    comparePages(
      inspectHtml(initial, target, question),
      inspectHtml(`<h1>Trial</h1><p>${offer}</p>`, source, question),
    ),
  )
  await expect(mutate(inspect)).rejects.toThrow(`go ${destination}`)
  expect(state.fetch).not.toHaveBeenCalled()
  expect(await readImprovement({ accountId: randomUUID(), clientId }, id)).toBeUndefined()
  expect(await render('zh-HK', id)).toContain(zh.studioImprovements.kind.content)
  const approve = {
    action: 'approve',
    revision: '1',
    selection: '0',
    value: offer,
  }
  expect(await mutate({ ...approve, value: 'Choose fresh food' })).toBe('alreadyLive')
  await expect(mutate(approve)).rejects.toThrow(`go ${destination}`)
  expect(await mutate(approve)).toBe('conflict')
  await expect(mutate({ action: 'verify', revision: '2' })).rejects.toThrow(`go ${destination}`)
  expect((await readImprovement(scope, id))?.check_status).toBe('missing')
  live += `<p>${offer}</p>`
  await expect(mutate({ action: 'verify', revision: '3' })).rejects.toThrow(`go ${destination}`)
  const verified = (await readImprovement(scope, id))!
  expect(verified.check_status).toBe('found')
  live = null
  await expect(mutate({ action: 'verify', revision: '4' })).rejects.toThrow(`go ${destination}`)
  expect(await readImprovement(scope, id)).toMatchObject({
    first_verified_at: verified.first_verified_at,
    check_status: 'unavailable',
  })
  const pg = state.pg!,
    conn = randomUUID()
  await pg.query("insert into google_connections values($1,$2,'active')", [conn, accountId])
  await pg.query(
    "insert into search_console_bindings values($1,$2,$3,'sc-domain:example.com','siteOwner','example.com',false,now()-interval '40 days')",
    [accountId, clientId, conn],
  )
  await pg.query(
    "insert into search_console_daily values($1,$2,'page',$3,(now() at time zone 'America/Los_Angeles')::date-1,now(),2,25),($1,$2,'page',$4,(now() at time zone 'America/Los_Angeles')::date-1,now(),99,100)",
    [accountId, clientId, target, source],
  )
  await pg.query(
    "insert into search_console_page_queries values($1,$2,$3,current_date-1,now(),'trial price',2,25)",
    [accountId, clientId, target],
  )
  await pg.query(
    "insert into outcome_events values($1,$2,'analytics',$3,now()-interval '2 days',3,15),($1,$2,'analytics',$4,now()-interval '2 days',50,100)",
    [accountId, clientId, target, source],
  )
  expect(await loadPageQueries(scope, target)).toEqual([{ query: 'trial price', clicks: 2, impressions: 25 }])
  const report = await loadPageResults(scope, verified, {
    search: true,
    analytics: true,
  })
  expect(report.periods[0]).toMatchObject({
    search: { clicks: 2, impressions: 25, days: 1 },
    analytics: { conversions: 3, days: 1 },
  })
  expect(report.periods[1]).toMatchObject({
    elapsed: false,
    search: { clicks: null, days: 0 },
    analytics: { conversions: null, days: 0 },
  })
  expect(report.samples).toEqual([])
  const sample = {
    id,
    week: '2026-10-01',
    platform: 'AI',
    market: 'HK',
    language: 'zh-HK',
    model: 'v1',
    requested_model: 'v1',
    context: '{}',
    grounding: 'web',
    mention: null,
    citations: null,
    observed: '2026-10-01',
  }
  for (const [date, classified] of [
    ['2026-08-04', false],
    ['2026-08-20', true],
  ] as const) {
    const run = randomUUID(),
      item = randomUUID(),
      attempt = randomUUID()
    await pg.query("insert into pulse_runs values($1,$2,$3,'canonical')", [run, clientId, accountId])
    await pg.query("insert into pulse_run_items values($1,$2,$3,$4,$5,'AI',$6)", [
      item,
      run,
      clientId,
      accountId,
      JSON.stringify({ question, market: 'HK', language: 'en' }),
      attempt,
    ])
    await pg.query(
      "insert into pulse_item_attempts values($1,$2,$3,$4,'none','v1','v1','Sample answer',true,'succeeded',$5,$6,$7)",
      [
        attempt,
        item,
        clientId,
        accountId,
        JSON.stringify({ requested: 'none', execution: 'unknown' }),
        date,
        classified ? JSON.stringify([{ url: target }]) : null,
      ],
    )
    await pg.query('insert into pulse_metrics values($1,$2,$3,$4,$5,$6,$7)', [
      randomUUID(),
      item,
      clientId,
      question,
      date,
      classified,
      classified ? 'classified' : 'unknown',
    ])
  }
  const baseline = {
    ...verified,
    question: 'Edited wording about the same trial',
    inspection: {
      ...verified.inspection,
      origin: {
        kind: 'pulse' as const,
        question,
        observation: sample.id,
        key: 'a'.repeat(64),
        week: sample.week,
        observed: sample.observed,
        platform: sample.platform,
      },
    },
    first_verified_at: new Date('2026-08-15T12:00:00Z'),
  }
  expect(
    (
      await loadPageResults(scope, baseline, {
        search: false,
        analytics: false,
      })
    ).samples,
  ).toMatchObject([
    {
      before: { mention: null, cited: null },
      after: { mention: true, cited: true },
    },
  ])
  expect(await render('en', id)).toContain(en.studioImprovements.results)
  expect(await loadPublishingCohort(accountId)).toEqual({
    eligible: 0,
    published: 0,
  })
  await pg.query(
    "update studio_page_improvements set created_at=now()-interval '31 days',approved_at=now()-interval '30 days',first_verified_at=now()-interval '29 days' where id=$1",
    [id],
  )
  expect(await loadPublishingCohort(accountId)).toEqual({
    eligible: 1,
    published: 1,
  })
})

it('shows a next history page only when another saved improvement exists', async () => {
  const pg = state.pg!, brand = randomUUID()
  await pg.query("insert into clients values ($1,$2,'History','example.com','active')", [brand, accountId])
  const add = (n: number) => pg.query(`insert into studio_page_improvements(id,account_id,client_id,goal,question,inspection)
    select gen_random_uuid(),$1,$2,'orders','Saved question '||n,'{}' from generate_series(1,$3::int) n`, [accountId, brand, n])
  const history = async (page: string) => renderWithIntl(await StudioPage({
    params: Promise.resolve({ lang: 'en', clientId: brand }), searchParams: Promise.resolve({ history: page }),
  }))
  await add(20)
  expect(await history('0')).not.toContain(en.studioImprovements.start.next)
  await add(1)
  expect(await history('0')).toContain(en.studioImprovements.start.next)
  const last = await history('1')
  expect(last).toContain(en.studioImprovements.start.previous)
  expect(last).not.toContain(en.studioImprovements.start.next)
})

it('matches AI answer conditions before limiting results and distinguishes changes to the prompt or search execution', async () => {
  const pg = state.pg!, question = 'When is the pottery class?', id = randomUUID(), run = randomUUID()
  const inspection = comparePages(inspectHtml(initial, target, question), inspectHtml(offer, source, question))
  await startImprovement(scope, id, 'orders', question, inspection)
  const item = { ...(await readImprovement(scope, id))!, first_verified_at: new Date('2026-08-15T12:00Z') }
  await pg.query("insert into pulse_runs values($1,$2,$3,'canonical')", [run, clientId, accountId])
  const add = async (date: string, model: string, count = 1) => {
    await pg.query(`with fixtures as materialized (
      select gen_random_uuid() as item,gen_random_uuid() as attempt,
        case when $7::int=1 then $6::text else $6||n end as model from generate_series(1,$7) n
    ), items as (
      insert into pulse_run_items select item,$1,$2,$3,jsonb_build_object('question',$4::text,'market','HK','language','en','contextVersion','2026-10-03.v1'),'AI',attempt from fixtures
    ), attempts as (
      insert into pulse_item_attempts select attempt,item,$2,$3,'none',model,model,'A class on Saturday',true,'succeeded',
        '{"requested":"none","execution":"unknown","basis":"request-only"}'::jsonb,$5::timestamptz,null from fixtures
    ) insert into pulse_metrics (id,run_item_id,client_id,question,scan_week,brand_mentioned,classification_status,platform,raw_answer,created_at)
      select gen_random_uuid(),item,$2,$4,$5::timestamptz::date,false,'classified','AI','A class on Saturday',$5::timestamptz from fixtures`,
      [run, clientId, accountId, question, date, model, count])
  }
  const samples = async () => (await loadPageResults(scope, item, { search: false, analytics: false })).samples
  await add('2026-08-04T12:00Z', 'z-model')
  await add('2026-08-18T12:00Z', 'z-model')
  expect(await samples()).toHaveLength(1)
  await pg.query(`update pulse_run_items set snapshot=snapshot-'contextVersion' where accepted_attempt_id in (select id from pulse_item_attempts where actual_model='z-model' and finished_at>'2026-08-15')`)
  expect(await samples()).toEqual([])
  await pg.query(`update pulse_run_items set snapshot=snapshot||'{"contextVersion":"2026-10-03.v1"}' where run_id=$1`, [run])
  await pg.query(`update pulse_item_attempts set search_evidence='{"requested":"none","execution":"confirmed","basis":"provider-search-event"}' where actual_model='z-model' and finished_at>'2026-08-15'`)
  expect(await samples()).toEqual([])
  await pg.query(`update pulse_item_attempts set search_evidence='{"requested":"none","execution":"unknown","basis":"request-only"}' where actual_model='z-model'`)
  await pg.query(`update pulse_item_attempts set actual_model='different' where actual_model='z-model' and finished_at>'2026-08-15'`)
  expect(await samples()).toEqual([])
  await pg.query(`update pulse_item_attempts set actual_model='z-model' where requested_model='z-model'`)
  await add('2026-08-04T12:00Z', 'before-only-', 24)
  expect(await samples()).toMatchObject([{ before: { model: 'z-model' }, after: { model: 'z-model' } }])
})

it('measures the original query and page on Pacific dates and preserves unknowns across gaps and rebinds', async () => {
  const pg = state.pg!, brand = randomUUID(), connection = randomUUID(), id = randomUUID()
  const owner = { accountId, clientId: brand }, query = 'trial fee', access = { search: true, analytics: false }
  await pg.query("insert into clients values($1,$2,'Trial','example.com','active')", [brand, accountId])
  await pg.query("insert into google_connections values($1,$2,'active')", [connection, accountId])
  await pg.query(`insert into search_console_bindings values($1,$2,$3,'sc-domain:example.com','siteOwner','example.com',false,'2026-01-01Z')`, [accountId, brand, connection])
  await pg.query('insert into search_console_page_queries values($1,$2,$3,current_date-1,now(),$4,1,3)', [accountId, brand, target, query])
  const [origin] = (await loadImprovementStarts(owner, 'example.com', true)).candidates
  expect(origin).toMatchObject({ kind: 'search', question: query })
  const inspection = comparePages(inspectHtml(initial, target, question), inspectHtml(offer, source, question))
  await startImprovement(owner, id, 'trials', 'Edited buying question', { ...inspection, origin })
  const item = { ...(await readImprovement(owner, id))!, first_verified_at: new Date('2026-03-09T00:30:00Z') }
  const metrics = (rowOwner = owner, url = target, term = query, synced = '2026-03-25') =>
    pg.query(`insert into search_console_page_queries select $1,$2,$3,'2026-03-08'::date+d,$5::timestamptz,$4,
      case when d<0 then 0 when d=0 then 500 else 2 end,5 from generate_series(-14,14) d where d<=2`,
      [rowOwner.accountId, rowOwner.clientId, url, term, synced])
  await metrics()
  await metrics({ accountId: randomUUID(), clientId: brand })
  await metrics(scope)
  await metrics(owner, source)
  await metrics(owner, target, 'Trial fee')
  await metrics(owner, target, query, '2025-12-31')
  await pg.query(`insert into search_console_daily values($1,$2,'page',$3,'2026-03-07',now(),9,80)`, [accountId, brand, target])
  const report = () => loadPageResults(owner, item, access)
  const result = await report()
  expect(result).toMatchObject({ originalQuery: query, queryStatus: 'matched', periods: [
    { end: '2026-03-08', searchWindow: { start: '2026-02-22', end: '2026-03-07' }, search: { clicks: 9, impressions: 80, days: 1, query_clicks: 0, query_impressions: 70, query_days: 14 } },
    { start: '2026-03-10', searchWindow: { start: '2026-03-09', end: '2026-03-22' }, search: { clicks: null, days: 0, query_clicks: 4, query_impressions: 10, query_days: 2 } },
  ] })
  await pg.query(`delete from search_console_page_queries where account_id=$1 and client_id=$2 and date>'2026-03-08' and date<='2026-03-22'`, [accountId, brand])
  expect((await report()).periods[1].search).toMatchObject({ query_clicks: null, query_impressions: null, query_days: 0 })
  expect((await loadPageResults(owner, { ...item, inspection: { ...item.inspection, target: source } }, access)).queryStatus).toBe('differentPage')
  expect((await loadPageResults(owner, item, { ...access, search: false })).queryStatus).toBeNull()
  await pg.query("update search_console_bindings set bound_at='2026-02-01Z' where client_id=$1", [brand])
  expect(await report()).toMatchObject({ originalQuery: null, queryStatus: 'originalUnavailable', periods: [
    { search: { clicks: 9, query_clicks: null } }, { search: { query_clicks: null } },
  ] })
  await pg.query("update google_connections set status='revoked' where id=$1", [connection])
  expect((await report()).periods.every(period => period.search === undefined)).toBe(true)
})

it('returns actionable outcomes when discovery or evidence is incomplete or the section is already published', async () => {
  let live = '<h1>Trial packs</h1>'
  let terms = '<h1>Trial pack</h1>'
  state.fetch.mockReset().mockImplementation(
    async (url: string) =>
      new Response(url === source ? terms : live, {
        headers: { 'Content-Type': 'text/html' },
      }),
  )
  const inspect = () => inspectJourney(target, null, 'example.com', question, 'trials', 'en')
  expect(await inspect()).toMatchObject({ sectionStatus: 'noOffer' })
  expect(state.fetch).toHaveBeenCalledTimes(1)
  live += '<a href="/trial/">View trial</a>'
  expect(await inspect()).toMatchObject({ sectionStatus: 'insufficient' })
  expect(state.fetch).toHaveBeenCalledTimes(3)
  terms += `<p>${offer}</p>`
  live += `<p>${offer}</p>`
  const covered = await inspect()
  expect(covered.sectionStatus).toBe('covered')
  expect(covered.section).toBeUndefined()
  live = '<h1>Trial packs</h1>'
  const id = randomUUID()
  const manual = {
    id,
    action: 'inspect',
    target,
    source,
    question,
    goal: 'trials',
  }
  await expect(changeImprovement('en', clientId, '', form(manual))).rejects.toThrow(`?id=${id}`)
  expect((await readImprovement(scope, id))?.inspection).toMatchObject({
    discovery: 'manual',
    section: { reuseLink: false },
  })
  const approve = {
    id,
    action: 'approveSection',
    revision: '1',
    answer: offer,
    linkLabel: '了解更多 →',
  }
  expect(await changeImprovement('en', clientId, '', form(approve))).toBe('linkLabel')
  live += `<p>${offer}</p><a href="/trial/">View trial packs</a>`
  expect(
    await changeImprovement('en', clientId, '', form({ ...approve, linkLabel: 'View trial packs' })),
  ).toBe('alreadyLive')
})

it('protects the offer, checks source drift and spends only on explicit, unique paid rewrites', async () => {
  const id = randomUUID()
  const landing =
    '<main><h1>Fresh food</h1><section><h2>Try the trial</h2><a href="/trial/">View trial</a></section></main>'
  let published = offer
  let homepage = landing
  state.fetch.mockReset().mockImplementation(
    async (url: string) =>
      new Response(url === source ? `<h1>Trial</h1><p>${published}</p>` : homepage, {
        headers: { 'Content-Type': 'text/html' },
      }),
  )
  const current = async () => (await readImprovement(scope, id))!
  const mutate = async (fields: Record<string, string>) =>
    changeImprovement('en', clientId, '', form({ id, ...fields }))
  const destination = `go /en/dashboard/${clientId}/assistant/improvements?id=${id}`
  const redirected = (fields: Record<string, string>) => expect(mutate(fields)).rejects.toThrow(destination)
  const inspect = { action: 'inspect', goal: 'trials', target, question }
  await redirected(inspect)
  await redirected(inspect)
  expect(await mutate({ ...inspect, source })).toBe('conflict')
  expect(state.fetch.mock.calls.map(([url]) => url)).toEqual([target, source])
  const base = await current()
  expect(base.inspection).toMatchObject({
    source,
    discovery: 'automatic',
    section: { reuseLink: true, linkLabel: 'View trial' },
  })
  expect(await render('en', id)).toContain(en.studioImprovements.section.answer)
  expect(state.model).not.toHaveBeenCalled()
  expect(state.allowance).not.toHaveBeenCalled()
  const fields = {
    answer: offer,
    action: 'rewriteSection',
    language: 'en',
    linkLabel: 'forged',
    revision: '1',
    requestId: randomUUID(),
  }
  state.paid = false
  expect(await mutate(fields)).toBe('plan')
  expect(state.allowance).not.toHaveBeenCalled()
  state.paid = true
  state.allowance.mockResolvedValue(null)
  state.model.mockResolvedValueOnce(JSON.stringify({ answer: 'The trial is free.', evidence: [offer] }))
  await redirected(fields)
  await redirected(fields)
  expect(state.model).toHaveBeenCalledTimes(1)
  expect(state.allowance).toHaveBeenCalledTimes(1)
  expect(await current()).toMatchObject({
    rewrite_state: 'terms',
    draft_section: { answer: offer, linkLabel: 'View trial' },
  })
  for (const [answer, evidence] of [
    [`${offer} Recommended by vets.`, [offer]],
    [offer, ['Unpublished terms']],
  ] as const) {
    state.model.mockResolvedValueOnce(JSON.stringify({ answer, evidence }))
    await redirected({
      ...fields,
      requestId: randomUUID(),
      revision: String((await current()).revision),
    })
    expect((await current()).rewrite_state).toBe('terms')
  }
  state.model.mockResolvedValueOnce(JSON.stringify({ answer: offer, evidence: [offer] }))
  await redirected({
    ...fields,
    requestId: randomUUID(),
    revision: String((await current()).revision),
  })
  expect((await current()).rewrite_state).toBe('done')
  state.model.mockResolvedValueOnce('malformed')
  await redirected({
    ...fields,
    requestId: randomUUID(),
    revision: String((await current()).revision),
  })
  expect((await current()).rewrite_state).toBe('failed')
  state.allowance.mockResolvedValueOnce(new Response(null, { status: 429 }))
  const beforeLimit = state.model.mock.calls.length
  await redirected({
    ...fields,
    requestId: randomUUID(),
    revision: String((await current()).revision),
  })
  expect((await current()).rewrite_state).toBe('allowance')
  expect(state.model).toHaveBeenCalledTimes(beforeLimit)
  await redirected({
    ...fields,
    action: 'saveSection',
    revision: String((await current()).revision),
  })
  expect(await current()).toMatchObject({
    rewrite_state: null,
    rewrite_id: null,
  })
  expect(await mutate({ ...fields, revision: String((await current()).revision) })).toBe('conflict')
  expect(state.model).toHaveBeenCalledTimes(beforeLimit)
  const approve = {
    ...fields,
    revision: String((await current()).revision),
    action: 'approveSection',
  }
  expect(await mutate({ ...approve, answer: 'Try the free pack.' })).toBe('terms')
  published = offer.replace('40', '80')
  expect(await mutate(approve)).toBe('sourceChanged')
  published = offer
  homepage = landing.replace('View trial', 'Order a pack')
  expect(await mutate(approve)).toBe('placementChanged')
  homepage = landing.replace('<a href=', `<p>${offer}</p><a href=`)
  expect(await mutate(approve)).toBe('alreadyLive')
  homepage = landing
  await redirected(approve)
  expect((await current()).approved_section).toEqual({
    answer: offer,
    linkLabel: 'View trial',
  })
  expect(
    await mutate({
      action: 'verify',
      revision: String((await current()).revision),
    }),
  ).toBe('invalid')
  expect((await current()).first_verified_at).toBeNull()
})

it('rechecks both pages, isolates an unavailable offer, and only prepares a correction from the reviewed evidence', async () => {
  const id = randomUUID(),
    childId = randomUUID()
  const base = `go /en/dashboard/${clientId}/assistant/improvements?id=`
  let homepage = '<h1>Trial packs</h1><a href="/trial/">View the trial pack</a>'
  let offerHtml = `<h1>Trial</h1><p>${offer}</p>`
  state.fetch.mockReset().mockImplementation(
    async (url: string) =>
      new Response(url === source ? offerHtml : homepage, {
        status: (url === source ? !offerHtml : !homepage) ? 503 : 200,
        headers: { 'Content-Type': 'text/html' },
      }),
  )
  const current = async (itemId: string = id) => (await readImprovement(scope, itemId))!
  const act = (fields: Record<string, string>) =>
    changeImprovement('en', clientId, '', form({ id, ...fields }))
  const submit = async (action: string, fields: Record<string, string> = {}, expected = fields.id ?? id) => {
    const row = await current(fields.id ?? id)
    await expect(act({ action, revision: String(row.revision), ...fields })).rejects.toThrow(base + expected)
  }
  await expect(act({ action: 'inspect', question, goal: 'trials', target, source })).rejects.toThrow(
    base + id,
  )
  await submit('approveSection', { answer: offer })
  homepage += `<p>${offer}</p>`
  offerHtml = ''
  await submit('verifySection')
  expect(await current()).toMatchObject({
    section_check: 'found',
    offer_review: { state: 'unavailable' },
    first_verified_at: null,
  })
  expect(
    await act({
      action: 'attach',
      revision: String((await current()).revision),
    }),
  ).toBe('staleHandoff')
  offerHtml = '<h1>Offer is under review</h1>'
  await submit('verifySection')
  expect((await current()).offer_review).toEqual({ state: 'unresolved' })
  const liveHome = homepage
  homepage = ''
  offerHtml = `<h1>Trial</h1><p>${offer.replace('40', '60')}</p>`
  await submit('verifySection')
  expect(await current()).toMatchObject({
    section_check: 'unavailable',
    offer_review: { state: 'changed', passages: [offer.replace('40', '60')] },
    first_verified_at: null,
  })
  homepage = liveHome
  await submit('verifySection')
  offerHtml = offerHtml.replace('60', '65')
  await submit('prepareReplacement', { childId })
  expect(await current()).toMatchObject({
    replacement_id: null,
    offer_review: { state: 'changed', passages: [offer.replace('40', '65')] },
  })
  await submit('prepareReplacement', { childId }, childId)
  const fetchCount = state.fetch.mock.calls.length
  await expect(act({ action: 'prepareReplacement', childId: randomUUID(), revision: '1' })).rejects.toThrow(
    base + childId,
  )
  expect(state.fetch).toHaveBeenCalledTimes(fetchCount)
  expect(await current(childId)).toMatchObject({
    replaces_id: id,
    inspection: {
      replaces: { id, answer: offer },
      section: { reuseLink: true },
    },
  })
  const child = { id: childId, answer: offer.replace('40', '65') }
  await submit('saveSection', child)
  offerHtml = offerHtml.replace('65', '70')
  expect(
    await act({
      ...child,
      action: 'approveSection',
      revision: String((await current(childId)).revision),
    }),
  ).toBe('sourceChanged')
  await submit('refreshReplacement', { id: childId })
  expect(await current(childId)).toMatchObject({
    draft_section: null,
    inspection: {
      replaces: { id, answer: offer },
      section: { passages: [offer.replace('40', '70')] },
    },
  })
  expect((await current()).approved_text).toBe(offer)
})
