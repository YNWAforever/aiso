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
