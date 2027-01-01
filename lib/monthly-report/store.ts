import 'server-only'
import { db } from '@/lib/db'
import type { ReportLocale } from '@/lib/reports/types'
import { reportDisplayStatus } from '@/lib/reports/display-status'
import type { MonthlyReportHomeRead } from '@/lib/view-models/workspace-home'
import { currentMonthReport } from './report-entry'
import { MONTHLY_OPEN_ITEMS_MAX, parseMonthlyReportSnapshot, type MonthlyReportSnapshotV2 } from './snapshot'

export type MonthlyReportRead = {
  reportId: string
  status: 'draft' | 'published' | 'revoked'
  /** Set while published: the share link is built from these and the version's locale. */
  publicSlug: string
  shareVersion: number
  publishedVersionId: string | null
  publishedLocale: 'en' | 'zh-HK' | null
  /** Version number currently (or last) shared; null before the first publish. */
  publishedVersionNumber: number | null
  versionId: string
  versionNumber: number
  createdAt: string
  snapshot: MonthlyReportSnapshotV2
}

export class MonthlyReportExistsError extends Error {}
export class MonthlyReportStaleError extends Error {}
export class MonthlyReportSharingChangedError extends Error {}

export type MonthlyShareTarget = { publishedVersionId: string; shareVersion: number }

function lockMonthlyReport(sql: ReturnType<typeof db>, reportId: string) {
  return sql`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(${reportId}::uuid::text, 0))`
}

const iso = (v: unknown) => v instanceof Date ? v.toISOString() : String(v)

/**
 * A brand's monthly reports, newest month first, for the reports list. Monthly
 * rows share `client_reports` with scan reports but never appear in the scan
 * flow, so this is the only reader that lists them across months (098).
 */
export type MonthlyReportListItem = {
  reportId: string
  month: string
  status: 'draft' | 'published' | 'revoked'
  publicSlug: string
  shareVersion: number
  locale: 'en' | 'zh-HK'
  /** The latest version's id, so the list can publish exactly the version it shows. */
  versionId: string
  versionNumber: number
  publishedVersionId: string | null
  publishedVersionNumber: number | null
  publishedLocale: 'en' | 'zh-HK' | null
  publishedAt: string | null
}

export async function listMonthlyReports(accountId: string, clientId: string): Promise<MonthlyReportListItem[]> {
  const rows = await db()`
    select r.id as report_id, r.status, r.public_slug, r.share_version, r.published_at,
           r.report_month::text as month, v.id as version_id, v.version_number,
           v.snapshot->>'locale' as locale,
           p.id as published_version_id, p.version_number as published_version_number, p.locale as published_locale
    from client_reports r
    join client_report_versions v on v.id = r.latest_version_id and v.report_id = r.id and v.account_id = r.account_id
    left join client_report_versions p on p.id = r.published_version_id and p.report_id = r.id and p.account_id = r.account_id
    where r.account_id = ${accountId}::uuid and r.client_id = ${clientId}::uuid and r.kind = 'monthly'
    order by r.report_month desc`
  return rows.map(row => ({
    reportId: String(row.report_id),
    month: String(row.month).slice(0, 7),
    status: row.status as MonthlyReportListItem['status'],
    publicSlug: String(row.public_slug),
    shareVersion: Number(row.share_version),
    locale: row.locale === 'zh-HK' ? 'zh-HK' : 'en',
    versionId: String(row.version_id),
    versionNumber: Number(row.version_number),
    publishedVersionId: row.published_version_id ? String(row.published_version_id) : null,
    publishedVersionNumber: row.published_version_number === null ? null : Number(row.published_version_number),
    publishedLocale: row.published_locale === 'zh-HK' ? 'zh-HK' : row.published_locale === 'en' ? 'en' : null,
    publishedAt: row.published_at ? iso(row.published_at) : null,
  }))
}

/** The optional deliverable on both the brand home and the single-brand account home. */
export async function readCurrentMonthReportEntry(accountId: string, clientId: string): Promise<MonthlyReportHomeRead> {
  try {
    const row = currentMonthReport(await listMonthlyReports(accountId, clientId))
    if (!row) return null
    const status = reportDisplayStatus({ status: row.status, latestVersionNumber: row.versionNumber, publishedVersionNumber: row.publishedVersionNumber })
    return { month: row.month, versionNumber: row.versionNumber, status }
  } catch {
    return 'unavailable'
  }
}

/** This brand's monthly report for a month, with its latest version. Only `kind = 'monthly'` rows (098). */
export async function loadMonthlyReport(accountId: string, clientId: string, month: string): Promise<MonthlyReportRead | null> {
  const [row] = await db()`
    select r.id as report_id, r.status, r.public_slug, r.share_version, r.published_version_id,
           (select p.locale from client_report_versions p where p.id = r.published_version_id and p.report_id = r.id
             and p.account_id = r.account_id) as published_locale,
           (select p.version_number from client_report_versions p where p.id = r.published_version_id and p.report_id = r.id
             and p.account_id = r.account_id) as published_version_number,
           v.id as version_id, v.version_number, v.created_at, v.snapshot, v.snapshot_schema_version
    from client_reports r
    join client_report_versions v on v.id = r.latest_version_id and v.report_id = r.id and v.account_id = r.account_id
    where r.account_id = ${accountId}::uuid and r.client_id = ${clientId}::uuid
      and r.kind = 'monthly' and r.report_month = ${month}::date
    limit 1`
  if (!row) return null
  const snapshot = row.snapshot_schema_version === 2 ? parseMonthlyReportSnapshot(row.snapshot) : null
  if (!snapshot) throw new Error('MONTHLY_REPORT_INVALID')
  return { reportId: String(row.report_id), status: row.status as MonthlyReportRead['status'],
    publicSlug: String(row.public_slug), shareVersion: Number(row.share_version),
    publishedVersionId: row.published_version_id ? String(row.published_version_id) : null,
    publishedLocale: row.published_locale === 'en' || row.published_locale === 'zh-HK' ? row.published_locale : null,
    publishedVersionNumber: row.published_version_number === null || row.published_version_number === undefined ? null : Number(row.published_version_number),
    versionId: String(row.version_id),
    versionNumber: Number(row.version_number), createdAt: iso(row.created_at), snapshot }
}

/** Work items still open (not marked done), newest first, for the report's "next month" section. */
export async function loadOpenWorkItems(accountId: string, clientId: string): Promise<{ title: string }[]> {
  const rows = await db()`
    select title from evidence_work_items
    where account_id = ${accountId}::uuid and client_id = ${clientId}::uuid and operation_status <> 'done'
      and source_kind <> 'agent-recommendation'
    order by updated_at desc, id limit ${MONTHLY_OPEN_ITEMS_MAX}`
  return rows.map(r => ({ title: String(r.title ?? '') }))
}

type WriteInput = { accountId: string; clientId: string; locale: ReportLocale; narrative: string; snapshot: MonthlyReportSnapshotV2; actorId: string }

/** First draft for the month: a new monthly report with version 1. */
export async function createMonthlyReport(input: WriteInput & { month: string }): Promise<{ reportId: string; versionNumber: number }> {
  try {
    const [row] = await db()`select public.create_monthly_client_report_with_version(
      ${input.accountId}::uuid, ${input.clientId}::uuid, ${input.month}::date, ${input.locale}::text,
      ${input.narrative}::text, ${JSON.stringify(input.snapshot)}::jsonb, ${input.actorId}::uuid) as result`
    return written(row?.result)
  } catch (error) {
    // db() sanitises driver errors: the RPC's signal survives by name (lib/db.ts allow-list), and a
    // unique violation keeps only its SQLSTATE. In this RPC, 23505 can only be the monthly unique
    // index (a concurrent create): the report row is new, so its version 1 cannot collide.
    const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined
    if (code === '23505' || (error instanceof Error && error.message === 'CLIENT_REPORT_MONTH_EXISTS')) throw new MonthlyReportExistsError()
    throw error
  }
}

/** A later draft of the month's report: a new version, never a rewrite. */
export async function appendMonthlyReport(input: WriteInput & { reportId: string; baseVersionId?: string }): Promise<{ reportId: string; versionNumber: number }> {
  const sql = db()
  const snapshot = JSON.stringify(input.snapshot)
  if (input.baseVersionId === undefined) {
    const [row] = await sql`select public.append_monthly_client_report_version(
      ${input.reportId}::uuid, ${input.accountId}::uuid, ${input.clientId}::uuid, ${input.locale}::text,
      ${input.narrative}::text, ${snapshot}::jsonb, ${input.actorId}::uuid) as result`
    return written(row?.result)
  }

  // Take the same lock as the append and publication RPCs. A separate Read
  // Committed statement sees the latest pointer even if obtaining the lock waited.
  const [, rows] = await sql.transaction([
    lockMonthlyReport(sql, input.reportId),
    sql`select public.append_monthly_client_report_version(
      r.id, r.account_id, r.client_id, ${input.locale}::text, ${input.narrative}::text,
      ${snapshot}::jsonb, ${input.actorId}::uuid) as result
      from client_reports r
      where r.id = ${input.reportId}::uuid and r.account_id = ${input.accountId}::uuid and r.client_id = ${input.clientId}::uuid
        and r.kind = 'monthly' and r.latest_version_id = ${input.baseVersionId}::uuid`,
  ], { isolationLevel: 'ReadCommitted' })
  if (!rows[0]) throw new MonthlyReportStaleError()
  return written(rows[0].result)
}

function written(result: unknown): { reportId: string; versionNumber: number } {
  const r = result as { report?: { id?: unknown }; version?: { version_number?: unknown; snapshot_schema_version?: unknown } } | undefined
  if (typeof r?.report?.id !== 'string' || typeof r.version?.version_number !== 'number' || r.version.snapshot_schema_version !== 2) {
    throw new Error('MONTHLY_REPORT_WRITE_UNCONFIRMED')
  }
  return { reportId: r.report.id, versionNumber: r.version.version_number }
}

export type PublicationResult = { status: 'published' | 'revoked'; publicSlug: string; shareVersion: number }

function publication(result: unknown, expected: 'published' | 'revoked'): PublicationResult {
  const r = (result as { report?: Record<string, unknown> } | undefined)?.report
  if (!r || r.status !== expected || r.kind !== 'monthly' || typeof r.public_slug !== 'string' || typeof r.share_version !== 'number') {
    throw new Error('MONTHLY_REPORT_PUBLICATION_UNCONFIRMED')
  }
  return { status: expected, publicSlug: r.public_slug, shareVersion: r.share_version }
}

/** Publishes the reviewed version under the same lock used for saves and withdrawal. */
export async function publishMonthlyReport(input: { accountId: string; clientId: string; reportId: string; reviewedVersionId: string; shareVersion?: number }) {
  const sql = db()
  const [, [row]] = await sql.transaction([
    lockMonthlyReport(sql, input.reportId),
    sql`select case
      when ${input.shareVersion ?? null}::bigint is not null and r.share_version <> ${input.shareVersion ?? null}::bigint then null
      when r.status = 'published' and r.published_version_id = ${input.reviewedVersionId}::uuid
        and r.latest_version_id = r.published_version_id then pg_catalog.jsonb_build_object('report', pg_catalog.to_jsonb(r))
      else public.publish_client_report_latest(r.id, r.account_id, r.client_id, ${input.reviewedVersionId}::uuid)
      end as result
      from client_reports r
      where r.id = ${input.reportId}::uuid and r.account_id = ${input.accountId}::uuid
        and r.client_id = ${input.clientId}::uuid and r.kind = 'monthly'`,
  ], { isolationLevel: 'ReadCommitted' })
  if (!row) throw new Error('CLIENT_REPORT_NOT_FOUND')
  if (row.result === null) throw new MonthlyReportSharingChangedError()
  return publication(row.result, 'published')
}

/** Withdraws only the observed publication. The existing RPC rotates the slug. */
export async function revokeMonthlyReport(input: { accountId: string; clientId: string; reportId: string; target?: MonthlyShareTarget }) {
  const sql = db()
  const [, [row]] = await sql.transaction([
    lockMonthlyReport(sql, input.reportId),
    sql`select case
      when r.status = 'revoked' then pg_catalog.jsonb_build_object('report', pg_catalog.to_jsonb(r))
      when r.status = 'published' and (${input.target?.publishedVersionId ?? null}::uuid is null
        or (r.published_version_id = ${input.target?.publishedVersionId ?? null}::uuid and r.share_version = ${input.target?.shareVersion ?? null}::bigint))
        then public.revoke_client_report(r.id, r.account_id, r.client_id)
      else null end as result
      from client_reports r
      where r.id = ${input.reportId}::uuid and r.account_id = ${input.accountId}::uuid
        and r.client_id = ${input.clientId}::uuid and r.kind = 'monthly'`,
  ], { isolationLevel: 'ReadCommitted' })
  if (!row) throw new Error('CLIENT_REPORT_NOT_FOUND')
  if (row.result === null) throw new MonthlyReportSharingChangedError()
  return publication(row.result, 'revoked')
}

/**
 * Public review requests resolve an open report by slug, then verify a token
 * signed for its latest version. Decision writes use the account and client
 * loaded here and recheck the target under the report lock.
 */
export type MonthlyReviewTarget = {
  reportId: string
  versionId: string
  accountId: string
  clientId: string
  month: string
  status: 'draft' | 'published' | 'revoked'
  publicSlug: string
  shareVersion: number
  versionNumber: number
  locale: 'en' | 'zh-HK'
  snapshot: unknown
  publishedAt: string | null
  account: Record<string, unknown>
}

export async function loadMonthlyReviewTarget(slug: string): Promise<MonthlyReviewTarget | null> {
  const [row] = await db()`
    select r.id as report_id, v.id as version_id, r.account_id, r.client_id,
           r.report_month::text as month, r.status, r.public_slug, r.share_version,
           v.version_number, v.locale, v.snapshot,
           case when r.status = 'published' and r.published_version_id = v.id then r.published_at end as published_at,
           a.plan, a.status as account_status, a.stripe_subscription_id, a.trial_ends_at,
           a.override_plan, a.override_expires_at
    from client_reports r
    join client_report_versions v on v.id = r.latest_version_id and v.report_id = r.id and v.account_id = r.account_id
    join accounts a on a.id = r.account_id
    where r.kind = 'monthly' and r.public_slug = ${slug} and r.status <> 'revoked'
    limit 1`
  if (!row) return null
  return {
    reportId: String(row.report_id),
    versionId: String(row.version_id),
    accountId: String(row.account_id),
    clientId: String(row.client_id),
    month: String(row.month).slice(0, 7),
    status: row.status as MonthlyReviewTarget['status'],
    publicSlug: String(row.public_slug),
    shareVersion: Number(row.share_version),
    versionNumber: Number(row.version_number),
    locale: row.locale === 'zh-HK' ? 'zh-HK' : 'en',
    snapshot: row.snapshot,
    publishedAt: row.published_at ? iso(row.published_at) : null,
    account: {
      plan: row.plan, status: row.account_status, stripe_subscription_id: row.stripe_subscription_id,
      trial_ends_at: row.trial_ends_at, override_plan: row.override_plan, override_expires_at: row.override_expires_at,
    },
  }
}

export type MonthlyReview = {
  versionId: string
  versionNumber: number
  decision: 'approved' | 'changes_requested'
  reviewerName: string | null
  comment: string | null
  decidedAt: string
}

/** Read decisions through the version on screen, even if a newer draft has since been reviewed. */
export async function readMonthlyReviews(accountId: string, clientId: string, reportId: string, throughVersion: number): Promise<MonthlyReview[]> {
  const rows = await db()`
    select r.version_id, r.decision, r.reviewer_name, r.comment, r.decided_at, v.version_number
    from client_report_reviews r
    join client_report_versions v on v.id = r.version_id and v.report_id = r.report_id
    where r.account_id = ${accountId}::uuid and r.client_id = ${clientId}::uuid and r.report_id = ${reportId}::uuid
      and v.version_number <= ${throughVersion}
    order by v.version_number desc
    limit 10`
  return rows.map(row => ({
    versionId: String(row.version_id),
    versionNumber: Number(row.version_number),
    decision: row.decision as MonthlyReview['decision'],
    reviewerName: row.reviewer_name === null ? null : String(row.reviewer_name),
    comment: row.comment === null ? null : String(row.comment),
    decidedAt: iso(row.decided_at),
  }))
}

/** Records one decision for the verified, still-open version. The unique key prevents overwrites. */
export type RecordReviewResult =
  | { state: 'recorded'; decidedAt: string }
  | { state: 'already' }
  | { state: 'not_found' }

export async function recordMonthlyReviewDecision(input: {
  reportId: string
  accountId: string
  clientId: string
  slug: string
  versionId: string
  decision: 'approved' | 'changes_requested'
  reviewerName: string | null
  comment: string | null
  tokenHash: string
}): Promise<RecordReviewResult> {
  const sql = db()
  // Recheck the verified target in a fresh statement after waiting for the report lock.
  const [, [row]] = await sql.transaction([
    lockMonthlyReport(sql, input.reportId),
    sql`with target as (
      select r.account_id, r.client_id, r.id as report_id, r.latest_version_id as version_id
      from client_reports r
      where r.id = ${input.reportId}::uuid and r.account_id = ${input.accountId}::uuid and r.client_id = ${input.clientId}::uuid
        and r.kind = 'monthly' and r.status <> 'revoked' and r.public_slug = ${input.slug}
        and r.latest_version_id = ${input.versionId}::uuid
    ), inserted as (
      insert into client_report_reviews
        (account_id, client_id, report_id, version_id, decision, reviewer_name, comment, token_hash)
      select account_id, client_id, report_id, version_id,
             ${input.decision}::text, ${input.reviewerName}::text, ${input.comment}::text, ${input.tokenHash}::text
      from target
      on conflict (report_id, version_id) do nothing
      returning decided_at
    )
    select inserted.decided_at from target left join inserted on true`,
  ], { isolationLevel: 'ReadCommitted' })
  if (!row) return { state: 'not_found' }
  return row.decided_at === null ? { state: 'already' } : { state: 'recorded', decidedAt: iso(row.decided_at) }
}
