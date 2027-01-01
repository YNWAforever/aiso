import {afterAll,beforeAll,expect,it,vi} from 'vitest'
import {ids} from '../enterprise/fixture'
import {call,otherBrand,report,resetActor,seed,seedEvidence,session,settings} from './fixture'
import {openPlayback} from '@/lib/integrations/weekly-review/sandbox-playback'
import {sampleProfile} from '@/lib/integrations/weekly-review/sandbox-mapping'
import {runLocalInterop} from '@/lib/integrations/weekly-review/sandbox-peer'
import {processJob} from '@/lib/integrations/weekly-review/worker'
import independent from '../../tests/weekly-review/fixtures/independent-catalogue.json'

const catalogue=JSON.stringify(independent)
const binding={packet:'isolated-fixture',acceptedAt:new Date(Date.now()-1000).toISOString(),
  validUntil:new Date(Date.now()+3600000).toISOString(),runVersion:2,reviewVersion:1,validationVersion:1}
let trace:string

beforeAll(async()=>{
  const pg=await seed()
  await pg.exec('reset role')
  await seedEvidence(pg,otherBrand)
  // Job B is the three-unknowns probe. Keep the rest outside the sample week.
  await pg.query(`update ai_observations set classification_status='unknown',classification=null,
    finished_at=case when id in (select id from ai_observations where account_id=$1 and client_id=$2
      order by finished_at limit 3) then finished_at else finished_at-interval '28 days' end
    where account_id=$1 and client_id=$2`,[ids.account,otherBrand])
  await pg.exec('set role aeo_app')
  const exercise=await runLocalInterop(binding,sampleProfile,catalogue)
  expect(exercise.verdict.passed).toBe(true)
  trace=JSON.stringify(exercise.trace)
})
afterAll(async()=>{await session.pg?.close()})

async function setup(job:0|1){
  resetActor()
  const clientId=job===0?ids.client:otherBrand
  const send=(body?:object)=>call(body,undefined,clientId)
  const current=await (await send()).json()
  const {revision}=await (await send({op:'grant',revision:current.revision,settings})).json()
  const release=await report('approved',clientId)
  const key={...release,accountId:ids.account,clientId,actor:ids.manager,domain:'example.com',revision}
  // Isolate normal runs. The collision test below intentionally reuses a receipt.
  const run=openPlayback(binding,sampleProfile,catalogue,trace.replaceAll('sample-a','sample-a-'+revision),job)!
  const adapter={...run.adapter,submit:vi.fn(run.adapter.submit),read:vi.fn(run.adapter.read)}
  const request=()=>call({op:'request',...release,revision},undefined,clientId,adapter)
  const status=async()=> (await call(undefined,release,clientId,adapter)).json()
  const advance=async()=>{
    await session.pg!.query(`update weekly_reviews set next_read=now()
      where account_id=$1 and client_id=$2 and artifact_id=$3 and grant_revision=$4`,
      [ids.account,clientId,release.artifactId,revision])
    return processJob(key,adapter)
  }
  return {run,adapter,request,status,advance,key,revision,send}
}

it('feeds only the five approved fixture counts through a verified exchange and stores one draft',async()=>{
  const {run,adapter,request,status,advance,key}=await setup(0)
  expect((await Promise.all([request(),request()])).every(r=>r.ok)).toBe(true)
  await Promise.all([processJob(key,adapter),processJob(key,adapter)])
  expect(adapter.submit.mock.calls).toEqual([[{present:18,classified:30,included:32,available:32,unknown:2}]])
  expect((await status()).status).toBe('waiting')
  await advance()
  expect(await status()).toMatchObject({status:'waiting',polls:1,proposal:null})
  await advance()
  expect(await status()).toMatchObject({status:'draft',polls:2,proposal:{action:'REVIEW_UNMENTIONED_ANSWERS'},history:[]})
  expect(run.stats()).toEqual({phase:'complete',submissions:1,reads:2})
  const pg=session.pg!
  const audit=await pg.query('select * from weekly_review_events where account_id=$1 and client_id=$2',[ids.account,key.clientId])
  expect(JSON.stringify(audit.rows)).not.toMatch(/sample-a|sample_start|ticket|isolated-fixture/)
  expect((await pg.query('select * from enterprise_deliveries where account_id=$1',[ids.account])).rows).toHaveLength(0)
})

it('stops an interrupted job until a manager checks the original receipt and never resubmits',async()=>{
  const {run,adapter,request,status,advance,key}=await setup(1)
  expect((await request()).status).toBe(202)
  await processJob(key,adapter)
  expect(adapter.submit.mock.calls).toEqual([[{present:null,classified:0,unknown:3,included:3,available:3}]])
  await advance()
  expect(await status()).toMatchObject({status:'reconcile',polls:1,proposal:null})
  await request()
  await processJob(key,adapter)
  expect(adapter.submit).toHaveBeenCalledOnce()
  expect(adapter.read).toHaveBeenCalledOnce()
  const receipt=adapter.read.mock.calls[0][0]
  expect(run.resume(receipt)).toBe(true)
  await processJob(key,adapter,1)
  expect(await status()).toMatchObject({status:'draft',polls:2,proposal:{action:'CHECK_CLASSIFICATION'},history:[]})
  expect(adapter.read.mock.calls).toEqual([[receipt],[receipt]])
  expect(run.stats()).toEqual({phase:'complete',submissions:1,reads:2})
})

it('prevents late results from crossing revoked grants',async()=>{
  const {run,adapter,request,status,advance,key,revision,send}=await setup(0)
  await request()
  await processJob(key,adapter)
  await advance()
  expect((await send({op:'revoke',revision})).ok).toBe(true)
  await processJob(key,adapter)
  expect(await status()).toEqual({hold:'changed'})
  expect(run.stats()).toMatchObject({submissions:1,reads:1})
})

it('quarantines duplicate acknowledgements across jobs and grant revisions without polling either receipt twice',async()=>{
  const first=await setup(0)
  const duplicate={...first.adapter,submit:vi.fn(async()=>({status:'accepted',reference:'shared-test-receipt'}))}
  await first.request()
  expect(await processJob(first.key,duplicate)).toBe(true)
  const second=await setup(0)
  await second.request()
  expect(await processJob(second.key,duplicate)).toBe(false)
  expect(await second.status()).toMatchObject({status:'reconcile',recovery:'close',proposal:null,polls:0})
  expect(await processJob(second.key,duplicate)).toBe(false)
  expect(duplicate.submit).toHaveBeenCalledTimes(2)
  expect(duplicate.read).not.toHaveBeenCalled()
  const pg=session.pg!
  const rows=await pg.query(`select reference,attempt,lease_token,next_read from weekly_reviews
    where account_id=$1 and client_id=$2 and artifact_id in ($3,$4) order by grant_revision`,
    [ids.account,ids.client,first.key.artifactId,second.key.artifactId])
  expect(rows.rows).toMatchObject([{reference:'shared-test-receipt'},{reference:null,attempt:1,lease_token:null,next_read:null}])
  const events=await pg.query(`select transition,reason from weekly_review_events where account_id=$1 and client_id=$2
    and grant_revision=$3 and transition='reconcile'`,[ids.account,ids.client,second.revision])
  expect(events.rows).toEqual([{transition:'reconcile',reason:'duplicate_receipt'}])
})
