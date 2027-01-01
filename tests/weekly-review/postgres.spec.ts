// Opt-in Linux-container acceptance only. Never consume a connection string or run against an existing database.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import { readFileSync, readdirSync } from 'node:fs'
import { it, expect, vi, afterEach } from 'vitest'
import { call, seed, scope, session, settings, report, resetActor, period } from '../../__tests__/weekly-review/fixture'
import { pastWork } from '../../__tests__/weekly-review/past-work'
import { ids } from '../../__tests__/enterprise/fixture'
import {addPilotReviewer} from '../../__tests__/weekly-review/peer-fixture'
import { changeGrant } from '@/lib/integrations/weekly-review/store'
import { processJob } from '@/lib/integrations/weekly-review/worker'
import { simulation } from '@/lib/integrations/weekly-review/adapter'

type PgClient={
  query:(query:string,values?:unknown[])=>Promise<{rows:Record<string,unknown>[]}>
  release:()=>void
}
type PgPool={connect:()=>Promise<PgClient>;end:()=>Promise<void>}
const {Pool}=createRequire(import.meta.url)('pg') as {Pool:new (config:object)=>PgPool}
const context='desktop-linux'
const docker=(...args:string[])=>execFileSync('docker',['--context',context,...args],{
  encoding:'utf8',timeout:45000,windowsHide:true,stdio:['ignore','pipe','pipe'],
  env:{...process.env,POSTGRES_PASSWORD:password},
}).trim()

const password=randomUUID()
const label='weekly-review.disposable='+randomUUID()
let container=''
let pool:PgPool|undefined
let control:PgClient|undefined
const backends=new Set<number>()
let peak=0,active=0

async function disposable() {
  if (container || docker('context','inspect','--format','{{.Endpoints.docker.Host}}',context)!=='npipe:////./pipe/dockerDesktopLinuxEngine') {
    throw Error('Expected a fresh, local Docker Desktop session')
  }
  const database='sprint20_'+randomUUID().replaceAll('-','')
  container=docker('run','--pull=never','--detach','--rm','--label',label,
    '--tmpfs','/var/lib/postgresql/data:rw','--publish','127.0.0.1::5432',
    '--env','POSTGRES_PASSWORD','--env','POSTGRES_DB='+database,'postgres:16')
  if (!/^[0-9a-f]{64}$/.test(container)) throw Error('Expected a new container')
  const address=docker('port',container,'5432/tcp').match(/^127\.0\.0\.1:(\d+)$/)
  if (!address) throw Error('Expected a loopback-only binding')
  for (let i=0;i<40;i++) {
    try { docker('exec',container,'pg_isready','-h','127.0.0.1','-U','postgres','-d',database);break }
    catch { if (i===39) throw Error('Disposable database was not ready');await delay(500) }
  }
  pool=new Pool({host:'127.0.0.1',port:Number(address[1]),user:'postgres',password,database,ssl:false,
    max:9,connectionTimeoutMillis:10000,statement_timeout:20000,options:'-c timezone=UTC'})
  const db=control=await pool.connect()
  const check=await db.query("select current_database() as name,current_setting('server_version_num')::int as version,to_regclass('public.accounts') as existing")
  expect(check.rows[0]).toEqual({name:database,version:expect.any(Number),existing:null})
  expect(Math.floor(Number(check.rows[0].version)/10000)).toBe(16)
  let restricted=false
  return {
    async exec(text:string) {
      const result=await db.query(text)
      if (text==='set role aeo_app') restricted=true
      if (text==='reset role') restricted=false
      return result
    },
    async query(text:string,params:unknown[]) {
      if (!restricted) return db.query(text,params)
      const client=await pool!.connect()
      try {
        await client.query('set role aeo_app')
        return await client.query(text,params)
      } finally { client.release() }
    },
    async transaction(body:(tx:PgClient)=>Promise<unknown>) {
      const client=await pool!.connect()
      try {
        await client.query('begin isolation level read committed')
        await client.query('set local role aeo_app')
        backends.add(Number((await client.query('select pg_backend_pid() as pid')).rows[0].pid))
        peak=Math.max(peak,++active)
        try {
          const result=await body(client)
          await client.query('commit')
          return result
        } finally {active--}
      } catch (e) {await client.query('rollback');throw e}
      finally {client.release()}
    },
  }
}

// Reuse the existing fixture schema, auth, tagged SQL, migrations and real application handlers.
vi.mock('@electric-sql/pglite',()=>({PGlite:{create:()=>disposable()}}))

afterEach(async()=>{
  try {
    control?.release()
    await pool?.end()
  } finally {
    if (/^[0-9a-f]{64}$/.test(container)) {
      const owner=docker('inspect','--format','{{index .Config.Labels "weekly-review.disposable"}}',container)
      if ('weekly-review.disposable='+owner!==label) throw Error('Unexpected container owner')
      docker('stop','--time','5',container)
      expect(docker('ps','--all','--quiet','--filter','id='+container)).toBe('')
    }
    session.pg=null
    control=undefined
    pool=undefined
    container=''
    resetActor()
    backends.clear()
    peak=active=0
  }
})

it('installs 131–152 and serialises duplicate requests, worker claims, decisions and rollback across connections',async()=>{
  const pg=await seed()
  const {revision}=await (await call({op:'grant',revision:0,settings})).json()
  const release=await report()
  const key={...scope,actor:ids.manager,domain:'example.com',...release,revision}
  const summary=await pg.query("select payload->'outcomes'->'search' as search from enterprise_artifacts where account_id=$1 and client_id=$2 and id=$3",[ids.account,ids.client,release.artifactId])
  expect(summary.rows).toMatchObject([{search:{through:period.end,days:7,clicks:480}}])
  expect(await (await call(undefined,release)).json()).toMatchObject({hold:null,status:'ready'})
  const adapter={...simulation,submit:vi.fn(simulation.submit),read:vi.fn(simulation.read)}
  const parallel=(work:()=>Promise<unknown>)=>Promise.all(Array.from({length:6},work))
  const responses=await parallel(()=>call({op:'request',...release,revision},undefined,ids.client,adapter))
  expect(responses.every(r=>(r as Response).ok)).toBe(true)
  await parallel(()=>processJob(key,adapter))
  expect(adapter.submit).toHaveBeenCalledTimes(1)
  await pg.query('update weekly_reviews set next_read=now() where account_id=$1 and client_id=$2 and artifact_id=$3',
    [ids.account,ids.client,release.artifactId])
  await parallel(()=>processJob(key,adapter))
  expect(adapter.read).toHaveBeenCalledTimes(1)
  expect((await pg.query('select state from weekly_reviews where account_id=$1 and client_id=$2',[ids.account,ids.client])).rows)
    .toEqual([{state:'draft'}])
  session.user=ids.admin
  const decisions=await parallel(async()=> (await call({op:'decide',decision:'accept',version:1,...release,revision})).status)
  expect(decisions.filter(n=>n===200)).toHaveLength(1)
  expect(decisions.filter(n=>n===409)).toHaveLength(5)
  session.user=ids.manager
  const work=await parallel(async()=> (await (await call({op:'createWork',version:2,...release,revision})).json()).workId)
  expect(new Set(work).size).toBe(1)
  expect(work[0]).toBeTruthy()
  process.env.FEATURE_WEEKLY_REVIEW='0'
  expect((await call(undefined,release)).status).toBe(404)
  process.env.FEATURE_WEEKLY_REVIEW='1'
  expect(await (await call(undefined,release)).json()).toMatchObject({version:2,workId:work[0]})
  // Two approved releases race to attach the same acknowledgement. Only its first owner may poll it.
  const pair=[await report(),await report()]
  const duplicate={...simulation,submit:vi.fn(async()=>({status:'accepted',reference:'local-collision'})),
    read:vi.fn(simulation.read)}
  const queued=await Promise.all(pair.map(r=>call({op:'request',...r,revision},undefined,ids.client,duplicate)))
  expect(queued.every(r=>r.status===202)).toBe(true)
  const claimed=await Promise.all(pair.map(r=>processJob({...key,...r},duplicate)))
  expect(claimed.sort()).toEqual([false,true])
  const collision=await pg.query(`select state,reference,attempt,polls,lease_token from weekly_reviews
    where account_id=$1 and client_id=$2 and artifact_id in ($3,$4) order by state`,
    [ids.account,ids.client,pair[0].artifactId,pair[1].artifactId])
  expect(collision.rows).toEqual([
    {state:'reconcile',reference:null,attempt:1,polls:0,lease_token:null},
    {state:'waiting',reference:'local-collision',attempt:1,polls:0,lease_token:null},
  ])
  expect(duplicate.submit).toHaveBeenCalledTimes(2)
  expect(duplicate.read).not.toHaveBeenCalled()
  console.log('Receipt collision: one waiting owner, one quarantined job, no reads')
  expect((await call({op:'revoke',revision})).ok).toBe(true)
  expect(await (await call(undefined,release)).json()).toMatchObject({hold:'changed'})
  expect(peak).toBeGreaterThan(1)
  expect(backends.size).toBeGreaterThan(1)
  console.log('PostgreSQL 16 simultaneous transactions',peak,'distinct write sessions',backends.size)
})

it('serialises pilot history inserts and keeps both sign-offs outside the database write',async()=>{
  const pg=await seed()
  const {revision}=await (await call({op:'grant',revision:0,settings})).json()
  await call({op:'diagnose'})
  const diagnosticAt=(await (await call({op:'rehearseSandbox',revision})).json()).diagnostic.checkedAt
  await call({op:'rehearseSandbox',revision,diagnosticAt,runVersion:1})
  const base={revision,diagnosticAt,runVersion:2}
  await call({...base,op:'decideSandbox',reviewVersion:0,decision:'accept'})
  await call({...base,op:'validateSandbox',reviewVersion:1,validationVersion:0})
  const input={...base,op:'recordPilotFollowup',reviewVersion:1,validationVersion:1,expectedRevision:0,pairCheck:'a'.repeat(64),
    choice:{source:'fixture',contractRevision:7,actions:Array(6).fill('request')}}
  const results=await Promise.all(Array.from({length:4},()=>call(input)))
  expect(results.map(r=>r.status).sort()).toEqual([200,409,409,409])
  expect(await results.find(r=>r.ok)!.json()).toMatchObject({history:[{version:1,current:true}],
    humanSignoff:'pending',liveRelease:'blocked',vendorConnected:false,externalSpend:0})
  expect((await pg.query('select version from weekly_review_pilot_history where account_id=$1 and client_id=$2',
    [ids.account,ids.client])).rows).toEqual([{version:1}])
  console.log('Pilot history: four writers, one pending record, three stale writes rejected')
  const check={...input,op:'recordPilotReview',expectedRevision:1,choice:{findings:['missing',...Array(5).fill('clear')]}}
  expect((await call(check)).status).toBe(409)
  const assigned=await addPilotReviewer()
  const backup=await addPilotReviewer('Coverage manager')
  const assign={...input,op:'assignPilotReviewer',expectedRevision:1,choice:{assignee:assigned,backup,assignmentVersion:0}}
  const competing=await Promise.all([call(assign),call(assign)])
  expect(competing.map(r=>r.status).sort()).toEqual([200,409])
  const assignedCheck={...check,choice:{...check.choice,assignmentVersion:1}}
  session.user=backup
  expect((await call(assignedCheck)).status).toBe(409)
  console.log('Backup coverage: standby recorded without primary review rights')
  session.user=assigned
  expect((await call(check)).status).toBe(409)
  console.log('Assignment: one concurrent assignment, stale and unassigned reviews rejected')
  const attempts=await Promise.all(Array.from({length:4},()=>call(assignedCheck)))
  expect(attempts.map(r=>r.status).sort()).toEqual([200,409,409,409])
  expect(await attempts.find(r=>r.ok)!.json()).toMatchObject({humanSignoff:'pending',liveRelease:'blocked',
    history:[{version:1,authored:false,review:{active:true,findings:check.choice.findings}}]})
  expect((await pg.query('select reviewer_id<>author_id as independent from weekly_review_pilot_reviews where account_id=$1 and client_id=$2',
    [ids.account,ids.client])).rows).toEqual([{independent:true}])
  console.log('Independent review: self-check rejected, four racing requests, one immutable review')
  const peer=session.user
  resetActor()
  expect((await call({...input,expectedRevision:1})).status).toBe(200)
  session.user=peer
  const next={...check,expectedRevision:2,choice:{findings:Array(6).fill('clear'),recheck:{version:1,indices:[0]}}}
  expect((await call({...next,pairCheck:'b'.repeat(64)})).status).toBe(409)
  expect((await call({...next,choice:{findings:next.choice.findings}})).status).toBe(409)
  const retries=await Promise.all([call(next),call(next)])
  expect(retries.map(r=>r.status).sort()).toEqual([200,409])
  const updated=await retries.find(r=>r.ok)!.json()
  expect(updated.history[0]).toMatchObject({version:2,pair:'matched',review:{recheckOf:1,active:true}})
  console.log('Recheck: mismatched files and skipped exception rejected, one new review linked to entry 1')
  resetActor()
  await pg.exec('reset role')
  await pg.query("update weekly_review_pilot_history set review_until=clock_timestamp()-interval '1 second' where account_id=$1 and client_id=$2 and grant_revision=$3 and version=2",
    [ids.account,ids.client,revision])
  await pg.exec('set role aeo_app')
  const take={op:'managePilot',revision,version:2,expectedRevision:0,kind:'take'}
  const claims=await Promise.all([call(take),call(take)])
  expect(claims.map(r=>r.status).sort()).toEqual([200,409])
  const begin={...take,expectedRevision:1,kind:'renew'}
  const starts=await Promise.all([call(begin),call(begin)])
  expect(starts.map(r=>r.status).sort()).toEqual([200,409])
  const current={...input,expectedRevision:2,validationVersion:2,choice:{...input.choice,renewalVersion:2}}
  expect((await call({...base,op:'validateSandbox',reviewVersion:1,validationVersion:1})).status).toBe(200)
  expect((await call(current)).status).toBe(409)
  const ready={...current,pairCheck:'d'.repeat(64)}
  session.user=backup
  expect((await call(ready)).status).toBe(409)
  resetActor()
  expect((await call({...ready,choice:{...input.choice,renewalVersion:1}})).status).toBe(409)
  const saves=await Promise.all([call(ready),call(ready)])
  expect(saves.map(r=>r.status).sort()).toEqual([200,409])
  const replacement=saves.find(r=>r.status===200)!
  console.log('Renewal ownership: wrong manager and stale operation rejected, one replacement')
  expect(await replacement.json()).toMatchObject({humanSignoff:'pending',liveRelease:'blocked',
    history:expect.arrayContaining([expect.objectContaining({version:3,renewedFrom:2,assignment:null,review:null})])})
  console.log('Overdue ownership and renewal: one owner, one renewal, new comparison, fresh review required')
})

it('upgrades a populated 133 fixture through 152 and preserves the historical measurement',async()=>{
  const pg=await seed({sprint3:true})
  await changeGrant({...scope,actor:ids.manager,domain:'example.com'},0,settings)
  const id=await pastWork(1,'legacy')
  const read=async()=> (await pg.query("select facts,report_id from weekly_review_work_events where account_id=$1 and client_id=$2 and work_item_id=$3 and kind='measured'",[ids.account,ids.client,id])).rows
  const before=await read()
  expect(before).toHaveLength(1)
  await pg.exec('reset role')
  const migrations=readdirSync('supabase/migrations').filter(path=>/^(13[4-9]|14[0-9]|15[012])_weekly_review_.*\.sql$/.test(path)).sort()
  expect(migrations).toHaveLength(19)
  for(const path of migrations) await pg.exec(readFileSync('supabase/migrations/'+path,'utf8'))
  await pg.exec('set role aeo_app')
  expect(await read()).toEqual(before)
  const release=await report()
  expect(await (await call(undefined,release)).json()).toMatchObject({hold:null,status:'ready'})
  expect((await call({op:'measureWork',revision:1,version:2,expectedRevision:3,workId:id})).status).toBe(200)
  expect(await read()).toHaveLength(2)
})
