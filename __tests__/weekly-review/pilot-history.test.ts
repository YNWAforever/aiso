import {afterAll,beforeAll,beforeEach,expect,it} from 'vitest'
import {call,editor,otherBrand,report,resetActor,seed,session,settings} from './fixture'
import {ids} from '../enterprise/fixture'

let revision=0
let base:{revision:number;runVersion:number;reviewVersion:number;validationVersion:number;diagnosticAt:string}
const choice={contractRevision:7,source:'fixture',actions:['request','correct','request','request','escalate','request']}
const save=(expectedRevision=0,changes={})=>call({...base,op:'recordPilotFollowup',expectedRevision,choice,...changes})
const history=async()=> (await (await call({...base,op:'preparePilot'})).json()).history
beforeAll(async()=>{await seed()})
afterAll(async()=>{await session.pg?.close()})
beforeEach(async()=>{
  resetActor()
  revision=(await (await call({op:'grant',revision:(await (await call()).json()).revision,settings})).json()).revision
  await call({op:'diagnose'})
  const diagnosticAt=(await (await call({op:'rehearseSandbox',revision})).json()).diagnostic.checkedAt
  await call({op:'rehearseSandbox',revision,diagnosticAt,runVersion:1})
  base={revision,diagnosticAt,runVersion:2,reviewVersion:1,validationVersion:1}
  await call({op:'decideSandbox',revision,diagnosticAt,runVersion:2,reviewVersion:0,decision:'accept'})
  await call({...base,op:'validateSandbox',validationVersion:0})
})
it('appends only one concurrent observation, keeps older entries and omits identity and file material',async()=>{
  const results=await Promise.all([save(),save()])
  expect(results.map(r=>r.status).sort()).toEqual([200,409])
  expect(await history()).toMatchObject([{version:1,current:true,...choice}])
  expect((await save(1)).status).toBe(409)
  expect((await save(1,{choice:{...choice,contractRevision:6}})).status).toBe(409)
  expect((await save(1,{choice:{...choice,contractRevision:8}})).status).toBe(200)
  const rows=await history()
  expect(rows.map((row:{contractRevision:number})=>row.contractRevision)).toEqual([8,7])
  expect(JSON.stringify(rows)).not.toMatch(/actor|account|client|packet|ticket|reference|sha256|digest|signature|approved/i)
  await expect(session.pg!.exec('delete from weekly_review_pilot_history')).rejects.toThrow(/permission denied/i)
  await expect(session.pg!.exec('update weekly_review_pilot_history set version=100')).rejects.toThrow(/permission denied/i)
  const audit=await session.pg!.query('select actor_id from weekly_review_pilot_history where account_id=$1 and client_id=$2 and grant_revision=$3',
    [ids.account,ids.client,revision])
  expect(audit.rows).toEqual([{actor_id:ids.manager},{actor_id:ids.manager}])
})

it('refuses stale evidence, foreign grants, unverifiable metadata, non-managers and queue changes',async()=>{
  expect(await history()).toEqual([])
  for(const patch of [{source:'verified'},{contractRevision:0},{url:'external'},{digest:'private'},
    {actions:[...choice.actions,'request']},{actions:['approve',...choice.actions.slice(1)]}]){
    expect((await save(0,{choice:{...choice,...patch}})).status).toBe(400)
  }
  expect((await save(0,{decision:'accept'})).status).toBe(400)
  expect((await save(0,{validationVersion:0})).status).toBe(409)
  expect((await call({...base,op:'recordPilotFollowup',expectedRevision:0,choice},undefined,otherBrand)).status).toBe(409)
  session.user=editor
  expect((await save()).status).toBe(403)
  expect((await call({...base,op:'preparePilot'})).status).toBe(403)
  resetActor()
  const item=await report()
  expect((await call({op:'request',revision,...item})).ok).toBe(true)
  expect((await save()).status).toBe(409)
  expect(await history()).toEqual([])
  await call({op:'revoke',revision})
  expect((await save()).status).toBe(409)
})

it('retains earlier validation history as historical only and rejects an old writer',async()=>{
  expect((await save()).status).toBe(200)
  expect((await call({...base,op:'validateSandbox'})).status).toBe(200)
  expect((await save(1)).status).toBe(409)
  base.validationVersion=2
  expect(await history()).toMatchObject([{version:1,current:false}])
  expect((await save(1)).status).toBe(200)
  expect(await history()).toMatchObject([{version:2,current:true},{version:1,current:false}])
})
