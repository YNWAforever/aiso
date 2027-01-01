import { beforeEach, beforeAll, afterAll, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { ids } from '../enterprise/fixture'
import { call, editor, otherBrand, path, report, resetActor, route, seed, seedEvidence, session, settings } from './fixture'
import { GET as portfolio } from '@/app/api/dashboard/weekly-reviews/route'
import type { Monitor } from '@/lib/integrations/weekly-review/types'
import { previewBookings, proposeAllocation, proposeTransfer } from '@/lib/integrations/weekly-review/optimizer'
import { allocate } from '@/lib/integrations/weekly-review/coordination'
import { calibratedForecast, observedCalibration, recalibration } from '@/lib/integrations/weekly-review/outlook'
import { scheduleReview } from '@/lib/integrations/weekly-review/scheduling'

const read = async (): Promise<Monitor> => {
  const res = await route(new Request('http://localhost' + path + '?monitor=1'))
  expect(res.status).toBe(200)
  return res.json()
}
let revision = 0
beforeAll(async () => { await seed() })
afterAll(async () => { await session.pg?.close() })
beforeEach(async () => {
  resetActor()
  revision = (await (await call()).json()).revision
  revision = (await (await call({ op: 'grant', revision, settings: { ...settings, simulate: false } })).json()).revision
})

async function create(clientId = ids.client, grant = revision) {
  const release = { ...await report('approved', clientId), revision:grant }
  const post = (body: object) => call({ ...release, ...body }, undefined, clientId)
  await post({ op: 'request' })
  session.user = ids.admin
  await post({ op: 'decide', version: 1, decision: 'accept' })
  session.user = ids.manager
  return (await (await post({ op: 'createWork', version: 2 })).json()).workId as string
}

const nextDay = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0,10)
const book = (workId: string, expectedRevision = 1, start = nextDay(1) + 'T09:00Z') =>
  call({ op: 'scheduleWork', revision, version: 2, workId, expectedRevision, start })

it('requires a matching review snapshot for a reasoned trial decision, preserving the manager override',async()=>{
  await call({op:'setRankPolicy',revision,profile:'reduced',days:7,rankVersion:0})
  const snapshot=(await read()).accuracy.trial
  const finish={op:'finishRankTrial',revision,decision:'restore',rankVersion:1,reason:'continuity',snapshot}
  expect((await call({...finish,snapshot:{...snapshot,started:1}})).status).toBe(409)
  expect((await call({...finish,reason:'evidence'})).status).toBe(409)
  expect((await call({...finish,reason:'unsolicited'})).status).toBe(400)
  expect((await call({...finish,snapshot:undefined})).status).toBe(400)
  expect((await call(finish)).status).toBe(200)
  expect((await read()).rankHistory[0]).toMatchObject({reason:'continuity',kind:'restore',result:snapshot})
  expect((await call(finish)).status).toBe(409)
})

it('supports a scheduled policy review with a versioned keep or restoration and no timer-driven change',async()=>{
  const trial={op:'setRankPolicy',revision,profile:'reduced',days:7,rankVersion:0}
  expect((await call({...trial,days:6})).status).toBe(400)
  expect((await call(trial)).status).toBe(200)
  const started=(await read()).rankHistory[0]
  expect(started).toMatchObject({kind:'trial',profile:'reduced',previous:'standard',version:1})
  expect(Date.parse(started.reviewAt!)-Date.now()).toBeGreaterThan(6*86400000)
  const finish={op:'finishRankTrial',revision,decision:'restore',rankVersion:1}
  expect((await call({...finish,profile:'evidence'})).status).toBe(400)
  expect((await call(finish,undefined,otherBrand)).status).toBe(409)
  session.user=editor
  expect((await call(finish)).status).toBe(403)
  resetActor()
  const pg=session.pg!
  await pg.exec('reset role')
  await pg.query(`update weekly_review_rank_policies set recorded_at=now()-interval '8 days',review_at=now()-interval '1 day'
    where account_id=$1 and client_id=$2 and grant_revision=$3`,[ids.account,ids.client,revision])
  await pg.exec('set role aeo_app')
  expect((await read()).rankPolicy.profile).toBe('reduced')
  const results=await Promise.all([call(finish),call(finish)])
  expect(results.map(r=>r.status).sort()).toEqual([200,409])
  expect((await read()).rankHistory[0]).toMatchObject({profile:'standard',kind:'restore',version:2})
  expect((await call({...trial,rankVersion:2,days:14})).status).toBe(200)
  expect((await call({...finish,rankVersion:3,decision:'keep'})).status).toBe(200)
  expect((await read()).rankHistory[0]).toMatchObject({profile:'reduced',kind:'keep',version:4})
  expect((await call({...finish,rankVersion:4})).status).toBe(409)
  await call({op:'revoke',revision})
  expect((await read()).rankHistory).toEqual([])
})

it('only credits lower counts after an elapsed follow-up with comparable evidence and no repeated intervention',async()=>{
  const pg=session.pg!
  const args=[ids.account,ids.client,revision,ids.manager]
  const summary=async()=> (await (await portfolio(new Request('http://localhost/customers?group=actions'))).json()).summary
  await pg.query(`insert into weekly_review_recovery_actions(account_id,client_id,grant_revision,actor_id,
    version,start_version,recorded_at,kind,step,health,signal_count,recovery_version)
    select $1,$2,$3,$4,v,v-(v+1)%2,now()-interval '16 days'+v*interval '30 minutes',
      case when v%2=0 then 'complete' else 'begin' end,
      case when v<=2 then 'overdue' when v<=4 then 'exceptions' else 'blocked' end,
      'attention',case when v%2=0 then 1 else 2 end,0 from generate_series(1,7) v`,args)
  const missing=await summary()
  expect(missing.actionOutcomes).toHaveLength(3)
  for (const row of missing.actionOutcomes) expect(row).toMatchObject({reduced:1,median:30,unknown:1,held:0,pending:0})
  await pg.query(`insert into weekly_review_health_history(account_id,client_id,grant_revision,actor_id,
    health,open_count,overdue,escalations,exceptions,unmeasured,blocked,automatic,captured_at,week_start)
    values($1,$2,$3,$4,'attention',2,1,0,2,0,1,false,now()-interval '7 days',
      date_trunc('week',(now()-interval '7 days') at time zone 'UTC')::date)`,args)
  expect((await summary()).actionOutcomes).toMatchObject([
    {step:'blocked',open:1,unknown:1,held:0},{step:'exceptions',returned:1,held:0},{step:'overdue',held:1,unknown:0},
  ])
  expect((await summary()).actionDurability).toEqual(expect.arrayContaining([
    expect.objectContaining({step:'blocked',days:14,interrupted:1,held:0}),
    expect.objectContaining({step:'exceptions',days:14,returned:1,held:0}),
    expect.objectContaining({step:'overdue',days:14,held:1,unknown:0}),
    expect.objectContaining({step:'overdue',days:21,pending:1,held:0}),
  ]))
})

it('requires a continuous run of lower weekly observations, preserving a rebound or gap through day 28',async()=>{
  const pg=session.pg!
  const args=[ids.account,ids.client,revision,ids.manager]
  const summary=async()=> (await (await portfolio(new Request('http://localhost/customers'))).json()).summary.actionDurability
  await pg.query(`insert into weekly_review_recovery_actions(account_id,client_id,grant_revision,actor_id,
    version,start_version,recorded_at,kind,step,health,signal_count,recovery_version)
    select $1,$2,$3,$4,v,1,now()-interval '29 days'+v*interval '5 minutes',
      case when v=1 then 'begin' else 'complete' end,'overdue','attention',2-v,0 from generate_series(1,2) v`,args)
  const point=async(days:number,n:number)=>pg.query(`insert into weekly_review_health_history(account_id,client_id,
    grant_revision,actor_id,health,open_count,overdue,escalations,exceptions,unmeasured,blocked,automatic,captured_at,week_start)
    values($1,$2,$3,$4,'watch',2,$6,0,0,0,0,false,now()-$5*interval '1 day',
      date_trunc('week',(now()-$5*interval '1 day') at time zone 'UTC')::date)`,[...args,days,n])
  await point(19,0)
  await point(5,0)
  expect(await summary()).toMatchObject([{days:14,held:1},{days:21,unknown:1},{days:28,unknown:1,held:0}])
  await point(12,2)
  expect(await summary()).toMatchObject([{held:1},{returned:1},{returned:1,held:0}])
  const list=async(group:string)=> (await (await portfolio(new Request('http://localhost/customers?group='+group))).json())
  expect((await list('setbacks')).rows[0].improvements).toMatchObject([{step:'overdue',state:'returned',heldDays:14}])
  expect((await list('lasting')).rows).toEqual([])
  await pg.exec('reset role')
  await pg.query('update weekly_review_health_history set overdue=0 where account_id=$1 and client_id=$2 and grant_revision=$3',args.slice(0,3))
  await pg.exec('set role aeo_app')
  expect(await summary()).toMatchObject([{held:1},{held:1},{days:28,held:1,returned:0}])
  expect((await list('lasting')).rows[0].improvements).toMatchObject([{step:'overdue',state:'held',heldDays:28}])
  expect((await list('setbacks')).summary).toMatchObject({setbacks:0,lasting:1})
  await call({op:'revoke',revision})
  expect(await summary()).toEqual([])
  expect((await list('lasting')).summary.lasting).toBe(0)
})

it('tracks a recommendation through a changed signal without turning completion into verified recovery',async()=>{
  const workId=await create()
  const view=async(group='actions')=> (await (await portfolio(new Request('http://localhost/customers?group='+group))).json())
  const cmd={op:'trackRecovery',step:'escalations',kind:'begin',actionVersion:0,revision,recoveryVersion:0}
  expect((await call(cmd)).status).toBe(409)
  await call({op:'escalateWork',workId,revision,version:2,expectedRevision:1})
  expect((await call({...cmd,step:'blocked'})).status).toBe(409)
  expect((await call({...cmd,health:'clear'})).status).toBe(400)
  expect((await call(cmd,undefined,otherBrand)).status).toBe(409)
  session.user=editor
  expect((await call(cmd)).status).toBe(403)
  resetActor()
  expect((await Promise.all([call(cmd),call(cmd)])).map(r=>r.status).sort()).toEqual([200,409])
  const initial=await view()
  expect(initial.summary.actions).toBe(1)
  expect(initial.summary.actionOutcomes).toMatchObject([{step:'escalations',started:1,open:1,completed:0}])
  expect(initial.rows[0].actions[0]).toMatchObject({kind:'begin',canClose:true,initial:1,count:1,version:1})
  expect((await call({...cmd,actionVersion:1})).status).toBe(409)
  await call({op:'startRecovery',revision,recoveryVersion:0})
  await call({op:'acknowledgeWork',workId,revision,version:2,expectedRevision:2})
  const done={...cmd,kind:'complete',actionVersion:1}
  expect((await call(done)).status).toBe(409)
  expect((await call({...done,recoveryVersion:1})).status).toBe(200)
  expect((await view()).rows).toEqual([])
  const after=await view('active')
  expect(after.summary).toMatchObject({resolved:0,active:1,actions:0})
  expect(after.summary.actionOutcomes).toMatchObject([{step:'escalations',completed:1,cleared:1,pending:1,held:0}])
  expect((await view()).summary.actionOutcomes).toEqual(after.summary.actionOutcomes)
  expect(after.rows[0].actions[0]).toMatchObject({step:'escalations',kind:'complete',initial:1,count:0})
  const again={...cmd,step:'recheck',recoveryVersion:1,actionVersion:2}
  expect((await call(again)).status).toBe(200)
  expect((await call({...again,kind:'cancel',actionVersion:3})).status).toBe(200)
  expect((await view()).summary.actionOutcomes[1]).toMatchObject({step:'recheck',cancelled:1,completed:0,unscored:0})
  await expect(session.pg!.exec('delete from weekly_review_recovery_actions')).rejects.toThrow(/permission denied/)
  await call({op:'revoke',revision})
  expect((await view()).summary.actions).toBe(0)
  expect((await view()).summary.actionOutcomes).toEqual([])
  expect((await call(again)).status).toBe(409)
})

it('does not allow another active manager to close an action until the original owner loses access',async()=>{
  const id=await create(), manager=randomUUID(),pg=session.pg!
  await call({op:'escalateWork',workId:id,revision,version:2,expectedRevision:1})
  await pg.exec('reset role')
  await pg.query("insert into profiles(id,account_id,display_name) values($1,$2,'Recovery manager')",[manager,ids.account])
  await pg.query("select enterprise_set_role($1,$2,$3,'manager',0,$4,'Second manager')",
    [ids.account,ids.manager,manager,randomUUID()])
  await pg.exec('set role aeo_app')
  const cmd={op:'trackRecovery',revision,recoveryVersion:0,step:'escalations'}
  session.user=manager
  expect((await call({...cmd,actionVersion:0,kind:'begin'})).status).toBe(200)
  resetActor()
  const close={...cmd,actionVersion:1,kind:'cancel'}
  expect((await call(close)).status).toBe(409)
  await pg.query("select enterprise_set_role($1,$2,$3,'viewer',1,$4,'Change role')",
    [ids.account,ids.manager,manager,randomUUID()])
  expect((await call(close)).status).toBe(200)
})

it('allocates the exact group once, balancing open counts without collisions or partial histories',async()=>{
  for (let i=0;i<4;i++) await create()
  const window={start:1,end:10,weekends:true,compact:true}
  const before=await read()
  const choice=proposeAllocation(before,window)
  expect(choice).toHaveLength(2)
  expect(choice[0]).toEqual(proposeTransfer(before,window))
  expect(choice[0].start).not.toBe(choice[1].start)
  const command={op:'allocateTeam',revision,choice,window}
  session.user=editor
  expect((await call(command)).status).toBe(403)
  resetActor()
  expect((await call(command,undefined,otherBrand)).status).toBe(409)
  expect((await call({...command,choice:choice.slice(1)})).status).toBe(409)
  expect((await call({...command,choice:[choice[0],choice[0]]})).status).toBe(409)
  const scope={accountId:ids.account,clientId:ids.client,actor:ids.manager,domain:'example.com'}
  await expect(allocate(scope,revision,[choice[0],{...choice[1],expectedRevision:90}])).rejects.toThrow()
  await expect(allocate(scope,revision,[choice[0],{...choice[1],start:choice[0].start}])).rejects.toThrow()
  expect((await read()).items.every(w=>w.revision===1 && !w.scheduledAt)).toBe(true)
  const writes=await Promise.all([call(command),call(command)])
  expect(writes.map(row=>row.status).sort()).toEqual([200,409])
  const after=await read()
  expect(after.assignees.map(m=>m.open)).toEqual([2,2])
  expect(after.schedule).toHaveLength(2)
  expect(after.items.filter(w=>w.ownerId===editor && w.revision===2 && w.changes.length===1)).toHaveLength(2)
  expect(proposeAllocation(after,window)).toEqual([])
  expect(after.allocationResults).toMatchObject({total:2,pending:2,replanned:0,elapsed:0})
  expect(after.allocationResults?.owners).toMatchObject([{id:editor,name:'Alex Chan',pending:2,turnaroundMinutes:null}])
  const [a,b]=choice
  const first={revision,workId:a.workId,version:a.version}
  await call({...first,op:'startWork',expectedRevision:2})
  await call({...first,op:'completeWork',expectedRevision:3})
  await call({op:'assignWork',workId:b.workId,version:b.version,expectedRevision:2,revision,ownerId:ids.manager,due:b.due})
  expect((await read()).allocationResults).toMatchObject({total:2,onTime:1,reassigned:1,replanned:1,pending:0})
  expect((await read()).allocationResults?.owners[0]).toMatchObject({onTime:1,reassigned:1,replanned:1,turnaroundMinutes:0})
  expect((await read()).allocationResults?.strategies).toMatchObject([{
    strategy:window.compact?'compact':'spread',total:2,onTime:1,reassigned:1,grouped:2,outcomes:{pending:1,higher:0},
  }])
  session.user=editor
  expect((await read()).allocationResults).toBeNull()
})

it('attributes the first measured direction to the selected strategy without exposing internal work IDs',async()=>{
  await create()
  await create()
  const window={start:1,end:10,weekends:true,compact:false,earliest:true}
  const choice=proposeTransfer(await read(),window)!
  expect((await call({op:'transferAndBook',window,choice,revision})).status).toBe(200)
  const cmd={workId:choice.workId,revision,version:choice.version}
  await call({...cmd,op:'startWork',expectedRevision:2})
  await call({...cmd,op:'completeWork',expectedRevision:3})
  for (const week of [1,2]) {
    const later=await report()
    await session.pg!.query(`insert into weekly_review_work_events(account_id,client_id,job_id,work_item_id,grant_revision,
      decision_version,actor_id,kind,report_id,report_hash,facts)
      select account_id,client_id,job_id,work_item_id,grant_revision,decision_version,actor_id,'measured',
        $4,$5,jsonb_set(jsonb_set(facts,'{visibility,present}',to_jsonb($6::int)),'{start}',to_jsonb($7::text))
      from weekly_review_work_events where account_id=$1 and client_id=$2 and work_item_id=$3 and kind='created'`,
      [ids.account,ids.client,cmd.workId,later.artifactId,later.hash,week===1?24:10,nextDay(7*week)])
  }
  const results=(await read()).allocationResults
  expect(results?.strategies).toMatchObject([{strategy:'earliest',total:1,grouped:0,outcomes:{pending:0,higher:1,lower:0}}])
  expect(JSON.stringify(results)).not.toContain(choice.workId)
  await session.pg!.exec('reset role')
  await session.pg!.query(`update weekly_review_schedule_events set allocation_strategy=null,allocation_size=null
    where account_id=$1 and client_id=$2 and work_item_id=$3`,[ids.account,ids.client,choice.workId])
  await session.pg!.exec('set role aeo_app')
  expect((await read()).allocationResults?.strategies).toMatchObject([{strategy:'legacy',outcomes:{higher:1}}])
})

it('counts starts against elapsed transfer slots and excludes ordinary bookings',async()=>{
  await create()
  await create()
  const window={start:1,end:10,weekends:true,compact:true}
  const choice=proposeTransfer(await read(),window)!
  await call({op:'transferAndBook',revision,window,choice})
  await call({op:'startWork',workId:choice.workId,revision,version:choice.version,expectedRevision:2})
  const other=(await read()).items.find(row=>row.id!==choice.workId)!
  await book(other.id)
  const pg=session.pg!
  await pg.exec('reset role')
  await pg.query(`update weekly_review_schedule_events set starts_at=date_trunc('hour',now())-interval '1 hour'
    where work_item_id=$1`,[choice.workId])
  await pg.exec('set role aeo_app')
  expect((await read()).allocationResults).toMatchObject({total:1,elapsed:1,started:0})
  await pg.exec('reset role')
  await pg.query(`update weekly_review_work_events set recorded_at=date_trunc('hour',now())-interval '45 minutes'
    where work_item_id=$1 and kind='started'`,[choice.workId])
  await pg.exec('set role aeo_app')
  expect((await read()).allocationResults).toMatchObject({total:1,elapsed:1,started:1})
  await call({op:'revoke',revision})
  expect((await read()).allocationResults).toBeNull()
})

it('keeps rankings at their original policy and protects changes by active grant, role and version',async()=>{
  await create()
  await create()
  const before=await read()
  expect(before.rankPolicy).toEqual({profile:'standard',version:0})
  const [a,b]=before.ranking
  await call({op:'rankFeedback',revision,jobId:b.jobId,version:2,voteVersion:0,vote:'raise'})
  expect((await read()).ranking[0].id).toBe(b.id)
  expect((await read()).rankOptions.find(r=>r.profile==='evidence')!.rows[0].id).toBe(a.id)
  const cmd={op:'setRankPolicy',revision,rankVersion:0,profile:'evidence'}
  session.user=editor
  expect((await call(cmd)).status).toBe(403)
  expect((await read()).rankOptions).toEqual([])
  expect((await read()).rankHistory).toEqual([])
  resetActor()
  expect((await call({...cmd,profile:'custom'})).status).toBe(400)
  expect((await call(cmd,undefined,otherBrand)).status).toBe(409)
  expect((await Promise.all([call(cmd),call(cmd)])).map(r=>r.status).sort()).toEqual([200,409])
  const saved=await read()
  expect(saved.ranking[0].id).toBe(a.id)
  expect(saved.ranking[1].adjustment).toBe(0)
  await call({op:'startWork',revision,workId:a.id,version:2,expectedRevision:1})
  await call({...cmd,rankVersion:1,profile:'reduced'})
  const [event]=(await session.pg!.query<{rank_at_start:{policy:unknown}}>(
    "select rank_at_start from weekly_review_work_events where work_item_id=$1 and kind='started'",[a.id])).rows
  expect(event.rank_at_start.policy).toEqual({profile:'evidence',version:1})
  expect((await read()).ranking.find(row=>row.id===b.id)!.adjustment).toBeCloseTo(0.125/3)
  expect((await read()).rankHistory.map(r=>r.profile)).toEqual(['reduced','evidence','standard'])
  expect((await call({...cmd,rankVersion:2,profile:'standard'})).status).toBe(200)
  const restored=await read()
  expect(restored.rankHistory.map(r=>r.version)).toEqual([3,2,1,0])
  expect(restored.accuracy.scores).toMatchObject([{version:1,started:1,matched:0}])
  await expect(session.pg!.exec('delete from weekly_review_rank_policies')).rejects.toThrow(/permission denied/)
  await call({op:'revoke',revision})
  expect((await call({...cmd,rankVersion:2})).status).toBe(409)
  expect((await read()).rankPolicy).toEqual({profile:'standard',version:0})
})

it('saves the exact manager-reviewed correction once and preserves the unadjusted estimate on reload',async()=>{
  const pg=session.pg!
  const work=await create()
  await pg.exec('reset role')
  await pg.query(`update weekly_review_grants set updated_at=now()-interval '27 days'
    where account_id=$1 and client_id=$2 and revision=$3`,[ids.account,ids.client,revision])
  await pg.exec('set role aeo_app')
  await pg.query(`insert into weekly_review_exception_events(account_id,client_id,job_id,grant_revision,
      occurrence,version,actor_id,kind,recorded_at,opened_at)
    select e.account_id,e.client_id,e.job_id,e.grant_revision,'queued:'||i,1,e.actor_id,'take',at_time,
      at_time-interval '10 minutes'
    from weekly_review_work_events e cross join generate_series(1,3) i
      cross join lateral (select (date_trunc('week',now() at time zone 'UTC')-i*interval '7 days'+interval '1 day')
        at time zone 'UTC' as at_time) dt
    where e.account_id=$1 and e.client_id=$2 and e.work_item_id=$3 and e.kind='created'`,
    [ids.account,ids.client,work])
  const original=calibratedForecast((await read()).exceptions!)!
  expect(original.predicted).toBe(1)
  await pg.query(`insert into weekly_review_forecasts(account_id,client_id,grant_revision,actor_id,
    recorded_at,starts_on,method,predicted,samples,radius,standard_prediction)
    select $1,$2,$3,$4,now()-(i+1)*interval '24 hours',(now() at time zone 'UTC')::date-i,
      $5,6,4,2,6 from (values (7),(14)) periods(i)`,[ids.account,ids.client,revision,ids.manager,original.method])
  const choice=recalibration(original,(await read()).exceptions!.forecasts)!
  expect(choice).toMatchObject({predicted:0,basePrediction:1,radius:null,samples:2})
  const body={op:'recordForecast',revision,choice}
  expect((await call({...body,choice:{...choice,basePrediction:9}})).status).toBe(409)
  expect((await call({...body,choice:{...choice,radius:1}})).status).toBe(409)
  expect((await call(body,undefined,otherBrand)).status).toBe(409)
  session.user=editor
  expect((await call(body)).status).toBe(403)
  resetActor()
  const writes=await Promise.all([call(body),call(body)])
  expect(writes.map(r=>r.status).sort()).toEqual([200,409])
  expect((await read()).exceptions!.forecasts[0]).toEqual({...choice,actual:null})
  expect((await call({...body,choice:original})).status).toBe(409)
  await call({op:'revoke',revision})
  expect((await read()).exceptions).toBeNull()
})

it('records prospective first claims once per UTC day and scores only fully elapsed windows',async()=>{
  const pg=session.pg!
  const base={op:'recordForecast',revision}
  expect((await call({...base,choice:{predicted:99}})).status).toBe(409)
  await pg.exec('reset role')
  await pg.query(`update weekly_review_grants set updated_at=now()-interval '25 days'
    where account_id=$1 and client_id=$2`,[ids.account,ids.client])
  await pg.exec('set role aeo_app')
  const choice=calibratedForecast((await read()).exceptions!)!
  expect(choice).toMatchObject({predicted:0,radius:0,startsOn:nextDay(1)})
  expect(choice.standard).toBe(0)
  expect((await call({...base,choice:{...choice,standard:10}})).status).toBe(409)
  session.user=editor
  expect((await call({...base,choice})).status).toBe(403)
  resetActor()
  expect((await call({...base,choice:{...choice,predicted:9}})).status).toBe(409)
  expect((await call({...base,choice},undefined,otherBrand)).status).toBe(409)
  const writes=await Promise.all([call({...base,choice}),call({...base,choice})])
  expect(writes.map(r=>r.status).sort()).toEqual([200,409])
  expect((await read()).exceptions!.forecasts).toEqual([{...choice,actual:null}])
  expect((await read()).exceptions!.progress).toEqual([])
  await expect(pg.exec('delete from weekly_review_forecasts')).rejects.toThrow(/permission denied/)
  await pg.exec('reset role')
  await pg.query(`update weekly_review_forecasts set starts_on=(now() at time zone 'UTC')::date-6,
    recorded_at=now()-interval '7 days' where account_id=$1 and client_id=$2 and grant_revision=$3`,
    [ids.account,ids.client,revision])
  await pg.exec('set role aeo_app')
  expect((await read()).exceptions).toMatchObject({forecasts:[{actual:null}],progress:[{day:7,observed:0}]})
  await pg.exec('reset role')
  await pg.query(`update weekly_review_forecasts set starts_on=(now() at time zone 'UTC')::date-7,
    recorded_at=now()-interval '8 days', predicted=2,radius=1 where account_id=$1 and client_id=$2 and grant_revision=$3`,
    [ids.account,ids.client,revision])
  await pg.exec('set role aeo_app')
  expect(observedCalibration((await read()).exceptions!.forecasts)).toEqual({completed:1,mae:2,bias:2,covered:0,ranged:1})
  expect((await read()).exceptions!.progress).toEqual([])
  await call({op:'revoke',revision})
  expect((await call({...base,choice})).status).toBe(409)
})

it('prevents a group from consuming the final member slot twice even with a fresh revision',async()=>{
  for (let i=0;i<4;i++) await create()
  const window={start:1,end:10,weekends:true,compact:true}
  const before=await read()
  const choice=proposeAllocation(before,window)
  const v=before.assignees.find(row=>row.id===editor)!.capacityVersion
  await call({op:'setCapacity',revision,memberId:editor,capacityVersion:v,limit:1})
  const scope={accountId:ids.account,clientId:ids.client,actor:ids.manager,domain:'example.com'}
  await expect(allocate(scope,revision,choice.map(c=>({...c,targetVersion:v+1})))).rejects.toThrow()
  expect((await call({op:'allocateTeam',revision,choice,window})).status).toBe(409)
  expect(proposeAllocation(await read(),window)).toHaveLength(1)
  expect((await read()).schedule).toHaveLength(0)
  await call({op:'setCapacity',revision,memberId:editor,capacityVersion:v+1,limit:null})
})

it('requires the exact manager preview and commits reassignment, booking and history together once',async () => {
  await create()
  await create()
  const window={start:1,end:10,weekends:true,compact:true}
  const choice=proposeTransfer(await read(),window)!
  expect(choice).toMatchObject({ownerId:editor,reason:'balance',sourceOpen:2,targetOpen:0})
  const command={op:'transferAndBook',choice,revision,window}
  session.user=editor
  expect((await call(command)).status).toBe(403)
  resetActor()
  expect((await call({...command,choice:{...choice,ownerId:ids.outsider}})).status).toBe(409)
  expect((await call(command,undefined,otherBrand)).status).toBe(409)
  const results=await Promise.all([call(command),call(command)])
  expect(results.map(r=>r.status).sort()).toEqual([200,409])
  const data=await read()
  expect(data.items.find(row=>row.id===choice.workId)).toMatchObject({
    ownerId:editor,due:choice.due,revision:2,scheduledAt:new Date(choice.start).toISOString(),
    changes:[{kind:'assigned',owner:'Alex Chan',previousOwner:'Manager'}],
  })
  expect(data.schedule).toHaveLength(1)
  expect(proposeTransfer(data,window)).toBeNull()
})

it('does not transfer or schedule a review after a new capacity limit blocks the proposed owner',async()=>{
  await create()
  await create()
  const window={start:1,end:10,weekends:true,compact:false}
  const before=await read()
  const choice=proposeTransfer(before,window)!
  const capacityVersion=before.assignees.find(m=>m.id===editor)!.capacityVersion
  expect((await call({op:'setCapacity',revision,memberId:editor,capacityVersion,limit:0})).status).toBe(200)
  expect((await call({op:'transferAndBook',revision,choice,window})).status).toBe(409)
  const changed=await read()
  expect(proposeTransfer(changed,window)).toBeNull()
  expect(changed.schedule).toEqual([])
  expect(changed.items.every(row=>row.ownerId===ids.manager && row.revision===1)).toBe(true)
  await call({op:'setCapacity',revision,memberId:editor,capacityVersion:capacityVersion+1,limit:null})
})

it('commits the exact booking preview once, refusing stale, edited, repeated or unauthorized groups', async () => {
  await create()
  await create()
  const window = { start:1,end:10,weekends:true,compact:true }
  const { slots,blocks } = previewBookings(await read(),window)
  expect(slots).toHaveLength(2)
  expect(blocks).toBeLessThanOrEqual(2)
  const command = { op:'bookSlots',slots,window,revision }
  expect((await call({...command,window:{...window,earliest:true}})).status).toBe(400)
  expect((await call({...command,window:{...window,earliest:'yes'}})).status).toBe(400)
  expect((await call({ ...command,slots:[slots[0],slots[0]] })).status).toBe(400)
  expect((await call({ ...command,slots:[slots[0],{...slots[1],expectedRevision:42}] })).status).toBe(409)
  expect((await call({ ...command,window:{...window,weekends:'true'} })).status).toBe(400)
  expect((await call(command,undefined,otherBrand)).status).toBe(409)
  session.user=ids.admin
  expect((await call(command)).status).toBe(403)
  session.user=editor
  expect((await call(command)).status).toBe(409)
  resetActor()
  expect((await read()).schedule).toEqual([])
  const results = await Promise.all([call(command),call(command)])
  expect(results.map(response=>response.status).sort()).toEqual([200,409])
  expect((await read()).schedule).toHaveLength(2)
  expect((await read()).items.every(w=>w.revision===2)).toBe(true)
})

it('rejects every member of a group under the lock when any slot or revision conflicts', async () => {
  const a = await create(), b = await create()
  const scope = { accountId:ids.account,clientId:ids.client,actor:ids.manager,domain:'example.com' }
  const request = { workId:a,version:2,revision,expectedRevision:1,start:nextDay(2)+'T09:00Z' }
  await expect(scheduleReview(scope,[request,{...request,workId:b}])).rejects.toThrow()
  await expect(scheduleReview(scope,[request,{...request,workId:b,start:nextDay(2)+'T10:00Z',expectedRevision:7}])).rejects.toThrow()
  expect((await read()).items.every(w=>w.revision===1 && !w.scheduledAt)).toBe(true)
  await book(b)
  await expect(scheduleReview(scope,[request,{...request,workId:b,start:nextDay(2)+'T10:00Z',expectedRevision:2}])).rejects.toThrow()
  expect((await read()).schedule).toHaveLength(1)
  expect((await read()).items.find(w=>w.id===a)?.revision).toBe(1)
})

it('reserves an owner’s time once across simultaneous requests', async () => {
  const a = await create(), b = await create()
  const results = await Promise.all([book(a), book(b)])
  expect(results.map(r => r.status).sort()).toEqual([200,409])
  const after = await read()
  expect(after.items.filter(row => row.scheduledAt)).toHaveLength(1)
})

it('allows a manager or the owner to move and release a slot while enforcing dates and revision', async () => {
  const id = await create()
  expect((await book(id,1,nextDay(1)+'T09:15Z')).status).toBe(400)
  expect((await book(id,1,nextDay(8)+'T09:00Z')).status).toBe(409)
  expect((await book(id,1,nextDay(-1)+'T09:00Z')).status).toBe(409)
  session.user = editor
  expect((await book(id)).status).toBe(409)
  session.user = ids.admin
  expect((await book(id)).status).toBe(403)
  resetActor()
  expect((await book(id)).status).toBe(200)
  expect((await book(id,1,nextDay(1)+'T09:30Z')).status).toBe(409)
  expect((await book(id,2,nextDay(1)+'T09:30Z')).status).toBe(200)
  expect((await read()).items[0].scheduledAt).toContain('09:30')
  expect((await call({ op:'unscheduleWork',workId:id,revision,version:2,expectedRevision:3 })).status).toBe(200)
  expect((await read()).schedule).toEqual([])
  expect((await book(id,4)).status).toBe(200)
  expect((await call({ op:'assignWork',workId:id,revision,version:2,expectedRevision:5,ownerId:editor,due:nextDay(4) })).status).toBe(200)
  expect((await read()).schedule).toEqual([])
  session.user = editor
  expect((await book(id,6)).status).toBe(200)
  expect((await call({ op:'startWork',workId:id,revision,version:2,expectedRevision:7 })).status).toBe(200)
  expect((await call({ op:'completeWork',workId:id,revision,version:2,expectedRevision:8 })).status).toBe(200)
  expect((await read()).schedule).toEqual([])
  expect((await book(id,9)).status).toBe(409)
  expect((await session.pg!.query('select * from enterprise_deliveries')).rows).toHaveLength(0)
})

it('retires a slot when a deadline moves earlier and enforces the full 30 minutes before grant expiry', async () => {
  const id = await create()
  expect((await book(id,1,nextDay(3)+'T09:30Z')).status).toBe(200)
  const plan = { op:'assignWork',workId:id,ownerId:ids.manager,revision,version:2 }
  expect((await call({ ...plan,due:nextDay(2),expectedRevision:2 })).status).toBe(200)
  expect((await call({ ...plan,due:nextDay(4),expectedRevision:3 })).status).toBe(200)
  expect((await read()).schedule).toEqual([])
  const expiry = nextDay(1)+'T09:30Z'
  const pg = session.pg!
  await pg.exec('reset role')
  await pg.query('update weekly_review_grants set expires_at=$1 where account_id=$2 and client_id=$3',
    [expiry,ids.account,ids.client])
  await pg.exec('set role aeo_app')
  expect((await read()).scheduleUntil).toBe(new Date(expiry).toISOString())
  expect((await book(id,4,expiry)).status).toBe(409)
  expect((await book(id,4)).status).toBe(200)
})

it('counts the latest feedback once per eligible member, blocks stale votes and never changes approval', async () => {
  const a = await create(), b = await create()
  const prior = (await read()).ranking
  const choice = prior[1]
  expect([a,b]).toContain(choice.id)
  const vote = { op:'rankFeedback',jobId:choice.jobId,version:choice.decisionVersion,revision,vote:'raise',voteVersion:0 }
  expect((await call({ ...vote, vote:'publish' })).status).toBe(400)
  expect((await call(vote, undefined, otherBrand)).status).toBe(409)
  session.user = ids.admin
  expect((await call(vote)).status).toBe(403)
  resetActor()
  const writes = await Promise.all([call(vote),call(vote)])
  expect(writes.map(r => r.status).sort()).toEqual([200,409])
  const selected = async () => (await read()).ranking.find(row => row.id === choice.id)!
  expect((await read()).ranking[0].id).toBe(choice.id)
  expect((await selected()).votes).toEqual({ votes:1, net:1, version:1, mine:'raise' })
  expect((await call({ ...vote, voteVersion:1, vote:'right' })).status).toBe(200)
  expect((await selected()).votes).toEqual({ votes:1, net:0, version:2, mine:'right' })
  session.user = editor
  expect((await call(vote)).status).toBe(200)
  expect((await selected()).votes).toMatchObject({ votes:2, net:1, version:1 })
  expect((await read()).items.every(row=>row.revision===1 && row.version===2)).toBe(true)
  resetActor()
  await call({ op:'revoke',revision })
  expect((await call(vote)).status).toBe(409)
})

it('resets draft feedback on approval and retains it across handoff at the same decision version', async () => {
  const release = { ...await report(), revision }
  await call({ ...release, op:'request' })
  const { jobId } = (await read()).ranking[0]
  const vote = { op:'rankFeedback', vote:'lower', jobId, revision, version:1, voteVersion:0 }
  expect((await call(vote)).status).toBe(200)
  session.user = ids.admin
  await call({ ...release, op:'decide', decision:'accept', version:1 })
  resetActor()
  expect((await read()).ranking[0].votes).toMatchObject({ votes:0, version:0 })
  expect((await call({ ...vote, voteVersion:1 })).status).toBe(409)
  expect((await call({ ...vote, version:2 })).status).toBe(200)
  await call({ ...release, op:'createWork', version:2 })
  expect((await read()).ranking[0]).toMatchObject({ stage:'todo', votes:{ mine:'lower', votes:1 } })
})

it('freezes server order on start, uses only first outcomes and drops inaccessible comparisons',async () => {
  expect((await call({op:'setRankPolicy',revision,profile:'reduced',days:7,rankVersion:0})).status).toBe(200)
  await create()
  await create()
  const [a,b] = (await read()).ranking
  await call({ op:'rankFeedback',revision,jobId:a.jobId,version:2,voteVersion:0,vote:'raise' })
  const begin = { op:'startWork',workId:b.id,revision,version:2,expectedRevision:1 }
  expect((await call({ ...begin,rank_at_start:{ position:1 } })).status).toBe(400)
  expect((await call(begin)).status).toBe(200)
  expect((await read()).accuracy).toMatchObject({ tracked:1,pending:1,awaiting:1 })
  await call({ op:'rankFeedback',revision,jobId:a.jobId,version:2,voteVersion:1,vote:'lower' })
  expect((await read()).ranking[0].id).toBe(b.id)
  await call({ ...begin,workId:a.id })
  const pg = session.pg!
  for (const row of [a,b]) {
    await call({ ...begin,op:'completeWork',workId:row.id,expectedRevision:2 })
    for (const week of [1,2]) {
      const later = await report()
      const present = (row.id===a.id)===(week===1) ? 24 : 10
      await pg.query(`insert into weekly_review_work_events(account_id,client_id,job_id,work_item_id,grant_revision,
        decision_version,actor_id,kind,report_id,report_hash,facts)
        select account_id,client_id,job_id,work_item_id,grant_revision,decision_version,actor_id,'measured',
          $4,$5,jsonb_set(jsonb_set(facts,'{visibility,present}',to_jsonb($6::int)),'{start}',to_jsonb($7::text))
        from weekly_review_work_events where account_id=$1 and client_id=$2 and work_item_id=$3 and kind='created'`,
        [ids.account,ids.client,row.id,later.artifactId,later.hash,present, nextDay(7*week)])
    }
  }
  const after = await read()
  expect(after.accuracy).toMatchObject({ tracked:2,correct:1,reversed:0,tied:0,pending:0,awaiting:0 })
  expect(after.accuracy.later).toMatchObject({changed:1,consistent:0,waiting:0})
  expect(after.accuracy.trial).toMatchObject({version:1,started:2,matched:1,trialCorrect:1,priorCorrect:1})
  const finish={op:'finishRankTrial',revision,decision:'keep',rankVersion:1}
  expect((await call({...finish,result:after.accuracy.trial})).status).toBe(400)
  expect((await call(finish)).status).toBe(200)
  expect((await read()).rankHistory[0].result).toEqual(after.accuracy.trial)
  expect((await read()).rankHistory[0].outcomes).toMatchObject({
    trial:{started:2,higher:1,lower:1,reversed:1},decision:{started:0,higher:0},
  })
  session.user=editor
  expect((await read()).rankHistory).toEqual([])
  resetActor()
  expect(after.effectiveness[0]).toMatchObject({ completed:2,higher:1,lower:1 })
  await call({op:'revoke',revision})
  expect((await read()).accuracy.tracked).toBe(0)
})

it('warns managers before delay and first-claim deadlines and clears the risks after a claim or revocation',async () => {
  const pg = session.pg!
  const release=await report()
  await call({ ...release,revision,op:'request' })
  await pg.query(`update weekly_reviews set state='queued',action=null,updated_at=now()-interval '75 seconds'
    where artifact_id=$1`,[release.artifactId])
  const before = await read()
  expect(before.exceptions?.warnings).toMatchObject([{ artifactId:release.artifactId,risk:'delay' }])
  expect(before.counts.stuck).toBe(0)
  expect(before.attention).toEqual([])
  session.user=editor
  expect((await read()).exceptions).toBeNull()
  resetActor()
  await pg.query("update weekly_reviews set state='reconcile',updated_at=now()-interval '19 hours' where artifact_id=$1",
    [release.artifactId])
  const urgent = await read()
  expect(urgent.exceptions).toMatchObject({ warnings:[],approaching:1,overdue:0 })
  expect(urgent.exceptions?.deadlines.map(row=>row.due)).toEqual([0,1,1,1])
  const first = urgent.attention[0]
  expect(first.respondBy).toBeTruthy()
  await call({op:'takeException',revision,caseVersion:0,jobId:first.jobId,occurrence:first.occurrence})
  expect((await read()).exceptions?.approaching).toBe(0)
  expect((await read()).exceptions?.deadlines.map(row=>row.due)).toEqual([0,0,0,0])
  await call({op:'revoke',revision})
  expect((await read()).exceptions).toBeNull()
})

it('applies a changed first-response target prospectively and separates exception categories',async () => {
  const make = async (state:string) => {
    const release = await report()
    await call({ ...release,revision,op:'request' })
    await session.pg!.query('update weekly_reviews set state=$1,action=null,updated_at=clock_timestamp() where artifact_id=$2',
      [state,release.artifactId])
  }
  await make('reconcile')
  const target = { op:'setTarget',revision,targetVersion:0,hours:4 }
  session.user=editor
  expect((await call(target)).status).toBe(403)
  resetActor()
  expect((await call({ ...target,hours:5 })).status).toBe(400)
  expect((await call(target)).status).toBe(200)
  expect((await call({ ...target,hours:8 })).status).toBe(409)
  await make('failed')
  const data=await read()
  expect(data.attention.map(e=>e.hours)).toEqual([24,4])
  expect(data.exceptions?.breakdown.map(b=>b.category)).toEqual(['blocked','reconcile'])
  const first = data.attention[0]
  await call({ op:'takeException',revision,caseVersion:0,jobId:first.jobId,occurrence:first.occurrence })
  expect((await read()).exceptions).toMatchObject({open:2,claimed:1,timed:1,timely:1,target:4,minutes:0})
  const triage = { revision,jobId:first.jobId,occurrence:first.occurrence }
  await call({ ...triage, op:'releaseException',caseVersion:1 })
  await call({ ...triage, op:'takeException',caseVersion:2 })
  const trend = (await read()).exceptions!.trend
  expect(trend.map(w=>w.coverage)).toEqual(['none','none','none','partial'])
  expect(trend[3]).toMatchObject({ claims:1,timed:1,timely:1,minutes:0 })
  session.user=editor
  expect((await read()).exceptions).toBeNull()
  resetActor()
  await call({op:'revoke',revision})
  expect((await read()).exceptions).toBeNull()
})

async function recovered(days: number) {
  const workId=await create()
  await session.pg!.query(`insert into weekly_review_recovery_events(account_id,client_id,grant_revision,actor_id,
    version,episode,kind,health,recorded_at,overdue,escalations,exceptions,blocked,unmeasured,awaiting,due_soon)
    select $1,$2,$3,$4,v,1,case v when 1 then 'started' else 'recovered' end,
      case v when 1 then 'watch' else 'clear' end,now()-($5::int+2-v)*interval '24 hours',0,0,0,0,0,0,0
    from generate_series(1,2) v`,[ids.account,ids.client,revision,ids.manager,days])
  return workId
}

const watchlist = async () => {
  const response = await portfolio(new Request('http://localhost/customers?group=watch'))
  expect(response.status).toBe(200)
  return response.json()
}

it('separates missing repeat evidence from zero and groups overlapping opening signals by original episode',async()=>{
  await recovered(16)
  const pg=session.pg!
  const params=[ids.account,ids.client,revision]
  await pg.exec('reset role')
  await pg.query(`update weekly_review_recovery_events set escalations=1,overdue=1,awaiting=1
    where account_id=$1 and client_id=$2 and grant_revision=$3 and kind='started'`,params)
  await pg.exec('set role aeo_app')
  const first=await watchlist()
  expect(first.summary.episodes).toBe(1)
  expect(first.summary.causes).toHaveLength(3)
  expect(first.summary.causes[0]).toMatchObject({elapsed:1,observed:0,repeated:null,unknown:1})
  await pg.query(`insert into weekly_review_health_history(account_id,client_id,grant_revision,actor_id,
    health,open_count,overdue,escalations,exceptions,unmeasured,blocked,automatic,captured_at,week_start)
    values($1,$2,$3,$4,'attention',1,1,0,0,0,0,false,now()-interval '8 days',
      date_trunc('week',(now()-interval '8 days') at time zone 'UTC')::date)`,[...params,ids.manager])
  const observed=await watchlist()
  expect(observed.summary.causes).toMatchObject([
    {signal:'awaiting',repeated:null,observed:0},
    {signal:'escalations',repeated:0,observed:1},
    {signal:'overdue',repeated:1,observed:1,relapsed:1},
  ])
})

it('measures elapsed recovery windows by recorded ownership before day seven, never retroactive ownership',async()=>{
  await recovered(17)
  const pg=session.pg!
  const metrics=async()=>(await watchlist()).summary.effectiveness
  expect(await metrics()).toEqual([{days:7,assigned:false,total:1,sustained:0,unknown:1,relapsed:0}])
  const add=async(version:number,hours:number|null,ago:number)=>pg.query(`insert into weekly_review_followup_events
    (account_id,client_id,grant_revision,recovery_version,version,actor_id,lead_hours,recorded_at)
    values($1,$2,$3,2,$4,$5,$6,now()-$7*interval '24 hours')`,[ids.account,ids.client,revision,version,ids.manager,hours,ago])
  await add(1,48,15)
  await add(2,null,12)
  await add(3,120,11)
  await add(4,null,8)
  expect(await metrics()).toMatchObject([{days:7,assigned:true,total:1,unknown:1}])
  await pg.query(`insert into weekly_review_health_history(account_id,client_id,grant_revision,actor_id,
    health,open_count,overdue,escalations,exceptions,unmeasured,blocked,automatic,captured_at,week_start)
    values($1,$2,$3,$4,'clear',1,0,0,0,0,0,false,now()-interval '8 days',
      date_trunc('week',(now()-interval '8 days') at time zone 'UTC')::date)`,[ids.account,ids.client,revision,ids.manager])
  expect(await metrics()).toMatchObject([{days:7,assigned:true,total:1,sustained:1}])
  expect((await watchlist()).summary.causes).toMatchObject([{signal:'other',started:1,verified:1,elapsed:1,repeated:null}])
  await call({op:'revoke',revision})
  expect(await metrics()).toEqual([])
})

it('reserves reminders per recovery, alters the lead window, and releases ownership without changing health',async()=>{
  await recovered(3)
  const mine=async()=> (await portfolio(new Request('http://localhost/customers?group=mine'))).json()
  const cmd={op:'setFollowup',revision,recoveryVersion:2,followupVersion:0,hours:120}
  expect((await watchlist()).summary.watch).toBe(0)
  session.user=editor
  expect((await call(cmd)).status).toBe(403)
  resetActor()
  expect((await call({...cmd,hours:999})).status).toBe(400)
  expect((await call({...cmd,recoveryVersion:1})).status).toBe(409)
  expect((await call(cmd,undefined,otherBrand)).status).toBe(409)
  expect((await Promise.all([call(cmd),call(cmd)])).map(r=>r.status).sort()).toEqual([200,409])
  const saved=await mine()
  expect(saved.rows[0]).toMatchObject({watch:'soon',followup:{version:1,mine:true,owner:'Manager',hours:120}})
  expect(saved.summary).toMatchObject({watch:1,mine:1,resolved:1})
  expect((await call({...cmd,hours:24,followupVersion:1})).status).toBe(200)
  expect((await mine()).summary).toMatchObject({mine:1,watch:0})
  expect((await call({...cmd,hours:null,followupVersion:2})).status).toBe(200)
  expect((await mine()).rows).toEqual([])
  await expect(session.pg!.exec('delete from weekly_review_followup_events')).rejects.toThrow(/permission denied/)
  await call({op:'revoke',revision})
  expect((await call({...cmd,followupVersion:3})).status).toBe(409)
})

it('protects a current manager’s follow-up and permits takeover when they lose their role',async()=>{
  const pg=session.pg!
  await recovered(3)
  const cmd={op:'setFollowup',revision,recoveryVersion:2,followupVersion:0,hours:120}
  await pg.query("select enterprise_set_role($1,$2,$3,'manager',1,$4,'Second manager')",
    [ids.account,ids.manager,editor,randomUUID()])
  session.user=editor
  expect((await call(cmd)).status).toBe(200)
  resetActor()
  expect((await call({...cmd,followupVersion:1,hours:null})).status).toBe(409)
  expect((await call({...cmd,followupVersion:1})).status).toBe(409)
  await pg.query("select enterprise_set_role($1,$2,$3,'editor',2,$4,'Restore editor')",
    [ids.account,ids.manager,editor,randomUUID()])
  expect((await call({...cmd,followupVersion:1})).status).toBe(200)
  expect((await watchlist()).rows[0].followup).toMatchObject({mine:true,version:2})
})

it('captures a due checkpoint once and never accepts a supplied health label, stale version or other brand',async () => {
  await recovered(8)
  const before=await watchlist()
  expect(before.summary).toMatchObject({watch:1,recovered:1})
  expect(before.rows[0].watch).toBe('due')
  const checkpoint={op:'captureCheckpoint',revision,recoveryVersion:2,days:7}
  expect((await call({...checkpoint,health:'clear'})).status).toBe(400)
  expect((await call({...checkpoint,days:8})).status).toBe(400)
  expect((await call({...checkpoint,days:14})).status).toBe(409)
  expect((await call({...checkpoint,recoveryVersion:1})).status).toBe(409)
  expect((await call(checkpoint,undefined,otherBrand)).status).toBe(409)
  session.user=editor
  expect((await call(checkpoint)).status).toBe(403)
  resetActor()
  const results=await Promise.all([call(checkpoint),call(checkpoint)])
  expect(results.map(r=>r.status).sort()).toEqual([200,409])
  const after=await watchlist()
  expect(after.summary).toMatchObject({watch:0,sustained:1,resolved:1})
  expect(after.rows).toEqual([])
  await call({op:'revoke',revision})
  expect((await call(checkpoint)).status).toBe(409)
  expect((await watchlist()).summary.resolved).toBe(0)
})

it('warns before a window opens and gives a new health warning priority over the saved recovery',async () => {
  const id=await recovered(6)
  expect((await watchlist()).rows[0].watch).toBe('soon')
  await call({op:'escalateWork',workId:id,revision,version:2,expectedRevision:1})
  expect((await watchlist()).rows[0]).toMatchObject({watch:'returned',group:'start'})
  expect((await call({op:'captureCheckpoint',revision,recoveryVersion:2,days:7})).status).toBe(409)
  expect((await call({op:'startRecovery',revision,recoveryVersion:2})).status).toBe(200)
  expect((await watchlist()).summary).toMatchObject({watch:0,repeats:1,relapsed:1})
})

it('cannot use a fresh observation to cover an earlier missed window',async () => {
  await recovered(16)
  expect((await watchlist()).rows[0].watch).toBe('gap')
  expect((await call({op:'captureCheckpoint',revision,recoveryVersion:2,days:14})).status).toBe(409)
})

it('counts verified recovery episodes and filters the portfolio without admitting another account', async () => {
  const get = async (group:string) => {
    const response = await portfolio(new Request('http://localhost/customers?group='+group))
    expect(response.status).toBe(200)
    return response.json()
  }
  const id = await create()
  const base = { revision,workId:id,version:2 }
  await call({ ...base,op:'escalateWork',expectedRevision:1 })
  expect((await get('start')).summary).toMatchObject({all:2,start:1,episodes:0})
  await call({op:'startRecovery',revision,recoveryVersion:0})
  expect((await get('active')).rows).toHaveLength(1)
  expect((await get('start')).rows).toEqual([])
  await call({ ...base,op:'acknowledgeWork',expectedRevision:2 })
  await call({op:'checkRecovery',revision,recoveryVersion:1})
  const result = await get('recovered')
  expect(result.summary).toMatchObject({resolved:1,recovered:1,episodes:1,withinWeek:1,unobserved:1,sustained:0,relapsed:0})
  expect(result.rows[0].recovery).toMatchObject({checks:1,signals:{escalations:[1,0]}})
  expect(result.rows[0].durability.map((row:{state:string})=>row.state)).toEqual(['pending','pending','pending'])
  expect((await portfolio(new Request('http://localhost/customers?group=other'))).status).toBe(400)
  await call({op:'revoke',revision})
  expect((await get('all')).summary.episodes).toBe(0)
  expect((await get('all')).summary.causes).toEqual([])
})

it('separates sustained, quiet and relapsed plans and counts unresolved episodes only in the denominator', async () => {
  const pg=session.pg!
  const portfolioSummary = async () => (await (await portfolio(new Request('http://localhost/customers'))).json()).summary
  await pg.query(`insert into weekly_review_recovery_events(account_id,client_id,grant_revision,actor_id,
      version,episode,kind,health,recorded_at,overdue,escalations,exceptions,blocked,unmeasured,awaiting,due_soon)
    select $1,$2,$3,$4,v,1,case v when 1 then 'started' else 'recovered' end,
      case v when 1 then 'watch' else 'clear' end,now()-case v when 1 then interval '20 days' else interval '10 days' end,
      0,0,0,0,0,0,0 from generate_series(1,2) v`, [ids.account,ids.client,revision,ids.manager])
  expect(await portfolioSummary()).toMatchObject({withinWeek:0,meanMinutes:14400,sustained:0,unobserved:1})
  await pg.query(`insert into weekly_review_health_history(account_id,client_id,grant_revision,actor_id,week_start,
    captured_at,health,open_count,overdue,escalations,exceptions,unmeasured,blocked,automatic)
    values($1,$2,$3,$4,date_trunc('week',(now()-interval '2 days') at time zone 'UTC')::date,
      now()-interval '2 days','quiet',0,0,0,0,0,0,true)`,[ids.account,ids.client,revision,ids.manager])
  expect(await portfolioSummary()).toMatchObject({sustained:0,unobserved:1})
  await pg.exec('reset role')
  await pg.query("update weekly_review_health_history set health='clear' where account_id=$1 and client_id=$2 and grant_revision=$3",
    [ids.account,ids.client,revision])
  await pg.exec('set role aeo_app')
  expect(await portfolioSummary()).toMatchObject({sustained:1,unobserved:0})
  await pg.query(`insert into weekly_review_recovery_events(account_id,client_id,grant_revision,actor_id,version,episode,
    kind,health,recorded_at,overdue,escalations,exceptions,blocked,unmeasured,awaiting,due_soon)
    values($1,$2,$3,$4,3,3,'started','watch',now()-interval '5 days',0,0,0,0,1,0,0)`,[ids.account,ids.client,revision,ids.manager])
  expect(await portfolioSummary()).toMatchObject({episodes:2,resolved:1,repeats:1,sustained:0,relapsed:1,unobserved:0})
})

it('requires an unbroken series of clear snapshots for three durable weeks and preserves earlier results', async () => {
  const pg=session.pg!
  const milestones=async()=> (await (await portfolio(new Request('http://localhost/customers'))).json()).summary.durability
  await pg.query(`insert into weekly_review_recovery_events(account_id,client_id,grant_revision,actor_id,
    version,episode,kind,health,recorded_at,overdue,escalations,exceptions,blocked,unmeasured,awaiting,due_soon)
    select $1,$2,$3,$4,v,1,case v when 1 then 'started' else 'recovered' end,
      case v when 1 then 'watch' else 'clear' end,now()-(28-v)*interval '24 hours',0,0,0,0,0,0,0
    from generate_series(1,2) v`,[ids.account,ids.client,revision,ids.manager])
  const point=async(days:number,health:string)=>pg.query(`insert into weekly_review_health_history(account_id,client_id,
    grant_revision,actor_id,week_start,captured_at,health,open_count,overdue,escalations,exceptions,unmeasured,blocked,automatic)
    values($1,$2,$3,$4,date_trunc('week', (now()-$5*interval '24 hours') at time zone 'UTC')::date,
      now()-$5*interval '24 hours',$6,0,0,0,0,0,0,true)`,[ids.account,ids.client,revision,ids.manager,days,health])
  await point(18,'clear')
  await point(4,'clear')
  expect(await milestones()).toMatchObject([{days:7,sustained:1},{days:14,unknown:1},{days:21,unknown:1}])
  await point(11,'clear')
  expect(await milestones()).toMatchObject([{sustained:1},{sustained:1},{sustained:1}])
  await pg.exec('reset role')
  await pg.query(`update weekly_review_health_history set health='watch' where account_id=$1 and client_id=$2
    and grant_revision=$3 and captured_at between now()-interval '12 days' and now()-interval '10 days'`,
    [ids.account,ids.client,revision])
  await pg.exec('set role aeo_app')
  expect(await milestones()).toMatchObject([{sustained:1},{relapsed:1},{relapsed:1}])
  await call({op:'revoke',revision})
  expect(await milestones()).toEqual([])
})

it('blocks an occupied time across brands, hides the other work and frees it on revocation', async () => {
  const pg = session.pg!
  await pg.exec('reset role')
  await seedEvidence(pg, otherBrand)
  await pg.exec('set role aeo_app')
  const post = (body: object) => call(body, undefined, otherBrand)
  const grant = await (await post({ op:'grant', revision:0, settings:{ ...settings, simulate:false } })).json()
  const id = await create(), otherId = await create(otherBrand, grant.revision)
  const start = nextDay(1) + 'T09:00Z'
  expect((await post({ op:'scheduleWork', revision:grant.revision, workId:otherId, version:2, expectedRevision:1, start })).status).toBe(200)
  expect((await read()).schedule).toEqual([{ ownerId:ids.manager, name:'Manager', workId:null, elapsed:false, start:new Date(start).toISOString() }])
  expect((await book(id)).status).toBe(409)
  session.user = editor
  expect((await read()).schedule).toEqual([])
  resetActor()
  await post({ op:'revoke', revision:grant.revision })
  expect((await book(id)).status).toBe(200)
})

it('counts the portfolio before paging and rejects repeated filters', async () => {
  const pg = session.pg!
  await pg.exec('reset role')
  await pg.query('insert into clients(id,account_id) select gen_random_uuid(),$1 from generate_series(1,50)', [ids.account])
  await pg.exec('set role aeo_app')
  const page = await (await portfolio(new Request('http://localhost/customers?group=all&page=1'))).json()
  expect(page.rows).toHaveLength(2)
  expect(page.summary.all).toBe(52)
  expect((await portfolio(new Request('http://localhost/customers?group=all&group=active'))).status).toBe(400)
})
