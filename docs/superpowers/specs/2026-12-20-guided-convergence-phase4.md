# AISO Guided Operating Loop — Phase 4 convergence and hardening specification

**Design for implementation · 20 December 2026**

Related: [Guided Operating Loop redesign](2026-12-19-guided-operating-loop-ux-redesign.md) ·
[Phase 3 implementation plan](../plans/2026-12-19-guided-phase3.md) ·
[product and interface audit](../../audits/2026-12-16-product-ux-audit.md) ·
[target IA decisions](../../ux/target-ia.md) ·
[activation and data trust](2026-12-16-activation-data-trust-design.md)

Baseline: `main` after PR #368 (`49f1c1014b673eec01b8d19f76149d998e350aaf`).
Phases 1–3 shipped the guided shell, core operating loop, account Reports,
`ReportDocument`, Assistant dock and acquisition framing behind
`FEATURE_GUIDED_OPERATING_LOOP`. The flag is still off in production. This phase makes
the guided model the only customer model, removes the forked legacy shells and view
branches, finishes report and vocabulary convergence, instruments the loop, and moves
the operator console onto shared primitives.

## 1. Why this phase exists

Three UI generations still coexist in the tree:

1. the original dashboard shell (`DashboardChrome` legacy branches, `WorkspaceHome`,
   `TaskList`, `OpportunityWorkspace`, `?step=` routing and `lib/dashboard-nav` builders);
2. the SME copilot shell (`sme_copilot_ui`, `SmeSectionTabs`, `BrandToday`, `TodayAsk`);
3. the guided shell (`FEATURE_GUIDED_OPERATING_LOOP`, canonical routes, `components/operating/`).

Every retained fork doubles navigation logic, page branches, message keys, fixtures and
browser paths, and lets one surface drift from another. Phases 2–3 proved the guided
surfaces in fixtures and CI; the next risk is divergence and bundle weight, not missing
features. At the same time the guided journey has not been measured under real traffic,
and legacy redirects have not been counted, so deletion without a soak period would be
guesswork.

The phase therefore has two stages: **Activate and measure** (rollout controls,
telemetry, hosted acceptance, rollback drill), then **Converge and delete** (single
renderer, thin redirect adapters, legacy branch removal, operator console adoption,
route map and final hardening).

## 2. Goals and non-goals

**Goals**

- One authenticated shell, one navigation model, one section-tab layer and one brand
  context bar.
- One evidence/status vocabulary (`EvidenceBadge`, `EvidenceDrawer`, `WorkStatusPill`,
  `ReportDocument` state) across every remaining customer surface.
- One `ReportDocument` chrome owner for every report type in preview, public, print and
  shared modes; report bodies render sections only.
- Customer canonical routes stay stable; every legacy URL remains a thin redirect
  adapter that preserves allow-listed context.
- Remove forked UI flags and constants (`sme_copilot_ui`, `guided_operating_loop` after
  convergence, `STUDIO_DEFAULT_HOME`, `MONITOR_VISIBLE`, unreferenced `donor_ui_shell`)
  while keeping every capability flag.
- Instrument the loop with allow-listed, redacted events and legacy-redirect hit counts
  using the existing funnel/observability path.
- Migrate the operator console onto shared table, status, drawer and review primitives
  without adding it to customer navigation.
- Publish the final route map and ownership notes and verify the release receipt.

**Non-goals**

- No new AI capability, provider integration, automatic publishing or spending.
- No database migration. Telemetry reuses the existing redacted funnel log; if an
  aggregate needs storage, raise a separate migration proposal rather than hiding it.
- No change to review separation of duties, approval authority, delivery attestations,
  outcome semantics, report signing/review tokens, Stripe checkout or scan entitlement.
- Do not delete redirects for old bookmarks, shared links or report links. Do not retire
  internal QA fixtures until replacement coverage exists.
- Keep capability flags (`conversation_studio`, live/MCP/streaming, `search_console`,
  `closed_loop_visibility`, `outcome_integrations`, `enterprise_os`,
  `delivery_verification`, `pulse_answer_recheck`, outreach and trial/billing flags).

## 3. Rollout and rollback model

### 3.1 Staged activation

The guided flag currently gates globally. Phase 4.0 adds an optional rollout resolver in
`lib/flags.ts`:

- `GUIDED_ROLLOUT_ACCOUNT_IDS` and `GUIDED_ROLLOUT_CLIENT_IDS` are optional comma-separated
  UUID allow-lists, validated the same way as `STUDIO_ROLLOUT_CLIENT_IDS`.
- When either allow-list is non-empty, a request sees the guided UI only when its account
  or brand is listed. Account-level pages (Home, Reports, Account) are guided when at
  least one owned brand is listed; legacy brand routes for unlisted brands never redirect.
- When both allow-lists are empty, `FEATURE_GUIDED_OPERATING_LOOP` alone decides, exactly
  as today, so preview and tests keep working.

Activation stages:

| Stage | Surface | Entry gate | Exit gate |
| --- | --- | --- | --- |
| 0 Preview | Vercel previews / CI fixtures | flag on, allow-lists empty | CI green, fixture journeys pass |
| 1 Allowlisted production | Named internal/design-partner accounts and brands | rollout allow-list configured | hosted acceptance + soak thresholds met |
| 2 Global on | all accounts | remove allow-lists | no P1/P2 regressions for one release window |
| 3 Converged | only guided code path | PR 4 merged | legacy flags/constants deleted; flag removed |

### 3.2 Rollback

- Stages 0–2: setting the flag off (or clearing allow-lists) restores the legacy shell
  without touching stored records, approvals, report shares or redirects.
- Stage 3: once the forked components and flag are deleted, rollback is an instant Vercel
  deployment rollback to the previous build. Data and APIs are unchanged, and canonical
  redirect adapters remain in place in both directions of a rollback window.
- Every deletion PR must keep the previous build deployable; no migration or destructive
  data change is coupled to a UI PR.

## 4. Telemetry and privacy

Reuse `lib/funnel-client.ts`, `/api/funnel-events`, `lib/observability/funnel` and the
existing activation/cohort tooling. Do not add an analytics vendor.

### 4.1 Allow-listed journey events

Add sealed event names and enum/count/duration-bucket fields only:

| Event | When | Allowed fields |
| --- | --- | --- |
| `guided_home_viewed` | Brand Home rendered | locale, surface |
| `guided_next_move_opened` | Hero next-move action used | action kind enum, evidence state enum |
| `guided_work_viewed` | Work detail opened | work view enum (`overview`…`outcome`) |
| `guided_review_started` | Decision form interacted with | locale |
| `guided_decision_recorded` | Server confirmed a decision | decision enum (`approved`, `changes_requested`) |
| `guided_delivery_viewed` | Delivery view opened | locale |
| `guided_outcome_viewed` | Outcome view opened | locale |
| `guided_report_library_viewed` | Reports library rendered | filter type enum |
| `guided_report_wizard_step` | Wizard step advanced | step enum, report type enum |
| `guided_report_wizard_completed` | Wizard submitted | report type enum |
| `guided_report_document_viewed` | ReportDocument rendered | report type enum, mode enum |
| `guided_assistant_dock_opened` | Assistant dock opened | surface enum |
| `guided_assistant_panel_opened` | Assistant panel or connections opened | panel enum |
| `guided_legacy_redirect` | Legacy URL adapter redirected | legacy route id enum, target route id enum |

Timing measures (time-to-first-action, wizard step dwell, completion) use coarse duration
buckets derived on the client only for accepted enum events. No prompts, questions, raw
answers, emails, URLs, brand names, file paths, query strings, free text, secrets or report
contents may be sent. Unknown event names and extra fields are rejected at both client and
redaction boundaries. Existing privacy/redaction tests extend to the new schema.

Server-side legacy redirects are logged as a structured line (redacted route ids and
locale only) because the redirect happens before client JavaScript runs. Do not log raw
referrer URLs or query values.

### 4.2 Review loop

- Runbook queries/review checklist cover: shift in legacy-redirect hit rate, guided funnel
  progression (Home → Monitor → Actions → Work → Review → Delivery → Outcome), Reports
  wizard completion by step, Assistant dock use, and error/dead-end exits.
- Compare guided vs legacy cohorts for the same measures where both exist; never claim
  causality from light telemetry.

## 5. Convergence and deletion matrix

Deletion happens only after Stage 2 soak gates (§7). Each cluster keeps authority code,
loaders and tests intact while removing duplicate presentation.

| Cluster | Retire | Replacement | Prerequisite |
| --- | --- | --- | --- |
| Report chrome | `ReportPreview` chrome around `OnePageReport`; duplicate headers/print controls in `PublicMonthlyReport`, `MonthlyReportView`, `EnterpriseReportView`, `CombinedReport` (embedded mode), sample wrapper | `ReportDocument` sole chrome owner; body components render sections | PR 2 |
| Legacy brand pages | Rendering branches in `[clientId]/page.tsx` (`?step=` home/monitor/scan/results/improve/roi), legacy `reports`, `month`, `month/report`, `combined`, `enterprise` page bodies, legacy `studio` page bodies | canonical routes plus thin redirect files using `lib/operating-loop/redirects.ts`; shared loaders under `components/operating/` or `lib/workspace/` | PR 3 |
| Shell/navigation | legacy branches in `DashboardChrome`, `TopBar`, `DashboardSidebar`; `SmeSectionTabs`; `StudioShell`; `lib/dashboard-nav` legacy builders; `Studio` layout rail | one `DashboardChrome` + `OperatingSectionTabs` + `TopBar`/`DashboardSidebar` guided path | PR 4 |
| Legacy UI forks | `BrandToday`, `TodayAsk`, legacy `WorkspaceHome` component, `MonitorStep` legacy branch, `TaskList`, `OpportunityWorkspace`, legacy `VersionWorkspace` branch, `SmeSectionTabs` | `GuidedBrandHome`, `GuidedActions`, `MonitorStep` guided, `VersionWorkspace` guided branch, `ActionQueue`, shared shell | PR 4 |
| Flags/constants | `sme_copilot_ui`, `guided_operating_loop` (last), `STUDIO_DEFAULT_HOME`, `MONITOR_VISIBLE`, unreferenced `donor_ui_shell` | unconditional guided model | PR 4 / PR 5 |
| Legacy URL adapters | **Retain permanently** as tiny files: brand module routes, `?step=` aliases, report/month/enterprise/this-month/combined, Studio aliases, `/pulse/{clientId}` | canonical URLs; query allow-lists; 307 redirects | never delete |
| Operator console | ad-hoc admin tables, status chips and dialogs | `DataTable`, `Dialog`, `Sheet`, shared status/review primitives, existing admin shell | PR 5 |
| Internal surface | QA audit fixture page after replacement coverage exists | component fixtures / design-system gallery | PR 5, only if coverage is equivalent |

Capability-gating semantics of `conversation_studio`, live/MCP/streaming, report sharing,
entitlements and approvals do not change during deletion.

## 6. Component and contract convergence

### 6.1 `ReportDocument` as the single renderer

- `ReportDocument` owns document title, brand header, period, state, watermark, print
  action, safe actions and public read-only mode.
- Introduce body contracts for each type (`OnePageReportBody`, `MonthlyReportBody`,
  `CombinedReportBody`, `ExecutiveReportBody`). Bodies render sections/tables only; they
  accept `embedded` or are body-only and never render their own `h1` or print controls.
- `ReportBuilder` preview, public `/r/[slug]` scan and monthly shares, sample report,
  canonical combined, monthly preview, executive selected report and wizard preview all
  render through `ReportDocument` in `preview | print | public` mode.
- Public mode guarantees: no edit/return/private actions, no raw HTML from snapshots,
  print controls only. Shared signed-link verification and view counting stay in the
  server resolvers, untouched.

### 6.2 Evidence and status vocabulary

- `EvidenceBadge` is the only evidence-state label renderer; `EvidenceDrawer` is the only
  provenance/limitations surface. `WorkStatusPill` is the only work-lifecycle label
  renderer. Report state labels come from `ReportDocument`'s fixed state mapping.
- Replace ad-hoc chips in remaining surfaces (public result evidence summary, monthly and
  combined report sections, monitor subviews, operator console status) with these
  components; never infer a measured/delivered state from absent data.
- Remove duplicate message keys introduced during the fork only after both catalogues are
  switched to shared keys, preserving `en` / `zh-HK` parity and ICU argument parity.

### 6.3 One navigation and shell

- `lib/operating-nav.ts` remains the only navigation model for customer pages:
  five destinations, brand switcher context, account views and Assistant contextual entry.
- Delete `buildDashboardNav`, `locateDashboard`, `SmeSectionTabs` and legacy `StudioShell`
  callers once pages stop importing them; `Operator` console keeps its own separate shell.
- `?step=` is no longer read for rendering anywhere; it is redirected by the legacy
  adapter only.

### 6.4 Thin redirect adapters and route inventory

- Add a route-inventory test that walks every `page.tsx` in `app/[lang]` and `app/admin`
  and compares it with a committed manifest (`docs/ux/guided-route-map.md` data source):
  `canonical | redirect | public | internal | operator`. Unclassified pages fail.
- Assert legacy adapter files are thin: they import only redirect/loader helpers and may
  not import presentation components. Assert canonical targets never redirect and that
  redirect chains are at most one hop.
- Parametrized redirect matrix covers: brand module aliases, `?step=` aliases,
  `/reports`, `/reports/new`, `/reports/{id}`, `/month`, `/month/report`,
  `/enterprise`, `/dashboard/this-month`, `/report/{clientId}/combined`,
  `studio` aliases including `thread`, `panel`, `archived`, `week`, `ask`, `task`,
  `drive`, `report`, `m`, `scanId`, `brand`, observation filters and citation filters.
  Invalid or cross-brand values fail closed to the canonical parent without leaking ids.

## 7. Go/no-go and soak gates before deletion

Proposed thresholds; adjust only with recorded approval in the rollout runbook.

- Hosted acceptance passed on an allowlisted account in both locales, desktop and mobile,
  covering scan → result → claim → onboarding → Home → Monitor → Actions → review →
  delivery → outcome, Reports library/wizard/public share and Assistant dock/panels.
- Rollback drill completed and timed: turning the flag off restores legacy surfaces and
  clearing allow-lists returns unlisted brands to legacy with no data change.
- Allowlisted production soak of at least 14 days and at least 10 active guided accounts,
  with no P1/P2 regressions, no approval/separation-of-duties incidents, no report-share
  exposure, and error rate no worse than legacy by more than 0.5 percentage points.
- Legacy redirect hits below 1% of dashboard page views for 7 consecutive days and no
  unknown route ids in redirect logs.
- Accessibility/visual gates on all guided surfaces: axe zero critical/serious across
  widths/locales, keyboard/focus checks, 320 px overflow and 200% text checks, print
  layout snapshots for every report type, Lighthouse budgets at or above baseline.
- Telemetry allow-list/redaction tests prove no prompts, answers, emails, URLs or report
  contents are emitted; legacy-hit logging is working in production.

## 8. Staged PR sequence

| PR | Scope | Exit evidence | Rollback |
| --- | --- | --- | --- |
| **4.0 Activation and measurement** | Optional guided allow-lists; guided journey funnel events with redaction tests; legacy redirect hit logging; rollout runbook with soak gates and rollback drill; acceptance checklist | allow-list unit/browser tests; privacy redaction tests; runbook; flag-off unchanged | clear allow-lists or flag off |
| **4.1 ReportDocument convergence** | Body components and `ReportDocument` as sole chrome/print owner for builder preview, public shares, monthly, combined, executive, sample; remove duplicate chrome | report render/browser tests in both locales; print/read-only snapshots; no duplicate `h1`/print controls | flag off restores legacy pages |
| **4.2 Redirect-only legacy routes** | Extract canonical loaders; convert legacy page files to thin redirect adapters; remove `?step=` rendering branches; route-inventory manifest test; delete dead legacy-only components proven unreferenced | redirect matrix tests; every page classified; legacy rendering still available only via rollback build | previous deployment; redirects stay |
| **4.3 Remove forked shells and UI flags** | Delete `SmeSectionTabs`, `StudioShell`, legacy shell/nav branches, `BrandToday`, `TodayAsk`, legacy `WorkspaceHome` UI, `TaskList`, `OpportunityWorkspace`, legacy `VersionWorkspace`/`MonitorStep` branches; delete `sme_copilot_ui`, `STUDIO_DEFAULT_HOME`, `MONITOR_VISIBLE`, unreferenced `donor_ui_shell`; keep capability flags | single shell/nav test, no orphaned components, bundle/Lighthouse comparison, full e2e + a11y matrix | Vercel rollback to previous build |
| **4.4 Flag removal, operator console and final docs** | Remove `guided_operating_loop` flag/branches after global-on window; migrate admin tables/status/review onto shared primitives; publish `docs/ux/guided-route-map.md` + ownership notes; final hardening and receipt | route map complete; admin tests; final production receipt with all gates | previous deployment |

## 9. Exit criteria and measurement

Exit is complete only when:

- the route inventory contains one guided customer shell/navigation, thin redirect
  adapters and the separate operator console, with no forked legacy shell or obsolete UI
  flag remaining;
- every report type renders through `ReportDocument` in preview/public/print modes and
  public routes expose no edit/private controls;
- evidence/status vocabulary is shared and no surface shows raw internal enums or
  mislabels measured zeros, partial coverage, not-measured or unavailable states;
- the journey funnel and legacy-redirect counters are live with privacy tests, and the
  published route map and ownership notes match the manifest test;
- full unit, integration, browser, accessibility, visual, build, Lighthouse and release
  checks are green, and the production release receipt verifies the final commit with the
  converged code (no legacy UI flag).

All telemetry stays allow-listed identifiers, counts and coarse buckets; it never contains
prompts, answers, emails, URLs, secrets or report contents.
