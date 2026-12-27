import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { vi } from 'vitest'
import { enterpriseFixture, ids } from '../enterprise/fixture'
import { createExecutiveReport, decideEnterpriseArtifact } from '@/lib/enterprise/store'
import { weeklyPeriod } from '@/lib/integrations/weekly-review/policy'
import { GET, POST } from '@/app/api/dashboard/clients/[clientId]/weekly-review/route'
import { weeklyRequest } from '@/lib/integrations/weekly-review/service'
import type { ReviewAdapter } from '@/lib/integrations/weekly-review/adapter'
import type { Release } from '@/lib/integrations/weekly-review/types'

const session = vi.hoisted(() => ({
  pg: null as Awaited<ReturnType<typeof enterpriseFixture>> | null,
  user: '' as string | null, account: '', plan: 'enterprise', tasks: [] as (() => Promise<void>)[],
}))
vi.mock('server-only', () => ({}))
vi.mock('next/server', () => ({ after: (task: () => Promise<void>) => session.tasks.push(task) }))
vi.mock('@/lib/auth', () => {
  const getProfile = async () => session.user ? {
    id: session.user, account_id: session.account,
    accounts: { plan: session.plan, status: 'active', stripe_subscription_id: 'fixture' },
  } : null
  return { getProfile, requireAuth: getProfile }
})
vi.mock('@/lib/db', () => {
  const sql = (parts: TemplateStringsArray, ...values: unknown[]) => {
    const text = parts.reduce((out, part, i) => out + (i ? '$' + i : '') + part, '')
    return {
      text, values,
      then: (ok: (rows: unknown[]) => unknown, bad: (error: unknown) => unknown) =>
        session.pg!.query(text, values).then(result => result.rows).then(ok, bad),
    }
  }
  sql.transaction = (queries: { text: string; values: unknown[] }[]) =>
    session.pg!.transaction(async tx => {
      const results = []
      for (const query of queries) results.push((await tx.query(query.text, query.values)).rows)
      return results
    })
  return { db: () => sql }
})

export const scope = { accountId: ids.account, clientId: ids.client }
export { session }
export const pages = ['https://example.com/bags', 'https://example.com/travel']
export const settings = { pages, currency: 'HKD', simulate: true }
export const otherBrand = randomUUID()
export const editor = randomUUID()
export const period = weeklyPeriod(new Date())

export function resetActor() {
  session.tasks.length = 0
  session.user = ids.manager
  session.account = ids.account
  session.plan = 'enterprise'
  process.env.FEATURE_ENTERPRISE_OS = '1'
  process.env.FEATURE_WEEKLY_REVIEW = '1'
  process.env.FEATURE_CLOSED_LOOP_VISIBILITY = '1'
}

export async function seed(options: { sprint3?: boolean } = {}) {
  resetActor()
  const pg = session.pg = await enterpriseFixture()
  const migration = (name: string) => readFileSync('supabase/migrations/' + name + '.sql', 'utf8')
  await pg.exec(migration('041_evidence_work_items'))
  // The enterprise fixture already owns approver state. Use only the version schema from 042.
  await pg.exec(migration('042_change_set_approvals').split('create table public.account_approver_events')[0])
  await pg.exec(migration('051_work_item_sources'))
  await pg.exec(migration('069_grouped_work_operations'))
  const visibility = migration('075_visibility_revalidation_sources')
  await pg.exec(visibility.slice(visibility.indexOf('create table public.visibility_completion_events'),
    visibility.indexOf('alter table public.visibility_revalidations')))
  await pg.exec('grant select,insert on visibility_completion_events to aeo_app')
  await pg.exec(readFileSync('supabase/migrations/131_weekly_reviews.sql', 'utf8'))
  await pg.exec(readFileSync('supabase/migrations/132_weekly_review_processing.sql', 'utf8'))
  await pg.exec(migration('133_weekly_review_work'))
  if (!options.sprint3) {
    await pg.exec(migration('134_weekly_review_coordination'))
    await pg.exec(migration('135_weekly_review_automation'))
    await pg.exec(migration('136_weekly_review_management'))
    await pg.exec(migration('137_weekly_review_recovery'))
    await pg.exec(migration('138_weekly_review_planning'))
    await pg.exec(migration('139_weekly_review_evaluation'))
    await pg.exec(migration('140_weekly_review_followups'))
    await pg.exec(migration('141_weekly_review_optimisation'))
    await pg.exec(migration('142_weekly_review_acceptance'))
    await pg.exec(migration('143_weekly_review_actions'))
    await pg.exec(migration('144_weekly_review_validation'))
    await pg.exec(migration('145_weekly_review_decisions'))
    await pg.exec(migration('146_weekly_review_recalibration'))
    await pg.exec(migration('147_weekly_review_pilot_history'))
    await pg.exec(migration('148_weekly_review_pilot_reviews'))
    await pg.exec(migration('149_weekly_review_pilot_rechecks'))
    await pg.exec(migration('150_weekly_review_pilot_assignments'))
    await pg.exec(migration('151_weekly_review_pilot_operations'))
    await pg.exec(migration('152_weekly_review_pilot_coverage'))
  }
  await pg.query("insert into profiles(id,account_id,display_name) values($1,$2,'Alex Chan')", [editor, ids.account])
  await pg.query("select enterprise_set_role($1,$2,$3,'editor',0,$4,'Weekly editor')",
    [ids.account, ids.manager, editor, randomUUID()])
  await pg.exec('alter table outcome_events add column page_url text')
  await pg.query('insert into clients(id,account_id) values ($1,$2)', [otherBrand, ids.account])
  await pg.query("insert into google_connections values ($1,$2,'active')", [ids.request, ids.account])
  await seedEvidence(pg, ids.client)
  await pg.exec('set role aeo_app')
  return pg
}

export async function seedEvidence(pg: NonNullable<typeof session.pg>, clientId: string) {
  await pg.query(`insert into search_console_bindings values
    ($1,$2,$3,'sc-domain:example.com','siteOwner','example.com',false,$4::date)`, [ids.account, clientId, ids.request, period.start])
  await pg.query(`insert into search_console_daily
    select $1,$2,'property',$3::date+i,now(),case when i=0 then 0 else 80 end,
    case when i=0 then 0 else 2000 end,3 from generate_series(0,6) i`, [ids.account, clientId, period.start])
  await pg.query(`insert into outcome_events
    select $1,$2,'HKD','analytics',$3::date+i,case when i=0 then 0 else 100 end,
      case when i=0 then 0 else 3 end,case when i=0 then 0 else 152500 end,page
    from generate_series(0,6) i cross join unnest($4::text[]) page`, [ids.account, clientId, period.start, pages])
  await pg.query(`insert into ai_observations(id,account_id,client_id,finished_at,classification,classification_status,brand,
      platform,snapshot,raw_answer)
    select gen_random_uuid(),$1,$2,$3::date+i*interval '15 minutes',jsonb_build_object('brandMentioned',i<=18),
      case when i<=30 then 'classified' else 'unknown' end,'{"domain":"example.com"}',
      case when i%2=0 then 'Assistant A' else 'Assistant B' end,
      jsonb_build_object('question',(array[
        'What should I look for in a commuter bag?', 'Which bags are suitable for short trips?',
        'How do I protect my laptop in the rain?', 'What makes a backpack comfortable on long walks?',
        'What size bag fits under an airline seat?', 'Which features help keep my travel documents safe?'
      ])[i%6+1]),
      case when i<=18 then 'Example Brand offers a compact travel range.'
        when i<=30 then (array[
          'Look for lightweight fabric, a padded laptop pocket and a secure zip.',
          'A small duffel with a separate shoe compartment works well for a weekend away.',
          'Choose a waterproof shell or add a rain cover and a sealed sleeve.',
          'A ventilated back panel and adjustable shoulder straps help distribute the load.',
          'Check your airline’s personal item dimensions before choosing a compact daypack.',
          'A hidden pocket against the back panel keeps a passport close and out of sight.'
        ])[i%6+1]
        else 'There is not enough information to compare the available options.' end
    from generate_series(1,32) i`, [ids.account, clientId, period.end])
}

export async function report(decision: 'approved' | 'rejected' | null = 'approved', clientId = ids.client): Promise<Release> {
  const brand = { ...scope, clientId }
  const artifact = await createExecutiveReport(brand, ids.manager, period, 'en')
  const artifactId = String(artifact.id)
  if (decision) await decideEnterpriseArtifact(brand, ids.admin, {
    artifactId, decision, reason: 'Checked weekly evidence', requestId: randomUUID(),
  })
  return { artifactId, hash: String(artifact.content_hash) }
}

export const path = '/api/dashboard/clients/' + ids.client + '/weekly-review'
export function route(request: Request, clientId = ids.client) {
  return (request.method === 'GET' ? GET : POST)(request, { params: Promise.resolve({ clientId }) })
}
export function call(body?: object, release?: Release, clientId = ids.client, adapter?: ReviewAdapter | null) {
  const request = new Request('http://localhost' + path + (release ? '?' + new URLSearchParams(release) : ''), body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {})
  return adapter === undefined ? route(request, clientId) : weeklyRequest(clientId, request, adapter)
}
