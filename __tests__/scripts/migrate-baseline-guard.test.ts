import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  assertBaselined,
  listMigrationFiles,
  migrationCreatedIndexes,
  migrationCreatedRelations,
  migrationCreatedTables,
  migrationDroppedTables,
  planMigrations,
  unappliedBaselineClaims,
} from '@/scripts/migrate'

const MIGRATIONS_DIR = join(process.cwd(), 'supabase', 'migrations')

function sqlFor(filename: string) {
  return readFileSync(join(MIGRATIONS_DIR, filename), 'utf8')
}

function entries(files: string[]) {
  return files.map(filename => {
    const sql = sqlFor(filename)
    return {
      filename,
      creates: migrationCreatedRelations(sql),
      drops: migrationDroppedTables(sql),
    }
  })
}

/**
 * Every table the full migration set creates. 33 of these 34 entries were
 * verified by actually applying the 30 files that existed at the time
 * (001-032, no 005/006) to a throwaway PostgreSQL 16 and reading
 * information_schema; 033 and 034 arrived after that run but create no
 * tables, so nothing in the verified set went stale. alert_email_deliveries
 * (035) is the one entry added since -- asserted straight from that
 * migration's CREATE TABLE statement, not re-verified against a live
 * database. Kept as a literal so the guard can be exercised without a
 * database.
 *
 * cron_runs (039) WAS verified against a live database: 039 was applied to a
 * throwaway Neon branch on PostgreSQL 16, and the table, its index and
 * aeo_app's select/insert/update grants were all read back before the branch
 * was deleted. So this entry has the same standing as the original 33, not the
 * weaker from-the-SQL standing of alert_email_deliveries.
 */
const ALL_TABLES = [
  'account_report_branding', 'accounts', 'agent_competitors', 'agent_progress',
  'agent_recommendations', 'ai_citation_log', 'alert_configs', 'alert_email_deliveries',
  'authenticated_scan_monthly_usage', 'authority_overrides', 'authority_scores',
  'chunk_analysis', 'client_report_versions', 'client_reports', 'clients', 'content_briefs',
  // 058 replayed with real guarded-store readback in br-plain-cell-aznpflus, then deleted.
  'cron_runs', 'onboarding_progress', 'pulse_runs', 'pulse_run_items', 'pulse_item_attempts', 'pulse_classification_attempts',
  'domain_signals', 'fix_packs', 'industry_packs', 'local_trust_actions', 'local_trust_profiles',
  'local_trust_snapshots', 'notifications', 'profiles', 'prompt_bank', 'public_scan_rate_limits',
  'pulse_metrics', 'pulse_weekly_summary', 'regional_packs', 'scans', 'schema_migrations',
  'stripe_subscription_processing_leases', 'stripe_webhook_events', 'topical_clusters'
]

describe('migrationCreatedTables', () => {
  it('finds tables in every DDL spelling the repo actually uses', () => {
    // lowercase `create table if not exists`, uppercase `CREATE TABLE IF NOT
    // EXISTS public.`, and 027's bare `create table` all appear in this repo.
    expect(migrationCreatedTables('create table if not exists pulse_metrics (')).toEqual(['pulse_metrics'])
    expect(migrationCreatedTables('CREATE TABLE IF NOT EXISTS public.notifications (')).toEqual(['notifications'])
    expect(migrationCreatedTables('create table client_reports (')).toEqual(['client_reports'])
  })

  it('ignores create table inside comments and dollar-quoted bodies', () => {
    // Otherwise a migration that merely mentions a table in prose would be
    // accused of failing to create it.
    expect(migrationCreatedTables('-- create table ghost (id uuid)')).toEqual([])
    expect(migrationCreatedTables('do $$ begin execute $x$ create table ghost (id uuid) $x$; end $$;'))
      .toEqual([])
  })

  it('attributes the local_trust tables to 021 and nothing else', () => {
    const owners = listMigrationFiles().filter(f =>
      migrationCreatedTables(sqlFor(f)).some(t => t.startsWith('local_trust')))

    expect(owners).toEqual(['021_local_trust_roi.sql'])
  })
})

/**
 * Tables from a real PG16 run, plus the index names the extractor reports.
 *
 * Asymmetric on purpose. The table half is independent evidence — it came out of
 * information_schema after applying all 30 files. The index half is derived, so
 * it cannot by itself prove the extractor right; that was checked separately
 * against pg_indexes on the same cluster — 12 migrations create indexes, the
 * extractor reports 25 distinct names, and every one is present among the 74
 * indexes Postgres ends up with, no false positives. Spot-checked below with
 * real names.
 */
function allRelations() {
  return new Set([
    ...ALL_TABLES,
    'studio_page_improvements', 'studio_section_rewrite_requests', 'studio_offer_drift_days',
    // Migrations 040 and 041 are authored contract fixtures, not part of the historical PG16 run.
    'client_entities', 'evidence_work_items',
    // 043 is authored only; this synthetic entry does not claim application.
    'work_item_delivery_events',
    // 042 is authored only; this is a synthetic inventory, not a live proof.
    'work_item_versions', 'work_item_decisions', 'account_approver_state', 'account_approver_events',
    // 044 likewise: approved source packs, authored here and applied by the runner.
    'client_sources', 'client_source_versions',
    // 045: export receipts.
    'work_item_export_events',
    // 047: account membership by invitation, authored here and applied by the runner.
    'account_invitations',
    // 048: the platform-administrator grant ledger.
    'platform_admin_grants',
    // 050: owner-registered pages, authored here and applied by the runner. Like
    // 040-045 above, this is a synthetic inventory entry and claims nothing about
    // any live database.
    'client_assets', 'client_asset_questions',
    // 051: multi-source work items, authored here and applied by the runner.
    'work_item_sources',
    // 052: single-use scan-claim attempts. Renumbered from 047 -- migration
    // 043's PR merged first and took 047-049 for account membership.
    'scan_claim_attempts',
    // 053: domain-ownership proofs. Renumbered from 048 for the same reason.
    'client_domain_verifications',
    // 054: the Search Console connector, authored here and applied by the
    // runner. A synthetic inventory entry; claims nothing about any live database.
    'google_connections', 'search_console_bindings', 'search_console_daily',
    'search_console_page_queries', 'search_console_sync_runs',
    // 061: competitors as entities (GEO parity Step 3). Synthetic, like 054.
    'competitors',
    // 113: the compatibility AIO receipt is created before provider dispatch.
    'pulse_legacy_aio_dispatch',
    // 065-069: verified against task-owned local PG16 only; not hosted evidence.
    'pulse_legacy_classification_attempts','pulse_user_intents','pulse_run_reservations','prompt_batch_intents','work_item_groups',
    // 071-073: synthetic outcome inventories; no claim of managed application.
    'outcome_integration_settings','outcome_ingest_credentials','outcome_query_clusters','outcome_events','outcome_deployments','outcome_attempts','outcome_attempt_receipts','outcome_regressions','search_console_appearance',
    // 074/075 authored visibility tables; synthetic inventory, not managed DB proof.
    'visibility_reviews','visibility_drafts','visibility_settings','visibility_revalidations','visibility_revalidation_attempts','visibility_page_snapshots','visibility_completion_events',
    // 076-078: verified on fresh PGlite, including aeo_app; no managed application claim.
    'enterprise_role_events','enterprise_roles','enterprise_audit','enterprise_keys','enterprise_api_nonces','enterprise_api_windows',
    'enterprise_branding','enterprise_artifacts','enterprise_decisions','enterprise_portals','enterprise_schedules','enterprise_schedule_periods',
    'enterprise_adapters','enterprise_adapter_runs','enterprise_adapter_observations','enterprise_webhooks','enterprise_events','enterprise_deliveries','enterprise_attempts',
    // 080: durable Studio LIVE answer quota; authored here and applied by the runner.
    'studio_live_weekly_usage',
    // 081: private Studio threads; synthetic inventory, not hosted-migration proof.
    'studio_threads','studio_thread_turns',
    // 082: Stage 6e DataForSEO weekly quota and per-brand switch; authored only.
    'studio_dataforseo_weekly_usage','studio_dataforseo_brand_settings',
    // 083: Stage 6f Firecrawl per-brand switch; authored only.
    'studio_firecrawl_brand_settings',
    // 084: per-member Google Drive connection (post–Stage 6 act/edit); authored only.
    'google_drive_connections',
    // 085: "Save to Google Docs" insert-only ledger; authored only.
    'studio_drive_exports',
    // 087: Studio R3 A2a staff access grants and their audit; authored only.
    'studio_staff_grants','studio_staff_audit',
    // 089: site-edit S2 hand-off jobs and their insert-only events; authored only.
    'site_edit_jobs','site_edit_job_events',
    // 090: site-edit S3 signed receipts; authored only.
    'site_edit_receipts',
    // 091: site-edit S4 live-page checks; authored only.
    'site_edit_live_checks',
    // 097: Retainer OS Slice B insert-only month snapshots; authored only.
    'brand_month_snapshots',
    // 101: Phase 3 advisory client review decisions; applied 2026-11-09 under a named approval.
    'client_report_reviews',
    // 105: Studio turn receipts and idempotency key (columns only, no table);
    // 106: internal MCP call audit; applied 2026-11-10 under a named approval.
    'studio_mcp_calls',
    // 107: Phase 4 per-fix billing (account control, usage ledger, invoice
    // mirror); applied 2026-11-11 under a named approval.
    'account_billing', 'fix_billing_events', 'billing_invoices', 'billing_invoice_requests',
    // 121: citation outreach page checks; authored only.
    'outreach_page_checks', 'outreach_page_check_slots', 'outreach_search_slots',
    // 122: citation outreach pitch drafts; authored only.
    'outreach_pitch_briefs', 'outreach_pitch_drafts', 'outreach_pitch_draft_slots', 'outreach_target_dismissals',
    'work_item_answer_rechecks', 'work_item_answer_recheck_subjects',
    // 127: Phase 6.1 sealed funnel daily aggregates; authored only.
    'funnel_daily_aggregates',
    // 128: Phase 11.1 lifecycle preferences and in-app reminder ledger; authored only.
    'lifecycle_preferences', 'lifecycle_reminders',
    // 131: private weekly review. Verified in disposable PGlite only.
    'weekly_review_grants', 'weekly_reviews', 'weekly_review_events',
    'weekly_review_samples',
    'weekly_review_work_events',
    'weekly_review_policy_events', 'weekly_review_diagnostics', 'weekly_review_outcome_holds',
    'weekly_review_capacity_events', 'weekly_review_health_history', 'weekly_review_exception_events',
    'weekly_review_recovery_events',
    'weekly_review_rank_events', 'weekly_review_schedule_events', 'weekly_review_response_targets',
    'weekly_review_followup_events',
    'weekly_review_rank_policies', 'weekly_review_forecasts', 'weekly_review_sandbox_runs',
    'weekly_review_sandbox_decisions',
    'weekly_review_recovery_actions',
    'weekly_review_sandbox_validations',
    'weekly_review_pilot_history',
    'weekly_review_pilot_reviews',
    'weekly_review_pilot_assignments',
    'weekly_review_pilot_operations',
    ...listMigrationFiles().flatMap(f => migrationCreatedIndexes(sqlFor(f))),
  ])
}

describe('unappliedBaselineClaims', () => {
  it('requires the pilot ownership and renewal ledger for 151', () => {
    const relations = allRelations()
    relations.delete('weekly_review_pilot_operations')
    expect(unappliedBaselineClaims(entries(listMigrationFiles()), relations)).toEqual([
      {filename:'151_weekly_review_pilot_operations.sql',missing:['weekly_review_pilot_operations']},
    ])
  })

  it('requires the reviewer assignment ledger for 150', () => {
    const relations = allRelations()
    relations.delete('weekly_review_pilot_assignments')
    expect(unappliedBaselineClaims(entries(listMigrationFiles()), relations)).toEqual([
      {filename:'150_weekly_review_pilot_assignments.sql',missing:['weekly_review_pilot_assignments']},
    ])
  })

  it('requires the independent review ledger for 148', () => {
    const relations = allRelations()
    relations.delete('weekly_review_pilot_reviews')
    expect(unappliedBaselineClaims(entries(listMigrationFiles()), relations)).toEqual([
      {filename:'148_weekly_review_pilot_reviews.sql',missing:['weekly_review_pilot_reviews']},
    ])
  })

  it('requires the pending pilot history ledger before baselining 147', () => {
    const relations = allRelations()
    relations.delete('weekly_review_pilot_history')
    expect(unappliedBaselineClaims(entries(listMigrationFiles()), relations)).toEqual([
      { filename: '147_weekly_review_pilot_history.sql', missing: ['weekly_review_pilot_history'] },
    ])
  })

  it('requires the private decision log before baselining weekly reviews', () => {
    const relations = allRelations()
    relations.delete('weekly_review_events')
    expect(unappliedBaselineClaims(entries(listMigrationFiles()), relations)).toEqual([
      { filename: '131_weekly_reviews.sql', missing: ['weekly_review_events'] },
    ])
  })

  it('passes a baseline whose objects all exist', () => {
    const files = listMigrationFiles()

    expect(unappliedBaselineClaims(entries(files), allRelations())).toEqual([])
  })

  it('requires the 118 dated offer-change table to baseline Studio results', () => {
    const table = 'studio_offer_drift_days'
    const relations = allRelations()
    relations.delete(table)
    expect(unappliedBaselineClaims(entries(listMigrationFiles()), relations)).toEqual([
      { filename: '118_studio_goal_results.sql', missing: [table] },
    ])
  })

  it('requires the 117 unique replacement index to baseline linked approvals', () => {
    const index = 'studio_one_replacement_per_approval'
    const relations = allRelations()
    relations.delete(index)
    const claims = unappliedBaselineClaims(entries(listMigrationFiles()), relations)
    expect(claims).toEqual([{ filename: '117_studio_offer_reviews.sql', missing: [index] }])
  })

  it('refuses to record 021 when the local_trust tables are absent', () => {
    // The scenario the guard exists for. 021's own header says it "has never
    // been applied", while CLAUDE.md listed 001-026 as applied and its baseline
    // command excepted only 027/029/030/031 — so following the docs verbatim
    // would have recorded 021 as applied and permanently stranded these three
    // tables, which lib/localTrust/store.ts queries directly.
    const without021 = new Set([...allRelations()].filter(t => !t.startsWith('local_trust')))
    const claims = unappliedBaselineClaims(entries(listMigrationFiles()), without021)

    expect(claims.map(c => c.filename)).toEqual(['021_local_trust_roi.sql'])
    expect(claims[0].missing.sort()).toEqual([
      'local_trust_actions', 'local_trust_actions_snapshot_idx',
      'local_trust_profiles', 'local_trust_profiles_account_idx',
      'local_trust_snapshots', 'local_trust_snapshots_client_month_idx',
    ])
  })

  it('says nothing about a migration excluded via --except', () => {
    // Pending migrations legitimately have no tables yet; excepting them is the
    // correct action, so they must not be reported.
    // 098 builds on 027's client_report tables (its partial index names one), and 101
    // names its index `client_report_reviews_scope_idx`, so excepting 027 means excepting both.
    const files = listMigrationFiles().filter(f => f !== '027_client_report_snapshots.sql'
      && f !== '098_monthly_client_reports.sql' && f !== '101_client_report_reviews.sql')
    const without027 = new Set([...allRelations()].filter(t => !t.startsWith('client_report')))

    expect(unappliedBaselineClaims(entries(files), without027)).toEqual([])
  })

  it('leaves migrations that create no tables unjudged', () => {
    // 030 only sets a column default; there is nothing to probe, and absence of
    // evidence must not read as evidence of absence.
    expect(migrationCreatedTables(sqlFor('030_accounts_plan_default_basic.sql'))).toEqual([])
    expect(unappliedBaselineClaims(
      entries(['030_accounts_plan_default_basic.sql']), new Set<string>(),
    )).toEqual([])
  })
})

describe('migrationCreatedIndexes', () => {
  it('finds the real index names, in every spelling the repo uses', () => {
    // Names spot-checked against pg_indexes after applying all 30 migrations to
    // a throwaway PostgreSQL 16.
    expect(migrationCreatedIndexes(sqlFor('031_pulse_weekly_summary_unique.sql')))
      .toEqual(['pulse_weekly_summary_client_week_platform_unique'])
    expect(migrationCreatedIndexes(sqlFor('021_local_trust_roi.sql'))).toEqual([
      'local_trust_profiles_account_idx',
      'local_trust_snapshots_client_month_idx',
      'local_trust_actions_snapshot_idx',
    ])
  })

  it('ignores an index mentioned only in a comment', () => {
    expect(migrationCreatedIndexes('-- create index ghost_idx on t (a)')).toEqual([])
  })

  it('makes an index-only migration judgeable, which tables alone could not', () => {
    // 031 creates no table at all, so the table-only check had nothing to test
    // and would have waved a false baseline claim straight through. Two of the
    // four pending migrations are this shape.
    const sql = sqlFor('031_pulse_weekly_summary_unique.sql')

    expect(migrationCreatedTables(sql)).toEqual([])
    expect(migrationCreatedRelations(sql)).toHaveLength(1)

    const claims = unappliedBaselineClaims(
      entries(['031_pulse_weekly_summary_unique.sql']), new Set<string>(),
    )
    expect(claims.map(c => c.filename)).toEqual(['031_pulse_weekly_summary_unique.sql'])
  })
})

describe('planMigrations', () => {
  it('returns the documented pending set given the documented ledger', () => {
    const files = listMigrationFiles()
    const pending = [
      '027_client_report_snapshots.sql',
      '029_scans_client_id.sql',
      '030_accounts_plan_default_basic.sql',
      '031_pulse_weekly_summary_unique.sql',
      '032_pulse_metrics_indexes.sql',
    ]
    const claimedApplied = files.filter(f => !pending.includes(f))

    expect(planMigrations(files, claimedApplied)).toEqual(pending)
  })
})

describe('assertBaselined', () => {
  // The one function here that can destroy production, and it had no coverage
  // of any kind. It is an AND of exactly two facts, and both edges matter.
  function pool(ledgerRows: number, hasAccounts: number) {
    return { query: async () => ({ rows: [{ ledger_rows: ledgerRows, has_accounts: hasAccounts }] }) }
  }

  it('refuses a populated database with an empty ledger', async () => {
    // Production before the runner existed: tables applied by hand, no ledger.
    // Proceeding would replay 001 onward over live data.
    await expect(assertBaselined(pool(0, 1) as never)).rejects.toThrow(/empty schema_migrations/)
  })

  it('allows a genuinely fresh database', async () => {
    // No accounts table and no ledger is the bootstrap path, not production.
    await expect(assertBaselined(pool(0, 0) as never)).resolves.toBeUndefined()
  })

  it('allows a database that has already been baselined', async () => {
    await expect(assertBaselined(pool(29, 1) as never)).resolves.toBeUndefined()
  })

  it('is disarmed by a single ledger row — which is why baselining is one statement', async () => {
    // Pins the sharp edge rather than pretending it away: the guard checks that
    // the ledger is EMPTY, so one row from a half-finished baseline lets a run
    // proceed against production. That is the reason --baseline inserts in a
    // single statement instead of a loop.
    await expect(assertBaselined(pool(1, 1) as never)).resolves.toBeUndefined()
  })

  it('points the operator at --verify rather than at a stale --except list', async () => {
    // The old message named only 027, which would have buried 029, 030 and 031.
    await expect(assertBaselined(pool(0, 1) as never)).rejects.toThrow(/--verify/)
  })
})

it('refuses to baseline 040 when its private entity table is absent', () => {
  const relations = allRelations()
  relations.delete('client_entities')
  expect(unappliedBaselineClaims(entries(['040_client_entities.sql']), relations))
    .toEqual([{ filename: '040_client_entities.sql', missing: ['client_entities'] }])
})

it('refuses to baseline 041 when its private draft table is absent', () => {
  const relations = allRelations()
  relations.delete('evidence_work_items')
  expect(unappliedBaselineClaims(entries(['041_evidence_work_items.sql']), relations))
    .toEqual([{ filename: '041_evidence_work_items.sql', missing: ['evidence_work_items'] }])
})

it('refuses to baseline 042 when immutable review and audit relations are absent', () => {
  const tables = ['work_item_versions','work_item_decisions','account_approver_state','account_approver_events']
  const relations = allRelations()
  tables.forEach(table => relations.delete(table))
  expect(unappliedBaselineClaims(entries(['042_change_set_approvals.sql']), relations).map(claim => ({...claim,missing:[...claim.missing].sort()})))
    .toEqual([{filename:'042_change_set_approvals.sql', missing:[...tables].sort()}])
})

it('refuses to baseline 043 when delivery history is absent', () => {
  const relations = allRelations()
  relations.delete('work_item_delivery_events')
  expect(unappliedBaselineClaims(entries(['043_delivery_attestations.sql']), relations))
    .toEqual([{filename:'043_delivery_attestations.sql',missing:['work_item_delivery_events']}])
})

it('refuses to baseline 045 when export receipts are absent', () => {
  const relations = allRelations()
  relations.delete('work_item_export_events')
  expect(unappliedBaselineClaims(entries(['045_export_events.sql']), relations))
    .toEqual([{filename:'045_export_events.sql',missing:['work_item_export_events']}])
})

it('refuses to baseline 044 when approved source storage is absent', () => {
  // Recording a migration as applied removes the only path by which its objects
  // would ever be created, so the guard has to see both of 044's tables.
  const relations = allRelations()
  relations.delete('client_sources')
  relations.delete('client_source_versions')
  expect(unappliedBaselineClaims(entries(['044_approved_sources.sql']), relations))
    .toEqual([{filename:'044_approved_sources.sql',missing:['client_sources','client_source_versions']}])
})
