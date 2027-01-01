import {randomUUID} from 'node:crypto'
import {afterAll,beforeAll,beforeEach,expect,it} from 'vitest'
import {ids} from '../enterprise/fixture'
import {call,editor,otherBrand,resetActor,seed,session,settings} from './fixture'
import {addPilotReviewer} from './peer-fixture'
import {GET} from '@/app/api/dashboard/weekly-reviews/route'

let first:string,second:string
let base:{revision:number;runVersion:number;reviewVersion:number;validationVersion:number;diagnosticAt:string}
const clean=Array<string>(6).fill('clear')
const pairCheck='a'.repeat(64)
const entry={contractRevision:7,source:'fixture',actions:Array(6).fill('request')}
const save=(expectedRevision=0,reviewUntil?:string)=>call({...base,op:'recordPilotFollowup',expectedRevision,pairCheck,
  choice:{...entry,reviewUntil}})
const input=(assignee:string|null,assignmentVersion=0,expectedRevision=1)=>({...base,op:'assignPilotReviewer',expectedRevision,
  pairCheck,choice:{assignee,assignmentVersion}})
const assign=(assignee:string|null,assignmentVersion=0)=>call(input(assignee,assignmentVersion))
const review=(assignmentVersion=0,expectedRevision=1,findings=clean,recheck?:object)=>call({...base,op:'recordPilotReview',
  expectedRevision,pairCheck,choice:{findings,assignmentVersion,recheck}})
const current=async()=> (await call({...base,op:'preparePilot',pairCheck})).json()
const dashboard=(query='group=pilot')=>GET(new Request('http://localhost/api/dashboard/weekly-reviews?'+query))
const reminders=async(query?:string)=> (await dashboard(query)).json()
const operate=(kind:string,expectedRevision=0,version=1)=>call({
  op:'managePilot',revision:base.revision,version,expectedRevision,kind,
})
async function expire(){
  const pg=session.pg!
  await pg.exec('reset role')
  await pg.query("update weekly_review_pilot_history set review_until=clock_timestamp()-interval '1 second' where account_id=$1 and client_id=$2 and grant_revision=$3",
    [ids.account,ids.client,base.revision])
  await pg.exec('set role aeo_app')
}
beforeAll(async()=>{await seed();first=await addPilotReviewer();second=await addPilotReviewer()})
afterAll(async()=>{await session.pg?.close()})
beforeEach(async()=>{
  resetActor()
  const {revision}=await (await call({op:'grant',revision:(await (await call()).json()).revision,settings})).json()
  await call({op:'diagnose'})
  const diagnosticAt=(await (await call({op:'rehearseSandbox',revision})).json()).diagnostic.checkedAt
  await call({op:'rehearseSandbox',revision,diagnosticAt,runVersion:1})
  base={revision,diagnosticAt,runVersion:2,reviewVersion:1,validationVersion:1}
  await call({op:'decideSandbox',revision,diagnosticAt,runVersion:2,reviewVersion:0,decision:'accept'})
  await call({...base,op:'validateSandbox',validationVersion:0})
})

it('assigns only another eligible manager, rejects stale saves and enforces the latest reviewer',async()=>{
  expect((await save()).status).toBe(200)
  const options=(await current()).reviewers
  expect(options.map((p:{id:string})=>p.id).sort()).toEqual([first,second].sort())
  for(const target of [ids.manager,editor,ids.outsider,null]) expect((await assign(target)).status).toBe(409)
  expect((await call(input(first),undefined,otherBrand)).status).toBe(409)
  expect((await call({...input(first),pairCheck:'c'.repeat(64)})).status).toBe(409)
  expect((await call({...input(first),choice:{assignee:first,assignmentVersion:0,actorId:ids.manager}})).status).toBe(400)
  const races=await Promise.all([assign(first),assign(first)])
  expect(races.map(r=>r.status).sort()).toEqual([200,409])
  expect((await assign(first,1)).status).toBe(409)
  session.user=second
  expect((await current()).reviewers).toEqual([])
  expect((await assign(first,1)).status).toBe(409)
  expect((await review(1)).status).toBe(409)
  resetActor()
  expect((await assign(second,1)).status).toBe(200)
  session.user=first
  expect((await review(2)).status).toBe(409)
  session.user=second
  expect((await review(1)).status).toBe(409)
  expect((await review(2)).status).toBe(200)
  resetActor()
  expect((await assign(null,2)).status).toBe(409)
  const pg=session.pg!
  await expect(pg.exec('delete from weekly_review_pilot_assignments')).rejects.toThrow(/permission denied/i)
  await expect(pg.exec('update weekly_review_pilot_assignments set version=9')).rejects.toThrow(/permission denied/i)
})

it('routes dashboard reminders without leaking evidence, creating jobs or sending notifications',async()=>{
  await save()
  expect(await reminders()).toMatchObject({rows:[{clientId:ids.client,task:'assign',mine:true}]})
  await assign(first)
  expect((await reminders('group=pilot&mine=1')).rows).toEqual([])
  session.user=first
  const response=await dashboard('group=pilot&mine=1')
  expect(response.headers.get('cache-control')).toContain('no-store')
  const inbox=await response.json()
  expect(inbox.rows).toMatchObject([{task:'review',mine:true,version:1,open:0}])
  expect(JSON.stringify(inbox)).not.toContain(pairCheck)
  expect(JSON.stringify(inbox)).not.toMatch(/actor_id|assignee|packet|session|findings|digest|signature|account_id/i)
  expect((await reminders()).rows).toHaveLength(1)
  session.user=editor
  expect((await dashboard()).status).toBe(403)
  resetActor()
  expect((await dashboard('group=pilot&mine=2')).status).toBe(400)
  expect((await dashboard('group=pilot&extra=1')).status).toBe(400)
  expect((await dashboard('group=pilot&page=1')).status).toBe(200)
  expect((await reminders('group=pilot&page=1')).rows).toHaveLength(0)
  expect((await session.pg!.query('select count(*)::int as n from enterprise_deliveries where account_id=$1',[ids.account])).rows).toEqual([{n:0}])
  expect(session.tasks).toHaveLength(0)
  await call({op:'revoke',revision:base.revision})
  expect((await reminders()).rows).toEqual([])
  process.env.FEATURE_WEEKLY_REVIEW='0'
  expect((await dashboard()).status).toBe(404)
})

it('requires reassignment if the reviewer role changes and allows author release',async()=>{
  await save()
  await assign(first)
  const pg=session.pg!
  await pg.exec('reset role')
  for(const [i,role] of ['editor','manager'].entries()){
    await pg.query("select enterprise_set_role($1,$2,$3,$4,$5,$6,'Reviewer change')",[ids.account,ids.manager,first,role,i+1,randomUUID()])
  }
  await pg.exec('set role aeo_app')
  session.user=first
  expect((await review(1)).status).toBe(409)
  resetActor()
  expect((await reminders()).rows).toMatchObject([{task:'reassign',mine:true}])
  expect((await assign(null,1)).status).toBe(200)
  session.user=second
  expect((await review(2)).status).toBe(200)
})

it('carries only unresolved findings across validations and never the old assignment or file match',async()=>{
  await save()
  await assign(first)
  session.user=first
  expect((await review(1,1,['missing',...clean.slice(1)])).status).toBe(200)
  resetActor()
  expect((await reminders()).rows).toMatchObject([{task:'correct',open:1}])
  expect((await call({...base,op:'validateSandbox'})).status).toBe(200)
  base.validationVersion=2
  expect((await reminders()).rows).toMatchObject([{task:'renew',open:1}])
  expect((await save(1)).status).toBe(200)
  const latest=(await current()).history[0]
  expect(latest.prior).toMatchObject({version:1,carried:true})
  expect(latest.assignment).toBeNull()
  expect((await call(input(second,0,2))).status).toBe(200)
  session.user=second
  expect((await reminders()).rows).toMatchObject([{task:'recheck',open:1,mine:true}])
  expect((await review(1,2)).status).toBe(409)
  expect((await review(1,2,clean,{version:1,indices:[0]})).status).toBe(200)
  expect((await reminders()).rows).toMatchObject([{task:'watch',open:0}])
  resetActor()
  const {revision}=await (await call({op:'grant',revision:base.revision,settings})).json()
  expect(revision).toBeGreaterThan(base.revision)
  expect((await reminders()).rows).toHaveLength(0)
})

it('caps the saved deadline, surfaces approaching and expired windows and rejects late writes',async()=>{
  const until=new Date(Date.now()+3600000).toISOString()
  expect((await save(0,'invalid')).status).toBe(400)
  expect((await save(0,new Date(Date.now()-1000).toISOString())).status).toBe(409)
  expect((await save(0,until)).status).toBe(200)
  expect((await reminders()).rows).toMatchObject([{urgency:'soon',reviewUntil:until}])
  const pg=session.pg!
  await pg.exec('reset role')
  await pg.query("update weekly_review_pilot_history set review_until=clock_timestamp()-interval '1 second' where account_id=$1 and client_id=$2 and grant_revision=$3",[ids.account,ids.client,base.revision])
  await pg.exec('set role aeo_app')
  expect((await reminders()).rows).toMatchObject([{urgency:'expired',task:'renew'}])
  expect((await assign(first)).status).toBe(409)
  session.user=first
  expect((await review()).status).toBe(409)
})

it('ranks active reviewers by pending load and honours capacity without automatically reassigning',async()=>{
  await save(0,new Date(Date.now()+3600000).toISOString())
  expect((await assign(first)).status).toBe(200)
  const loaded=await current()
  expect(loaded.reviewers[0]).toMatchObject({id:second,assigned:0,suggested:true})
  expect(loaded.reviewers[1]).toMatchObject({id:first,assigned:1,urgent:1,suggested:false})
  expect(loaded.history[0].assignment.state).toBe('assigned')
  expect((await call({op:'setCapacity',revision:base.revision,memberId:second,capacityVersion:0,limit:0})).status).toBe(200)
  const unavailable=await current()
  expect(unavailable.reviewers.find((p:{id:string})=>p.id===second)).toMatchObject({full:true,suggested:false})
  expect(unavailable.reviewers.every((p:{suggested:boolean})=>!p.suggested)).toBe(true)
  expect((await assign(null,1)).status).toBe(200)
  expect((await current()).reviewers.find((p:{id:string})=>p.id===first)).toMatchObject({assigned:0,suggested:true})
  await call({op:'setCapacity',revision:base.revision,memberId:second,capacityVersion:1,limit:null})
})

it('derives overdue escalations on read and serialises explicit ownership and release',async()=>{
  await save()
  expect((await operate('take')).status).toBe(409)
  expect((await operate('renew')).status).toBe(409)
  await expire()
  const inbox=await reminders()
  expect(inbox.summary).toMatchObject({total:1,overdue:1,unowned:1,renewing:0})
  expect(inbox.rows[0]).toMatchObject({operationVersion:0,escalation:'unowned',canTake:true})
  const count=async()=> (await session.pg!.query('select count(*)::int as n from weekly_review_pilot_operations where account_id=$1 and client_id=$2',[ids.account,ids.client])).rows[0]
  expect(await count()).toEqual({n:0})
  session.user=first
  const results=await Promise.all([operate('take'),operate('take')])
  expect(results.map(r=>r.status).sort()).toEqual([200,409])
  expect((await reminders('group=pilot&mine=1')).rows[0]).toMatchObject({mine:true,operationVersion:1,escalation:'owned',canRelease:true})
  session.user=second
  expect((await operate('release',1)).status).toBe(409)
  expect((await operate('renew',1)).status).toBe(409)
  session.user=first
  expect((await operate('release',1)).status).toBe(200)
  expect(await count()).toEqual({n:2})
  expect((await reminders()).summary.unowned).toBe(1)
  await expect(session.pg!.exec('delete from weekly_review_pilot_operations')).rejects.toThrow(/permission denied/i)
  await expect(session.pg!.exec('update weekly_review_pilot_operations set version=99')).rejects.toThrow(/permission denied/i)
  expect(session.tasks).toHaveLength(0)
})

it('renews through a new validation and file comparison, preserves old deadlines and requires a new check',async()=>{
  await save(0,new Date(Date.now()+3600000).toISOString())
  await assign(first)
  const prior=(await current()).history[0]
  expect((await operate('renew')).status).toBe(200)
  expect((await operate('renew',1)).status).toBe(409)
  const started=(await current()).history[0]
  expect(started).toMatchObject({renewing:true,reviewUntil:prior.reviewUntil})
  expect((await reminders()).summary.renewing).toBe(1)
  expect((await assign(null,1)).status).toBe(409)
  session.user=first
  expect((await review(1)).status).toBe(409)
  resetActor()
  expect((await call({...base,op:'recordPilotFollowup',expectedRevision:1,pairCheck,
    choice:{...entry,contractRevision:8}})).status).toBe(409)
  await call({...base,op:'validateSandbox'})
  base.validationVersion=2
  expect((await save(1)).status).toBe(409)
  const fresh='f'.repeat(64)
  const renewed=await call({...base,op:'recordPilotFollowup',expectedRevision:1,pairCheck:fresh,choice:{...entry,renewalVersion:1}})
  expect(renewed.status).toBe(200)
  const result=await renewed.json()
  expect(result.history[0]).toMatchObject({version:2,renewedFrom:1,assignment:null,review:null,renewing:false})
  expect(Date.parse(result.history[0].reviewUntil)).toBeGreaterThan(Date.parse(prior.reviewUntil))
  expect(result).toMatchObject({liveRelease:'blocked',humanSignoff:'pending',externalSpend:0})
  expect((await operate('take',1)).status).toBe(409)
  session.user=second
  expect((await call({...base,op:'recordPilotReview',expectedRevision:2,pairCheck:fresh,choice:{findings:clean}})).status).toBe(200)
  expect((await reminders()).summary).toMatchObject({renewing:0,checked:1,overdue:0})
})

it('refuses unknown controls, stale or foreign entries, non-managers, revoked grants and rollback',async()=>{
  await save()
  await expire()
  expect((await operate('approve')).status).toBe(400)
  expect((await operate('take',0,2)).status).toBe(409)
  const data={op:'managePilot',revision:base.revision,version:1,expectedRevision:0,kind:'take'}
  expect((await call({...data,actorId:first})).status).toBe(400)
  expect((await call(data,undefined,otherBrand)).status).toBe(409)
  session.user=editor
  expect((await operate('take')).status).toBe(403)
  resetActor()
  await call({op:'revoke',revision:base.revision})
  expect((await operate('take')).status).toBe(409)
  process.env.FEATURE_WEEKLY_REVIEW='0'
  expect((await operate('take')).status).toBe(404)
})

const cover=(assignee:string|null,backup:string|null,assignmentVersion=0)=>call({...input(assignee,assignmentVersion),
  choice:{assignee,backup,assignmentVersion}})
async function changeRole(profile:string,role:string,version:number){
  const pg=session.pg!
  await pg.exec('reset role')
  try{
    const result=await pg.query<{changed:string}>("select enterprise_set_role($1,$2,$3,$4,$5,$6,'Coverage test') as changed",
      [ids.account,ids.manager,profile,role,version,randomUUID()])
    expect(result.rows[0].changed).not.toBe('CONFLICT')
  }finally{await pg.exec('set role aeo_app')}
}

it('keeps backup coverage independent and prevents implicit promotion or stale writes',async()=>{
  await save()
  expect((await cover(first,first)).status).toBe(400)
  expect((await cover(null,second)).status).toBe(400)
  for(const target of [editor,ids.manager,ids.outsider]){
    expect((await cover(first,target)).status).toBe(409)
  }
  expect((await cover(first,second)).status).toBe(200)
  expect((await cover(first,second,1)).status).toBe(409)
  expect((await reminders()).summary).toMatchObject({covered:1,exposed:0})
  session.user=second
  const view=await current()
  expect(view.history[0].assignment).toMatchObject({mine:false,backup:{mine:true,active:true}})
  expect((await reminders('group=pilot&mine=1')).rows).toMatchObject([{coverage:'covered',standby:true}])
  expect((await review(1)).status).toBe(409)
  resetActor()
  expect((await cover(second,first,1)).status).toBe(200)
  session.user=first
  expect((await review(1)).status).toBe(409)
  expect((await review(2)).status).toBe(409)
  session.user=second
  expect((await review(2)).status).toBe(200)
  expect((await reminders()).rows[0].coverage).toBe('closed')
  expect((await reminders()).summary.covered).toBe(0)
})

it('surfaces coverage gaps and does not revive an old backup role after restoration',async()=>{
  const standby=await addPilotReviewer('Standby')
  await save()
  expect((await assign(first)).status).toBe(200)
  expect((await reminders()).rows[0].coverage).toBe('single')
  expect((await cover(first,standby,1)).status).toBe(200)
  await changeRole(standby,'viewer',1)
  await changeRole(standby,'manager',2)
  expect((await reminders()).rows[0].coverage).toBe('lost')
  expect((await reminders()).summary.exposed).toBe(1)
  expect((await current()).history[0].assignment.backup).toMatchObject({active:false,name:null})
  session.user=standby
  expect((await reminders('group=pilot&mine=1')).rows).toEqual([])
  resetActor()
  expect((await cover(first,standby,2)).status).toBe(200)
  expect((await reminders()).rows[0].coverage).toBe('covered')
  expect((await assign(null,3)).status).toBe(200)
  expect((await reminders()).rows[0].coverage).toBe('unassigned')
})

it('requires the current renewal owner and version after takeover, even after restoring the original role',async()=>{
  const owner=await addPilotReviewer('Renewal owner')
  await save()
  await expire()
  session.user=owner
  expect((await operate('take')).status).toBe(200)
  expect((await operate('renew',1)).status).toBe(200)
  resetActor()
  expect((await call({...base,op:'validateSandbox'})).status).toBe(200)
  base.validationVersion=2
  const replace=(renewalVersion?:number)=>call({...base,op:'recordPilotFollowup',expectedRevision:1,
    pairCheck:'e'.repeat(64),choice:{...entry,renewalVersion}})
  expect((await current()).history[0].renewalOwner).toBe('other')
  expect((await replace(2)).status).toBe(409)
  await changeRole(owner,'viewer',1)
  await changeRole(owner,'manager',2)
  session.user=owner
  expect((await current()).history[0].renewalOwner).toBe('vacant')
  expect((await replace(2)).status).toBe(409)
  session.user=second
  const takes=await Promise.all([operate('renew',2),operate('renew',2)])
  expect(takes.map(r=>r.status).sort()).toEqual([200,409])
  expect((await current()).history[0]).toMatchObject({renewalOwner:'mine',renewalVersion:3})
  expect((await replace()).status).toBe(409)
  expect((await replace(2)).status).toBe(409)
  const saves=await Promise.all([replace(3),replace(3)])
  expect(saves.map(r=>r.status).sort()).toEqual([200,409])
  expect((await current()).history[0]).toMatchObject({renewedFrom:1,renewing:false,assignment:null,review:null})
  expect((await review(0,2)).status).toBe(409)
})
