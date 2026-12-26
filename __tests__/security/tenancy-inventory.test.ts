import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Every SQL statement that touches a tenant-bearing table constrains the tenant,
 * or is declared here with the reason it cannot.
 *
 * Migration `036` dropped all 30 Supabase-era policies and disabled RLS, and the
 * app role keeps `BYPASSRLS` deliberately — so there is no database-level backstop
 * at all. Tenancy is whatever the query text says and nothing else. The owner-loop
 * tables (`041`–`046`) are proven against real Postgres by the five `C9*` suites,
 * but those suites say nothing about the older feature stores — Pulse, the prompt
 * bank, Local Trust, the agent tables, authority overrides — which is exactly what
 * AC-12 still called PARTIAL: "nothing yet proves the negative for the older
 * feature stores".
 *
 * This proves that negative by construction, over every statement in the tree.
 *
 * The naive rule — "every statement must contain `account_id`" — is wrong, and
 * wrong in the direction that matters. Most statements that do not carry the
 * predicate are correct: the account was proven one statement earlier, against
 * `clients` or `scans`, and the second statement then addresses the row by an id
 * that check just validated. So this follows the shape of
 * `__tests__/api/route-gate-inventory.test.ts`: a statement is scoped when its
 * OWN text constrains the account, or when the function it sits in first proves
 * ownership some other way.
 *
 * Scope is the enclosing function rather than the whole file, because file-level
 * would let one gated function vouch for an ungated neighbour — the precise
 * mistake this is looking for.
 */

/**
 * Tables carrying a tenant, and how. The value is documentation, not logic: it
 * records why the table is in this list, so the next person can tell a missing
 * entry from a deliberate omission.
 *
 * Omitted on purpose: `profiles` and `accounts` are addressed by the session's
 * own ids rather than a caller-supplied one, and `schema_migrations`,
 * `cron_runs`, `industry_packs`, `regional_packs` and `plan_features` carry no
 * tenant at all.
 */
const TENANT_TABLES: Record<string, string> = {
  weekly_review_grants: 'account_id + client_id (131)',
  weekly_reviews: 'account_id + client_id + approved artifact version (131)',
  weekly_review_events: 'account_id + client_id + job (131)',
  weekly_review_samples: 'account_id + client_id + executive artifact version (132)',
  weekly_review_work_events: 'account_id + client_id + private work item (133)',
  weekly_review_policy_events: 'account_id + client_id + grant revision (135)',
  weekly_review_policy: 'account_id + client_id + current grant revision (135)',
  weekly_review_diagnostics: 'account_id + client_id + grant revision (135)',
  weekly_review_outcome_holds: 'account_id + client_id + work item (135)',
  weekly_review_capacity_events: 'account_id + member, account-wide manager capacity (136)',
  weekly_review_health_history: 'account_id + client_id + grant revision + UTC week (136)',
  weekly_review_exception_events: 'account_id + client_id + job + occurrence (136)',
  weekly_review_recovery_events: 'account_id + client_id + grant revision + recovery episode (137)',
  weekly_review_rank_events: 'account_id + client_id + approved release + member (138)',
  weekly_review_schedule_events: 'account_id + client_id + work item (138)',
  weekly_review_response_targets: 'account_id + client_id + grant revision (138)',
  weekly_review_followup_events: 'account_id + client_id + grant revision + verified recovery (140)',
  weekly_review_rank_policies: 'account_id + client_id + grant revision + version (141)',
  weekly_review_forecasts: 'account_id + client_id + grant revision + forecast date (141)',
  weekly_review_sandbox_runs: 'account_id + client_id + grant revision + diagnostic (141)',
  weekly_review_sandbox_decisions: 'account_id + client_id + grant revision + local rehearsal and decision (142)',
  weekly_review_recovery_actions: 'account_id + client_id + grant revision + recovery action version (143)',
  weekly_review_sandbox_validations: 'account_id + client_id + grant revision + diagnostic + local decision (144)',
  // Direct `account_id` column.
  outcome_integration_settings: 'account_id + client_id (071/072)',
  site_edit_jobs: 'account_id + client_id, composite FK onto the approved version (089)',
  site_edit_job_events: 'account_id, composite FK onto its job (089)',
  site_edit_receipts: 'account_id, composite FK onto its job (090)',
  site_edit_live_checks: 'account_id, composite FKs onto its job, actor and attestation (091)',
  outcome_ingest_credentials: 'account_id + client_id (071/072)',
  outcome_query_clusters: 'account_id + client_id (071/072)',
  outcome_events: 'account_id + client_id (071/072)',
  outcome_deployments: 'account_id + client_id (071/072)',
  outcome_attempts: 'account_id + client_id (071/072)',
  outcome_attempt_receipts: 'account_id + client_id (071/072)',
  outcome_regressions: 'account_id + client_id (071/072)',
  search_console_appearance: 'account_id + client_id (071/072)',
  monitored_queries: 'account_id + client_id (074/075)',
  ai_observations: 'account_id + client_id (074/075)',
  visibility_reviews: 'account_id + client_id (074/075)',
  visibility_drafts: 'account_id + client_id (074/075)',
  visibility_settings: 'account_id + client_id (074/075)',
  visibility_revalidations: 'account_id + client_id (074/075)',
  visibility_revalidation_attempts: 'account_id + client_id (074/075)',
  visibility_page_snapshots: 'account_id + client_id (074/075)',
  visibility_completion_events: 'account_id + client_id (074/075)',
  clients: 'account_id (004)',
  scans: 'account_id (008), client_id (029)',
  account_report_branding: 'account_id (027)',
  client_reports: 'account_id (027)',
  client_report_versions: 'account_id (027)',
  client_entities: 'account_id (040)',
  client_sources: 'account_id (044)',
  client_source_versions: 'account_id (044)',
  onboarding_progress: 'account_id (056)',
  pulse_runs:'account_id + client_id (057)',
  pulse_run_items:'account_id + client_id + run_id (057)',
  pulse_item_attempts:'account_id + client_id + item_id (057)',
  pulse_classification_attempts:'account_id + client_id + accepted attempt/item (058)',
  pulse_competitor_forms: 'account_id + client_id, security-invoker competitor configuration view (124)',
  pulse_answer_competitors: 'account_id + client_id, security-invoker eligible answer subject view (124)',
  evidence_work_items: 'account_id (041)',
  work_item_versions: 'account_id (041)',
  work_item_decisions: 'account_id (042)',
  work_item_delivery_events: 'account_id (043)',
  work_item_export_events: 'account_id (045)',
  account_approver_state: 'account_id (042)',
  account_approver_events: 'account_id (042)',
  authenticated_scan_monthly_usage: 'account_id (025)',
  studio_live_weekly_usage: 'account_id (080)',
  studio_threads: 'account_id + client_id + profile_id (081)',
  studio_page_improvements: 'account_id + client_id, approval and scoped replacement lineage (115–117)',
  studio_offer_drift_days: 'account_id + client_id + improvement_id, observed offer changes in UTC (118)',
  studio_section_rewrite_requests: 'account_id + client_id + improvement_id, immutable request receipts (116)',
  studio_thread_turns: 'account_id + client_id + profile_id (081)',
  studio_mcp_calls: 'account_id + client_id (106), profile id frozen without FK',
  outreach_page_checks: 'account_id + client_id (121)',
  outreach_page_check_slots: 'account_id + client_id + week_start, the atomic weekly page-check ceiling (121)',
  outreach_search_slots: 'account_id + client_id + week_start, the atomic weekly outreach web-search ceiling (121)',
  local_trust_profiles: 'account_id (021)',
  local_trust_snapshots: 'account_id (021)',
  local_trust_actions: 'account_id (021)',
  content_briefs: 'account_id (018)',
  google_connections: 'account_id (054)',
  search_console_bindings: 'account_id (054)',
  search_console_daily: 'account_id (054)',
  search_console_page_queries: 'account_id (054)',
  search_console_sync_runs: 'account_id (054)',
  competitors: 'account_id (061)',
  // Tenant through the parent row.
  pulse_metrics: 'client_id -> clients.account_id',
  pulse_weekly_summary: 'client_id -> clients.account_id',
  prompt_bank: 'client_id -> clients.account_id',
  notifications: 'client_id -> clients.account_id',
  agent_competitors: 'scan_id -> scans.client_id -> clients.account_id',
  agent_progress: 'scan_id -> scans.client_id -> clients.account_id',
  agent_recommendations: 'scan_id -> scans.client_id -> clients.account_id',
  authority_overrides: 'client_id (nullable) -> clients.account_id',
  ai_citation_log: 'client_id -> clients.account_id',
  topical_clusters: 'client_id -> clients.account_id',
  chunk_analysis: 'client_id -> clients.account_id',
  domain_signals: 'client_id -> clients.account_id',
  fix_packs: 'scan_id -> scans.account_id',
}

/**
 * Tokens meaning "this function established which account is asking, and that
 * the row it is about to address belongs to that account".
 *
 * Deliberately broad, in the same direction as the route-gate list: a false
 * negative here forces a declaration, which is a conversation; a false positive
 * would silently bless a cross-account read.
 */
const OWNERSHIP_TOKENS = [
  'account_id',                 // the predicate itself, in this or a sibling statement
  'accountId',                  // ...or the value on its way into one
  'authorizeLocalTrustClient',  // lib/localTrust/guard.ts: auth -> entitlement -> ownership
  'assertLocalTrustAccess',
  'authorizePromptBank',        // lib/prompts/guard.ts
  'authorizeClient',
  'loadOwnedReportScan',        // lib/reports/store.ts: ownership proven before the join
  'requireApiAdmin',            // platform-wide by design, and gated as such
  'requireAdmin',
]

/**
 * Statements that do NOT constrain a tenant, each with the reason it is safe.
 * Keyed by `path::function`, which survives edits that shift line numbers.
 *
 * Adding an entry is how a statement becomes cross-account, rather than
 * forgetting a predicate being how it happens.
 */
const DECLARED: Record<string, string> = {
  // ---- Public by design: a scan result is a shareable link. ----
  'app/[lang]/result/[id]/page.tsx::getScan':
    'The public result page. It fetches the row by unguessable uuid for anyone holding the link, ' +
    'and the account is consulted one function later rather than here: ResultPage calls ' +
    'canViewFullResult(scan.account_id, profile?.account_id) and serves buildPublicResultSummary ' +
    'to everyone else. Fetch-then-filter, not filter-then-fetch — deliberate, because the public ' +
    'summary is computed FROM the full row.',
  'app/[lang]/result/[id]/opengraph-image.tsx::Image':
    'The same public page\'s OG card. It renders domain, score and grade, all three of which ' +
    'buildPublicResultSummary already publishes to anonymous viewers of that same id.',
  // ---- Cron-authenticated: the system is the caller, so there is no session to scope to. ----
  'lib/pulse/schedule.ts::countConfiguredClients':
    'Cron scheduling. Returns a single integer — the configuredClients signal that distinguishes ' +
    '"nothing was ever set up" from "nothing was due" — and no row, column or id of any account.',
}

/**
 * Cross-account reads that the token rule CANNOT see, declared anyway.
 *
 * OWNERSHIP_TOKENS treats any mention of `account_id` as scoping, which is right
 * for a predicate like `where account_id = ${accountId}` — and wrong for a join
 * that only relates two rows' account_ids to each other. Such a statement reads
 * every account's rows while looking scoped, so it would never reach DECLARED
 * (whose "declares nothing that is now scoped" test would even reject it). This
 * list is where it is stated instead, with the reason, and the test below keeps
 * each entry pointing at a live function that still carries tenant SQL.
 */
const ACCOUNT_BLIND_BY_DESIGN: Record<string, string> = {
  'lib/site-edit/receipt-store.ts::loadReceiptJob':
    'Site-edit S3 receipt endpoint has no session: the opaque job UUID AISO minted and sent only to the executor, inside a body it signed, establishes scope, and the lookup runs only after the receipt HMAC verified. Every join pins the job to its own account and the write is bound to that account by composite FK.',
  'lib/visibility/cron.ts::loadVisibilityAutomationTargets': 'Cron-authenticated opt-in target selection across accounts; active creator and client, each subsequent operation uses the returned account/client scope.',
  'lib/visibility/cron.ts::loadDueVisibilityJobs': 'Cron-authenticated bounded pending-job selection across accounts. Job authorization, leases and final writes use each row account/client; no browser-supplied scope.',
  'lib/visibility/jobs.ts::repairVisibilityLeases': 'Cron-only bounded stale-lease repair matches job/account/client/token to each existing attempt and never sends a provider request.',
  'lib/outcome-integrations/credentials.ts::loadOutcomeCredential':
    'Opaque key establishes scope; active creator, owned client/account joins, commercial entitlement and exact-body HMAC are required before ingestion. No caller account parameter.',
  'lib/brand-month/queue.ts::loadDueMonthBrands':
    'The selection made by the scheduled month-snapshot cron (Retainer OS Slice B, Q4 automatic): brands of ' +
    'every account missing a due snapshot. The cron is authenticated by CRON_SECRET and has no session. Its only ' +
    'account predicate is the join (a.id = c.account_id); the route checks entitlement per account and writes ' +
    'only through recordDueSnapshots, whose insert carries account_id and client ownership.',
  'lib/outreach/page-check-store.ts::listRecentOutreachRuns':
    'The selection made by the daily Pulse cron repair-mode sweep (citation outreach, spec §3): terminal ' +
    'outreach runs of every account updated in the last 7 days that still cite an unchecked URL, least recently ' +
    'checked brand first, catching page checks whose after() step did not finish. The cron is authenticated by ' +
    'CRON_SECRET and has no session. Its only account predicates are joins (c.account_id = r.account_id, ' +
    'i.account_id = r.account_id, pc.account_id = r.account_id). Each row carries its own account_id, and ' +
    'checkOutreachPages re-checks that account\'s entitlement and filters every read and write by it.',
  'lib/integrations/search-console/store.ts::loadDueBindings':
    'The selection made by the Search Console cron (spec §6): the due bindings of every account, by ' +
    'design, like alert evaluation. The cron is authenticated by CRON_SECRET and has no session to ' +
    'scope to. Its only account predicates are joins (g.account_id = b.account_id, c.account_id = ' +
    'b.account_id, a.id = b.account_id, and the ledger lateral on b.account_id), which keep each ' +
    'binding paired with the connection, brand, plan and ledger of its own account but select across ' +
    'accounts. Each row carries ' +
    'its own account_id, and every write syncBinding makes for that row uses that value.',
}

/**
 * Every unscoped statement, declared or not. Pinned because DECLARED is keyed by
 * function: a second unscoped statement added to an already-declared function
 * would otherwise need no new entry and would land unreviewed. This number makes
 * it a visible edit.
 */
// T10 scopes the onboarding prefill to the session or its signed public-scan intent.
const EXPECTED_UNSCOPED_TOTAL = 3

const ROOT = process.cwd()
const BACKSLASH = String.fromCharCode(92)

function sourceFiles(): string[] {
  const found: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (entry === 'node_modules' || entry === '.next') continue
      const path = join(dir, entry)
      if (statSync(path).isDirectory()) walk(path)
      else if (/\.tsx?$/.test(entry)) found.push(path)
    }
  }
  // `lib` and `app` are the request paths. `scripts/` is excluded: those run
  // from an operator's shell against MIGRATE_DATABASE_URL, where holding the
  // owner credential is the authorisation and there is no caller to confuse.
  walk(join(ROOT, 'lib'))
  walk(join(ROOT, 'app'))
  return found.map(p => relative(ROOT, p).split(sep).join('/')).sort()
}

/**
 * Both tagged forms. `const sql = db()` then `` sql`…` `` is the documented one,
 * but 19 statements skip the local and tag the singleton directly — `` db()`…` ``
 * — including every `notifications` query, the three `fix` routes, the alerts
 * route and the public result page. A matcher that knew only the first form
 * would have reported those files as carrying no SQL at all, which is the
 * quietest way for an inventory like this to be wrong.
 */
const TAGS = ['sql`', 'db()`', 'writeSummary`']

/** Tagged SQL templates, tracking `${}` nesting so an interpolation cannot end one early. */
function sqlStatements(source: string): Array<{ index: number; text: string }> {
  const found: Array<{ index: number; text: string }> = []
  for (let i = 0; i < source.length; i++) {
    const tag = TAGS.find(candidate => source.startsWith(candidate, i))
    if (!tag) continue
    if (/[\w.]/.test(source[i - 1] ?? '')) continue // `mysql\`` and friends
    let j = i + tag.length
    let depth = 0
    let text = ''
    while (j < source.length) {
      const char = source[j]!
      if (char === BACKSLASH) { text += source[j]! + (source[j + 1] ?? ''); j += 2; continue }
      if (char === '$' && source[j + 1] === '{') { depth++; text += '${'; j += 2; continue }
      if (char === '}' && depth > 0) { depth--; text += '}'; j++; continue }
      if (char === '`' && depth === 0) break
      text += char
      j++
    }
    found.push({ index: i, text })
    i = j
  }
  return found
}

/**
 * Top-level declarations only — anchored to column 0, which is where this
 * codebase puts them.
 *
 * Anchoring is not a convenience. An unanchored pattern matches the inline arrow
 * in `runQuery(() => sql`…`)` and treats it as a declaration, which cuts the
 * ownership window off just before the statement and reports
 * `lib/reports/store.ts::rows` — a function that does not exist — as unscoped,
 * when the real enclosing function proves ownership on its first line. A nested
 * arrow belongs to the function around it, and so does its tenancy proof.
 */
const FUNCTION_DECLARATION =
  /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+(\w+)|^(?:export\s+)?const\s+(\w+)\s*=/gm

/** The name of the function a character offset sits inside, by nearest preceding declaration. */
function enclosingFunction(source: string, offset: number): string {
  let name = '(top level)'
  for (const match of source.matchAll(FUNCTION_DECLARATION)) {
    if (match.index! > offset) break
    name = match[1] ?? match[2] ?? name
  }
  return name
}

/** Text from the enclosing declaration to the next one — the window ownership must appear in. */
function functionBody(source: string, offset: number): string {
  let start = 0
  let end = source.length
  for (const match of source.matchAll(FUNCTION_DECLARATION)) {
    if (match.index! <= offset) start = match.index!
    else { end = match.index!; break }
  }
  return source.slice(start, end)
}

type Finding = { key: string; tables: string[]; statement: string }

function unscopedStatements(): Finding[] {
  const findings: Finding[] = []
  for (const file of sourceFiles()) {
    const source = readFileSync(join(ROOT, file), 'utf8')
    if (!TAGS.some(tag => source.includes(tag))) continue
    for (const statement of sqlStatements(source)) {
      const flat = statement.text.replace(/\s+/g, ' ').trim()
      const lowered = flat.toLowerCase()
      const tables = Object.keys(TENANT_TABLES).filter(table =>
        new RegExp(`\\b${table}\\b`).test(lowered),
      )
      if (tables.length === 0) continue
      const scope = functionBody(source, statement.index)
      if (OWNERSHIP_TOKENS.some(token => scope.includes(token))) continue
      findings.push({
        key: `${file}::${enclosingFunction(source, statement.index)}`,
        tables,
        statement: flat.slice(0, 160),
      })
    }
  }
  return findings
}

/** Every function holding a statement that touches a tenant-bearing table, scoped or not. */
function tenantStatementFunctions(): Set<string> {
  const keys = new Set<string>()
  for (const file of sourceFiles()) {
    const source = readFileSync(join(ROOT, file), 'utf8')
    if (!TAGS.some(tag => source.includes(tag))) continue
    for (const statement of sqlStatements(source)) {
      const lowered = statement.text.toLowerCase()
      if (Object.keys(TENANT_TABLES).some(table => new RegExp(`\\b${table}\\b`).test(lowered))) {
        keys.add(`${file}::${enclosingFunction(source, statement.index)}`)
      }
    }
  }
  return keys
}

const FINDINGS = unscopedStatements()
const UNDECLARED = FINDINGS.filter(finding => !DECLARED[finding.key])

describe('every tenant-bearing statement is scoped or declared', () => {
  it('finds the statements at all', () => {
    // A broken walk or a broken extractor would make this suite vacuous while
    // still passing, which is the failure mode it exists to prevent elsewhere.
    const files = sourceFiles()
    expect(files.length).toBeGreaterThan(200)
    expect(files).toContain('app/api/pulse/run/route.ts')

    const statements = files
      .map(file => sqlStatements(readFileSync(join(ROOT, file), 'utf8')).length)
      .reduce((total, count) => total + count, 0)
    expect(statements).toBeGreaterThan(150)
  })

  it('reads both tagged forms', () => {
    // One known statement per form, named outright. Without this, dropping
    // either tag from TAGS would quietly shrink the inventory to nothing and
    // every other assertion here would still pass.
    const fromDbTag = sqlStatements(
      readFileSync(join(ROOT, 'app/[lang]/result/[id]/page.tsx'), 'utf8'),
    ).map(statement => statement.text)
    expect(fromDbTag.join(' ')).toContain('from scans')

    const fromSqlTag = sqlStatements(
      readFileSync(join(ROOT, 'app/api/pulse/run/route.ts'), 'utf8'),
    ).map(statement => statement.text)
    expect(fromSqlTag.join(' ')).toContain('from prompt_bank')
  })

  it('reads the summary tag and both competitor views', () => {
    const summary = sqlStatements(
      readFileSync(join(ROOT, 'lib/pulse/summary.ts'), 'utf8'),
    ).map(statement => statement.text).join(' ')
    expect(summary).toContain('with summary_scope')
    expect(summary).toContain('pulse_weekly_summary')

    const evidence = sqlStatements(
      readFileSync(join(ROOT, 'lib/pulse/competitor-evidence.ts'), 'utf8'),
    ).map(statement => statement.text).join(' ')
    expect(evidence).toContain('pulse_competitor_forms')
    expect(evidence).toContain('pulse_answer_competitors')
    expect(TENANT_TABLES).toHaveProperty('pulse_competitor_forms')
    expect(TENANT_TABLES).toHaveProperty('pulse_answer_competitors')

    const live = tenantStatementFunctions()
    expect([...live]).toContain('lib/pulse/summary.ts::computeWeeklySummary')
    expect([...live]).toContain('lib/pulse/competitor-evidence.ts::readCompetitorEvidence')
  })

  it('leaves no statement unscoped and undeclared', () => {
    const report = UNDECLARED.map(
      finding => `  ${finding.key}\n    [${finding.tables.join(', ')}] ${finding.statement}`,
    ).join('\n')
    expect(
      UNDECLARED,
      'These statements touch a tenant-bearing table, and neither they nor the function ' +
        'around them constrain the account. Add an account_id predicate, prove ownership first, ' +
        `or declare the entry with the reason it is safe:\n${report}`,
    ).toEqual([])
  })

  it('declares nothing that is now scoped', () => {
    // A declaration that stops describing reality is worse than none: it reads
    // as a reviewed exception while the code below it has moved on.
    const live = new Set(FINDINGS.map(finding => finding.key))
    for (const key of Object.keys(DECLARED)) {
      expect([...live], `${key} is declared cross-account but is now scoped; remove its entry.`).toContain(key)
    }
  })

  it('keeps every account-blind declaration pointing at live tenant SQL the token rule passes', () => {
    const live = tenantStatementFunctions()
    const unscoped = new Set(FINDINGS.map(finding => finding.key))
    for (const [key, reason] of Object.entries(ACCOUNT_BLIND_BY_DESIGN)) {
      expect(reason.length, `${key} needs its reason`).toBeGreaterThan(40)
      expect([...live], `${key} no longer holds tenant SQL; remove its entry.`).toContain(key)
      // One that the token rule already flags belongs in DECLARED, not here.
      expect([...unscoped], `${key} is flagged as unscoped; declare it in DECLARED instead.`).not.toContain(key)
      expect(DECLARED[key]).toBeUndefined()
    }
  })

  it('pins how many statements are unscoped in total', () => {
    // The per-entry list above is keyed by function, so a second unscoped
    // statement added to an already-declared function would not need a new
    // entry. This number does, which is what makes that a visible edit.
    expect(FINDINGS.length).toBe(EXPECTED_UNSCOPED_TOTAL)
  })
})
