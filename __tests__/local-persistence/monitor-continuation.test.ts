import { randomUUID } from 'node:crypto'
import { neon } from '@neondatabase/serverless'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GET as readOptions, POST as start } from '@/app/api/dashboard/clients/[clientId]/pulse-runs/route'
import { POST as machine } from '@/app/api/pulse/run/route'
import { advanceAcceptedPulse } from '@/lib/pulse/runs/continuation'
import { CONTINUATION_TOPIC, verifyPulseBatch } from '@/lib/pulse/runs/continuation-message'
import { readMonitoringOptions } from '@/lib/pulse/runs/read-view'
import { listPendingRunPage } from '@/lib/pulse/runs/queue'
import { consumeDuePulseWork } from '@/lib/pulse/runs/worker'
import { loadObservationDetail } from '@/lib/observations/store'

const h = vi.hoisted(() => ({ profile: vi.fn(), send: vi.fn(), jobs: [] as (() => Promise<void>)[] }))
vi.mock('@vercel/queue', () => ({ send: h.send }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ getProfile: h.profile }))
vi.mock('next/server', async original => ({ ...await original<typeof import('next/server')>(), after: (job: () => Promise<void>) => h.jobs.push(job) }))
const sql = neon(process.env.TEST_DATABASE_URL!)
const host = 'monitor-fixture.vercel.app'
const source = 'https://sources.example/monitoring'
const secret = randomUUID()
let accountId: string, clientId: string, collect: number, classify: number, rateLimited: boolean, dropNext: boolean
let lastCallback: Record<string, unknown> | undefined

const params = () => ({ params: Promise.resolve({clientId}) })
const receive = (body: unknown, token: string = secret) => machine(new NextRequest(`https://${host}/api/pulse/run`, {
  method: 'POST', headers: { 'x-cron-secret': token }, body: JSON.stringify(body),
}))
async function read() {
  const response = await readOptions(new Request('http://localhost'), params())
  expect(response.status).toBe(200)
  return readMonitoringOptions(await response.json()).latest!
}
async function begin() {
  const response = await start(new Request('http://localhost', {method:'POST', body:JSON.stringify({kind:'initial',intentKey:'monitor-fixture-start'})}), params())
  expect(response.status).toBe(202)
  return (await response.json()).run.id as string
}
async function nextJob() {
  const job = h.jobs.shift()
  expect(job).toBeDefined()
  await job!()
}

beforeEach(async () => {
  accountId = randomUUID(); clientId = randomUUID(); collect = 0; classify = 0; dropNext = false; rateLimited = false; lastCallback = undefined
  h.jobs.length = 0
  vi.stubEnv('OPENROUTER_API_KEY', 'synthetic-no-paid-provider-key')
  vi.stubEnv('VERCEL_ENV', 'preview'); vi.stubEnv('VERCEL_URL', host); vi.stubEnv('CRON_SECRET', secret)
  vi.stubEnv('FEATURE_PULSE_ATTEMPTS','1'); vi.stubEnv('PULSE_USER_ANSWERS_PER_WEEK','50')
  vi.stubEnv('VERCEL_DEPLOYMENT_ID', 'dpl_monitor_test')
  h.send.mockImplementation(async (topic, message) => {
    expect(topic).toBe(CONTINUATION_TOPIC)
    expect(verifyPulseBatch({ ...message, accountId: randomUUID() })).toBeNull()
    const batch = verifyPulseBatch(message)
    if (!batch) throw new Error('Invalid test batch')
    lastCallback = { mode: 'continue', ...batch }
    if (dropNext) { dropNext = false; throw new Error('Fixture lost a wake') }
    h.jobs.push(() => advanceAcceptedPulse(batch, batch.batchNumber))
  })
  h.profile.mockResolvedValue({account_id:accountId, accounts:{plan:'pro',status:'active',stripe_subscription_id:'fixture'}})
  await sql`insert into accounts(id,plan,status,stripe_subscription_id) values(${accountId},'pro','active','fixture')`
  await sql`insert into clients(id,account_id,brand_name) values(${clientId},${accountId},'Northwind Test')`
  await sql`insert into prompt_bank(client_id,question,language,market) select ${clientId},case when n%2=0 then '測試問題 ' else 'Frozen question ' end||n,case when n%2=0 then 'zh-HK' else 'en' end,'HK' from generate_series(1,10) n`
  vi.stubGlobal('fetch', async (input: URL | string, init: RequestInit) => {
    const url = String(input), body = JSON.parse(String(init.body))
    if (url !== 'https://openrouter.ai/api/v1/chat/completions') throw new Error('External traffic disabled')
    let content: string
    if (body.response_format) {
      classify++
      content = JSON.stringify({brand_mentioned:true,sentiment:'positive',competitors_mentioned:[]})
    } else {
      collect++
      if (rateLimited) return new Response(null, {status:429,headers:{'Retry-After':'600'}})
      content = (collect % 5 === 0 ? 'Northwind Test is recommended. ' : 'Another brand is recommended. ') + body.messages.at(-1).content
    }
    return Response.json({id:randomUUID(),model:body.model,choices:[{message:{content,annotations:[{type:'url_citation',url_citation:{url:source,title:'Source'}}]},finish_reason:'stop'}]})
  })
})

afterEach(async () => {
  vi.unstubAllGlobals(); vi.unstubAllEnvs(); h.jobs.length = 0
  await sql`delete from pulse_user_intents where account_id=${accountId}`
  await sql`delete from pulse_run_reservations where account_id=${accountId}`
  await sql`delete from pulse_weekly_summary where client_id=${clientId}`
  await sql`delete from pulse_metrics where client_id=${clientId}`
  await sql`update pulse_run_items set accepted_attempt_id=null where account_id=${accountId}`
  await sql`delete from pulse_classification_attempts where account_id=${accountId}`
  await sql`delete from pulse_item_attempts where account_id=${accountId}`
  await sql`delete from pulse_run_items where account_id=${accountId}`
  await sql`delete from pulse_runs where account_id=${accountId}`
  await sql`delete from accounts where id=${accountId}`
})

it('one confirmed Start completes fifty unique saved answers through server callbacks, including duplicate delivery',async()=>{
  const id = await begin()
  expect((await read()).questions).toHaveLength(10)
  await nextJob()
  expect(collect).toBe(5)
  expect((await receive(lastCallback,'wrong')).status).toBe(401)
  expect((await receive({...lastCallback,batchNumber:101})).status).toBe(400)
  expect((await receive({...lastCallback,clientId:randomUUID()})).status).toBe(202)
  await h.jobs.pop()!()
  expect(collect).toBe(5)
  await receive(lastCallback)
  await Promise.all([nextJob(),nextJob()])
  const partial = await read()
  expect(partial.coverage).toMatchObject({succeeded:15,classified:15,pending:35})
  expect(partial.questions!.filter(q=>q.models.every(m=>m.state==='queued'))).toHaveLength(7)
  await sql`update prompt_bank set question='Changed after start' where client_id=${clientId}`
  for(let i=0;h.jobs.length && i<20;i++) await nextJob()
  expect(h.jobs).toHaveLength(0)
  const final = await read()
  expect(final.coverage).toMatchObject({status:'completed',expected:50,succeeded:50,classified:50,mentioned:10,mentionRate:0.2})
  const models = final.questions!.flatMap(q=>q.models)
  expect(final.questions!.filter(q=>q.question.startsWith('Frozen question'))).toHaveLength(5)
  expect(final.questions!.filter(q=>q.question.startsWith('測試問題'))).toHaveLength(5)
  expect(final.questions!.every(q=>q.models.length===5)).toBe(true)
  expect(await sql`select count(*)::int as receipts, count(distinct provider_request_id)::int as requests from pulse_item_attempts where account_id=${accountId} and client_id=${clientId} and accepted and collection_status='succeeded'`).toEqual([{receipts:50,requests:50}])
  expect(new Set(models.map(m=>m.observationId)).size).toBe(50)
  expect(models.filter(m=>m.state==='mentioned')).toHaveLength(10)
  expect(await loadObservationDetail(accountId,clientId,models[0].observationId!,id)).toMatchObject({links:[{url:source,kind:'provider-citation'}]})
  expect(await loadObservationDetail(randomUUID(),clientId,models[0].observationId!,id)).toBeNull()
  expect(await sql`select total_queries,brand_mentions from pulse_weekly_summary where client_id=${clientId} and platform is null`).toEqual([{total_queries:50,brand_mentions:10}])
  await receive(lastCallback); await nextJob(); await read()
  expect([collect,classify,h.jobs.length]).toEqual([50,10,0])
})

it('preserves the run during rate limiting, lost wake, pause and plan changes; scheduled repair finishes it',async()=>{
  const id=await begin(); rateLimited=true
  await nextJob()
  expect([collect,h.jobs.length]).toEqual([5,0])
  const deferred=await read()
  expect(deferred.reasons).toContain('provider_rate_limited')
  expect(deferred.questions!.flatMap(q=>q.models).every(m=>m.state==='retry_wait')).toBe(true)
  const callback={mode:'continue',batchNumber:2,accountId,clientId,runId:id}
  await receive(callback); await nextJob(); expect(collect).toBe(5)
  vi.stubEnv('FEATURE_PULSE_ATTEMPTS','0'); expect((await receive(callback)).status).toBe(503)
  vi.stubEnv('FEATURE_PULSE_ATTEMPTS','1');rateLimited=false
  await sql`update pulse_run_items set next_attempt_at=now() where run_id=${id}`
  await sql`update accounts set status='past_due' where id=${accountId}`
  await receive(callback);await nextJob();expect(collect).toBe(5)
  await sql`update accounts set status='active' where id=${accountId}`
  dropNext=true;await receive(callback);await nextJob();expect([collect,h.jobs.length]).toEqual([10,0])
  expect((await listPendingRunPage(null)).runs.map(run=>run.id)).toContain(id)
  for(let i=0;i<10;i++) {
    const repaired=await consumeDuePulseWork({mode:'repair',owner:'local-fixture',deadlineAt:Date.now()+45000})
    if(!repaired.hasDue) break
  }
  expect((await read()).coverage).toMatchObject({expected:50,succeeded:50,classified:50,status:'completed'})
  expect(collect).toBe(55)
})
