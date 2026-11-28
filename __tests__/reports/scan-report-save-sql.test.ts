import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { ACCOUNT, CLIENT, MEMBER, reportDatabase } from '../monthly-report/sql-fixture'
import { POST } from '@/app/api/clients/[clientId]/reports/route'
import { parseClientReportSnapshot } from '@/lib/reports/client-dto'
import { buildScanEvidence, CHECK_VERSIONS, describeEvidenceUrl } from '@/lib/scan-evidence'

let pg: PGlite
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ getProfile: async () => ({
  id: MEMBER, account_id: ACCOUNT, accounts: { plan: 'pro', status: 'active', stripe_subscription_id: 'sub_fixture' },
}) }))
vi.mock('@/lib/db', () => ({ db: () => async (parts: TemplateStringsArray, ...values: unknown[]) => {
  const text = parts.reduce((sql, part, i) => sql + (i ? `$${i}` : '') + part, '')
  return (await pg.query(text, values)).rows
} }))

beforeAll(async () => {
  pg = await reportDatabase()
  await pg.exec(`alter table scans add grade text, add results jsonb;
    create table agent_recommendations(id uuid primary key default gen_random_uuid(), scan_id uuid, category text,
      platform text default 'native', priority text, recommendation text, impact_score int, unique(scan_id, platform, category))`)
})
beforeEach(async () => { await pg.exec('begin') })
afterEach(async () => { await pg.exec('rollback') })
afterAll(async () => { await pg?.close() })

async function scan(createdAt: string, score: number, blocked = false) {
  const url = 'https://bakery.example'
  const evidence = buildScanEvidence({ requestedUrl: url, evaluatedUrl: url, industry: null, region: null, sitemapSource: 'fetched',
    checks: Object.fromEntries(Object.keys(CHECK_VERSIONS).map(key => [key, { collection: 'complete', assessment: 'pass' }])),
    observations: [{ check: 'page', httpStatus: blocked ? 403 : 200, collection: blocked ? 'blocked' : 'complete', target: describeEvidenceUrl(url) }],
  })
  const result = await pg.query<{ id: string }>(`insert into scans(account_id, client_id, domain, score, grade, results, created_at)
    values ($1, $2, 'bakery.example', $3, 'A', $4, $5) returning id`, [ACCOUNT, CLIENT, score, JSON.stringify({ evidence }), createdAt])
  return result.rows[0].id
}

function post(scanId: string) {
  const request = new Request('http://localhost/reports', { method: 'POST', body: JSON.stringify({ scanId, locale: 'en' }) })
  return POST(request, { params: Promise.resolve({ clientId: CLIENT }) })
}

it('saves a reviewable draft when two prior scans share a millisecond and the latest attempt was blocked', async () => {
  await scan('2026-11-01T02:00:00.123102Z', 80)
  const baseline = await scan('2026-11-01T02:00:00.123706Z', 85)
  const blocked = await scan('2026-11-02T00:00:00Z', 0, true)
  const current = await scan('2026-11-03T00:00:00Z', 90)
  await pg.query(`insert into agent_recommendations(scan_id, category, priority, recommendation, impact_score) values
    ($1,'minor A','low','A',3), ($1,'minor B','low','B',2), ($1,'minor C','low','C',1),
    ($1,'urgent','high','D',1), ($1,'medium','medium','E',8), ($1,'another medium','medium','F',3)`, [current])
  const response = await post(current)
  expect(response.status).toBe(201)
  const snapshot = parseClientReportSnapshot((await response.json()).reviewArtifact.snapshot)
  expect(snapshot?.score).toMatchObject({ previous: 85, delta: 5 })
  expect(snapshot?.trend?.map(point => point.score)).toEqual([85, 90])
  expect(snapshot?.priorityFixes.slice(0, 3).map(fix => fix.title)).toEqual(['urgent', 'medium', 'another medium'])
  expect((await post(blocked)).status).toBe(400)
  const versions = await pg.query<{ previous_scan_id: string; snapshot: unknown }>('select previous_scan_id, snapshot from client_report_versions')
  expect(versions.rows).toHaveLength(1)
  expect(versions.rows[0].previous_scan_id).toBe(baseline)
  expect(parseClientReportSnapshot(versions.rows[0].snapshot)).toEqual(snapshot)
})

it('finds the nearest verified comparison and seven distinct trend points beyond the first 25 candidates', async () => {
  for (let day = 1; day <= 6; day++) await scan(`2026-11-0${day}T00:00:00Z`, 70 + day)
  const baseline = await scan('2026-11-08T00:00:00.456780Z', 85)
  // A cursor rounded to milliseconds would jump over the baseline, nine
  // microseconds before the batch of malformed rows.
  await pg.query(`insert into scans(account_id, client_id, domain, score, grade, results, created_at)
    select account_id, client_id, domain, 80, grade, results, '2026-11-08T00:00:00.456222Z'
    from scans cross join generate_series(1, 30) where id = $1`, [baseline])
  await pg.query(`insert into scans(account_id, client_id, domain, score, grade, results, created_at)
    select account_id, client_id, domain, 81, grade, '{"evidence":{"completedPages":1}}', '2026-11-08T00:00:00.456789Z'
    from scans cross join generate_series(1, 30) where id = $1`, [baseline])
  const response = await post(await scan('2026-11-09T00:00:00Z', 90))
  expect(response.status).toBe(201)
  const snapshot = parseClientReportSnapshot((await response.json()).reviewArtifact.snapshot)
  expect(snapshot?.score.previous).toBe(85)
  expect(snapshot?.trend?.map(point => point.score)).toEqual([71, 72, 73, 74, 75, 76, 85, 90])
  expect((await pg.query('select previous_scan_id from client_report_versions')).rows).toEqual([{ previous_scan_id: baseline }])
})

it('saves readable multiline recommendations and skips unusable stored rows', async () => {
  const current = await scan('2026-11-03T00:00:00Z', 90)
  await pg.query(`insert into agent_recommendations(scan_id, category, priority, recommendation, impact_score) values
    ($1,'blank','high','  ',10), ($1,'control','high',$2,9), ($1,'c1_robots','medium',$3,8)`,
    [current, 'bad\u0001text', 'Check the crawl rules.\r\nThen update the file.'])
  const response = await post(current)
  expect(response.status).toBe(201)
  const snapshot = parseClientReportSnapshot((await response.json()).reviewArtifact.snapshot)
  expect(snapshot?.priorityFixes.map(fix => fix.nextStep)).toEqual(['Check the crawl rules. Then update the file.'])
})

it('keeps distinct actions for a shared check and collapses repeated wording across platforms', async () => {
  const current = await scan('2026-11-03T00:00:00Z', 90)
  await pg.query(`insert into agent_recommendations(scan_id, platform, category, priority, recommendation, impact_score) values
    ($1,'one','c1_robots','high','Update the blocked path.',9),
    ($1,'two','c1_robots','high','Review the bot directive.',8),
    ($1,'three','c1_robots','medium','Update the blocked path.',4)`, [current])
  const response = await post(current)
  expect(response.status).toBe(201)
  const snapshot = parseClientReportSnapshot((await response.json()).reviewArtifact.snapshot)
  expect(snapshot?.priorityFixes.map(fix => fix.nextStep)).toEqual(['Update the blocked path.', 'Review the bot directive.'])
})
