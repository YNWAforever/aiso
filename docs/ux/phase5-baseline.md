# Phase 5 evidence baseline

**Baseline opened · 21 December 2026**

Related: [Phase 5 specification](../superpowers/specs/2026-12-21-phase5-first-value-to-measured-outcome.md) ·
[release and recovery runbook](../runbooks/guided-operating-loop-rollout.md)

Baseline build: `e5137ef3c806faf1c1d4a6fb830a0debcd4e8657` (PR #376, Phase 4.4b).
Production database snapshot: `2026-12-21T13:18:32Z`–`2026-12-21T13:23Z` (UTC).
All database values below are aggregate read-only queries; no customer names,
emails, prompts, answers, URLs, report contents or keys are included. The
production database holds both customer and internal/test accounts, and no
reliable customer-only classification is available, so every count covers the
whole database as recorded.

## Evidence classes

| Class | Meaning |
| --- | --- |
| `production-observation` | Aggregate value read from stored production records or approved logs at a recorded UTC cutoff. |
| `hosted-test` | Observed exercise on an isolated hosted test account against a deployed build. |
| `fixture` | Synthetic component or browser fixture; proves deterministic handling, never a customer baseline. |
| `unobserved` | No dated evidence exists; the blocker is named and no value is invented. |

## Scope and cutoff

- Snapshot counts cover all rows in the production database at the cutoff.
- First-useful-answer cohorts use brands created in
  `[2026-10-19T00:00:00Z, 2026-12-14T00:00:00Z)` and observations recorded up
  to `2026-12-21T13:18:32Z`. This is the same 63-to-7-day mature window used by
  `readActivationCohorts`, aggregated across accounts. Six cohort weeks
  (`2026-11-02` through `2026-12-07`) contain brands; earlier weeks in the
  range have none.
- First useful answer means the earliest qualifying saved observation in
  `pulse_usable_answers` within seven days of `clients.created_at`: canonical
  run scope, answered nonblank answer, classified definite mention or
  non-mention, accepted evidence and no unresolved conflict. It records saved
  evidence; it does not prove a person read it or that a later repair made it
  useful.
- Return activity uses mature accounts and durable records only: scans,
  submitted work versions, work decisions, delivery events, export events,
  report versions and client report reviews. It counts any record on a later
  UTC date than account creation inside the window. It is not a login metric
  and does not prove a human return.
- Evidence labels stay `measured`, `partial`, `not_measured` and `unavailable`
  (displayed as `Measured`, `Partial`, `Not yet measured`, `Couldn’t check`);
  unavailable is not zero and no fixture value fills a production cell.
- `[funnel]` events are light, allow-listed client beacons that can be dropped
  or rate-limited and carry no cross-session identity. Their counts are
  directional only and cannot prove causality or an account count.

## Baseline values

| Measure | Window / denominator | Observed value | Class | Limit |
| --- | --- | --- | --- | --- |
| Accounts / brands / scans | All rows at cutoff | 15 accounts · 39 brands · 132 scans | `production-observation` | Includes internal/test accounts; no customer-only split. |
| Brand creation range | All rows at cutoff | First `2026-09-02T02:12:39.411Z` · last `2026-12-17T08:22:04.108Z` | `production-observation` | Same scope as above. |
| First useful answer rate | 27 eligible cohort brands | 25 of 27 · **92.6%** | `production-observation` | Saved evidence, not readership; small denominator. |
| Median hours to first useful answer | 25 brands with a qualifying observation | **2.7 hours** | `production-observation` | Does not include brands that never reached evidence; six cohort weeks only. |
| Activation milestone reach | 15 accounts, all-time at cutoff | `first_scan` 13 · `first_workspace` 11 · `first_source` 0 · `first_approved_work` 0 · `first_export` 0 · `first_declared_delivery` 0 | `production-observation` | Six milestone names unchanged; `all_six_consecutive` = 0. |
| Separate legacy measures | 15 accounts, all-time at cutoff | `first_result` 7 · `first_improvement` 2 | `production-observation` | Not substituted for `first_workspace` or first useful answer. |
| Work progression | All rows at cutoff | 5 work items (all `draft`) · 2 versions · 0 decisions · 0 delivery events · 0 export events | `production-observation` | Raw durable counts; product `WorkState` projection is not yet separately recorded. |
| Delivery / verified-live | All rows at cutoff | 0 attestations · 0 withdrawals · 0 verified-live events | `production-observation` | No delivery anchor exists. |
| Outcome coverage | Versions at cutoff | Not evaluable: 0 delivery anchors | `production-observation` | Not zero success or zero failure; there is no delivered version to evaluate. |
| Monthly close | All monthly reports at cutoff | 1 report: `draft` 1 · `client_report_reviews` 0 · published 0 · revoked 0 | `production-observation` | One report only; `monthlyClose` is draft. |
| Brand month snapshots | All rows at cutoff | 132 | `production-observation` | Record volume only; not a monthly report status. |
| Return activity — 7 days | 15 accounts created on or before `2026-12-14T13:18:32Z` | 5 of 15 had later-day durable activity | `production-observation` | Durable record proxy, not a login metric; small denominator. |
| Return activity — 28 days | 14 accounts created on or before `2026-11-23T13:18:32Z` | 6 of 14 had later-day durable activity | `production-observation` | Durable record proxy; account set includes internal/test accounts. |
| Step friction | Sealed `[funnel]` runtime logs | `unobserved` | `unobserved` | Vercel Pro runtime-log retrieval rejects 7-day and 24-hour windows; a 30-minute window at `2026-12-21T13:23:52Z` returned no logs. Historical eight-week counts cannot be reconstructed. |
| Dead-end inventory | Home, Monitor, Work and monthly-close states | `unobserved` | `unobserved` | Audited in PR 5.4 after the state changes. |
| Usability tasks | Isolated test accounts, both locales | `unobserved` | `unobserved` | Scheduled for PR 5.4; no test-account session yet. |

## Query notes

- **First useful answer:** `eligible` brands from `clients` in the cohort window
  joined to `pulse_usable_answers` by `account_id` and `client_id`, with
  `pulse_usable_answers.recorded_at >= clients.created_at` and
  `recorded_at < clients.created_at + interval '168 hours'` and at or before the
  cutoff. Aggregate `count(*)`, `count(first_useful_at)`,
  `percentile_cont(0.5)` of hours and cohort week bounds. Result: 27 eligible,
  25 useful, 92.6%, median 2.7 hours.
- **Activation milestones:** one row per `accounts.id`, testing existence of
  the six milestone records exactly as `lib/telemetry/activation.ts` does
  (`scans`, `clients`, approved `client_source_versions` joined through
  `client_sources`, approved `work_item_decisions`, `work_item_export_events`,
  `work_item_delivery_events kind='attest'`). Separate `first_result` and
  `first_improvement` reproduce the legacy measures without replacing the six.
- **Work / delivery / reports:** row counts and grouped statuses from
  `evidence_work_items`, `work_item_versions`, `work_item_decisions`,
  `work_item_delivery_events`, `work_item_export_events`, `client_reports`
  (`kind='monthly'`), `client_report_reviews` and `brand_month_snapshots`.
- **Return activity:** `accounts` creation cutoff, then distinct accounts with
  any of the listed durable records on a later UTC date inside 7 or 28 days.
- **Logs:** runtime logs were queried read-only through the approved connector;
  no count was recorded from a truncated window.

## Hosted acceptance register

All hosted write-side rows start **unobserved**. No value here is inferred from
the read-only production observations above or from a fixture pass.

| Hosted journey | Required evidence | Status | Blocker |
| --- | --- | --- | --- |
| Scan creation | Controlled test domain scanned against the deployed build; result and scan ID recorded | `unobserved` | Dedicated test-owner session and controlled scan target not supplied for this baseline. |
| Onboarding completion | Isolated test owner scans, signs in, completes onboarding and lands on the owned brand Home with the scan context preserved | `unobserved` | Fresh authorized test-owner sign-in or magic-link access is needed. |
| Independent approval | One test identity submits a draft; a second granted test identity requests changes or approves | `unobserved` | Two distinct test identities and granted approver access are needed. |
| Delivery and outcome | Approved version records a delivery attestation, verification state and stored outcome view | `unobserved` | Requires the approval journey first; no delivery anchor exists yet. |
| Email delivery | Designated test inbox receives the intended sign-in/notification/report email | `unobserved` | Test mailbox access for the dedicated test address is needed; unrelated mailbox messages must not be read. |
| Payment test mode | Checkout and webhook complete in Stripe test mode with test card only | `unobserved` | Production Stripe key mode is unconfirmed; no live charge is authorized. |

Pulse scheduled collection is paused (the Worker has no Pulse tick) and is not
an acceptance failure. No scheduled collection will be started by this
baseline.

## Update rule

This initial baseline is append-only. PR 5.4 adds a dated post-change window
using the same definitions and evidence classes; it never overwrites the
original values. Incomparable windows are labelled incomparable, missing data
stays `unobserved`, and no fixture value fills a production cell.

## Post-change observation window — 22 December 2026

**Cutoff:** `2026-12-22T03:19:13Z` (UTC). **Window since baseline:**
`2026-12-21T13:18:32Z` → `2026-12-22T03:19:13Z` (about 14 hours).
**Production build observed:** merge `bbdd1b9b` (PR #381), carrying Phase 5.1
(#379), 5.2 (#380) and 5.3 (#381). Release receipt `bbdd1b9b`: tested merge tree
matched, all 13 CI checks succeeded, production deployment
`dpl_Gc4hGeRj6HdcyxfYGD42NGNfaDbx` READY on `aiso-kappa.vercel.app`, 124
migrations recorded, Worker schedules unchanged (`0 9 * * *`, `17 16 * * *`,
`47 7 * * 1`).
**Source:** read-only aggregate SQL on the production Neon project at the cutoff.
Counts cover the whole database (customer and internal/test rows, no
customer-only split); no customer names, emails, URLs, prompts, answers, report
contents or keys are included.

### Comparability

The window is **14 hours**, not a mature observation window, and no brand or
account was created after the release. Every cohort below is the baseline cohort
at an extended cutoff; every row is **incomparable as a treatment effect** even
where the numbers are unchanged. The snapshot is a same-definition re-read to
confirm no obvious regression in recorded volume and to seed the next cutoffs.
No target is claimed met from this window.

| Measure | Baseline (21 Dec 13:18Z) | Post-change (22 Dec 03:19Z) | Comparison |
| --- | --- | --- | --- |
| Accounts / brands / scans | 15 · 39 · 132 | 15 · 39 · 132 | same counts; window too short to attribute to the redesign — incomparable |
| Brand creation range | first `2026-09-02T02:12:39.411Z` · last `2026-12-17T08:22:04.108Z` | same first · same last | no brand created in the window |
| First useful answer rate | 25 of 27 · **92.6%** (cohort weeks `2026-11-02`–`2026-12-07`) | 25 of 27 · **92.6%**, same weeks | same cohort, extended cutoff — incomparable |
| Median hours to first useful answer | 2.7 h (25 brands) | 2.7 h (25 brands) | unchanged — incomparable |
| Activation milestone reach | 15 accounts: `first_scan` 13 · `first_workspace` 11 · `first_source` 0 · `first_approved_work` 0 · `first_export` 0 · `first_declared_delivery` 0 · `all_six_consecutive` 0 | same | unchanged — incomparable |
| Separate legacy measures | `first_result` 7 · `first_improvement` 2 | 7 · 2 | unchanged |
| Work progression (raw) | 5 work items (all `draft`) · 2 versions · 0 decisions · 0 delivery events · 0 export events | same counts (5 items, 2 versioned items, 2 versions, 0 decisions, 0 delivery events, 0 export events) | unchanged |
| WorkState projection | not separately recorded | `drafting` 3 · `awaiting_review` 2 · `changes_requested` 0 · `approved` 0 · `delivered` 0 · `outcome_recorded` 0 | first dated read: 5 items, 2 versioned, 0 decided, 0 delivered (`suggested`/`dismissed` are not stored rows) |
| Delivery / verified-live | 0 attestations · 0 withdrawals · 0 verified-live events | 0 · 0 · 0 | unavailable: no delivery anchor exists |
| Outcome coverage | Not evaluable: 0 delivery anchors | Not evaluable: 0 delivery anchors | not zero success or zero failure |
| Monthly close (report rows) | 1 report: `draft` 1 · `client_report_reviews` 0 · published 0 · revoked 0 | same: one `2026-11` report, `draft`, 1 version, 0 reviews | unchanged; see note |
| Monthly close (queue, current HK month) | not separately recorded | 39 brands: `not_started` 39 · other states 0 | current month `2026-12` has no report yet |
| Brand month snapshots | 132 | 132 | unchanged |
| Return activity — 7 days | 5 of 15 (accounts created ≤ `2026-12-14T13:18:32Z`) | 5 of 15 (accounts created ≤ `2026-12-15T03:19:13Z`) | same cohort, one extra eligible day — incomparable |
| Return activity — 28 days | 6 of 14 (accounts created ≤ `2026-11-23T13:18:32Z`) | 6 of 14 (accounts created ≤ `2026-11-24T03:19:13Z`) | same cohort — incomparable |
| Step friction | `unobserved` | `unobserved` | runtime logs remain unavailable to the approved read path; `[funnel]` events are logs, not database rows |
| Dead-end inventory | `unobserved` | **0 unexplained dead ends** across 32 audited state rows (fixture walk) | hosted walk `unobserved` |
| Usability tasks | `unobserved` | synthetic fixture walkthroughs complete; hosted sessions `unobserved` | no human timings without test accounts |

**Monthly close note.** The baseline row said "`monthlyClose` is draft". Under
the 5.3 derivation the one existing report (`2026-11`) does derive `draft`, while
the current Hong Kong month (`2026-12`) has no report at this cutoff, so every
brand's queue row is `not_started` (39 of 39). Both statements use the same
definition; a missing report is a normal state, not a defect.

**Query notes (post-change).** Same definitions and queries as the baseline:
aggregate `count`/`min`/`max`; the activation-cohort query (27 eligible, 25
useful, 92.6%, median 2.7 h, weeks `2026-11-02`–`2026-12-07`); one statement per
account testing the six `readActivation` milestone records plus the two legacy
measures; row counts for `evidence_work_items`, `work_item_versions`,
`work_item_decisions`, `work_item_delivery_events`, `work_item_export_events`;
WorkState projection from each item's latest version, its decision and an active
(un-withdrawn) attestation; monthly close derived with the `monthCloseState`
precedence over `client_reports`, the latest version's review and
`client_report_reviews`; return activity from the seven durable record tables on
later UTC dates inside 7 or 28 days of `accounts.created_at` (the baseline query
reproduced 5/15 and 6/14 at the baseline cutoffs before reuse).

### Targets recorded after the baseline

Targets are recorded now that a dated baseline exists. Each carries its
denominator and window; none is back-dated and none is claimed met from the
14-hour window.

| Measure | Target | Denominator and window | Status at 22 Dec 2026 |
| --- | --- | --- | --- |
| Dead-end inventory | 0 unexplained dead ends over every audited Home, Monitor, Work and monthly-close state | 32 state rows (Home 15, Monitor 2, Work 8, monthly close 7) × `en`/`zh-HK` fixture walk | **met** in fixture audit (0); hosted walk `unobserved` |
| Hosted acceptance | 6 of 6 hosted rows observed | isolated test owner + distinct approver + designated mailbox + confirmed Stripe test mode; both locales; desktop/mobile | 0 of 6 observed; blockers unchanged |
| First useful answer rate | Not below baseline 92.6% (25 of 27) | first full post-release brand cohort, same 63–7 day eligibility and 7-day first-useful window, evaluated after the cohort matures | not measurable yet: no post-release cohort matured |
| Median hours to first useful answer | Not above baseline 2.7 h | brands with a qualifying observation in the same post-release cohort | not measurable yet |
| Return activity | Not below baseline share (7-day 5/15 = 33.3%; 28-day 6/14 = 42.9%) | accounts created after the release; evaluate only when each mature cohort has at least 14 accounts, otherwise report counts as underpowered | not measurable yet |
| Monthly close coverage | Every brand derives exactly one `monthlyClose` state and every state names one report action | 39 brands at the cutoff; re-read at every dated snapshot; closed vocabulary of 7 states | **met**: 39 of 39 derive `not_started` for `2026-12`; all 7 states have labels and actions in both locales |
| Activation milestones | No regression in reach of each milestone vs baseline; `first_approved_work`, `first_export`, `first_declared_delivery` remain 0 until a hosted/test delivery exists | same 15-account all-time denominator at this cutoff; next read on a mature cohort | unchanged (13 · 11 · 0 · 0 · 0 · 0); hosted prerequisite |

### Dead-end inventory

Deterministic fixture walk at build `bbdd1b9b` (`fixture` evidence):
`__tests__/lib/phase5-dead-end-audit.test.tsx` (10 tests), with browser evidence
for the same surfaces in `tests/e2e/month-queue.spec.ts`,
`tests/e2e/monthly-report-publish.spec.ts`, `tests/e2e/work-timeline.spec.ts`,
`tests/e2e/guided-core-loop.spec.ts` and `tests/e2e/guided-monitoring.spec.ts`,
all green in PR #381 CI. A state is a dead end only when it has neither a
primary move nor an explicit safe terminal.

| Family | States walked | Primary move or terminal | Unexplained |
| --- | --- | --- | --- |
| Home (`GuidedBrandHome`) | 15: no scan; no scan with unavailable read; scan in progress (`pending`); partial evidence; monitoring complete; monitoring paused; monitoring configured/ready; monitoring unknown; paused collection notice; onboarding incomplete; saved source awaiting review; saved draft; no saved work; work awaiting review; site-fix priority | Each state renders one hero `ActionCard` whose primary link is a non-empty in-app destination; paused collection adds the notice's link to Actions. | 0 |
| Monitor (`VisibilityView`) | 2: empty (no week) and complete week | Empty links to monitoring questions; complete links to answers/questions. | 0 |
| Work (`WorkState`) | 8: `suggested`, `drafting`, `awaiting_review`, `changes_requested`, `approved`, `delivered`, `outcome_recorded`, `dismissed` | 7 map to a labelled primary move (save/continue draft, review, revise, delivery, outcome) with localized `work.next.*` copy in both locales; `dismissed` is an explicit terminal excluded from active groups. | 0 |
| Monthly close (`MonthCloseState`) | 7: `not_started`, `draft`, `changes_requested`, `awaiting_review`, `approved`, `published`, `revoked` | Every state has a localized state label and one action link to that brand's report view in both locales; operator-attention ordering covers the four actionable states and not the three waiting/terminal ones. | 0 |

**Total:** 32 state rows walked, **0 unexplained dead ends**; 1 explicit safe
terminal family member (`dismissed`). Hosted state walk: `unobserved` (no
isolated test-account session).

### Usability tasks

The three moderated tasks cannot run on hosted test accounts yet (same blockers
as the hosted register). What is recorded is a synthetic fixture walkthrough
(`fixture` evidence); it is not a human timing study and not market evidence.

| Task | Fixture walk (`en`, `zh-HK`; desktop + mobile) | Completion | Friction / dead ends | Hosted |
| --- | --- | --- | --- | --- |
| First scan to Home next move | Home state walk (no scan → in progress → complete → fix), `guided-core-loop.spec.ts` Home → Monitor → Actions → Work → Review at 1440/390 px, `guided-monitoring.spec.ts` | complete | none blocking; the scan entry stays a direct link at 320 px | `unobserved` (no dedicated test-owner scan/session) |
| Draft to independent approval, delivery and outcome | `guided-core-loop.spec.ts`, `work-timeline.spec.ts`, `c9d`/`c9e`/`c9f` suites (change sets, delivery, outcomes) | complete | separation of duties, dirty-reason retention and stale outcome windows verified; no dead ends | `unobserved` (two test identities required) |
| Monthly report review and publish | `month-queue.spec.ts` (7 states × 2 locales × 1440/390/320 px), `monthly-report-editor.spec.ts`, `monthly-review.spec.ts`, `monthly-report-publish.spec.ts` (publish, revoke, stale-version and sharing-changed conflicts) | complete | fixed in 5.3: publish buttons overflowed at 320 px / 200% text and revoked shares read "not shared"; no dead ends | `unobserved` (designated test mailbox/client needed) |

### Prioritized findings (22 December 2026)

| # | Finding | Evidence | Route / state | Severity | Action |
| --- | --- | --- | --- | --- | --- |
| 1 | Hosted write-side acceptance is unobserved: scan creation, onboarding to Home, independent approval, delivery/outcome, email receipt and test-mode payment. | Hosted register: 0 of 6 rows; baseline and post-change snapshot show 0 delivery anchors and 0 reviews. | Acquisition → Home; Actions/Work; Reports; email; checkout. | High (evidence gap) | Recorded; prerequisite handoff needed (isolated test owner, distinct approver, designated mailbox, confirmed Stripe test mode). No product fix proposed without evidence. |
| 2 | Publish controls overflowed at 320 px / 200% text and a revoked share read "Not shared". | Fixed in PR #381 with the explicit `revoked` state and wrapping buttons; browser checks pass. | Monthly report view. | Medium (resolved) | Merged in 5.3. |
| 3 | Baseline wording "`monthlyClose` is draft" described the one 2026-11 report, not the current-month queue row. | Post-change read: `2026-12` has 0 reports; queue derives `not_started` for 39 of 39 brands; the `2026-11` report derives `draft`. | `/reports?view=this-month`; monthly report view. | Low (documentation) | Corrected in this window; no code change. |
| 4 | Step friction remains unobserved; runtime `[funnel]` logs are unavailable to the approved read path. | Baseline and post-change reads; funnel events are logs, not database rows. | Journey telemetry. | Low | Recorded; no new event vocabulary added in Phase 5.4. |
| 5 | Work progression has a first WorkState projection only in this window (`drafting` 3, `awaiting_review` 2); no decided or delivered work exists in production yet. | Post-change projection query. | `/actions`, Work screen. | Informational | Record at each cutoff; no UI change. |

### Phase 5 decision notes

- No new destination, module, presentation flag, migration or Worker schedule
  change was added by Phase 5.4. Pulse scheduled collection remains paused.
- The 14-hour window cannot attribute any change to the redesign: no improvement
  or regression claim is recorded, and every cohort row stays `incomparable`
  until a post-release cohort matures.
- No new event was added: the existing closed guided vocabulary covers the
  measured steps, and hosted evidence — not extra instrumentation — is the
  blocking gap.
- Hosted acceptance remains the priority prerequisite; until the isolated test
  owner, second approver identity, designated test mailbox and confirmed Stripe
  test mode are available, hosted rows stay `unobserved` with their named
  blocker.

### Recommendation for the next phase

Do not start a sixth surface or restart Pulse collection. The evidence says the
structural UX work shipped green with 0 fixture dead ends, while the open gap is
**evidence from real isolated users** (0 of 6 hosted rows, no post-release cohort
matured, runtime logs unavailable). The next phase should be a narrow **hosted
acceptance and measurement pass**: provide the isolated test accounts,
designated mailbox and confirmed Stripe test mode; run the six hosted rows in
both locales at desktop and mobile; take a mature post-release cohort read; and
only then choose the next product change from observed friction. No Phase 6
product change is recommended before that pass.
