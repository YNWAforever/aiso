import { afterAll, beforeAll, expect, it } from 'vitest'
import { call, period, report, scope, seed, session, settings } from './fixture'
import { ids } from '../enterprise/fixture'
import { createExecutiveReport, decideEnterpriseArtifact, saveEnterpriseArtifact } from '@/lib/enterprise/store'
import { claimEnterprisePeriod, discoverEnterprisePeriods, generateEnterprisePeriod } from '@/lib/enterprise/cron'

beforeAll(async () => { await seed() })
afterAll(async () => { await session.pg?.close() })

it('commits a job without submitting from the request and leaves GET read-only', async () => {
  const release = await report()
  const grant = await call({ op: 'grant', revision: 0, settings })
  const { revision } = await grant.json()
  const response = await call({ op: 'request', ...release, revision })
  expect(response.status).toBe(202)
  expect(await response.json()).toMatchObject({ status: 'queued', polls: 0 })
  expect(await (await call(undefined, release)).json()).toMatchObject({ status: 'queued' })
  expect((await session.pg!.query('select state,attempt,reference from weekly_reviews')).rows)
    .toEqual([{ state: 'queued', attempt: 0, reference: null }])
  await session.tasks.shift()!()
  expect(await (await call(undefined, release)).json()).toMatchObject({ status: 'draft', polls: 1 })
})

it('writes a scheduled report and its exact private sample together', async () => {
  const pg = session.pg!
  const configuration = { name: 'Weekly', cadence: 'weekly', locale: 'en', recipientIds: [ids.manager], enabled: true }
  const schedule = await saveEnterpriseArtifact(scope, ids.manager, 'schedule', configuration)
  await decideEnterpriseArtifact(scope, ids.admin, {
    artifactId: String(schedule.id), decision: 'approved', reason: 'Local test', requestId: ids.request,
  })
  await pg.query('update enterprise_schedules set next_period_start=$1', [period.start])
  await discoverEnterprisePeriods()
  const [row] = (await pg.query<{ id: string }>('select id from enterprise_schedule_periods')).rows
  const job = await claimEnterprisePeriod(scope, row.id)
  const { artifactId } = await generateEnterprisePeriod(job!)
  expect((await pg.query('select ordinal from weekly_review_samples where artifact_id=$1', [artifactId])).rows).toHaveLength(32)
})

it('does not commit a report alone if the private sample write fails', async () => {
  const pg = session.pg!
  const count = async () => (await pg.query('select count(*) from enterprise_artifacts')).rows
  const before = await count()
  await pg.exec('reset role; revoke insert on weekly_review_samples from aeo_app; set role aeo_app')
  try {
    await expect(createExecutiveReport(scope, ids.manager, period, 'en')).rejects.toThrow(/permission denied/)
    expect(await count()).toEqual(before)
  } finally {
    await pg.exec('reset role; grant insert on weekly_review_samples to aeo_app; set role aeo_app')
  }
})
