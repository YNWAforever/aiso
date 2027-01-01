import {afterAll,beforeAll,expect,it} from 'vitest'
import {call,period,report,scope,seed,session,settings} from './fixture'
import {readEnterpriseArtifact} from '@/lib/enterprise/store'

beforeAll(async()=>{
  const pg=await seed()
  await pg.exec('reset role')
  // One answer just inside the Sunday cutoff and one exactly at the start of Monday.
  await pg.query(`insert into ai_observations(id,account_id,client_id,finished_at,classification,
      classification_status,brand,platform,snapshot,raw_answer)
    select gen_random_uuid(),$1,$2,($3::date::timestamp at time zone 'UTC') + delta,
      '{"brandMentioned":true}', 'classified','{"domain":"example.com"}','Assistant A',
      '{"question":"Which travel bag?"}','Example Brand.'
    from (values (interval '23 hours 59 minutes 59.999999 seconds'),(interval '24 hours')) edges(delta)`,
    [scope.accountId,scope.clientId,period.end])
  await pg.exec('set role aeo_app')
  expect((await call({op:'grant',revision:0,settings:{...settings,simulate:false}})).ok).toBe(true)
})
afterAll(async()=>{await session.pg?.close()})

it.each(['UTC','Asia/Hong_Kong','America/Los_Angeles'])('keeps the approved sample and analytics on UTC boundaries in %s',async zone=>{
  await session.pg!.query("select set_config('TimeZone',$1,false)",[zone])
  const release=await report()
  const artifact=await readEnterpriseArtifact(scope,release.artifactId)
  expect(artifact?.payload).toMatchObject({
    visibility:{observations:33,classified:31,unknown:2},
    outcomes:{analyticsByCurrency:[{events:14,sessions:1200,conversions:36}]},
  })
  expect(await (await call(undefined,release)).json()).toMatchObject({
    status:'ready',hold:null,facts:{visibility:{included:33,present:19},sessions:1200},
  })
})
