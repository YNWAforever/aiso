import {randomUUID} from 'node:crypto'
import {afterAll,beforeAll,beforeEach,expect,it} from 'vitest'
import {ids} from '../enterprise/fixture'
import {call,editor,otherBrand,report,resetActor,seed,session,settings} from './fixture'
import {addPilotReviewer} from './peer-fixture'

let peer:string
let base:{revision:number;runVersion:number;reviewVersion:number;validationVersion:number;diagnosticAt:string}
const clean=Array<string>(6).fill('clear')
const pairCheck='a'.repeat(64), otherPair='b'.repeat(64)
const recheck={version:1,indices:[1,2,4]}
const exception=['clear','mismatch','missing','clear','escalate','clear']
const entry={source:'fixture',contractRevision:7,actions:Array<string>(6).fill('request')}
const save=(expectedRevision=0,choice=entry)=>call({...base,op:'recordPilotFollowup',choice,expectedRevision,pairCheck})
const input=(expectedRevision=1,findings=clean)=>({...base,op:'recordPilotReview',expectedRevision,choice:{findings},pairCheck})
const history=async()=> (await (await call({...base,op:'preparePilot',pairCheck})).json()).history
beforeAll(async()=>{await seed()})
afterAll(async()=>{await session.pg?.close()})
beforeEach(async()=>{
  resetActor()
  peer=await addPilotReviewer()
  const {revision}=await (await call({op:'grant',revision:(await (await call()).json()).revision,settings})).json()
  await call({op:'diagnose'})
  const diagnosticAt=(await (await call({op:'rehearseSandbox',revision})).json()).diagnostic.checkedAt
  await call({op:'rehearseSandbox',revision,diagnosticAt,runVersion:1})
  base={revision,diagnosticAt,runVersion:2,reviewVersion:1,validationVersion:1}
  await call({op:'decideSandbox',revision,diagnosticAt,runVersion:2,reviewVersion:0,decision:'accept'})
  await call({...base,op:'validateSandbox',validationVersion:0})
})

it('requires a distinct active manager and stores one immutable review on the exact entry',async()=>{
  expect((await save()).status).toBe(200)
  expect((await call(input())).status).toBe(409)
  expect(await history()).toMatchObject([{authored:true,authorActive:true,review:null}])
  session.user=editor
  expect((await call(input())).status).toBe(403)
  session.user=peer
  expect((await call(input(),undefined,otherBrand)).status).toBe(409)
  const results=await Promise.all([call(input()),call(input())])
  expect(results.map(r=>r.status).sort()).toEqual([200,409])
  const snap=await results.find(r=>r.ok)!.json()
  expect(snap).toMatchObject({humanSignoff:'pending',liveRelease:'blocked',vendorConnected:false,externalSpend:0,
    history:[{version:1,current:true,authored:false,review:{active:true,findings:clean}}]})
  expect(JSON.stringify(snap.history)).not.toMatch(/manager|actor|accountId|reviewer|packet|signature|digest/i)
  const pg=session.pg!
  const audit=await pg.query('select author_id,reviewer_id from weekly_review_pilot_reviews where account_id=$1 and client_id=$2 and grant_revision=$3',[ids.account,ids.client,base.revision])
  expect(audit.rows).toEqual([{author_id:ids.manager,reviewer_id:peer}])
  await expect(pg.exec('delete from weekly_review_pilot_reviews')).rejects.toThrow(/permission denied/i)
  await expect(pg.exec('update weekly_review_pilot_reviews set history_version=99')).rejects.toThrow(/permission denied/i)
})

it('preserves an exception on its original entry and requires a new independent check after resubmission',async()=>{
  await save()
  session.user=peer
  expect((await call(input(1,exception))).status).toBe(200)
  expect((await call(input())).status).toBe(409)
  resetActor()
  expect((await save(1)).status).toBe(200)
  expect((await call(input(2))).status).toBe(409)
  session.user=peer
  expect((await call(input())).status).toBe(409)
  expect((await call(input(2))).status).toBe(409)
  for(const wrong of [{version:1,indices:[1,2]},{version:2,indices:[1,2,4]},{version:1,indices:[0,1,2,4]}]){
    expect((await call({...input(2),choice:{findings:clean,recheck:wrong}})).status).toBe(409)
  }
  expect((await call({...input(2),choice:{findings:clean,recheck}})).status).toBe(200)
  resetActor()
  expect((await save(2)).status).toBe(409)
  expect(await history()).toMatchObject([{version:2,review:{active:true,findings:clean,recheckOf:1}},{version:1,review:{active:true,findings:exception}}])
})

it('compares sessions without returning a comparison code or permitting a silent downgrade',async()=>{
  expect((await save()).status).toBe(200)
  const read=async(code?:string)=>(await call({...base,op:'preparePilot',pairCheck:code})).json()
  expect((await read()).history[0].pair).toBe('required')
  expect((await read(otherPair)).history[0].pair).toBe('different')
  const result=await read(pairCheck)
  expect(result.history[0].pair).toBe('matched')
  expect(JSON.stringify(result)).not.toContain(pairCheck)
  expect((await call({...base,op:'preparePilot',pairCheck:'bad'})).status).toBe(400)
  for(const code of [undefined,otherPair]){
    expect((await call({...base,op:'recordPilotFollowup',expectedRevision:1,pairCheck:code,choice:{...entry,actions:Array(6).fill('correct')}})).status).toBe(409)
  }
  session.user=peer
  expect((await call({...input(),pairCheck:otherPair})).status).toBe(409)
  expect((await call({...input(),pairCheck:undefined})).status).toBe(409)
  expect((await call(input())).status).toBe(200)
})

it('keeps legacy entries unbound until a fresh pair is saved and independently reviewed',async()=>{
  expect((await call({...base,op:'recordPilotFollowup',choice:entry,expectedRevision:0})).status).toBe(200)
  expect((await history())[0].pair).toBe('unbound')
  session.user=peer
  expect((await call(input())).status).toBe(409)
  resetActor()
  expect((await save(1)).status).toBe(200)
  session.user=peer
  expect((await call(input(2))).status).toBe(200)
})

it('carries exceptions beyond the ten visible entries and reopens unresolved gates only',async()=>{
  await save()
  session.user=peer
  expect((await call(input(1,exception))).status).toBe(200)
  resetActor()
  for(let i=1;i<=11;i++){
    expect((await save(i,{...entry,actions:i%2?entry.actions:exception.map(()=>'correct')})).status).toBe(200)
  }
  session.user=peer
  const rows=await history()
  expect(rows).toHaveLength(10)
  expect(rows[0].prior).toEqual({version:1,findings:exception})
  expect((await call(input(12))).status).toBe(409)
  const remaining=['clear','expired',...clean.slice(2)]
  expect((await call({...input(12),choice:{findings:remaining,recheck}})).status).toBe(200)
  resetActor()
  expect((await save(12)).status).toBe(200)
  session.user=peer
  expect((await history())[0].prior).toEqual({version:12,findings:remaining})
  expect((await call({...input(13),choice:{findings:clean,recheck:{version:12,indices:[1]}}})).status).toBe(200)
})

it('rejects free text, invented approvals, partial checks and attempts to clear an author escalation',async()=>{
  await save(0,{...entry,actions:[...entry.actions.slice(0,5),'escalate']})
  session.user=peer
  for(const choice of [{findings:['clear']},{findings:[...clean,'clear']},{findings:['approve',...clean.slice(1)]},
    {findings:clean,actorId:peer},{findings:clean,approved:true},{findings:clean,notes:'confidential'}]){
    expect((await call({...input(),choice})).status).toBe(400)
  }
  expect((await call(input())).status).toBe(409)
  expect((await call(input(1,[...clean.slice(0,5),'escalate']))).status).toBe(200)
})

it('invalidates prior reviews after role changes, even after restoring the reviewer',async()=>{
  await save()
  session.user=peer
  expect((await call(input())).status).toBe(200)
  resetActor()
  const pg=session.pg!
  await pg.exec('reset role')
  for(const [i,role] of ['editor','manager'].entries()){
    await pg.query("select enterprise_set_role($1,$2,$3,$4,$5,$6,'Reviewer change')",[ids.account,ids.manager,peer,role,i+1,randomUUID()])
  }
  await pg.exec('set role aeo_app')
  expect(await history()).toMatchObject([{review:{active:false}}])
  expect((await save(1)).status).toBe(200)
})

it('rejects a changed validation, active queue, revoked grant and rollback',async()=>{
  await save()
  await call({...base,op:'validateSandbox'})
  session.user=peer
  expect((await call(input())).status).toBe(409)
  base.validationVersion=2
  expect((await call(input())).status).toBe(409)
  resetActor()
  expect((await save(1)).status).toBe(200)
  const item=await report()
  await call({op:'request',revision:base.revision,...item})
  session.user=peer
  expect((await call(input(2))).status).toBe(409)
  process.env.FEATURE_WEEKLY_REVIEW='0'
  expect((await call(input(2))).status).toBe(404)
  resetActor()
  await call({op:'revoke',revision:base.revision})
  session.user=peer
  expect((await call(input(2))).status).toBe(409)
})
