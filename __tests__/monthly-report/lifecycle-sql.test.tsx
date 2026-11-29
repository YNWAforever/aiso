import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { ACCOUNT, OTHER_ACCOUNT, MEMBER, CLIENT, FOREIGN_CLIENT, SECOND_CLIENT, ITEM, VERSION, reportDatabase } from './sql-fixture'
import en from '@/messages/en.json'
import zh from '@/messages/zh-HK.json'

const h = vi.hoisted(() => ({
  pg: null as PGlite | null, accountId: '', fail: false,
  beforePublish: null as null | (() => Promise<void>),
  beforeRevoke: null as null | (() => Promise<void>),
  beforeDraftWrite: null as null | (() => Promise<void>),
  beforeReview: null as null | (() => Promise<void>),
  calls: [] as string[],
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/security/durable-rate-limit', async original => ({
  ...await original<typeof import('@/lib/security/durable-rate-limit')>(),
  consumeFromNeon: async () => ({ allowed: true, remaining: 9, resetAt: Date.now() + 60_000 }),
}))
vi.mock('@/lib/auth', () => ({ getProfile: async () => ({
  id: '20000000-0000-4000-8000-000000000001', account_id: h.accountId,
  accounts: { plan: 'pro', status: 'active', stripe_subscription_id: 'sub_fixture' },
}) }))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))
vi.mock('@/lib/db', async () => {
  const { databaseFailure } = await vi.importActual<typeof import('@/lib/db')>('@/lib/db')
  type Query = { text: string; values: unknown[] }
  async function beforeQueries(queries: Query[]) {
    h.calls.push(...queries.map(query => query.text))
    if (h.fail) throw databaseFailure({ code: '08006', message: 'PRIVATE_DATABASE_SENTINEL' })
    if (queries.some(query => query.text.includes('public.publish_client_report_latest')) && h.beforePublish) {
      const hook = h.beforePublish
      h.beforePublish = null
      await hook()
    }
    if (queries.some(query => query.text.includes('public.revoke_client_report')) && h.beforeRevoke) {
      const hook = h.beforeRevoke
      h.beforeRevoke = null
      await hook()
    }
    if (queries.some(query => query.text.includes('insert into client_report_reviews')) && h.beforeReview) {
      const hook = h.beforeReview
      h.beforeReview = null
      await hook()
    }
    if (queries.some(query => /public\.(?:create_monthly_client_report_with_version|append_monthly_client_report_version)/.test(query.text)) && h.beforeDraftWrite) {
      const hook = h.beforeDraftWrite
      h.beforeDraftWrite = null
      await hook()
    }
  }
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.reduce((out, part, index) => out + (index ? `$${index}` : '') + part, '')
    async function run() {
      await beforeQueries([{ text, values }])
      try { return (await h.pg!.query(text, values)).rows } catch (error) { throw databaseFailure(error) }
    }
    return { text, values, then: (resolve: (rows: unknown[]) => unknown, reject: (error: unknown) => unknown) => run().then(resolve, reject) }
  }
  sql.transaction = async (queries: Query[]) => {
    await beforeQueries(queries)
    try {
      return await h.pg!.transaction(async tx => {
        const results = []
        for (const query of queries) results.push((await tx.query(query.text, query.values)).rows)
        return results
      })
    } catch (error) { throw databaseFailure(error) }
  }
  return { db: () => sql }
})

import { GET, POST as SAVE } from '@/app/api/clients/[clientId]/months/[month]/report/route'
import { POST as PUBLISH } from '@/app/api/clients/[clientId]/months/[month]/report/publish/route'
import { POST as REVOKE } from '@/app/api/clients/[clientId]/months/[month]/report/revoke/route'
import { POST as REVIEW } from '@/app/api/public/monthly-reports/review/route'
import PublicReportPage from '@/app/[lang]/r/[slug]/page'
import { loadMonthlyReport, appendMonthlyReport, publishMonthlyReport, revokeMonthlyReport } from '@/lib/monthly-report/store'
import { listClientReports, loadOwnedClientReport, resolvePublicClientReport } from '@/lib/reports/store'
import { resolvePublishedMonthlyReport, resolveReviewMonthlyReport } from '@/lib/monthly-report/public'
import { monthlyReviewLink, readReviewState } from '@/lib/monthly-report/review'
import { signReportShare } from '@/lib/reports/share'
import { buildMonthlyReportSnapshot } from '@/lib/monthly-report/snapshot'
import { readBrandMonth, readMonthPulseWeeks } from '@/lib/brand-month/store'
import { loadMonthlyReviewTarget, loadOpenWorkItems, recordMonthlyReviewDecision } from '@/lib/monthly-report/store'
import { loadObservationDetail, loadObservationSnapshot } from '@/lib/observations/store'
import { parseObservationQuery } from '@/lib/observations/query'
import { periodOf } from '@/lib/brand-month/period'
import { buildClientReportSnapshot } from '@/lib/reports/snapshot'
import { buildScanEvidence } from '@/lib/scan-evidence'

const ctx = (clientId = CLIENT) => ({ params: Promise.resolve({ clientId, month: '2026-10' }) })
const request = (body?: unknown) => new Request('http://localhost/fixture', { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) })
const save = (locale = 'en', narrative?: string, clientId = CLIENT) => SAVE(request({ locale, ...(narrative ? { narrative } : {}) }), ctx(clientId))
const publish = (versionId: string, clientId = CLIENT) => PUBLISH(request({ versionId }), ctx(clientId))
const load = () => loadMonthlyReport(ACCOUNT, CLIENT, '2026-10-01')
const q = async <T extends Record<string, unknown> = Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await h.pg!.query<T>(text, values)).rows
const linkInput = (link: string) => {
  const url = new URL(link)
  return { slug: url.pathname.split('/').at(-1)!, version: url.searchParams.get('v')!, signature: url.searchParams.get('s')! }
}
const publicPage = async (link: string, lang = 'en') => {
  const input = linkInput(link)
  const page = await PublicReportPage({
    params: Promise.resolve({ lang, slug: input.slug }),
    searchParams: Promise.resolve({ v: input.version, s: input.signature }),
  })
  return renderToStaticMarkup(<NextIntlClientProvider locale={lang} messages={lang === 'en' ? en : zh} timeZone="UTC">{page}</NextIntlClientProvider>)
}
const share = async () => {
  const response = await publish((await load())!.versionId)
  expect(response.status).toBe(200)
  return (await response.json()).shareUrl as string
}
const SIGNING_KEY = 'isolated-c2-test-signing-key-with-no-real-value'
const APP_URL = 'https://fixture.example'

beforeAll(async () => { h.pg = await reportDatabase() })
afterAll(async () => { await h.pg?.close() })
beforeEach(async () => {
  vi.stubEnv('REPORT_SHARE_SECRET', SIGNING_KEY)
  vi.stubEnv('NEXT_PUBLIC_APP_URL', APP_URL)
  h.accountId = ACCOUNT; h.fail = false; h.beforePublish = null; h.beforeRevoke = null; h.beforeDraftWrite = null; h.beforeReview = null; h.calls = []
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await h.pg!.exec(`truncate client_report_versions, client_reports cascade;
    truncate brand_month_snapshots, work_item_delivery_events, evidence_work_items, pulse_metrics, pulse_item_attempts, pulse_run_items, pulse_runs cascade`)
})

describe('C2 isolated route + PostgreSQL lifecycle (simulated integration, no browser)', () => {
  it.each(['en', 'zh-HK'])('counts recorded Google searches and keeps the published version after a retest in %s', async locale => {
    const messages = (locale === 'en' ? en : zh).monthlyReport
    expect((await save(locale)).status).toBe(201)
    expect((await load())?.snapshot.aiOverview).toEqual({ shown: 0, recorded: 0 })
    expect(await publicPage(await share())).toContain(messages.aio_no_searches)

    // A canonical decline takes precedence even when a legacy answer exists for the same prompt and week.
    const [canonical] = await q(`insert into pulse_runs(account_id, client_id, scan_week, purpose) values ($1,$2,'2026-10-05','canonical') returning id`, [ACCOUNT, CLIENT])
    const [item] = await q('insert into pulse_run_items(account_id, client_id, run_id, prompt_snapshot_id) values ($1,$2,$3,$4) returning id', [ACCOUNT, CLIENT, canonical.id, ITEM])
    await q(`insert into pulse_metrics(client_id, run_item_id, prompt_id, collection_outcome, raw_answer) values
      ($1, null, $2, 'answered', 'Legacy overview'), ($1, $3, $2, 'declined', null),
      ($1, null, $4, 'declined', null), ($5, null, $2, 'answered', 'Foreign overview')`, [CLIENT, ITEM, item.id, VERSION, FOREIGN_CLIENT])
    expect((await save(locale)).status).toBe(201)
    const saved = (await load())!
    expect(saved.snapshot.aiOverview).toEqual({ shown: 0, recorded: 2 })
    const link = await share()
    const select = (params: string) => loadObservationSnapshot(ACCOUNT, CLIENT, parseObservationQuery(new URLSearchParams(params)))
    expect(await select('v=2&result=no_overview')).toMatchObject({ schemaVersion: 2,
      counts: { recordedRows: 2, successfulRows: 0, incompleteRows: 0, noOverviewRows: 2 },
      items: [ { result: 'no_overview', brandMentioned: null }, { result: 'no_overview', brandMentioned: null } ] })
    const context = { locationCode: 2344, languageCode: 'zh-TW' }
    await q(`insert into pulse_item_attempts(id,item_id,client_id,account_id,search_evidence) values ($1,$2,$3,$4,$5)`,
      [VERSION, item.id, CLIENT, ACCOUNT, JSON.stringify({ requested: 'native', execution: 'unknown', basis: 'request-only', aioContext: context })])
    await q('update pulse_run_items set accepted_attempt_id=$1, snapshot=$2 where id=$3',
      [VERSION, JSON.stringify({ question: 'Sources?', market: 'HK', language: 'zh-HK', aioContext: { locationCode: 2158, languageCode: 'en' } }), item.id])
    const sample = (await select('v=2&result=no_overview'))!.items.find(entry => entry.promptId === ITEM)!
    expect(sample).toMatchObject({ aioContext: context, market: null })
    const detail = await loadObservationDetail(ACCOUNT, CLIENT, sample.id, String(canonical.id), 2)
    expect(detail).toMatchObject({ result: 'no_overview', aioContext: context, rawAnswer: null })
    expect(detail?.limitations).not.toContain('market-unrecorded')
    expect((await loadObservationDetail(ACCOUNT, CLIENT, sample.id))?.searchEvidence).not.toHaveProperty('aioContext')
    expect((await select('v=2&mention=absent'))?.items).toEqual([])
    expect((await select('v=2&result=incomplete'))?.items).toEqual([])
    expect((await select(''))?.counts).toEqual({ recordedRows: 3, successfulRows: 0, incompleteRows: 3 })
    const [retest] = await q(`insert into pulse_runs(account_id, client_id, scan_week, purpose) values ($1,$2,'2026-10-05','retest') returning id`, [ACCOUNT, CLIENT])
    const [attempt] = await q('insert into pulse_run_items(account_id, client_id, run_id, prompt_snapshot_id) values ($1,$2,$3,$4) returning id', [ACCOUNT, CLIENT, retest.id, ITEM])
    await q(`insert into pulse_metrics(client_id,run_item_id,prompt_id,raw_answer,classification_status,brand_mentioned)
      values ($1,$2,$3,'Retested overview','classified',false)`, [CLIENT, attempt.id, ITEM])
    expect((await select(`v=2&run=${retest.id}&mention=absent`))?.items).toHaveLength(1)
    expect((await select('v=2&mention=absent'))?.items).toEqual([])
    await q(`insert into pulse_metrics(client_id, prompt_id, raw_answer) values ($1,gen_random_uuid(),'Newly recorded search')`, [CLIENT])
    expect((await save(locale)).status).toBe(201)
    expect((await load())?.snapshot.aiOverview).toEqual({ shown: 1, recorded: 3 })
    expect((await resolvePublishedMonthlyReport(linkInput(link)))?.report.aiOverview).toEqual(saved.snapshot.aiOverview)
    expect(await publicPage(link)).toContain(messages.aio_coverage.replace('{recorded}', '2').replace('{shown}', '0'))
  })

  it.each(['en', 'zh-HK'])('drafts stored evidence, publishes, reads without editing, and revokes in %s', async locale => {
    await q(`insert into evidence_work_items(id, account_id, client_id, title, operation_status, created_at)
      values ($1, $2, $3, 'Stored FAQ delivery', 'done', '2026-10-05')`, [ITEM, ACCOUNT, CLIENT])
    await q(`insert into work_item_delivery_events(account_id, client_id, work_item_id, version_id, kind, provenance, recorded_at)
      values ($1, $2, $3, $4, 'attest', 'verified_live', '2026-10-06T01:00:00Z')`, [ACCOUNT, CLIENT, ITEM, VERSION])
    const figures = { version: 1, scan: { state: 'none' }, pulse: { state: 'none' },
      search: { state: 'ok', from: '2026-09-03', through: '2026-09-30', days: 2, clicks: 17, impressions: 241 } }
    await q(`insert into brand_month_snapshots(account_id, client_id, month, kind, as_of, figures)
      values ($1, $2, '2026-10-01', 'opening', '2026-09-30T16:00:00Z', $3::jsonb)`, [ACCOUNT, CLIENT, JSON.stringify(figures)])
    expect((await save(locale)).status).toBe(201)
    const draft = (await load())!
    expect(draft.snapshot.delivered.verifiedLive).toEqual([{ title: 'Stored FAQ delivery', recordedAt: '2026-10-06T01:00:00.000Z', versionId: VERSION }])
    expect(draft.snapshot.delivered.selfReported).toEqual([])
    const [source] = await q<{ figures: typeof figures }>('select figures from brand_month_snapshots where account_id = $1 and client_id = $2', [ACCOUNT, CLIENT])
    expect(draft.snapshot.search.opening).toEqual(source.figures.search)
    expect(draft.snapshot.search.closing).toEqual({ state: 'not_recorded' })
    expect(draft.snapshot.visibility.state).toBe('not_enough_data')
    expect(draft.snapshot.executiveSummary).toContain(locale === 'en' ? '1 change verified live and 0 self-reported' : '\u5df2\u4e0a\u7dda\u6838\u5be6 1')
    const link = await share()
    expect(new URL(link).pathname).toMatch(new RegExp(`^/${locale}/r/`))
    const publicReport = (await resolvePublishedMonthlyReport(linkInput(link)))!
    expect(publicReport.report.search.opening).toEqual(source.figures.search)
    expect(publicReport.report.delivered.verifiedLive[0].versionId).toBe('0')
    const html = await publicPage(link, locale === 'en' ? 'zh-HK' : 'en')
    expect(html).toContain(`lang="${locale}"`)
    expect(html).toContain('Stored FAQ delivery')
    expect(html).toContain('241')
    expect(html).toContain(locale === 'en' ? '2 of 28 days with data' : '28 天中有 2 天有數據')
    expect(html).toContain(locale === 'en' ? 'Not recorded' : '\u672a\u8a18\u9304')
    for (const privateValue of [ACCOUNT, CLIENT, VERSION, draft.versionId, '<form', '<textarea', 'contenteditable', '/api/clients/']) {
      expect(html).not.toContain(privateValue)
    }
    const [stored] = await q('select published_version_id, latest_version_id, view_count::int as views from client_reports where account_id = $1', [ACCOUNT])
    expect(stored).toEqual({ published_version_id: draft.versionId, latest_version_id: draft.versionId, views: 1 })
    expect((await REVOKE(request(), ctx())).status).toBe(200)
    expect(await resolvePublishedMonthlyReport(linkInput(link))).toBeNull()
    await expect(publicPage(link)).rejects.toThrow('NEXT_NOT_FOUND')
  })

  it('includes later-recorded figures only when a new version is saved', async () => {
    const narrative = 'Keep this existing summary.'
    expect((await save('en', narrative)).status).toBe(201)
    const oldShare = await share()
    const closing = { state: 'ok', from: '2026-10-04', through: '2026-10-31', days: 28, clicks: 24, impressions: 300 }
    const figures = { version: 1, scan: { state: 'none' }, pulse: { state: 'none' }, search: closing }
    await q(`insert into brand_month_snapshots(account_id, client_id, month, kind, as_of, figures)
      values ($1, $2, '2026-10-01', 'closing', '2026-10-31T16:00:00Z', $3::jsonb)`, [ACCOUNT, CLIENT, JSON.stringify(figures)])

    expect((await load())?.snapshot.search.closing).toEqual({ state: 'not_recorded' })
    expect((await save('en', narrative)).status).toBe(201)
    expect((await load())?.snapshot).toMatchObject({ executiveSummary: narrative, search: { closing } })
    expect((await resolvePublishedMonthlyReport(linkInput(oldShare)))?.report.search.closing).toEqual({ state: 'not_recorded' })
    const newShare = await share()
    expect((await resolvePublishedMonthlyReport(linkInput(newShare)))?.report.search.closing).toEqual(closing)
  })

  it('keeps scan rows in scan list/detail/public paths and monthly rows in monthly paths', async () => {
    expect((await save()).status).toBe(201)
    const monthly = (await load())!
    const [scan] = await q<{ id: string; public_slug: string }>(
      `insert into client_reports(account_id, client_id) values ($1, $2) returning id, public_slug`, [ACCOUNT, CLIENT])
    const scanSnapshot = buildClientReportSnapshot({
      locale: 'en', branding: monthly.snapshot.branding, client: monthly.snapshot.client,
      currentScan: { accountId: ACCOUNT, domain: 'bakery.example', score: 72, grade: 'B', createdAt: '2026-10-06T01:00:00.000Z',
        results: { evidence: buildScanEvidence({ requestedUrl: 'https://bakery.example', evaluatedUrl: 'https://bakery.example',
          industry: null, region: null, sitemapSource: null, checks: {},
          observations: [{ check: 'page', collection: 'complete', httpStatus: 200,
            target: { origin: 'https://bakery.example' }, provenance: 'validated-fetch' }] }) } },
      previousScan: null, recommendations: [],
    })
    const [version] = await q<{ id: string }>(`insert into client_report_versions(report_id, account_id, client_id,
      version_number, locale, executive_summary, snapshot_schema_version, snapshot)
      values ($1, $2, $3, 1, 'en', 'Unchanged scan fixture', 1, $4::jsonb) returning id`, [scan.id, ACCOUNT, CLIENT, JSON.stringify(scanSnapshot)])
    await q(`update client_reports set latest_version_id = $1, published_version_id = $1, status = 'published', published_at = now()
      where id = $2 and account_id = $3`, [version.id, scan.id, ACCOUNT])
    const scanLink = `https://fixture.example/en/r/${scan.public_slug}?v=1&s=${signReportShare({ slug: scan.public_slug, shareVersion: 1 })}`
    const scanHtml = await publicPage(scanLink)
    expect(scanHtml).toContain('72')
    const scanBefore = await resolvePublicClientReport({ publicSlug: scan.public_slug, shareVersion: 1 })
    const monthlyLink = await share()
    expect((await listClientReports({ accountId: ACCOUNT, clientId: CLIENT })).map(r => r.id)).toEqual([scan.id])
    expect(await loadOwnedClientReport({ accountId: ACCOUNT, clientId: CLIENT, reportId: monthly.reportId })).toBeNull()
    expect(await loadOwnedClientReport({ accountId: ACCOUNT, clientId: CLIENT, reportId: scan.id })).not.toBeNull()
    expect(await resolvePublicClientReport({ publicSlug: linkInput(monthlyLink).slug, shareVersion: 1 })).toBeNull()
    expect(await resolvePublicClientReport({ publicSlug: scan.public_slug, shareVersion: 1, kind: 'monthly' })).toBeNull()
    expect(await resolvePublishedMonthlyReport({ slug: scan.public_slug, version: '1',
      signature: signReportShare({ slug: scan.public_slug, shareVersion: 1 }) })).toBeNull()
    await REVOKE(request(), ctx())
    expect(await resolvePublicClientReport({ publicSlug: scan.public_slug, shareVersion: 1 })).toEqual(scanBefore)
    expect(await publicPage(scanLink)).toBe(scanHtml)
  })

  it('denies another account and another brand without changing the owned report', async () => {
    await save()
    const draft = (await load())!
    const before = await q('select to_jsonb(r) as row from client_reports r')
    h.accountId = OTHER_ACCOUNT
    for (const response of [await save(), await publish(draft.versionId), await REVOKE(request(), ctx())]) {
      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({ error: 'Not found' })
    }
    expect((await (await GET(request(), ctx())).json()).report).toBeNull()
    h.accountId = ACCOUNT
    expect((await save('en', undefined, FOREIGN_CLIENT)).status).toBe(404)
    expect((await publish(draft.versionId, FOREIGN_CLIENT)).status).toBe(404)
    await expect(publishMonthlyReport({ accountId: OTHER_ACCOUNT, clientId: CLIENT, reportId: draft.reportId,
      reviewedVersionId: draft.versionId })).rejects.toThrow('CLIENT_REPORT_NOT_FOUND')
    await expect(revokeMonthlyReport({ accountId: OTHER_ACCOUNT, clientId: CLIENT, reportId: draft.reportId })).rejects.toThrow('CLIENT_REPORT_NOT_FOUND')
    expect(await q('select to_jsonb(r) as row from client_reports r')).toEqual(before)
  })

  it('isolates reads, publication and revocation between two brands in the same account', async () => {
    expect((await save('en', 'First brand public narrative.')).status).toBe(201)
    const first = (await load())!
    const firstLink = await share()
    const rows = () => q('select to_jsonb(r) as row from client_reports r where account_id = $1 order by client_id', [ACCOUNT])
    const firstPublished = await rows()
    expect(await loadMonthlyReport(ACCOUNT, SECOND_CLIENT, '2026-10-01')).toBeNull()
    const empty = await GET(request(), ctx(SECOND_CLIENT))
    expect(empty.status).toBe(200)
    expect(await empty.json()).toEqual({ report: null })
    for (const response of [await publish(first.versionId, SECOND_CLIENT), await REVOKE(request(), ctx(SECOND_CLIENT))]) {
      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({ error: 'Not found' })
    }
    expect(await rows()).toEqual(firstPublished)

    expect((await save('zh-HK', 'Second brand public narrative.', SECOND_CLIENT)).status).toBe(201)
    const second = (await loadMonthlyReport(ACCOUNT, SECOND_CLIENT, '2026-10-01'))!
    expect(second.reportId).not.toBe(first.reportId)
    const secondPublish = await publish(second.versionId, SECOND_CLIENT)
    expect(secondPublish.status).toBe(200)
    const secondLink = (await secondPublish.json()).shareUrl as string
    const before = await rows()
    const versionsBefore = await q('select to_jsonb(v) as row from client_report_versions v where account_id = $1 order by id', [ACCOUNT])
    for (const [clientId, wrongReport] of [[CLIENT, second], [SECOND_CLIENT, first]] as const) {
      const response = await publish(wrongReport.versionId, clientId)
      expect(response.status).toBe(409)
      expect(await response.json()).toEqual({ error: 'STALE_VERSION' })
      await expect(publishMonthlyReport({ accountId: ACCOUNT, clientId, reportId: wrongReport.reportId,
        reviewedVersionId: wrongReport.versionId })).rejects.toThrow('CLIENT_REPORT_NOT_FOUND')
      await expect(revokeMonthlyReport({ accountId: ACCOUNT, clientId, reportId: wrongReport.reportId }))
        .rejects.toThrow('CLIENT_REPORT_NOT_FOUND')
    }
    for (const [clientId, report, name, narrative] of [
      [CLIENT, first, 'Fixture Bakery', 'First brand public narrative.'],
      [SECOND_CLIENT, second, 'Second brand', 'Second brand public narrative.'],
    ] as const) {
      const response = await GET(request(), ctx(clientId))
      expect(response.status).toBe(200)
      expect((await response.json()).report).toMatchObject({ reportId: report.reportId,
        versionId: report.versionId, snapshot: { client: { name }, executiveSummary: narrative } })
    }
    expect(await rows()).toEqual(before)
    expect(await q('select to_jsonb(v) as row from client_report_versions v where account_id = $1 order by id', [ACCOUNT])).toEqual(versionsBefore)
    expect((await resolvePublishedMonthlyReport(linkInput(firstLink)))!.report.executiveSummary).toBe('First brand public narrative.')
    expect((await resolvePublishedMonthlyReport(linkInput(secondLink)))!.report.executiveSummary).toBe('Second brand public narrative.')
    expect((await REVOKE(request(), ctx(SECOND_CLIENT))).status).toBe(200)
    expect((await rows()).filter((r) => (r.row as { client_id: string }).client_id === CLIENT)).toEqual(firstPublished)
    expect(await resolvePublishedMonthlyReport(linkInput(secondLink))).toBeNull()
    expect((await resolvePublishedMonthlyReport(linkInput(firstLink)))!.report.executiveSummary).toBe('First brand public narrative.')
  })

  describe.each(['initial publish', 'republish'])('%s configuration failures', mode => {
    it.each([
      ['HTTP origin', 'NEXT_PUBLIC_APP_URL', 'http://fixture.example'],
      ['malformed origin', 'NEXT_PUBLIC_APP_URL', 'not-a-url'],
      ['credentialed origin', 'NEXT_PUBLIC_APP_URL', 'https://fixture:synthetic@fixture.example'],
      ['origin with path', 'NEXT_PUBLIC_APP_URL', 'https://fixture.example/path'],
      ['origin with query', 'NEXT_PUBLIC_APP_URL', 'https://fixture.example/?fixture=1'],
      ['origin with fragment', 'NEXT_PUBLIC_APP_URL', 'https://fixture.example/#fixture'],
      ['missing signing key', 'REPORT_SHARE_SECRET', undefined],
      ['empty signing key', 'REPORT_SHARE_SECRET', ''],
      ['short signing key', 'REPORT_SHARE_SECRET', 'k'.repeat(31)],
    ] as const)('leaves publication and public content unchanged with %s', async (_label, variable, value) => {
      expect((await save('en', 'Old public narrative.')).status).toBe(201)
      const first = (await load())!
      const oldLink = mode === 'republish' ? await share() : null
      const link = oldLink ?? `${APP_URL}/en/r/${first.publicSlug}?v=${first.shareVersion}&s=${signReportShare({
        slug: first.publicSlug, shareVersion: first.shareVersion,
      })}`
      if (oldLink) expect((await save('zh-HK', 'Replacement draft narrative.')).status).toBe(201)
      const reviewed = (await load())!
      const before = await q('select to_jsonb(r) as row from client_reports r where account_id = $1 and client_id = $2', [ACCOUNT, CLIENT])
      vi.stubEnv(variable, value)
      h.calls = []
      const response = await publish(reviewed.versionId)
      expect(response.status).toBe(503)
      expect(response.headers.get('Cache-Control')).toBe('no-store')
      expect(await response.json()).toEqual({ error: 'MONTHLY_REPORT_UNAVAILABLE' })
      expect.soft(await q('select to_jsonb(r) as row from client_reports r where account_id = $1 and client_id = $2', [ACCOUNT, CLIENT])).toEqual(before)
      expect.soft(h.calls.some(text => text.includes('public.publish_client_report_latest'))).toBe(false)
      vi.stubEnv('REPORT_SHARE_SECRET', SIGNING_KEY)
      vi.stubEnv('NEXT_PUBLIC_APP_URL', APP_URL)
      const resolved = await resolvePublishedMonthlyReport(linkInput(link))
      if (oldLink) {
        expect.soft(resolved?.report.executiveSummary).toBe('Old public narrative.')
        const html = await publicPage(oldLink)
        expect.soft(html).toContain('Old public narrative.')
        expect.soft(html).not.toContain('Replacement draft narrative.')
      } else {
        expect.soft(resolved).toBeNull()
        await expect(publicPage(link)).rejects.toThrow('NEXT_NOT_FOUND')
      }
    })
  })

  it('captures valid URL and signing configuration before the publication mutation', async () => {
    expect((await save()).status).toBe(201)
    h.beforePublish = async () => {
      vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://fixture.example')
      vi.stubEnv('REPORT_SHARE_SECRET', 'short-fixture-key')
    }
    const response = await publish((await load())!.versionId)
    expect(response.status).toBe(200)
    const { shareUrl } = await response.json()
    expect(new URL(shareUrl).origin).toBe(APP_URL)
    vi.stubEnv('REPORT_SHARE_SECRET', SIGNING_KEY)
    vi.stubEnv('NEXT_PUBLIC_APP_URL', APP_URL)
    expect((await resolvePublishedMonthlyReport(linkInput(shareUrl)))!.report.executiveSummary).toBe((await load())!.snapshot.executiveSummary)
  })

  it('repeating a publish preserves both the share link and the original publication date', async () => {
    await save('en', 'Published summary.')
    const link = await share()
    const report = (await load())!
    await q(`update client_reports set published_at = '2026-10-31T16:00:00Z' where account_id = $1 and id = $2`, [ACCOUNT, report.reportId])
    const before = await resolvePublishedMonthlyReport(linkInput(link))
    expect(await share()).toBe(link)
    expect((await resolvePublishedMonthlyReport(linkInput(link)))?.publishedAt).toBe(before?.publishedAt)
  })

  it.each([false, true])('rejects withdrawal after a newer publication at the same link (%s)', async raced => {
    await save('en', 'First published summary.')
    const link = await share()
    const current = (await load())!
    const update = async () => {
      expect((await save('en', 'Newly published summary.')).status).toBe(201)
      expect(await share()).toBe(link)
    }
    if (raced) h.beforeRevoke = update
    else await update()
    const response = await REVOKE(request({ publishedVersionId: current.publishedVersionId, shareVersion: current.shareVersion }), ctx())
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'SHARING_CHANGED' })
    expect((await resolvePublishedMonthlyReport(linkInput(link)))?.report.executiveSummary).toBe('Newly published summary.')
  })

  it('does not reopen sharing from a publish request overtaken by a revoke', async () => {
    await save('en', 'First published summary.')
    const link = await share()
    await save('en', 'Ready for review.')
    const current = (await load())!
    h.beforePublish = async () => { expect((await REVOKE(request(), ctx())).status).toBe(200) }
    const response = await PUBLISH(request({ versionId: current.versionId, shareVersion: current.shareVersion }), ctx())
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'SHARING_CHANGED' })
    expect((await load())?.status).toBe('revoked')
    expect(await resolvePublishedMonthlyReport(linkInput(link))).toBeNull()
  })

  it('makes repeated withdrawal harmless and refuses withdrawal of a later share of the same version', async () => {
    await save('en', 'Published summary.')
    const link = await share()
    const current = (await load())!
    const revoke = () => REVOKE(request({ publishedVersionId: current.publishedVersionId, shareVersion: current.shareVersion }), ctx())
    const replies = await Promise.all([revoke(), revoke()])
    expect(replies.map(response => response.status)).toEqual([200, 200])
    expect((await load())?.shareVersion).toBe(current.shareVersion + 1)
    expect(await resolvePublishedMonthlyReport(linkInput(link))).toBeNull()
    const newLink = await share()
    expect(newLink).not.toBe(link)
    expect((await revoke()).status).toBe(409)
    expect((await resolvePublishedMonthlyReport(linkInput(newLink)))?.report.executiveSummary).toBe('Published summary.')
  })

  it('signs the authoritative slug and generation after a revoke between publish read and mutation', async () => {
    expect((await save('en', 'Previously published narrative.')).status).toBe(201)
    const oldLink = await share()
    expect((await save('zh-HK', 'Reviewed replacement narrative.')).status).toBe(201)
    const reviewed = (await load())!
    h.beforePublish = async () => { expect((await REVOKE(request(), ctx())).status).toBe(200) }
    const response = await publish(reviewed.versionId)
    expect(response.status).toBe(200)
    const { shareUrl } = await response.json()
    const published = (await load())!
    expect(published.shareVersion).toBe(reviewed.shareVersion + 2)
    expect(published.publicSlug).not.toBe(reviewed.publicSlug)
    expect(linkInput(shareUrl)).toMatchObject({ slug: published.publicSlug, version: String(published.shareVersion) })
    expect(new URL(shareUrl).pathname).toBe(`/zh-HK/r/${published.publicSlug}`)
    expect((await resolvePublishedMonthlyReport(linkInput(shareUrl)))!.report.executiveSummary).toBe('Reviewed replacement narrative.')
    expect(await resolvePublishedMonthlyReport(linkInput(oldLink))).toBeNull()
  })

  it('publishes only the explicitly reviewed version and returns 409 for a superseded review', async () => {
    await save('en', 'First reviewed draft.')
    const first = (await load())!
    await save('zh-HK', 'Second reviewed draft.')
    const latest = (await load())!
    const response = await publish(first.versionId)
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'STALE_VERSION' })
    expect((await load())!.status).toBe('draft')
    const link = await share()
    expect((await load())!.publishedVersionId).toBe(latest.versionId)
    expect((await resolvePublishedMonthlyReport(linkInput(link)))!.report.executiveSummary).toBe('Second reviewed draft.')
    const publishedReview = await loadMonthlyReviewTarget(linkInput(link).slug)
    expect(publishedReview?.publishedAt).toBeTruthy()
    await save('en', 'Unpublished later draft.')
    expect((await resolvePublishedMonthlyReport(linkInput(link)))!.report.executiveSummary).toBe('Second reviewed draft.')
    expect(await loadMonthlyReviewTarget(linkInput(link).slug)).toMatchObject({ versionNumber: 3, publishedAt: null })
  })

  it('keeps the share link, review link and dashboard decision tied to their respective versions', async () => {
    await save('en', 'First edition.')
    const shareUrl = await share()
    const first = (await load())!
    const resolveReview = (report: typeof first) => {
      const url = new URL(monthlyReviewLink({ ...report, locale: report.snapshot.locale }))
      return resolveReviewMonthlyReport({ slug: report.publicSlug, review: url.searchParams.get('review') })
    }
    const state = (report: typeof first) => readReviewState({ accountId: ACCOUNT, clientId: CLIENT, reportId: report.reportId,
      latestVersionId: report.versionId, versionNumber: report.versionNumber })
    const submission = { reportId: first.reportId, accountId: ACCOUNT, clientId: CLIENT, slug: first.publicSlug,
      versionId: first.versionId, decision: 'approved', reviewerName: null,
      comment: null, tokenHash: 'a'.repeat(64) } as const
    expect(await recordMonthlyReviewDecision({ ...submission, accountId: OTHER_ACCOUNT })).toEqual({ state: 'not_found' })
    expect(await recordMonthlyReviewDecision({ ...submission, clientId: SECOND_CLIENT })).toEqual({ state: 'not_found' })
    expect(await recordMonthlyReviewDecision(submission)).toMatchObject({ state: 'recorded' })
    expect(await resolveReview(first)).toMatchObject({ existing: { decision: 'approved' }, publishedAt: expect.any(String) })

    await save('zh-HK', '第二版。')
    const second = (await load())!
    expect(await resolveReview(first)).toBeNull()
    expect(await resolveReview(second)).toMatchObject({ report: { executiveSummary: '第二版。' }, existing: null, publishedAt: null })
    expect(await state(second)).toMatchObject({ current: null, earlier: { versionNumber: 1, decision: 'approved' } })
    expect((await resolvePublishedMonthlyReport(linkInput(shareUrl)))?.report.executiveSummary).toBe('First edition.')

    await save('zh-HK', '第三版。')
    const third = (await load())!
    expect(await recordMonthlyReviewDecision({ ...submission, versionId: third.versionId, decision: 'changes_requested', comment: '請修改。' })).toMatchObject({ state: 'recorded' })
    expect(await resolveReview(third)).toMatchObject({ existing: { decision: 'changes_requested', comment: '請修改。' } })
    // A dashboard that loaded v2 before the v3 decision may only show the v1 approval.
    expect(await state(second)).toMatchObject({ current: null, earlier: { versionNumber: 1, decision: 'approved' } })
  })

  it('keeps a withdrawn report closed to reviews while retaining its recorded decision', async () => {
    await save('en', 'Ready for review.')
    await share()
    const report = (await load())!
    const reviewLink = (target: typeof report) => {
      const url = new URL(monthlyReviewLink({ ...target, locale: target.snapshot.locale }))
      return { slug: target.publicSlug, review: url.searchParams.get('review')! }
    }
    const original = reviewLink(report)
    expect((await REVIEW(request({ ...original, decision: 'approved' }))).status).toBe(201)
    expect((await REVOKE(request(), ctx())).status).toBe(200)
    const withdrawn = (await load())!
    const current = reviewLink(withdrawn)
    expect(await resolveReviewMonthlyReport(original)).toBeNull()
    expect(await resolveReviewMonthlyReport(current)).toBeNull()
    expect((await REVIEW(request({ ...current, decision: 'approved' }))).status).toBe(404)
    expect(await q('select decision from client_report_reviews')).toEqual([{ decision: 'approved' }])

    await share()
    const reopened = reviewLink((await load())!)
    expect(await resolveReviewMonthlyReport(original)).toBeNull()
    expect(await resolveReviewMonthlyReport(current)).toBeNull()
    expect(await resolveReviewMonthlyReport(reopened)).toMatchObject({ existing: { decision: 'approved' } })
  })

  it.each(['save', 'withdraw'] as const)('refuses an in-flight review when a %s overtakes verification', async action => {
    await save('en', 'Ready for review.')
    await share()
    const report = (await load())!
    const url = new URL(monthlyReviewLink({ ...report, locale: 'en' }))
    const submission = () => REVIEW(request({ slug: report.publicSlug, review: url.searchParams.get('review'), decision: 'approved' }))
    // The replay must report an unavailable link if the version or slug changes before recording.
    expect((await submission()).status).toBe(201)
    h.beforeReview = async () => {
      const response = action === 'save' ? await save('en', 'New draft.') : await REVOKE(request(), ctx())
      expect(response.status).toBe(action === 'save' ? 201 : 200)
    }
    expect((await submission()).status).toBe(404)
    expect(await q('select version_id, decision from client_report_reviews')).toEqual([{ version_id: report.versionId, decision: 'approved' }])
  })

  it('records just one response when two decisions arrive for the same version', async () => {
    await save('en', 'Ready for review.')
    const report = (await load())!
    const url = new URL(monthlyReviewLink({ ...report, locale: 'en' }))
    const responses = await Promise.all(['approved', 'changes_requested'].map(decision => REVIEW(request({
      slug: report.publicSlug, review: url.searchParams.get('review'), decision, comment: 'Check the figures.',
    }))))
    expect(responses.map(response => response.status).sort()).toEqual([201, 409])
    const received = await responses.find(response => response.status === 201)!.json()
    expect(await q('select version_id, decision from client_report_reviews')).toEqual([{ version_id: report.versionId, decision: received.decision }])
  })

  it('rechecks a save that lands between the publish read and the actual 027 RPC', async () => {
    await save('en', 'Reviewed.')
    const reviewed = (await load())!
    h.beforePublish = async () => {
      expect((await save('zh-HK', 'Concurrent saved draft.')).status).toBe(201)
    }
    const response = await publish(reviewed.versionId)
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'STALE_VERSION' })
    expect((await load())!.publishedVersionId).toBeNull()
    expect((await load())!.snapshot.executiveSummary).toBe('Concurrent saved draft.')
  })

  it.each([false, true])('refuses an outdated editor save, including after a concurrent write (%s)', async raced => {
    expect((await save('en', 'Original report.')).status).toBe(201)
    const first = (await load())!
    const oldShare = await share()
    const saveConcurrent = async () => {
      expect((await save('zh-HK', 'New work saved by another editor.')).status).toBe(201)
    }
    if (raced) h.beforeDraftWrite = saveConcurrent
    else await saveConcurrent()

    const response = await SAVE(request({ locale: 'en', narrative: 'Local edits from v1.', baseVersionId: first.versionId }), ctx())
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'STALE_VERSION' })
    const second = (await load())!
    expect(second).toMatchObject({ versionNumber: 2, snapshot: { executiveSummary: 'New work saved by another editor.' } })

    const retried = await SAVE(request({ locale: 'en', narrative: 'Reviewed local edits.', baseVersionId: second.versionId }), ctx())
    expect(retried.status).toBe(201)
    expect((await load())?.snapshot.executiveSummary).toBe('Reviewed local edits.')
    expect((await resolvePublishedMonthlyReport(linkInput(oldShare)))?.report.executiveSummary).toBe('Original report.')
  })

  it('rejects a malformed base version before reading or writing a report', async () => {
    const response = await SAVE(request({ locale: 'en', baseVersionId: 'invalid' }), ctx())
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'INVALID_BODY' })
    expect(h.calls).toEqual([])
  })

  it('lets only one of two simultaneous saves move the same latest version', async () => {
    expect((await SAVE(request({ locale: 'en', baseVersionId: null }), ctx())).status).toBe(201)
    const baseVersionId = (await load())!.versionId
    const responses = await Promise.all(['First editor’s summary.', 'Second editor’s summary.'].map(narrative =>
      SAVE(request({ locale: 'en', narrative, baseVersionId }), ctx())))
    expect(responses.map(response => response.status).sort()).toEqual([201, 409])
    expect((await load())?.versionNumber).toBe(2)
  })

  it('refuses a first save if another editor creates the report just before the write', async () => {
    h.beforeDraftWrite = async () => { expect((await save('en', 'First draft from another tab.')).status).toBe(201) }
    const response = await SAVE(request({ locale: 'en', narrative: 'Late first draft.', baseVersionId: null }), ctx())
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'STALE_VERSION' })
    expect(await load()).toMatchObject({ versionNumber: 1, snapshot: { executiveSummary: 'First draft from another tab.' } })
  })

  it('serializes two queued saves and never moves the published pointer to an unreviewed version', async () => {
    await save()
    const first = (await load())!
    const write = (narrative: string) => appendMonthlyReport({ accountId: ACCOUNT, clientId: CLIENT, reportId: first.reportId,
      locale: 'en', narrative, snapshot: { ...first.snapshot, executiveSummary: narrative }, actorId: MEMBER })
    const results = await Promise.all([write('Queued draft two.'), write('Queued draft three.')])
    expect(results.map(r => r.versionNumber)).toEqual([2, 3])
    const latest = (await load())!
    const outcomes = await Promise.all([publish(first.versionId), publish(latest.versionId)])
    expect(outcomes.map(r => r.status)).toEqual([409, 200])
    expect((await load())!.publishedVersionId).toBe(latest.versionId)
  })

  it('gives the same neutral not-found page for wrong signatures, unknown, invalidated and revoked links', async () => {
    await save()
    const link = await share(), input = linkInput(link)
    const wrong = new URL(link); wrong.searchParams.set('s', 'x'.repeat(43))
    const unknown = new URL(link); unknown.pathname = `/en/r/${'u'.repeat(32)}`
    unknown.searchParams.set('s', signReportShare({ slug: 'u'.repeat(32), shareVersion: 1 }))
    const invalidated = new URL(link); invalidated.searchParams.set('v', '2')
    invalidated.searchParams.set('s', signReportShare({ slug: input.slug, shareVersion: 2 }))
    h.calls = []
    await expect(publicPage(wrong.toString())).rejects.toThrow('NEXT_NOT_FOUND')
    expect(h.calls).toEqual([]) // Both resolvers verify before lookup.
    for (const candidate of [unknown.toString(), invalidated.toString()]) {
      await expect(publicPage(candidate)).rejects.toThrow('NEXT_NOT_FOUND')
    }
    await REVOKE(request(), ctx())
    await expect(publicPage(link)).rejects.toThrow('NEXT_NOT_FOUND')
    const renewed = await share()
    expect(renewed).not.toBe(link)
    expect(await resolvePublishedMonthlyReport(linkInput(renewed))).not.toBeNull()
    await expect(publicPage(link)).rejects.toThrow('NEXT_NOT_FOUND')
    // A correctly signed old generation at the current slug is expired by share-version rotation.
    const expired = new URL(renewed), renewedInput = linkInput(renewed)
    expired.searchParams.set('v', input.version)
    expired.searchParams.set('s', signReportShare({ slug: renewedInput.slug, shareVersion: Number(input.version) }))
    await expect(publicPage(expired.toString())).rejects.toThrow('NEXT_NOT_FOUND')
  })

  it('returns safe 503s over failed save/publish/revoke writes and a neutral public failure', async () => {
    await save()
    const draft = (await load())!
    const link = await share()
    const before = await q('select to_jsonb(r) as row from client_reports r')
    h.fail = true
    for (const response of [await save(), await publish(draft.versionId), await REVOKE(request(), ctx())]) {
      expect(response.status).toBe(503)
      expect(response.headers.get('Cache-Control')).toBe('no-store')
      expect(await response.json()).toEqual({ error: 'MONTHLY_REPORT_UNAVAILABLE' })
    }
    await expect(publicPage(link)).rejects.toThrow('NEXT_NOT_FOUND')
    h.fail = false
    expect(await q('select to_jsonb(r) as row from client_reports r')).toEqual(before)
  })

  it.each([65536, 262144] as const)('handles a real large zh-HK draft under CHECK <= %i without a false success', async cap => {
    const original = h.pg
    if (cap === 65536) h.pg = await reportDatabase(cap)
    try {
      const title = '\u7e41'.repeat(160)
      await q(`insert into evidence_work_items(account_id, client_id, title, operation_status, created_at)
        select $1, $2, $3, case when n <= 100 then 'done' else 'todo' end, '2026-10-05'::timestamptz
        from generate_series(1, 120) n`, [ACCOUNT, CLIENT, title])
      await q(`insert into work_item_delivery_events(account_id, client_id, work_item_id, version_id, kind, provenance, recorded_at)
        select account_id, client_id, id, gen_random_uuid(), 'attest',
          case when row_number() over (order by id) <= 50 then 'verified_live' else 'self_reported' end, '2026-10-06'::timestamptz
        from evidence_work_items where account_id = $1 and client_id = $2 and operation_status = 'done'`, [ACCOUNT, CLIENT])
      const period = periodOf('2026-10')!
      const month = await readBrandMonth(ACCOUNT, CLIENT, period)
      if (month.state !== 'ok') throw new Error('Missing isolated fixture month')
      const snapshot = buildMonthlyReportSnapshot({
        locale: 'zh-HK', period, monthLabel: '2026-10', activity: month.activity, snapshots: month.snapshots,
        pulseWeeks: await readMonthPulseWeeks(ACCOUNT, CLIENT, period),
        branding: { agencyName: 'Fixture Agency', primaryColor: '#123ABC', logoUrl: null, contactLabel: null, contactUrl: null },
        client: { name: 'Fixture Bakery', domain: 'bakery.example' }, openWorkItems: await loadOpenWorkItems(ACCOUNT, CLIENT),
        narrative: '\u7e41'.repeat(1200), now: new Date(),
      })
      const [size] = await q<{ bytes: number }>('select octet_length($1::jsonb::text) as bytes', [JSON.stringify(snapshot)])
      expect(size.bytes).toBeGreaterThan(65536)
      expect(size.bytes).toBeLessThanOrEqual(262144)
      const response = await save('zh-HK', snapshot.executiveSummary)
      expect(response.status).toBe(cap === 65536 ? 503 : 201)
      const [stored] = await q<{ count: number }>('select count(*)::int as count from client_reports')
      expect(stored.count).toBe(cap === 65536 ? 0 : 1)
      if (cap === 65536) expect(await response.json()).toEqual({ error: 'MONTHLY_REPORT_UNAVAILABLE' })
    } finally {
      if (h.pg !== original) { await h.pg!.close(); h.pg = original }
    }
  })
})
