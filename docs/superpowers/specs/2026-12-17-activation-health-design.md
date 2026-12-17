# Phase 2E-1 — Activation Health and Stalled-Brand Diagnosis

Design for review · 17 December 2026 · Phase 2D baseline `32aea558` · [Implementation plan](../plans/2026-12-17-activation-health.md)

## Decision and purpose

Choose **A — Activation Health & Evidence Monitoring**. Start with a read-only view for a platform administrator working on one customer account. The administrator should be able to answer three questions without opening raw answers or starting collection.

1. Which brands have yet to produce usable evidence?
2. Where has each brand reached in this week's monitoring?
3. What can I check next, and what remains unknown?

The December product audit saw brands with no collected or classified answers. It established neither the frequency nor the cause. A brand with no questions, a provider returning no AI overview and a failed database read need different responses. The directory already has Brands, Questions, Runs and Answers, but an operator has to reconcile them manually.

This completes the operational view proposed in [Activation and data trust](2026-12-16-activation-data-trust-design.md#3-make-stalled-brands-visible). Use the [first-answer rules](2026-12-16-first-answer-recovery-design.md) as implemented on the Phase 2D branch. Keep [answer rechecks](2026-12-17-answer-evidence-loop-design.md) separate.

### Approaches

| Direction | What it enables | Trade-off |
| --- | --- | --- |
| **A · Activation health** | Diagnose setup, collection, classification and usable evidence using the same facts as the owner experience. | Helps staff first. It also gives the team evidence for choosing the next reliability improvement. |
| B · Returning customer journey | Surface completed rechecks and direct links in Today and Tasks. | Helps owners who already reached delivery. It leaves first-answer failures hard to diagnose. |
| C · Automated recovery | Retry or repair work after specific failures. | Requires evidence of recurring causes, consent and spend controls before introducing new provider activity. |

### Release boundaries

| Increment | Decision it supports | Boundary |
| --- | --- | --- |
| **2E-1 · This design** | What is happening to this brand now? | One authorized account, active brands, the current UTC monitoring week and retained evidence dates. No account-wide rates. |
| 2E-2 · Cohorts | How often do new brands reach a useful answer? | A separate account-wide read across eight fully mature Monday UTC creation weeks, independent of directory search and page. Include retained inactive, deferred and blocked brands. Count first usable answers in `[creation, creation + 168h)`, show the fraction and median time among successes. Report missing starts separately. Evaluate the first nonempty canonical run only after its own 168 hours of observation. Show all-absent completions separately. |
| 2E-3 · Delivery and recheck health | Does confirmed delivery lead to comparable evidence? | Separate delivered-version, live-confirmation, started-recheck and subject denominators. Show started rechecks with at least one `matched` or `changed` subject, time to first usable comparison and unresolved or excluded reasons. Keep this evidence outside monitoring totals. |

The two follow-on increments need their own review before implementation. A saved answer establishes that evidence exists. It cannot establish that someone viewed it, returned within seven days or benefited commercially. No inferred retention, conversion lift, causal impact or automated customer outreach.

## Administrator experience

From **Admin → Accounts → View account**, open **Activation**. The existing scope indicator, dataset navigation, language switch, brand search, previous/next controls and independent schema panel remain. Keep healthy and struggling brands together. Use the existing 25-row page size and creation order. Never extrapolate account totals from the visible page.

Illustrative data for the week starting 14 December 2026, UTC

```text
Activation                               Week of 14 Dec 2026 UTC
Search brands [                         ] [Search]     [Account runs]

Brand        This week                  Saved / expected   Unclassified   Latest usable
Acme         No questions configured           —                —              —
Harbour      Collection incomplete            3 / 5              1          16 Dec 09:10
Orchid       No AI overview returned         0 / 2              0              —
Northstar    Usable answer available         4 / 4              0          15 Dec 08:35

Harbour · Details
Active questions  3     Classified  2     First usable  02 Dec 08:04 UTC
Check the account’s monitoring runs for failed or blocked items.
```

- Show one row per active brand. On small screens stack the same fields in a labelled list. Each brand's disclosure holds active questions, classified count, first usable time and one short diagnostic hint. Keep latest usable time visible even when this week needs attention. Show year and UTC in full timestamps with semantic `<time>` values. Display the week as a date in UTC.
- The **Account runs** link opens `/admin?lang={lang}&view=runs&page=1&accountId={accountId}` with search cleared. The existing Runs view covers the account. Brand names can repeat and its search also matches status, so avoid implying an exact brand or run match. No privileged entry to a customer workspace.
- Search only active `clients.brand_name` in this view. Trim whitespace and reject values longer than 120 characters. Match a literal case-insensitive substring, including literal `%`, `_` and `\`. Search resets to page 1. Pagination and language changes retain the account and search. **All accounts** exits Activation to unscoped `accounts`, page 1, empty search.
- Loading, denial, outage, empty response and invalid row have distinct presentations. A successful empty page retains pagination. A failed request clears rows and offers a read-only retry. On any scope, language, page, query or retry change, discard previous results immediately and ignore late responses. Never fall back to an unscoped query.

## Meaning of the rows

One request captures `now` once. Use `currentScanWeek(now)` for the Monday UTC date and the same `now` for `resolveCommercialEntitlement`. A status describes the observed setup or run. There is no timeout heuristic for declaring a brand stalled.

### Sources and precedence

1. **Setup.** Reuse `monitoringSetupFromRows` with active `prompt_bank` rows of purpose `monitor`, their language and market, `onboarding_progress.prompt_status` and `edit_prompts`. Preserve progress with zero prompts. Count active questions exactly. Above `MAX_PROMPTS` (50), context is unconfirmed for availability. Suppress a misleading ready state and show `configure`. Ignore outreach questions.
2. **Start eligibility.** Use `pulseManifestFor(pulsePlatformsFor(entitlement.features.platform_access))`, `userPulseBudget`, `isFeatureEnabled('pulse_attempts')` and `derivePulseAvailability`. Match `readUserPulseOptions` for the account's whole week. Count reserved units for canonical and retest runs plus manifest lengths for unreserved canonical and retest runs exactly once, including brands outside this page. Exclude outreach and rechecks. Clamp remaining allowance at zero. Only eligibility uses the proposed question × variant workload.
3. **Actual work.** Select the account/brand/week `canonical` run independently of the latest run. Group its items once. Count pending as queued, running or retry-wait. Count `absent` separately. Count only succeeded items as saved and only classified successes as classified. Validate the manifest's `items` array and its length against the item count before calling `coverageFromCounts`. Use the owner's classification and mention count predicates. An absent run has no counts. A valid empty manifest has four measured zero counts and yields `existing` for a configured brand.
4. **Usable answers.** Reuse migration 123's `pulse_usable_answers` and the reference ordering in `readAnswerEvidence`. First and latest span retained usable evidence ordered by `(recorded_at, observation_id)` ascending and descending. Current requires the same week and canonical run ID, or a null run ID when no canonical run exists. A saved, classified answer with a negative brand verdict is usable. An unresolved mention conflict, declined collection or absent overview is excluded. Keep prior evidence visible without promoting it to current success.
5. **Legacy monitoring.** Match the scoped current-week legacy test in `readUserPulseOptions` for a runless nonblank answer or declined observation. A dispatch in `pulse_legacy_aio_dispatch` is pending only in the absence of a canonical run and legacy evidence. Neither case supplies a manifest.
6. **Projection.** Assemble `MonitoringFacts` and call `deriveMonitoringGuidance` once per valid brand in memory. Do not reuse `readActivation().firstResults`, a stored run status, a general latest-run query or Today’s primary action. Those have different scope or purpose. Before projection, handle contradictory row facts as unavailable and apply the over-limit setup rule from step 1.

### Display states

Read in priority order. Use the shared guidance result for valid rows. Keep the status text short and put guidance in Details. Store localized strings under `adminDirectory.activation` plus `adminDirectory.views.activation` in both catalogues.

| State | Condition | English / 繁體中文 | What staff should check |
| --- | --- | --- | --- |
| `unavailable` | Contradictory or invalid brand facts | Data unavailable / 資料暫時無法讀取 | Verify the data source. Never present an empty success. |
| `resume` | No active questions, onboarding pending, running or failed | Setup unfinished / 尚未完成設定 | Check onboarding progress. |
| `configure` | No active questions or invalid context | No questions configured / 尚未設定問題, or Review question settings / 檢查問題設定 | Check question count, language and market. |
| `progress` | Canonical work pending, even with earlier failures | Collection in progress / 正在收集答案 | Check the run later. |
| `incomplete` | No pending items and at least one failed or blocked | Collection incomplete / 收集未完成 | Inspect failed or blocked work in Runs. |
| `unclassified` | Settled, saved exceeds classified | Classification incomplete / 分類未完成 | Inspect unresolved classifications. |
| `absent` | Completed, all items returned no overview | No AI overview returned / 未有 AI 摘要 | Check platform coverage. Zero saved answers is valid here. |
| `answer` | Completed with a current usable reference, or usable current legacy evidence without a canonical run | Usable answer available / 已有可用答案 | Check the evidence date. |
| `review` | Completed with saved answers, no current usable reference | Review evidence / 檢查答案證據 | Check for unresolved evidence. Avoid guessing a cause. |
| `existing` | Other valid canonical work, legacy review or pending dispatch | Check existing monitoring / 檢查現有監測 | Inspect existing work before considering another run. |
| `blocked` | No current work and availability blocks starting | Monitoring blocked / 監測受阻 | Show the localized reason from guidance. |
| `ready` | Setup complete and start permitted without current work | Ready to start / 可開始監測 | The owner can review and confirm a run. |

`reason` is `unknown` for an unavailable row, the shared reason or `unknown` for `blocked`, and null otherwise. Translate `paused`, `no_models`, `quota_exceeded`, `no_prompts`, `context_missing` and `unknown`. The shared rules handle legacy and existing-run reasons before this branch. Missing data displays an em dash with accessible text explaining its meaning. Preserve measured zero. Do not label every incomplete classification as actively running.

For example, when Harbour has three successful items, two classified, two failed and a usable answer from this week, the administrator sees **Collection incomplete**, **3 / 5 saved** and **1 unclassified**. The latest usable date stays visible. With the same five items but two pending instead of two failed, the status becomes **Collection in progress**. A more recent answer recheck changes neither result.

## Read contract and safeguards

### Access and navigation

- Server flag `admin_activation_health` maps to `FEATURE_ADMIN_ACTIVATION_HEALTH`. Exact `1` enables it. Default off, independent of customer presentation flags. `pulse_attempts` controls monitoring availability only. This replaces the early proposal for a shared `FEATURE_PULSE_DATA_TRUST` flag, which the current branch does not use.
- Reuse `/admin` and `GET /api/admin/directory?view=activation&accountId={uuid}&page=1&q=…`. Keep the nine unscoped `DIRECTORY_VIEWS` unchanged. Append Activation through `directoryViewsFor(accountId, enabled)` only for a valid selected account with the flag on. Pass the server decision to the client. Never consult browser environment variables.
- Require `requireAdmin()` on the page and `requireApiAdmin()` on every API request before the directory read. An account ID only narrows a platform administrator's scope. Validate duplicates before the page converts array parameters to strings. Reject duplicate `view` or `accountId` whenever Activation is requested, including mixed view values, as well as duplicate `page` or `q` on Activation. Require exactly one nonempty UUID and the existing page range 1–9999. No fallback to Users on malformed Activation input.
- Page guard failures retain the existing redirect/error behavior. Disabled or invalid Activation routes use `notFound()` before constructing the directory or streamed schema diagnostic. A syntactically valid unknown account is discovered by the API. Show an unavailable selection with a route back to Accounts. No global fallback or hidden second read.

| API condition, evaluated in order | HTTP result |
| --- | --- |
| Anonymous / signed-in non-admin | Existing 401 / 403 response |
| Session lookup throws | 503 `DIRECTORY_UNAVAILABLE` on the Activation path |
| Activation requested while disabled | 404 `NOT_FOUND`, zero directory SQL |
| Invalid or duplicate parameters | 400 `INVALID_DIRECTORY_QUERY`, zero directory SQL |
| Unknown account | 404 `NOT_FOUND` |
| Shared query, entitlement or budget failure | 503 `DIRECTORY_UNAVAILABLE` |
| Authorized account, including zero matches | 200 bounded page |

Set `Cache-Control: no-store` on every Activation API response including guard failures. Keep ordinary directory paths and shared guard semantics unchanged. Preserve metadata-only audit logging. Never include search text, brand names, raw SQL errors, question text, answers, contacts, URLs, provider payloads, credentials or billing identifiers in diagnostics.

### Data boundary

`readActivationHealth(query: DirectoryQuery & { accountId: string }, now: Date): Promise<DirectoryResult | null>` is a server-only read behind the guarded Activation branch. Null means the account does not exist. Use a single Neon `db()` tagged-template statement for an internally consistent snapshot. Bind the account and join tenant keys everywhere, including an owned client join for tables carrying only `client_id`. Select an account anchor and up to 26 active brands ordered by `(created_at DESC, id DESC)` after filtering and offset. Use the extra record only for `hasMore`. Aggregate prompts, run items and evidence for the first 25 only. Aggregate weekly account allowance independently. Avoid a product of prompt, item and answer rows. Never call single-brand readers in a loop.

Respond with exactly `view: 'activation'`, `page`, `hasMore`, `rows`. Each row has only these fields.

| Fields | Contract |
| --- | --- |
| `id`, `account_id`, `brand` | Client UUID, selected account UUID, display name |
| `week`, `state`, `reason` | Monday `YYYY-MM-DD`, `MonitoringState`, nullable reason as above |
| `active` | Active monitoring question count, nonnegative integer |
| `expected`, `saved`, `classified`, `unresolved` | All null without a manifest. Otherwise nonnegative safe integers. `expected ≥ saved ≥ classified`, `unresolved = saved − classified`. |
| `first_useful_at`, `last_useful_at` | Both null when no usable evidence exists. Otherwise ordered UTC ISO timestamps at millisecond precision. |

If a brand's manifest, coverage, context facts or evidence references are malformed, retain only its verified identity and week, render `unavailable` with `unknown`, and set **all** counts including `active` and both dates to null. A locally invalid manifest must never be used to invent a shared budget. If its missing length makes the account-wide allowance unknowable, fail the shared read. A valid length with an item mismatch affects only that brand. Missing, duplicate or foreign row identity or a malformed response envelope fails the whole page. Validate the allowlist and current request scope before rendering. No raw evidence, source object, platform error text or commercial fields cross this boundary.

## Acceptance and release

- In a synthetic triage exercise, ask an administrator which brand needs setup, which has usable evidence despite partial collection, and which received no overview. They should answer all three from the scoped view without reading answer text or opening a customer workspace. Record any incorrect interpretation separately from automated test results.
- Cover paused or quota-blocked monitoring, unresolved classification, unavailable evidence and a current usable answer. For valid in-limit facts the state matches owner guidance. An account with no active brands returns an empty page.
- With 26 equal-age brands, two accounts and a more recent retest, pages contain 25 and 1 unique brands. Account and page changes expose no previous data. One SQL statement per read, independent of page size. Check representative query plans for page-bounded expansion before rollout.
- Use `en` and `zh-HK`, keyboard and visible focus, 44 × 44 px targets, announced loading and errors, 320/390/768/1440 px widths, light and dark preferences and zero serious or critical axe findings. No new customer navigation, provider calls, writes, queues, repair, exports, backfills, analytics events, migration or runtime dependency.
- Prove flag-off behavior on an existing scoped directory and a direct Activation URL. Enable on a controlled preview after checking the deployed migration 123 view and app-role reads. Roll back by disabling `FEATURE_ADMIN_ACTIVATION_HEALTH` and reloading. Preserve all recorded evidence and customer flags. SQL fixtures establish neither hosted access nor adoption.
- **Base release issue.** The [Phase 2D integration job](https://github.com/YNWAforever/aiso/actions/runs/49983913706/job/154071325688) failed the exact default-deny table inventory at `__tests__/integration/migrate.test.ts:100`. Review migration 125's `work_item_delivery_events` and migration 126's `work_item_answer_recheck_subjects` and `work_item_answer_rechecks` in their owning stack. Keep the exact inventory assertion and protections. Track its green rerun separately before release.

The implementer may choose internal SQL layout, component decomposition and localized hint wording. Changes to tenant scope, data visibility, evidence definitions, paid behavior or the separation of the three increments need a new decision.
