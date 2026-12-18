# Phase 2E-1 — Activation Health and Stalled-Brand Diagnosis Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give a platform administrator a read-only diagnosis of each active brand's monitoring and first usable evidence within one selected account.

**Architecture:** Extend the existing directory page and GET route with a scoped `activation` view. One parameterized statement retrieves a page and its facts. Reuse the owner's availability, coverage and guidance functions, then send an allowlisted result to a bilingual responsive view.

**Tech Stack:** Node 24.x, Next.js 16 App Router, React 19, TypeScript, next-intl, Neon Postgres, Vitest, PGlite, Playwright and axe.

**Spec:** [Activation Health and Stalled-Brand Diagnosis](../specs/2026-12-17-activation-health-design.md). Read both documents against the Phase 2D baseline `32aea558` or its verified successor.

## Global Constraints

- Read `AGENTS.md`, `CLAUDE.md`, `docs/development.md` and the installed Next.js guides for pages, server/client components and route handlers. Use `proxy.ts`. No new dependencies or migrations.
- `FEATURE_ADMIN_ACTIVATION_HEALTH=1` is the only opt-in. Server checks only. Preserve all nine unscoped directory views, their response shapes, schema diagnostics and existing role checks.
- Use `db()` tagged templates, bind account and client scope throughout, and resolve commercial inputs with `resolveCommercialEntitlement`. One database statement per Activation data read. No per-brand I/O or broad tenant fallback.
- Use Monday UTC weeks, `PAGE_SIZE = 25`, `MAX_PROMPTS = 50` and migration 123's `pulse_usable_answers`. Count canonical work only. Retests affect regular allowance only. Exclude outreach and answer rechecks from both.
- Preserve unknown, unavailable, no overview, negative verdict and measured zero. Never serialize private inputs, raw answers or raw errors. No dispatch, repair, migration, external provider, mutation, notification or new telemetry.
- Use `messages/en.json` and `messages/zh-HK.json`, 44 × 44 px targets, visible keyboard focus and semantic feedback. No customer UI or entitlement changes.
- Implement **2E-1 only**. Leave cohort arithmetic and delivery/recheck monitoring to 2E-2 and 2E-3 as specified. Keep the existing Phase 2D integration inventory issue separate from these commits.

## Review Focus

1. **Ambiguous scope.** The page currently drops array query values. Mixed views or repeated scopes must never select the global directory or trigger another account's read. Tasks 1, 4 and 5.
2. **History versus this week.** An older usable answer or newer retest can coexist with a current failure. Keep the dates visible and diagnose the canonical work. Tasks 2 and 3.
3. **Partial evidence.** No overview, negative brand verdict, conflict, empty manifest and missing manifest lead to distinct displays. A broken brand must not corrupt a valid neighbour. Tasks 2, 3 and 5.
4. **Allowance across pages.** Reservations on a hidden brand still affect eligibility. Filtering, pagination and unreserved work must never double charge or release allowance. Task 3.
5. **Late results.** A slow response, disabled flag or denied retry must clear stale content, including expanded details. Tasks 2, 5 and 6.

---

## File map and execution order

| Task | Files and responsibility |
| --- | --- |
| 1 | `lib/flags.ts`, `.env.example`, `lib/admin/directory-schema.ts`, `lib/admin/directory.ts` define the opt-in, parser and safe separation from global reads. |
| 2 | New `lib/admin/activation-health-model.ts` owns typed rows, pure projection and response validation. |
| 3 | New `lib/admin/activation-health.ts` owns the single server-only scoped statement and normalization into existing monitoring types. |
| 4 | `app/api/admin/directory/route.ts` authenticates, gates, selects the reader and preserves error semantics. |
| 5 | `app/admin/page.tsx`, `components/admin/AdminDirectory.tsx`, new `components/admin/ActivationHealth.tsx` and both catalogues implement navigation, request isolation and display. |
| 6 | `__tests__/components/admin-fixture-writer.ts`, `tests/e2e/admin-directory.spec.ts` and new `docs/ux/activation-health-acceptance.md` prove the complete flow and rollback. |

Use the existing Phase 2D checkout for reference. Record the implementation base with `git rev-parse HEAD` and inspect `git status --short --branch`. Keep unrelated edits out of each commit. Test commands below are PowerShell-compatible with Node 24 first on `PATH`. Run the focused tests after every change and review each task against the spec before continuing.

### Task 1 · Define a scoped directory view

**Files** — Modify the four Task 1 paths above, `__tests__/lib/flags.test.ts` and `__tests__/lib/admin-directory-sql.test.ts`. Create `__tests__/lib/activation-directory-schema.test.ts`.

**Interfaces** — Preserve `DIRECTORY_VIEWS` as the nine legacy values. Extend `DirectoryView` with `'activation'`. Export `requestsActivation(params: URLSearchParams): boolean`, `directoryViewsFor(accountId: string | null, enabled: boolean): readonly DirectoryView[]` and `parseDirectoryQuery(query: URLSearchParams, activationEnabled = false): DirectoryQuery` from `directory-schema.ts`. Keep `readAdminDirectory(query: DirectoryQuery): Promise<DirectoryResult>` for legacy datasets.

- [ ] **Write** `requires exact server opt-in and one selected account`. With `[undefined, '', '0', 'true', ' 1', '1 ', '1']`, assert `expect(enabled).toEqual([false,false,false,false,false,false,true])` even when customer flags are off. Assert `expect(DIRECTORY_VIEWS).toHaveLength(9)` and only a valid scoped, enabled list ends with `activation`.
- [ ] **Write** `rejects ambiguous activation scope in either order`. Detect any occurrence of `view=activation`. Reject duplicate view, page, q or accountId, two identical IDs, empty/missing/invalid scope, `page=0`, `page=10000`, a 121-character trimmed search and disabled parsing. Valid uppercase UUIDs normalize to lowercase in Activation. Accept pages 1 and 9999 and a trimmed 120-character search. Calling the legacy reader with `activation` rejects before SQL.
- [ ] **Run red** with `npm run test:unit -- __tests__/lib/activation-directory-schema.test.ts __tests__/lib/flags.test.ts __tests__/lib/admin-directory-sql.test.ts`. Expect missing helpers or parser rejection for the valid scoped view.
- [ ] **Implement** the server flag `admin_activation_health`, its default-off `.env.example` entry, `getAll` validation and conditional navigation. Define `DIRECTORY_COLUMNS.activation` in this order, `brand`, `state`, `reason`, `week`, `active`, `expected`, `saved`, `classified`, `unresolved`, `first_useful_at`, `last_useful_at`. Keep the global reader unable to handle Activation. Do not expose it in the UI yet.
- [ ] **Run green** with the red command and `npm run test:unit -- __tests__/api/admin-directory.test.ts __tests__/admin-page.test.tsx`. Expect all selected tests to pass and every legacy view to remain selectable.
- [ ] **Commit** the scoped contract.

```powershell
git add -- .env.example lib/flags.ts lib/admin/directory-schema.ts lib/admin/directory.ts __tests__/lib/flags.test.ts __tests__/lib/admin-directory-sql.test.ts __tests__/lib/activation-directory-schema.test.ts
git commit -m "feat(admin): define account-scoped activation directory access"
```

### Task 2 · Project and validate truthful health rows

**Files** — Create `lib/admin/activation-health-model.ts` and `__tests__/lib/activation-health-model.test.ts`. Reuse `lib/view-models/monitoring-guidance.ts`, `lib/pulse/runs/schema.ts` and `lib/pulse/answer-evidence.ts` without changing customer code.

**Interfaces** — Export `ActivationIdentity = { id: string, account_id: string, brand: string, week: string }`. Define `ActivationHealthRow` as `DirectoryRow` with those identity fields, `state: MonitoringState`, `reason: PulseBlockReason | 'unknown' | null`, five nullable count fields and two nullable timestamp fields from the spec. Export `ActivationPage = { view: 'activation', rows: ActivationHealthRow[], page: number, hasMore: boolean }`, `projectActivationRow(identity: ActivationIdentity, facts: MonitoringFacts | null, manifestLength: number | null): ActivationHealthRow` and `decodeActivationPage(input: unknown, accountId: string, page: number): ActivationPage | null`. Keep all server-only imports type-only.

- [ ] **Write** `uses owner guidance and keeps independent dates`. Reuse valid fact shapes from `__tests__/lib/monitoring-guidance.test.ts`. Cover all 12 states in the spec. For valid facts assert `expect(row.state).toBe(deriveMonitoringGuidance(facts).state)`. Test pending plus failure, failure plus unresolved and setup overriding run state. For three saved, two classified and two failed out of five assert `expect(row).toMatchObject({state:'incomplete',expected:5,saved:3,classified:2,unresolved:1})` with both retained dates. Change the two failed items to pending and assert `expect(row.state).toBe('progress')` with unchanged dates and saved, classified and unresolved counts.
- [ ] **Write** `distinguishes measured zero from missing work`. No run yields `[null,null,null,null]` for the four run counts. Empty valid manifest yields `[0,0,0,0]`. Two absent items yield `absent` and `[2,0,0,0]`. A classified negative verdict with a usable reference yields `answer`. Classified successes lacking a usable current reference yield `review`. A stale reference cannot make a new run successful.
- [ ] **Write** `contains invalid facts and rejects foreign payloads`. Invalid or missing matching run, inconsistent counts, wrong week or malformed evidence produce `unavailable`, reason `unknown`, null counts and dates. Assert `expect(decodeActivationPage(bad, accountId, 1)).toBeNull()` for the wrong account, page or view, 26 rows, duplicate IDs, invalid dates, inconsistent week, mixed nullable counts, unexpected fields, invalid state/reason pairs or private keys. Check exact keys for every valid row.
- [ ] **Run red** with `npm run test:unit -- __tests__/lib/activation-health-model.test.ts`. Expect missing module or missing projection.
- [ ] **Implement** the pure projection and decoder. Validate identity, Monday, reference ordering, finite nonnegative safe counts, run identity, canonical purpose and manifest length before deriving guidance. Retain `first` and `latest` timestamps independently of `guidance.answer`. Assign only permitted fields. Use `null` at the response boundary for a structurally invalid page. Keep all browser code free of server imports.
- [ ] **Run green** with `npm run test:unit -- __tests__/lib/activation-health-model.test.ts __tests__/lib/monitoring-guidance.test.ts`. Expect both suites to pass without changing the owner's precedence.
- [ ] **Commit** the projection.

```powershell
git add -- lib/admin/activation-health-model.ts __tests__/lib/activation-health-model.test.ts
git commit -m "feat(admin): project monitoring guidance into bounded activation rows"
```

### Task 3 · Load one consistent page of scoped evidence

**Files** — Create `lib/admin/activation-health.ts` and `__tests__/lib/admin-activation-health.test.ts`. Follow the PGlite tag adapter in `__tests__/lib/admin-directory-sql.test.ts` and the real migration 119/123 setup in `__tests__/lib/answer-evidence-sql.test.ts`.

**Interfaces** — Export `readActivationHealth(query: DirectoryQuery & { accountId: string }, now: Date): Promise<ActivationPage | null>`. `ActivationPage` specializes `DirectoryResult`. Accept only the Activation view with valid scope. Consume Task 2's `projectActivationRow`, `monitoringSetupFromRows`, `coverageFromCounts`, `derivePulseAvailability` and `currentScanWeek(now)`. Return null for an unknown account, a bounded page for a known account and throw for a shared read failure.

- [ ] **Write** `pages the account before expanding facts`. Seed 26 equal-age active brands, an inactive brand, two identical display names and a second account. Assert `expect(pages.map(page => page.rows.length)).toEqual([25,1])`, descending ID ties, 26 unique IDs, no foreign data and `expect(statementCount).toBe(1)` for one or 25 visible brands. Assert literal `%`, `_`, `\` and mixed-case brand searches. Distinguish unknown account, known empty account and page beyond the last record. Verify account and search are bound values.
- [ ] **Write** `uses the frozen current workload`. With `now` at `2026-12-13T23:59:59.999Z` and `2026-12-14T00:00:00.000Z` expect weeks `2026-12-07` and `2026-12-14`. Seed a canonical run, a newer retest, outreach and recheck work and edited prompts. Assert counts use the canonical manifest. Include blank, declined, conflicted, superseded, negative, previous-week and current legacy evidence. Compare retained first/latest dates with `readAnswerEvidence` and compare valid states with the existing guidance fixtures.
- [ ] **Write** `counts the weekly allowance once outside the page filter`. Stub a cap of 10, one off-page reservation of 4 units, an unreserved retest of 3 and excluded outreach/recheck work. With three units remaining expect `ready` for three proposed items and `blocked` with `quota_exceeded` for four, unchanged by search and pagination. Cover paused monitoring, zero platforms, expired overrides, legacy dispatch without answers and a legacy decline. Check that setup with 0 unfinished, 0 finished, 50 valid and 51 active prompts yields `resume`, `configure`, `ready` and `configure` under otherwise eligible conditions.
- [ ] **Write** `isolates row failures without concealing shared outages`. Mismatched item length and valid allowance yield one unavailable brand next to a usable one. A malformed unreserved manifest with unknowable cost, invalid account budget or DB exception rejects the page. A malformed reserved manifest with known allowance affects only its brand. Inspect serialized fields for fixture secrets and ensure the SQL performs only a read.
- [ ] **Run red** with `npm run test:unit -- __tests__/lib/admin-activation-health.test.ts --maxWorkers=1`. Expect missing reader or failing SQL expectations.
- [ ] **Implement** one server-only `db()` statement. Anchor `accounts.id` and distinguish an empty page from no account. Select 26 ordered scoped keys and materialize only the first 25 for detailed joins. Pre-aggregate setup, item coverage, typed answer references and legacy presence separately. Use safe JSON type checks before array length. Bound prompt metadata to `MAX_PROMPTS + 1` per brand and compute the true count separately. Match `readUserPulseRun` for statuses and classification. No raw question, answer or provider payload should leave SQL.
- [ ] **Implement** the account inputs once. Use `resolveCommercialEntitlement(account, now)`, `pulseManifestFor(pulsePlatformsFor(features.platform_access))`, `userPulseBudget(features.max_brands, variants.length)` and the reservation plus unreserved formula in `lib/pulse/runs/user-dispatch.ts`. Assemble `MonitoringFacts` per brand with the same legacy predicates, context and `pulse_attempts` state. Override `setup.active` with the exact count and `contextConfirmed` to false above 50. Map data validation failures at the correct scope. Check the projected page with `decodeActivationPage` before returning and throw on invalid identity, scope or envelope. Never catch an arbitrary query failure as an empty page.
- [ ] **Run green** with `npm run test:unit -- __tests__/lib/admin-activation-health.test.ts __tests__/lib/activation-health-model.test.ts __tests__/lib/answer-evidence-sql.test.ts __tests__/lib/monitoring-guidance-read.test.ts __tests__/lib/admin-directory-sql.test.ts --maxWorkers=2`. Expect all assertions green and one scoped query for the production reader.
- [ ] **Commit** the read model.

```powershell
git add -- lib/admin/activation-health.ts __tests__/lib/admin-activation-health.test.ts
git commit -m "feat(admin): batch activation evidence for a selected account"
```

### Task 4 · Guard the directory API

**Files** — Modify `app/api/admin/directory/route.ts` and `__tests__/api/admin-directory.test.ts`. Leave `lib/admin-guard.ts` and the legacy store contract intact.

**Interfaces** — Keep `GET(request: NextRequest): Promise<NextResponse>`. Identify Activation via `requestsActivation(request.nextUrl.searchParams)`. Consume `requireApiAdmin()`, `isFeatureEnabled('admin_activation_health')`, Task 1's parser and Task 3's reader. Preserve the response envelope and `admin_directory_read` audit fields.

- [ ] **Write** `authorizes each activation read before checking scope`. Assert `expect(statuses).toEqual([401,403,503,404,400,404,503,200])` for anonymous, member, session outage, disabled, invalid scope, unknown account, shared failure and known empty account respectively. Expect `no-store` on every outcome. For denied, disabled and malformed requests assert `expect(sql).not.toHaveBeenCalled()`. Verify a repeated scope or mixed `view=users&view=activation` cannot fall through to Users.
- [ ] **Write** `returns only scoped data and audit metadata`. Assert one scoped reader call with the normalized selected account, one captured `Date` and no legacy reader call. Assert `expect(body).toEqual({view:'activation',rows:[],page:1,hasMore:false})` for no matches. Check error codes against the spec. Capture logs and verify fixture search, brand, contact, query contents and driver exception text never appear.
- [ ] **Run red** with `npm run test:unit -- __tests__/api/admin-directory.test.ts`. Expect disabled requests to return the old invalid-query response or enabled requests to miss the scoped reader.
- [ ] **Implement** the guarded branch inside the existing dynamic GET. Read query shape without accessing tenant data. Authenticate before gate and validation. Map guard exceptions to 503 only on Activation and preserve legacy behavior. Enforce `no-store`, return the specified 404/400/503 envelopes and keep success logging to actor ID, view, account ID, page and row count. Call the scoped reader only for validated Activation with a non-null account.
- [ ] **Run green** with `npm run test:unit -- __tests__/api/admin-directory.test.ts __tests__/lib/admin-guard.test.ts __tests__/security/tenancy-inventory.test.ts __tests__/lib/admin-activation-health.test.ts`. Expect all tests passing and no additional tenant endpoint.
- [ ] **Commit** the API change.

```powershell
git add -- app/api/admin/directory/route.ts __tests__/api/admin-directory.test.ts
git commit -m "feat(admin): guard read-only activation health requests"
```

### Task 5 · Make the diagnosis accessible in the directory

**Files** — Modify `app/admin/page.tsx`, `components/admin/AdminDirectory.tsx`, `messages/en.json`, `messages/zh-HK.json`, `__tests__/admin-page.test.tsx` and `__tests__/components/admin-directory.test.tsx`. Create `components/admin/ActivationHealth.tsx`.

**Interfaces** — Preserve the async `AdminPage` search parameters. Add `activationEnabled?: boolean` defaulting to false on `AdminDirectory`. Export `ActivationHealth({ result, runsHref }: { result: ActivationPage, runsHref: string })` as the successful nonempty data presentation. Consume `directoryViewsFor` and `decodeActivationPage`. Keep loading, denied, retry, empty, search and pagination in the parent.

- [ ] **Write** `guards the page before parsing or streaming`. Mock `requireAdmin` and the feature flag. A denied page keeps its redirect. Disabled Activation, duplicate view/scope arrays in either order and malformed input throw `notFound()` with zero schema reads. A scoped page passes the server flag, normalized account, locale and page to the directory. Preserve repeated-parameter behavior for non-Activation requests.
- [ ] **Write** `offers activation only in authorized scope`. In both languages assert `expect(globalHtml).not.toContain('view=activation')` and the same for disabled scoped navigation. Enabled links preserve account and reset search/page. Clearing scope from Activation returns `view=accounts` without account or search. Account runs keeps account and locale only, `view=runs` and `page=1`. Check the existing datasets and independent schema warning still render.
- [ ] **Write** `renders exact status and facts without action controls`. Render all spec states including both `configure` variants and all blocker reasons. Assert `0 / 2`, the missing-value em dash and accessible meaning, full UTC times, and translated status/hint text. Repeated brand names get distinct detail controls. No raw enum, JSON, credentials, provider text, run-start or retry-collection control is rendered. Confirm the selected query's result is validated before display.
- [ ] **Run red** with `npm run test:unit -- __tests__/admin-page.test.tsx __tests__/components/admin-directory.test.tsx`. Expect missing section, links or locale keys.
- [ ] **Implement** page selection with `requireAdmin()` first. Preserve all values for Activation using `URLSearchParams.append` for each repeated value. Evaluate the flag server-side and call `notFound()` before constructing diagnostics for disabled or invalid requests. Key the client subtree by the effective query, language and enabled state.
- [ ] **Implement** the client path. Hide invalid or disabled Activation before fetching. Retain abort and request-key checks across account, view, page, search, locale, flag and retry. Reject failed decoding, clear stale content immediately, distinguish 401/403, 404 and temporary errors, and never retry automatically. Reuse the existing GET search and encoded link builder. Keep generic table rendering exclusive to existing datasets.
- [ ] **Implement** the responsive view and both catalogues. Use `adminDirectory.views.activation` and `adminDirectory.activation.*` for week, measures, statuses, reasons, hints, disclosure, account runs, missing evidence and unknown selection. Use the spec's labels and `Intl.DateTimeFormat` with UTC. Use labelled semantic rows or cards, native disclosure controls, visible focus, `role="status"` and `role="alert"`. Hide duplicate responsive content from assistive technologies. No horizontal page scroll.
- [ ] **Run green** with `npm run test:unit -- __tests__/admin-page.test.tsx __tests__/components/admin-directory.test.tsx __tests__/lib/message-catalogue-parity.test.ts __tests__/lib/activation-health-model.test.ts`, `npm run typecheck` and `npm run audit:text`. Expect zero failures and complete catalogue parity.
- [ ] **Commit** the admin experience.

```powershell
git add -- app/admin/page.tsx components/admin/AdminDirectory.tsx components/admin/ActivationHealth.tsx messages/en.json messages/zh-HK.json __tests__/admin-page.test.tsx __tests__/components/admin-directory.test.tsx
git commit -m "feat(admin): show bilingual activation health for one account"
```

### Task 6 · Verify scope changes, accessibility and rollback

**Files** — Modify `__tests__/components/admin-fixture-writer.ts` and `tests/e2e/admin-directory.spec.ts`. Create `docs/ux/activation-health-acceptance.md` from observed results. Reuse `scripts/ci/prepare-component-fixtures.mjs` and the `AISO_ADMIN_HTML_DIR` fixture generated by the existing component suite.

**Interfaces** — Preserve `window.aisoAdminQuery` and `window.aisoAdminHealth`. Add a fixture-only `window.aisoAdminActivation(enabled: boolean): void` to change the server prop in memory. Only the test bundle exposes this function. Keep the real component and catalogues. Use synthetic responses from `GET /api/admin/directory` with the Task 2 contract.

- [ ] **Write** `activation health stays in scope`, `activation health recovers from unavailable data` and `activation health stays hidden when disabled`. Use the existing in-memory origin. Assert `expect(nonGetRequests).toEqual([])` and zero Activation reads while disabled. Delay account A, switch to B, resolve B first then A. Assert a unique A marker never appears under B. Repeat with a previously visible row expanded, a malformed response, denial, 404, 503 followed by explicit retry, a confirmed empty page, locale switch, search, page 2 and clearing scope. Ensure no old detail disclosure survives.
- [ ] **Write** `activation health supports keyboard and reflow`. Exercise `en` and `zh-HK` at 320, 390, 768 and 1440 px with light and dark preferences. Assert each visible interactive target is at least 44 × 44 px, keyboard focus is visible, Enter/Space operates disclosures, link destinations preserve scope, status changes are announced, `scrollWidth <= clientWidth`, zero serious or critical axe results, zero page errors and zero unexpected requests.
- [ ] **Run red** after the production build and fixture preparation below, before adding the fixture toggle. Use the focused Playwright command. Expect the missing toggle or absent scoped view. A missing build, browser binary or fixture directory is a setup failure and cannot count as the red test.

```powershell
npm run build
node scripts/ci/prepare-component-fixtures.mjs
$env:AISO_ADMIN_HTML_DIR = (Resolve-Path -LiteralPath '.next/component-fixtures/AISO_ADMIN').Path
$env:E2E_FIXTURE_MODE = '1'
npm run e2e -- tests/e2e/admin-directory.spec.ts --project=chromium --project=mobile --workers=2 --grep "activation health"
```

- [ ] **Implement** only the fixture switch and required typed test helpers. Default to off. Intercept and assert every directory request. Preserve the existing users and schema-health fixtures. Scope fixes to the owning component if browser assertions uncover an issue.
- [ ] **Run green** by rebuilding changed application code, regenerating fixtures and repeating the focused command. Then run `npm run e2e -- tests/e2e/admin-directory.spec.ts --project=chromium --project=mobile --workers=2`. Expect all new and legacy cases to execute and pass in both projects without retries masking failures.
- [ ] **Verify locally** in a clean PowerShell session with the repository's isolated configuration. Require exit code 0 for each command and inspect any skips.

```powershell
npm run typecheck
npm run lint
npm run audit:text
$env:CI = '1'
npm run test:unit -- --maxWorkers=4
npm run build
git diff --check
```

- [ ] **Record release evidence** in `docs/ux/activation-health-acceptance.md`. Include the tested SHA, actual test totals, locales, widths, test brands and sample dates, statement counts, flag-off/on/off results and unresolved limits. On the authorized disposable integration target run `npm run test:integration` using `docs/development.md` or verify the matching CI result. Check migration 123 access and a representative read plan as the app role. Confirm the inherited exact RLS inventory failure from PR #357 has a passing result on the relevant base. Do not weaken that test or change policies for this feature. Distinguish any unverified hosted checks from local proof.
- [ ] **Check comprehension** with the spec's sample brands. Ask an available administrator to identify setup needed, partial collection with usable evidence and no overview. Expect Acme, Harbour and Orchid respectively. Record the unaided answers and any confusion, or mark the exercise unobserved if no administrator participated. A browser assertion cannot stand in for this result.
- [ ] **Verify rollback** on an approved preview with synthetic accounts. With the flag absent verify nine existing datasets, no Activation link/read and direct API 404 after authorization. Enable `FEATURE_ADMIN_ACTIVATION_HEALTH=1`, check both accounts, read-only network traffic, failure and empty states. Disable and reload to restore the original view. Leave commercial, worker and customer flags unchanged. Hold rollout for tenant leakage, inaccurate status, raw output, unintended traffic, accessibility regressions or unverified database access.
- [ ] **Commit** the fixture and observed evidence. List any pending hosted checks explicitly.

```powershell
git add -- __tests__/components/admin-fixture-writer.ts tests/e2e/admin-directory.spec.ts docs/ux/activation-health-acceptance.md
git commit -m "test(admin): verify activation access, accessibility and rollback"
```

## Review handoff

Review the diff from the recorded implementation base, including `git diff --check <base>...HEAD` with the actual base SHA. Compare the row contract in Task 2 with the wire response, verify one SQL statement and no per-brand reads in Task 3, and replay flag-off and changed-account cases. Keep any operational findings separate from evidence of customer adoption. Use the observed missing-start, collection and classification patterns to prioritize later work without claiming a rate from this page.
