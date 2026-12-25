import { describe, it, expect, beforeAll } from 'vitest'
import { execFileSync } from 'node:child_process'
import { neon } from '@neondatabase/serverless'
import { listMigrationFiles } from '@/scripts/migrate'

const sql = neon(process.env.TEST_DATABASE_URL!)

describe('migration runner against a real branch', () => {
  beforeAll(() => {
    if (!process.env.TEST_DATABASE_URL) {
      throw new Error('TEST_DATABASE_URL is not set — globalSetup did not provision a branch')
    }
  })

  it('records every migration file in the ledger', async () => {
    const rows = await sql`select filename from schema_migrations order by filename`
    expect(rows.map((r) => r.filename)).toEqual(listMigrationFiles())
  })

  it('limits app updates on the weekly AIO dispatch receipt to its settlement fields', async () => {
    const [grants] = await sql`select
      has_table_privilege('aeo_app','public.pulse_legacy_aio_dispatch','INSERT') as can_claim,
      has_table_privilege('aeo_app','public.pulse_legacy_aio_dispatch','SELECT') as can_read,
      has_column_privilege('aeo_app','public.pulse_legacy_aio_dispatch','state','UPDATE') as can_settle,
      has_column_privilege('aeo_app','public.pulse_legacy_aio_dispatch','account_id','UPDATE') as can_reassign,
      has_table_privilege('aeo_app','public.pulse_legacy_aio_dispatch','DELETE') as can_delete`
    expect(grants).toEqual({ can_claim: true, can_read: true, can_settle: true, can_reassign: false, can_delete: false })
  })

  it('keeps the offer review writable and the scoped replacement link immutable', async () => {
    const [grants] = await sql`select
      has_column_privilege('aeo_app','public.studio_page_improvements','offer_review','UPDATE') as review,
      has_column_privilege('aeo_app','public.studio_page_improvements','replaces_id','UPDATE') as relink,
      to_regclass('public.studio_one_replacement_per_approval') is not null as indexed`
    expect(grants).toEqual({ review: true, relink: false, indexed: true })
  })

  it('creates the client report tables from 027', async () => {
    const rows = await sql`
      select table_name from information_schema.tables
      where table_schema = 'public'
        and table_name in ('client_reports', 'client_report_versions', 'account_report_branding')
      order by table_name
    `
    expect(rows.map((r) => r.table_name)).toEqual([
      'account_report_branding', 'client_report_versions', 'client_reports',
    ])
  })

  it('creates the client report functions from 027', async () => {
    const rows = await sql`
      select routine_name from information_schema.routines
      where routine_schema = 'public' and routine_name like '%client_report%'
      order by routine_name
    `
    expect(rows.map((r) => r.routine_name)).toContain('publish_client_report_latest')
    expect(rows.map((r) => r.routine_name)).toContain('revoke_client_report')
    expect(rows.map((r) => r.routine_name)).toContain('rotate_client_report_link')
  })

  it('creates the account override columns from 028', async () => {
    const rows = await sql`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'accounts'
        and column_name in ('override_plan', 'override_expires_at')
      order by column_name
    `
    expect(rows.map((r) => r.column_name)).toEqual(['override_expires_at', 'override_plan'])
  })

  it('leaves no RLS policies in the public schema after 036', async () => {
    const rows = await sql`
      select tablename, policyname from pg_policies
      where schemaname = 'public'
      order by tablename, policyname
    `
    expect(rows).toEqual([])
  })

  it('keeps RLS enabled on exactly the deliberate default-deny tables', async () => {
    // 027 chose RLS-on-with-no-policies for the report tables as default-deny,
    // pinned by __tests__/db/client-report-migration.test.ts. 036 leaves these
    // alone. 082's two DataForSEO tables were reviewed the same way as 080/081:
    // server-side app-role tables with no client policies, so RLS-on is a
    // deliberate default-deny. 083's Firecrawl brand switch, 084's per-member
    // Google Drive connection and 085's insert-only export ledger follow the
    // same posture, as do 087's staff grants and insert-only staff audit. Pinning the exact set fails both ways: a table
    // losing the posture, and a new table quietly enabling RLS without review. 101's client review decisions are
    // insert-only and app-role-only, reviewed the same way on 2026-11-09.
    // 107's three per-fix billing tables are the same posture: admin-only
    // billing control, insert-only usage ledger and the invoice mirror, all
    // server-side with no client policies.
    // 125's delivery event ledger is the same server-side, no-policy posture.
    // 126's recheck ledger and subject snapshots follow that same posture.
    // 127's anonymous funnel aggregate is tenant-less and app-role-only with
    // no client policies, reviewed as the same deliberate default-deny posture.
    // 128's lifecycle preferences and reminder ledger are server-side,
    // app-role-only tables with no client policies.
    const rows = await sql`
      select c.relname as table_name
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
      order by c.relname
    `
    expect(rows.map((r) => r.table_name)).toEqual([
      'account_billing',
      'account_report_branding',
      'authenticated_scan_monthly_usage',
      'billing_invoice_requests',
      'billing_invoices',
      'billing_subscription_requests',
      'brand_month_snapshots',
      'client_report_reviews',
      'client_report_versions',
      'client_reports',
      'fix_billing_events',
      'funnel_daily_aggregates',
      'google_drive_connections',
      'grounded_search_reservations',
      'lifecycle_preferences',
      'lifecycle_reminders',
      'public_scan_rate_limits',
      'pulse_legacy_aio_dispatch',
      'site_edit_job_events',
      'site_edit_jobs',
      'site_edit_live_checks',
      'site_edit_receipts',
      'stripe_subscription_processing_leases',
      'stripe_webhook_events',
      'studio_dataforseo_brand_settings',
      'studio_dataforseo_weekly_usage',
      'studio_drive_exports',
      'studio_firecrawl_brand_settings',
      'studio_live_weekly_usage',
      'studio_offer_drift_days',
      'studio_page_improvements',
      'studio_section_rewrite_requests',
      'studio_staff_audit',
      'studio_staff_grants',
      'studio_thread_turns',
      'studio_threads',
      'work_item_answer_recheck_subjects',
      'work_item_answer_rechecks',
      'work_item_delivery_events',
    ])
  })

  it('is idempotent — running it again applies nothing', async () => {
    const before = await sql`select count(*)::int as n from schema_migrations`

    const output = execFileSync('node', ['scripts/migrate.ts'], {
      env: { ...process.env, MIGRATE_DATABASE_URL: process.env.TEST_DATABASE_URL },
      encoding: 'utf8',
    })
    expect(output).toContain('Nothing to apply')

    const after = await sql`select count(*)::int as n from schema_migrations`
    expect(after[0].n).toBe(before[0].n)
    expect(after[0].n).toBe(listMigrationFiles().length)
  })
})
