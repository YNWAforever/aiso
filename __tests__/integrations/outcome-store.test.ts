import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnalyticsEvent } from '@/lib/outcome-integrations/input'
import { resolveCommercialEntitlement } from '@/lib/tier'

const h = vi.hoisted(() => ({ pg: null as PGlite | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => {
  type Query = { text: string; values: unknown[] }
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.reduce((out, part, index) => out + (index ? `$${index}` : '') + part, '')
    return { text, values, then: (resolve: (rows: unknown[]) => unknown, reject: (error: unknown) => unknown) => h.pg!.query(text, values).then(result => result.rows).then(resolve, reject) }
  }
  sql.transaction = (queries: Query[]) => h.pg!.transaction(async tx => { const out = []; for (const query of queries) out.push((await tx.query(query.text, query.values)).rows); return out })
  return { db: () => sql }
})
import * as store from '@/lib/outcome-integrations/store'
import { loadOutcomeMeasurements, loadOutcomeSummary } from '@/lib/outcome-integrations/measurements'
import { evaluateDeployment, loadDueOutcomeEvaluations, repairOutcomeAttempts } from '@/lib/outcome-integrations/evaluate'
import { writeSearchAppearance } from '@/lib/integrations/search-console/store'
import { createOutcomeCredential, loadOutcomeCredential, consumeOutcomeRate, revokeOutcomeCredential } from '@/lib/outcome-integrations/credentials'

const account = '11000000-0000-4000-8000-000000000001', foreign = '11000000-0000-4000-8000-000000000002'
const client = '22000000-0000-4000-8000-000000000001', otherClient = '22000000-0000-4000-8000-000000000002'
const scope = { accountId: account, clientId: client }, wrong = { accountId: foreign, clientId: client }
const events: AnalyticsEvent[] = [{ eventId: 'event:0001', occurredAt: '2026-10-25T10:00:00Z', pageUrl: 'https://example.com/a', sessions: 3, conversions: 1, revenueMinor: 500, currency: 'HKD' }]

beforeAll(async () => {
  h.pg = await PGlite.create()
  await h.pg.exec(`create role aeo_app; alter default privileges in schema public grant select,insert,update,delete on tables to aeo_app;
    create table accounts(id uuid primary key,plan text default 'pro',status text default 'active',stripe_subscription_id text default 'sub_fixture',trial_ends_at timestamptz,override_plan text,override_expires_at timestamptz);
    create table clients(id uuid primary key,account_id uuid references accounts(id),domain text,unique(id,account_id));
    create table profiles(id uuid primary key,account_id uuid references accounts(id),deactivated_at timestamptz,unique(id,account_id));
    create table scans(id uuid primary key,account_id uuid,client_id uuid,url text,score numeric,results jsonb,created_at timestamptz default now());
    create table google_connections(id uuid primary key,account_id uuid,status text);
    create table search_console_bindings(account_id uuid,client_id uuid,connection_id uuid,site_url text,permission_level text,bound_domain text,backfill_pending boolean,bound_at timestamptz);
    create table search_console_sync_runs(account_id uuid,client_id uuid,outcome text,rows_written integer,data_through date,ran_at timestamptz);
    create table search_console_page_queries(account_id uuid,client_id uuid,date date,page_url text,query text,clicks integer,impressions integer,ctr float8,position float8);
    create table search_console_daily(account_id uuid,client_id uuid,date date,scope text,page_url text,clicks integer,impressions integer,ctr float8,position float8,synced_at timestamptz default now(),constraint search_console_daily_unique unique nulls not distinct(account_id,client_id,date,scope,page_url));
    create table notifications(id uuid primary key default gen_random_uuid(),account_id uuid,client_id uuid,type text constraint notifications_type_check check(type in ('sov_threshold','sov_wow_drop','sov_recovery')),title text,message text,read boolean,created_at timestamptz default now());
    create table evidence_work_items(id uuid primary key,account_id uuid,client_id uuid);
  `)
  await h.pg.exec(readFileSync('supabase/migrations/071_outcome_integrations.sql', 'utf8'))
  await h.pg.exec(readFileSync('supabase/migrations/072_search_console_appearance.sql', 'utf8'))
  await h.pg.exec(readFileSync('supabase/migrations/073_outcome_alert_receipts.sql', 'utf8'))
  for (const migration of ['115_studio_page_improvements', '116_studio_buyer_sections', '117_studio_offer_reviews', '118_studio_goal_results'])
    await h.pg.exec(readFileSync(`supabase/migrations/${migration}.sql`, 'utf8'))
})
afterAll(async () => { await h.pg?.close() })
beforeEach(async () => {
  await h.pg!.exec('truncate accounts cascade; truncate notifications,search_console_daily,search_console_bindings,google_connections,search_console_page_queries,search_console_sync_runs')
  await h.pg!.query('insert into accounts(id) values ($1),($2)', [account, foreign])
  await h.pg!.query('insert into clients(id,account_id,domain) values ($1,$2,$3),($4,$5,$6)', [client, account, 'example.com', otherClient, foreign, 'foreign.example'])
})

describe('real SQL outcome persistence and tenant boundaries', () => {
  it.each([
    {plan:'pro',status:'active',sub:'sub_test'},
    {plan:'pro',status:'active',sub:null,trial:new Date(Date.now()+86400000).toISOString()},
    {plan:'pro',status:'trialing',sub:'sub_test',trial:'2020-01-01'},
    {plan:'pro',status:'past_due',sub:'sub_test',trial:new Date(Date.now()+86400000).toISOString()},
    {plan:'enterprise',status:'cancelled',sub:'sub_test'},
    {plan:'free',status:'cancelled',sub:null,override:'pro',expires:null},
    {plan:'pro',status:'active',sub:'sub_test',override:'free',expires:null},
    {plan:'free',status:'active',sub:null,override:'pro',expires:'infinity'},
    {plan:'pro',status:'active',sub:null,trial:'infinity'},
  ])('matches runtime entitlement before due selection: %j',async input=>{
    const data={plan:input.plan,status:input.status,stripe_subscription_id:input.sub,trial_ends_at:'trial' in input?input.trial:null,
      override_plan:'override' in input?input.override:null,override_expires_at:'expires' in input?input.expires:null}
    await h.pg!.query('update accounts set plan=$1,status=$2,stripe_subscription_id=$3,trial_ends_at=$4,override_plan=$5,override_expires_at=$6 where id=$7',
      [data.plan,data.status,data.stripe_subscription_id,data.trial_ends_at,data.override_plan,data.override_expires_at,account])
    await store.recordOutcomeDeployment(scope,{intentKey:'entitlement:case',externalId:'entitlement-case',deployedAt:'2026-07-01T00:00:00Z',urls:['https://example.com/a'],baselineScanId:null,workItemId:null})
    expect((await loadDueOutcomeEvaluations()).some(row=>row.account_id===account)).toBe(resolveCommercialEntitlement(data).features.outcome_integrations)
  })
  it('excludes ineligible deployments before the due batch limit so entitled accounts progress',async()=>{
    await h.pg!.query("update accounts set status='cancelled' where id=$1",[foreign])
    for(let i=0;i<7;i++)await store.recordOutcomeDeployment({accountId:foreign,clientId:otherClient},{intentKey:`cancelled:${i}`,externalId:`cancelled:${i}`,deployedAt:'2026-07-01T00:00:00Z',urls:['https://foreign.example/a'],baselineScanId:null,workItemId:null})
    await store.recordOutcomeDeployment(scope,{intentKey:'eligible:release',externalId:'eligible-release',deployedAt:'2026-09-01T00:00:00Z',urls:['https://example.com/a'],baselineScanId:null,workItemId:null})
    const due=await loadDueOutcomeEvaluations()
    expect(due.length).toBeGreaterThan(0)
    expect(due.every(row=>row.account_id===account)).toBe(true)
    await h.pg!.query("update accounts set override_plan='pro',override_expires_at=null where id=$1",[foreign])
    expect((await loadDueOutcomeEvaluations()).some(row=>row.account_id===foreign)).toBe(true)
  })
  it('reads only the current owned Search Console binding generation', async () => {
    const connection = '44000000-0000-4000-8000-000000000001'
    await h.pg!.query("insert into google_connections values($1,$2,'active')", [connection,account])
    await h.pg!.query("insert into search_console_bindings values($1,$2,$3,'sc-domain:example.com','siteOwner','example.com',false,now()-interval '1 hour')", [account,client,connection])
    await h.pg!.query("insert into search_console_daily(account_id,client_id,date,scope,clicks,impressions,position) values($1,$2,'2026-10-25','property',3,10,2)", [account,client])
    await h.pg!.query("insert into search_console_page_queries(account_id,client_id,date,page_url,query,clicks,impressions,position,synced_at) values($1,$2,'2026-10-25','https://example.com/a','current',3,10,2,now()),($1,$2,'2026-10-25','https://example.com/a','old-property',99,100,2,'-infinity')", [account,client])
    const window = { start: '2026-10-01', end: '2026-10-26' }
    await h.pg!.exec('update search_console_daily set date=current_date')
    expect((await loadOutcomeSummary(scope)).search).toEqual({ clicks:3,impressions:10 })
    expect((await loadOutcomeSummary(wrong)).search).toEqual({ clicks:null,impressions:null })
    await h.pg!.exec("update search_console_daily set date='2026-10-25'")
    expect((await loadOutcomeMeasurements(scope,window)).queries.map(row=>row.query)).toEqual(['current'])
    expect((await loadOutcomeMeasurements(wrong,window)).search).toEqual([])
    const generation = String((await h.pg!.query<{ bound_at: string }>('select bound_at::text from search_console_bindings')).rows[0].bound_at)
    const daily = [{ date:'2026-10-25', scope:'property' as const, pageUrl:null, clicks:4, impressions:10, ctr:0.4, position:2 }]
    const { writeDaily } = await import('@/lib/integrations/search-console/store')
    expect(await writeDaily(account,client,daily,generation)).toBe(1)
    await h.pg!.exec("update search_console_bindings set bound_at=now()+interval '1 minute'")
    expect(await writeDaily(account,client,[{...daily[0],clicks:99}],generation)).toBe(0)
    expect((await loadOutcomeMeasurements(scope,window)).queries).toEqual([])
    await h.pg!.exec("update clients set domain='changed.example'")
    expect((await loadOutcomeMeasurements(scope,window)).search).toEqual([])
  })
  it('durably evaluates owned deployment windows, notifies once and repairs interrupted attempts', async () => {
    const input = { intentKey: 'deploy:window', externalId: 'release-window', deployedAt: '2026-09-01T00:00:00Z', urls: ['https://example.com/a'], baselineScanId: null, workItemId: null }
    await h.pg!.query("insert into google_connections values('44000000-0000-4000-8000-000000000001',$1,'active')", [account])
    await h.pg!.query("insert into search_console_bindings values($1,$2,'44000000-0000-4000-8000-000000000001','sc-domain:example.com','siteOwner','example.com',false,now()-interval '1 hour')", [account,client])
    const saved = await store.recordOutcomeDeployment(scope, input)
    await h.pg!.query("insert into search_console_daily(account_id,client_id,date,scope,clicks,impressions) values ($1,$2,'2026-08-30','property',100,300),($1,$2,'2026-09-02','property',20,300)", [account,client])
    await evaluateDeployment(wrong, saved.id, 7)
    expect((await h.pg!.query('select id from outcome_regressions')).rows).toHaveLength(0)
    await evaluateDeployment(scope, saved.id, 7)
    await evaluateDeployment(scope, saved.id, 7)
    expect((await h.pg!.query('select rule,state from outcome_regressions order by rule')).rows).toEqual([
      { rule: 'conversion_drop', state: 'insufficient_evidence' }, { rule: 'score_drop', state: 'insufficient_evidence' }, { rule: 'search_click_drop', state: 'regressed' },
    ])
    expect((await h.pg!.query('select type from notifications')).rows).toEqual([{ type: 'outcome_regression' }])
    expect((await loadDueOutcomeEvaluations()).every(row => Number(row.days) !== 7)).toBe(true)
    await store.beginOutcomeAttempt(scope, 'indexnow', 'stale:attempt', {})
    await h.pg!.exec("update outcome_attempts set started_at=now()-interval '20 minutes' where status='running'")
    expect(await repairOutcomeAttempts()).toBe(1)
    expect((await h.pg!.query("select status,reason from outcome_attempt_receipts where reason='ATTEMPT_INTERRUPTED'")).rows).toEqual([{ status: 'unknown', reason: 'ATTEMPT_INTERRUPTED' }])
  })
  it('encrypts credentials, denies foreign revocation, rate limits, and rejects removed creators', async () => {
    vi.stubEnv('GOOGLE_TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 1).toString('base64'))
    const creator = '33000000-0000-4000-8000-000000000001'
    await h.pg!.query('insert into profiles(id,account_id) values ($1,$2)', [creator, account])
    const key = await createOutcomeCredential(scope, creator, { name: 'Analytics', scopes: ['analytics'] })
    const [saved] = (await h.pg!.query<{ token_ciphertext: Uint8Array }>('select token_ciphertext from outcome_ingest_credentials')).rows
    expect(Buffer.from(saved.token_ciphertext).toString()).not.toContain(key.secret)
    expect(await loadOutcomeCredential(key.id)).toMatchObject({ scope, secret: key.secret })
    await expect(revokeOutcomeCredential(wrong, key.id)).rejects.toThrow('OUTCOME_NOT_FOUND')
    for (let i = 0; i < 60; i++) await consumeOutcomeRate(scope, key.id)
    await expect(consumeOutcomeRate(scope, key.id)).rejects.toMatchObject({ status: 429 })
    await h.pg!.query('update profiles set deactivated_at=now() where id=$1', [creator])
    expect(await loadOutcomeCredential(key.id)).toBeNull()
    await revokeOutcomeCredential(scope, key.id)
    expect(await loadOutcomeCredential(key.id)).toBeNull()
    vi.unstubAllEnvs()
  })
  it('replaces only an owned completed search-appearance window, including empty refreshes', async () => {
    const metrics = [{ date: '2026-10-25', pageUrl: 'https://example.com/a', appearance: 'RICH_RESULTS', clicks: 2, impressions: 10, ctr: 0.2, position: 4 }]
    const window = { startDate: '2026-10-01', endDate: '2026-10-26', pageUrls: ['https://example.com/a'] }
    expect(await writeSearchAppearance(account, client, metrics, window)).toBe(1)
    expect(await writeSearchAppearance(foreign, client, [], window)).toBe(0)
    expect((await h.pg!.query('select clicks from search_console_appearance')).rows).toEqual([{ clicks: 2 }])
    expect(await writeSearchAppearance(account, client, [], window)).toBe(0)
    expect((await h.pg!.query('select clicks from search_console_appearance')).rows).toEqual([])
  })
  it('removes inherited update/delete rights from append-only evidence and receipts', async () => {
    const rights = await h.pg!.query<{ events_update: boolean; events_delete: boolean; receipts_update: boolean; receipts_delete: boolean }>(`select
      has_table_privilege('aeo_app','outcome_events','UPDATE') as events_update,
      has_table_privilege('aeo_app','outcome_events','DELETE') as events_delete,
      has_table_privilege('aeo_app','outcome_attempt_receipts','UPDATE') as receipts_update,
      has_table_privilege('aeo_app','outcome_attempt_receipts','DELETE') as receipts_delete`)
    expect(rights.rows[0]).toEqual({ events_update: false, events_delete: false, receipts_update: false, receipts_delete: false })
  })
  it('stores analytics once and rejects changed replay data without partial writes', async () => {
    expect(await store.ingestAnalytics(scope, events)).toEqual({ accepted: 1, replayed: 0 })
    expect(await store.ingestAnalytics(scope, events)).toEqual({ accepted: 0, replayed: 1 })
    await expect(store.ingestAnalytics(scope, [{ ...events[0], conversions: 99 }, { ...events[0], eventId: 'event:0002' }])).rejects.toThrow('OUTCOME_INTENT_CONFLICT')
    const rows = await h.pg!.query('select event_key,conversions from outcome_events')
    expect(rows.rows).toEqual([{ event_key: 'event:0001', conversions: 1 }])
  })
  it('replays historical hashes and refuses changed goal counts without inserting other batch members', async () => {
    const event = events[0]
    await h.pg!.query(`insert into outcome_events(account_id,client_id,event_key,payload_hash,kind,occurred_at,page_url,sessions,conversions,revenue_minor,currency)
      values ($1,$2,$3,'067c501959da888d56eb09e215ebb9cc8825c923cde63bae2ac561bb424af8c5','analytics',$4,$5,3,1,500,'HKD')`,
      [account,client,event.eventId,event.occurredAt,event.pageUrl])
    expect(await store.ingestAnalytics(scope,[event])).toEqual({accepted:0,replayed:1})
    const tagged = {...event,eventId:'event:goal:2',goalConversions:{orders:1,trials:0}}
    expect(await store.ingestAnalytics(scope,[tagged])).toEqual({accepted:1,replayed:0})
    expect(await store.ingestAnalytics(scope,[{...tagged,goalConversions:{trials:0,orders:1}}])).toEqual({accepted:0,replayed:1})
    for(const changed of [{...event,goalConversions:{trials:0}}, {...tagged,goalConversions:{orders:1}}, {...tagged,goalConversions:{orders:0,trials:1}}]) {
      await expect(store.ingestAnalytics(scope,[{...event,eventId:'event:new:3'},changed])).rejects.toThrow('OUTCOME_INTENT_CONFLICT')
    }
    expect((await h.pg!.query('select goal_conversions from outcome_events order by event_key')).rows).toEqual([{goal_conversions:null},{goal_conversions:{trials:0,orders:1}}])
    for(const invalid of [{},null,{sales:1},{trials:1.5},{trials:-1},{trials:'0'},{trials:1,orders:1},{orders:1000000001}]) {
      await expect(h.pg!.query('update outcome_events set goal_conversions=$1::jsonb where event_key=$2',[JSON.stringify(invalid),event.eventId])).rejects.toMatchObject({code:'23514'})
    }
  })
  it('denies a foreign write/read even when the caller knows the client ID', async () => {
    await expect(store.ingestAnalytics(wrong, events)).rejects.toThrow('OUTCOME_NOT_FOUND')
    await store.ingestAnalytics(scope, events)
    expect(await store.readOutcomeData(wrong, { start: '2026-10-01', end: '2026-10-26' })).toBeNull()
  })
  it('stores explicit query clusters without allowing another tenant to address them', async () => {
    const cluster = await store.saveCluster(scope, { name: 'A', keywords: ['service'], targetUrl: 'https://example.com/a' })
    expect(cluster.name).toBe('A')
    await expect(store.saveCluster(wrong, { name: 'Foreign', keywords: ['x'], targetUrl: 'https://example.com/a' })).rejects.toThrow('OUTCOME_NOT_FOUND')
    const view = await store.readOutcomeData(scope, { start: '2026-10-01', end: '2026-10-26' })
    expect(view?.clusters).toHaveLength(1)
  })
  it('claims an external attempt once, persists a completion receipt and detects changed replays', async () => {
    const first = await store.beginOutcomeAttempt(scope, 'indexnow', 'submit:0001', { urls: ['https://example.com/a'] })
    expect(first.claimed).toBe(true)
    const repeat = await store.beginOutcomeAttempt(scope, 'indexnow', 'submit:0001', { urls: ['https://example.com/a'] })
    expect(repeat.claimed).toBe(false)
    expect(repeat.attempt.id).toBe(first.attempt.id)
    await store.finishOutcomeAttempt(scope, first.attempt.id, 'succeeded', 'INDEXNOW_ACCEPTED', 202)
    const done = await store.beginOutcomeAttempt(scope, 'indexnow', 'submit:0001', { urls: ['https://example.com/a'] })
    expect(done.attempt.status).toBe('succeeded')
    expect((await h.pg!.query('select id from outcome_attempt_receipts')).rows).toHaveLength(1)
    await expect(store.beginOutcomeAttempt(scope, 'indexnow', 'submit:0001', { urls: ['https://example.com/b'] })).rejects.toThrow('OUTCOME_INTENT_CONFLICT')
    await expect(store.finishOutcomeAttempt(wrong, first.attempt.id, 'failed', 'PROVIDER_FAILED', 500)).rejects.toThrow('OUTCOME_NOT_FOUND')
  })
  it('freezes deployment baselines and refuses foreign scan/work-item references', async () => {
    const scanId = '33000000-0000-4000-8000-000000000001'
    await h.pg!.query('insert into scans(id,account_id,client_id,url,score,results) values ($1,$2,$3,$4,70,$5)', [scanId, foreign, otherClient, 'https://foreign.example', '{}'])
    const input = { intentKey: 'deploy:0001', externalId: 'release-1', deployedAt: '2026-10-25T10:00:00Z', urls: ['https://example.com/a'], baselineScanId: scanId, workItemId: null }
    await expect(store.recordOutcomeDeployment(scope, input)).rejects.toThrow('OUTCOME_NOT_FOUND')
    const saved = await store.recordOutcomeDeployment(scope, { ...input, baselineScanId: null })
    expect(saved.externalId).toBe('release-1')
    expect((await store.recordOutcomeDeployment(scope, { ...input, baselineScanId: null })).id).toBe(saved.id)
  })
})
