# Guided Operating Loop — Phase 4 convergence implementation plan

**Goal:** turn the phase 1–3 guided surfaces into the only customer shell/navigation,
finish `ReportDocument` and evidence/status convergence, instrument the loop and legacy
redirects, remove the forked UI flags and components after a measured production soak,
and migrate the operator console onto shared primitives.

**Spec:** [Phase 4 convergence specification](../specs/2026-12-20-guided-convergence-phase4.md)
(baseline `main` at `49f1c101`, after PR #368). Baseline production state: 124 migrations,
Worker schedules `0 9 * * *`, `17 16 * * *`, `47 7 * * 1` (Pulse paused),
`FEATURE_GUIDED_OPERATING_LOOP` off.

## Constraints

- No database migration. Telemetry uses the existing redacted funnel/observability path;
  new events are allow-listed identifiers/counts/coarse buckets only (no prompts, answers,
  emails, URLs, secrets or report contents).
- No change to review separation of duties, approvals, delivery attestations, outcome
  semantics, report signed links/review tokens, Stripe or scan entitlement.
- Capability flags remain: `conversation_studio` (and live/MCP/streaming),
  `search_console`, `closed_loop_visibility`, `outcome_integrations`, `enterprise_os`,
  `delivery_verification`, `pulse_answer_recheck`, `citation_outreach`,
  `activation_continuity` and trial/billing gates.
- Redirects for old bookmarks/shared links remain permanently as thin adapters; never
  delete a redirect with a UI cleanup. No cross-brand or invalid query value survives.
- Deletion PRs 4.2–4.4 start only after global-on soak gates in the spec §7 are recorded;
  rollback then is an instant Vercel rollback to the previous deployment. PRs 4.0/4.1
  keep the current flag-off fallback unchanged.

## PR 4.0 — Activation controls, journey telemetry and rollout runbook

No customer-visible change when the flag is off and no allow-list is configured.

- [ ] **Guided rollout resolver** in `lib/flags.ts`: parse validated
  `GUIDED_ROLLOUT_ACCOUNT_IDS` / `GUIDED_ROLLOUT_CLIENT_IDS` (UUID regex, trimmed,
  deduped, capped like `STUDIO_ROLLOUT_CLIENT_IDS`) and export
  `isGuidedOperatingLoopEnabled({ clientId?, accountId? })`. Empty allow-lists preserve
  today's flag-only behaviour. Thread through dashboard layout/sidebar/topbar/section
  tabs, brand root, canonical Monitor/Actions/Reports pages and Assistant page.
  `serveGuidedMigration` must only redirect brands the viewer can be guided for: brand
  allow-list can be checked pre-auth; account-allow-list decisions happen after
  `requireAuth`/ownership so unowned ids are never probed or redirected.
- [ ] **Journey funnel schema** in `lib/funnel-client.ts` and
  `lib/observability/funnel.ts` (+ `/api/funnel-events` validation tests): add the sealed
  events/enum fields from spec §4.1 (`guided_home_viewed`, `guided_next_move_opened`,
  `guided_work_viewed`, `guided_review_started`, `guided_decision_recorded`,
  `guided_delivery_viewed`, `guided_outcome_viewed`, `guided_report_library_viewed`,
  `guided_report_wizard_step`, `guided_report_wizard_completed`,
  `guided_report_document_viewed`, `guided_assistant_dock_opened`,
  `guided_assistant_panel_opened`, `guided_legacy_redirect`). Reject unknown event names
  and extra fields at client and redaction boundaries; extend redaction tests to prove no
  raw prompts/answers/emails/URLs/ids/text leak.
- [ ] **Instrument surfaces**: beacons on `GuidedBrandHome`, `GuidedActions`,
  `VersionWorkspace` guided views/decision completion, guided Reports library/wizard/
  `ReportDocument`, `AssistantDock` and Assistant panel navigation. One-time guards prevent
  duplicate view events; duration values are coarse buckets only.
- [ ] **Legacy redirect logging** in `lib/operating-loop/server-redirect.ts`: structured
  redacted log line with legacy route id enum, target route id enum and locale only. No
  query values, paths with ids, or referrer URLs. Add unit coverage for the logger and
  redirect allow-list mapping.
- [ ] **Runbook** `docs/runbooks/guided-operating-loop-rollout.md`: stage table, env
  allow-list setup/removal, hosted acceptance checklist (both locales, desktop/mobile,
  scan → result → claim → onboarding → Home → Monitor → Actions → review → delivery →
  outcome, Reports library/wizard/share, Assistant dock/panels), soak gate queries
  (legacy-redirect share, funnel progression, Reports wizard drop-off, Assistant use),
  rollback drill steps and evidence capture.
- [ ] **Tests**: allow-lists (account only, brand only, both, empty = flag-only, invalid
  values ignored, unowned brand not redirected); telemetry client/server redaction and
  duplicate-guard tests; `npm run typecheck`, lint, text audit, unit suite, flagged build.

**Exit:** runbook reviewed; privacy tests green; allow-list unit/browser tests; flag-off
outputs identical.

## PR 4.1 — `ReportDocument` sole-renderer convergence

Can land after/parallel with 4.0; flag-off legacy markup remains unchanged until 4.3.

- [ ] Split report-specific bodies from document chrome: `OnePageReportBody`,
  `MonthlyReportBody`, `CombinedReportBody`, `ExecutiveReportBody` (or explicit embedded
  body contracts) render sections/tables only — no outer `h1`, no own print button, no
  duplicate state/watermark chrome.
- [ ] Make `ReportDocument` the sole owner of title/brand/period/state/watermark/print/
  safe actions/public read-only mode for:
  - `ReportBuilder` preview via `ReportPreview` (scan reports);
  - public `/r/[slug]` scan and monthly shares (public mode: no edit/return/private
    actions; keep signed-link verification and view counting in server resolvers);
  - guided sample report, canonical combined, monthly `?view=report`, executive selected
    report and wizard preview.
- [ ] Remove duplicate header/print/state styles and print CSS previously owned by
  `PublicMonthlyReport`, `MonthlyReportView`, `EnterpriseReportView`, `CombinedReport`
  embedded mode and sample wrapper.
- [ ] **Tests**: render tests for each report type in preview/public/print both locales
  (single `h1`, one print control, no raw HTML injection, public has no edit/private
  controls); print-layout snapshots; update existing report/combined/enterprise tests;
  full browser report specs (C9E/delivery, reports, print fixtures) green.

**Exit:** every report type renders its body through one `ReportDocument` chrome; no
duplicate document title/print controls remain.

## PR 4.2 — Redirect-only legacy routes and route inventory

**Prerequisite:** Stage 2 global-on and spec §7 soak gates recorded in the rollout
runbook. Rollback is the previous deployment.

- [ ] Extract remaining canonical loaders out of legacy page modules (brand root
  `?step=home|monitor|scan|results|improve|roi`; legacy reports list/new/edit; month and
  month/report; combined; enterprise; Studio subpages) into server modules used by the
  canonical routes, so no canonical page imports another page module.
- [ ] Convert legacy page files in `app/[lang]/dashboard/[clientId]/...`,
  `app/[lang]/report/[clientId]/combined`, `app/[lang]/dashboard/this-month`,
  `app/[lang]/pulse/[clientId]` and Studio aliases into thin redirect adapters calling
  `lib/operating-loop/redirects.ts` / `server-redirect.ts`. Remove `?step=` rendering
  branches. Keep redirects permanent.
- [ ] Add a committed route manifest (`lib/operating-loop/route-manifest.ts` or JSON) and
  test walking every `page.tsx` in `app/[lang]` and `app/admin`: classify
  `canonical | redirect | public | internal | operator`, fail on unclassified pages,
  assert canonical targets never redirect and chains are one hop, assert adapter files
  import only redirect/loader helpers (no presentation components).
- [ ] Expand redirect-matrix tests: brand modules, step aliases, reports/new/month/
  enterprise/combined/this-month, Studio aliases with `thread`/`panel`/`archived`/`week`/
  `ask`/`task`/`drive`, report `m`/`report`/`scanId`/`brand`, observation/citation filters;
  invalid or cross-brand values fail closed without leaking ids.
- [ ] Delete legacy-only components proven unreferenced (using the orphaned-components
  guard plus import search); keep capability-gated engines and authority helpers shared
  with guided surfaces.

**Exit:** every customer legacy URL is a thin adapter; route inventory test green; no
canonical page imports a legacy page; component orphan check clean.

## PR 4.3 — Remove forked shells, navigation and UI flags

**Prerequisite:** 4.2 merged and Stage 3 entry gates recorded.

- [ ] Collapse authenticated chrome to one shell: `DashboardChrome`, `TopBar`,
  `DashboardSidebar`, `OperatingSectionTabs`; delete `SmeSectionTabs`, `StudioShell`,
  legacy `DashboardChrome` branches and `lib/dashboard-nav` legacy builders/location
  helpers after callers move to `lib/operating-nav.ts`.
- [ ] Delete superseded UI components and branches: `BrandToday`, `TodayAsk`, legacy
  `WorkspaceHome` UI component (keep pure `lib/view-models/workspace-home.ts`),
  `MonitorStep` legacy branch, `TaskList`, `OpportunityWorkspace`, and non-guided
  `VersionWorkspace` JSX (keep the single guided branch and all review/delivery/outcome
  authority logic). Remove obsolete `guided`/`smeCopilot` props where only one path
  remains.
- [ ] Remove flags/constants: `sme_copilot_ui`, `STUDIO_DEFAULT_HOME`, `MONITOR_VISIBLE`,
  unreferenced `donor_ui_shell`; remove obsolete flag tests/branches; keep capability
  flags untouched. Do **not** delete `guided_operating_loop` until PR 4.4.
- [ ] Trim now-unreachable legacy components, CSS, message keys (both catalogues in the
  same change), fixtures and tests; update the C9 fixture writer / `sme-shell` tests for
  the single shell; keep authority, source-preview, and report-share regression tests.
- [ ] **Checks**: bundle/Lighthouse before-vs-after comparison; full unit/integration/e2e/
  a11y matrix; orphaned-components test; `rg` check that no customer page reads `?step=`
  or obsolete flags.

**Exit:** one shell/nav/section-tab layer; obsolete UI flags and legacy UI components
gone; capability behaviour and authority tests unchanged.

## PR 4.4 — Flag removal, operator console, route map and final hardening

**Prerequisite:** 4.3 merged and post-convergence production window has no P1/P2
regressions.

- [ ] Remove `guided_operating_loop` from `FeatureFlag`, `isFeatureEnabled` consumers,
  `isSmeCopilotUiEnabled`, guides/apply code and tests; guided behaviour becomes
  unconditional in both locales. Keep only capability flags.
- [ ] Migrate operator console pages (`/{lang}/admin/authority`, `/admin`,
  `/admin/accounts/[accountId]/approvers`, `/admin/billing`) onto `DataTable`, Dialog/
  Sheet, shared status and review primitives inside the separate admin shell; no customer
  navigation entries; preserve admin authorization/audit tests.
- [ ] Publish `docs/ux/guided-route-map.md` and ownership notes from the route manifest:
  canonical URLs, permanent redirects, capability gates, ownership and rollback notes;
  update `docs/ux/target-ia.md` cross-links and retire the internal QA audit fixture only
  if replacement coverage is equivalent.
- [ ] Final hardening: 320–1440 px at 200% text, keyboard/focus, axe zero critical/serious,
  bilingual copy/text audit, visual + print snapshots, bundle/Lighthouse budgets, full
  unit + integration + browser + build gates.
- [ ] Final release: commit, draft PR, all checks green, merge, verify production
  deployment and release receipt for the merge commit (schema gate 124 migrations,
  unchanged Worker schedules, canonical alias READY).

**Exit:** no obsolete UI flag remains; one shell/navigation/vocabulary/Work model/Report
renderer; admin on shared primitives; published route map matches manifest; production
receipt verified.

## Verification matrix (per PR)

```text
npm run typecheck
npm run lint
npm run audit:text
npm run test:unit
# flagged fixture build (PR 4.1–4.3), then default build for CI parity
CI=true E2E_FIXTURE_MODE=1 FEATURE_GUIDED_OPERATING_LOOP=1 npm run build
node scripts/ci/prepare-component-fixtures.mjs
npx playwright test tests/e2e/guided-phase3.spec.ts tests/e2e/guided-core-loop.spec.ts tests/e2e/ux-journey.spec.ts ...
node scripts/release/receipt.mjs --app-sha <merge-sha> --pr <number> --scope ynwaforevers-projects
```

Each PR ships as a draft PR, merges only with all PR-gate checks green, and records its
verification counts in the PR description and (for release PRs) the receipt.
