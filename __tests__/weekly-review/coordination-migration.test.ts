import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { call, path, report, route, seed, settings, scope } from './fixture'
import { ids } from '../enterprise/fixture'
import { changeGrant } from '@/lib/integrations/weekly-review/store'
import { pastWork } from './past-work'

it('preserves the Sprint 3 measurement, rejects a second entry for that week, and appends a later one', async () => {
  const pg = await seed({ sprint3: true })
  try {
    await changeGrant({ ...scope, actor: ids.manager, domain: 'example.com' }, 0, settings)
    const workId = await pastWork(1, 'legacy')
    const first = (await pg.query("select facts, report_id from weekly_review_work_events where kind='measured'")).rows
    expect(first).toHaveLength(1)
    await pg.exec('reset role')
    await pg.exec(readFileSync('supabase/migrations/134_weekly_review_coordination.sql', 'utf8'))
    await pg.exec(readFileSync('supabase/migrations/135_weekly_review_automation.sql', 'utf8'))
    await pg.exec(readFileSync('supabase/migrations/136_weekly_review_management.sql', 'utf8'))
    await pg.exec(readFileSync('supabase/migrations/137_weekly_review_recovery.sql', 'utf8'))
    await pg.exec(readFileSync('supabase/migrations/138_weekly_review_planning.sql', 'utf8'))
    await pg.exec(readFileSync('supabase/migrations/139_weekly_review_evaluation.sql', 'utf8'))
    await pg.exec(readFileSync('supabase/migrations/140_weekly_review_followups.sql', 'utf8'))
    await pg.exec(readFileSync('supabase/migrations/141_weekly_review_optimisation.sql', 'utf8'))
    await pg.exec(readFileSync('supabase/migrations/142_weekly_review_acceptance.sql', 'utf8'))
    await pg.exec(readFileSync('supabase/migrations/143_weekly_review_actions.sql', 'utf8'))
    await pg.exec(readFileSync('supabase/migrations/144_weekly_review_validation.sql', 'utf8'))
    await pg.exec(readFileSync('supabase/migrations/145_weekly_review_decisions.sql', 'utf8'))
    await pg.exec(readFileSync('supabase/migrations/146_weekly_review_recalibration.sql', 'utf8'))
    await pg.exec(readFileSync('supabase/migrations/147_weekly_review_pilot_history.sql', 'utf8'))
    await pg.exec(readFileSync('supabase/migrations/148_weekly_review_pilot_reviews.sql', 'utf8'))
    await pg.exec(readFileSync('supabase/migrations/149_weekly_review_pilot_rechecks.sql', 'utf8'))
    await pg.exec(readFileSync('supabase/migrations/150_weekly_review_pilot_assignments.sql', 'utf8'))
    await pg.exec(readFileSync('supabase/migrations/151_weekly_review_pilot_operations.sql', 'utf8'))
    await pg.exec(readFileSync('supabase/migrations/152_weekly_review_pilot_coverage.sql', 'utf8'))
    await pg.exec('set role aeo_app')
    expect((await pg.query("select facts, report_id from weekly_review_work_events where kind='measured'")).rows).toEqual(first)
    await expect(pg.exec(`insert into weekly_review_work_events(account_id,client_id,job_id,work_item_id,grant_revision,
      decision_version,actor_id,kind,report_id,report_hash,facts)
      select account_id,client_id,job_id,work_item_id,grant_revision,decision_version,actor_id,kind,report_id,report_hash,facts
      from weekly_review_work_events where kind='measured'`)).rejects.toThrow(/unique constraint/)
    await report()
    const result = await call({ op: 'measureWork', workId, revision: 1, version: 2, expectedRevision: 3 })
    expect(result.status).toBe(200)
    const monitor = await route(new Request('http://localhost' + path + '?monitor=1'))
    expect((await monitor.json()).items[0].measurements).toHaveLength(2)
  } finally { await pg.close() }
})
