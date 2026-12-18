# Activation Cohorts — Phase 2E-2

**Design for review · 18 December 2026** · builds on Activation Health `3b7e4e5f` (PR #358) and Phase 2D `32aea558` (PR #357)

[Activation Health design](./2026-12-17-activation-health-design.md) · [Implementation plan](../plans/2026-12-18-activation-cohorts.md)

## Decision

Selected approach: **A — a separate account-scoped cohort read and a disclosure on the first unfiltered Activation page.**

Phase 2E-1 answers “what is happening to this brand this week?” It deliberately lists active brands and the current monitoring week; it cannot say whether new brands reach a useful answer within seven days. Phase 2E-2 adds that historical account-wide measurement without changing the paginated brand rows, adding customer behavior, or spending provider allowance.

The measurement is a set of mature **creation-week cohorts**. Each cohort includes every retained brand created in one Monday-to-Sunday UTC week, including brands that are now inactive, deferred or blocked. It reports:

- how many brands received a first usable answer inside `[created_at, created_at + 168 hours)`;
- the median time to that answer among timely successes;
- how many brands did not start a first nonempty canonical run;
- how mature first runs finished, with all-absent runs shown separately and malformed/unresolvable runs counted as unknown.

The goal is honest operational evidence for prioritizing activation and reliability work, not a conversion claim, a controlled experiment or a customer score.

## Why now

The product journey now carries a scan through sign-in, onboarding, first answer, saved work, delivery confirmation and owner-confirmed recheck. The remaining measurement gap is visible in two places:

1. `readActivation` records lifetime “first time” milestones, such as the first scan or first saved work. It has no creation-week denominator, no seven-day answer window and no first-run completion denominator.
2. The new Activation view diagnoses current brands, but an account-wide cohort calculation is deliberately outside that paginated read. Without it, administrators cannot tell whether the activation work is reaching new brands or only describing the brands that happen to be active this week.

The original activation plan already called for mature weekly cohorts and separate missing-start/all-absent reporting. This phase implements that measurement on the existing durable evidence; it does not introduce a new event store.

## Goals

- Add one read-only, account-scoped cohort calculation over the last eight fully mature Monday UTC creation weeks.
- Include every retained brand created in each eligible week, including inactive, deferred and blocked brands. Never derive a cohort from the visible directory page or search result.
- Count first useful answers with the existing `pulse_usable_answers` evidence rules and an exact half-open 168-hour window.
- Report meaningful fractions and medians only when a denominator exists; distinguish no data, unknown outcomes, all-absent runs, missing starts and still-maturing runs.
- Keep the cohort read independent of directory pagination, search and the current week, and expose it as an optional disclosure on the first unfiltered Activation account view.
- Gate the endpoint and disclosure with an explicit server-side flag, preserve 2E-1 behavior when the cohort flag is off, and leave existing rows visible when a cohort read fails.
- Reuse the existing admin guard, strict response validation, bilingual catalogues, accessibility conventions and read-only database posture.

## Non-goals and anti-goals

- No customer-facing UI, acquisition prompt, email, notification, scheduled report or automated outreach in this phase.
- No new funnel events, attempt beacons, analytics payloads, event table or event backfill. Existing diagnostics remain diagnostic only.
- No estimated conversion lift, causal attribution, significance test, ranking claim, citation guarantee, revenue claim or “AI caused X” statement.
- No product-wide seven-day return metric. Return is measured only in an opt-in usability follow-up with a separate record; scheduled work or a saved answer is not proof that a person returned.
- No provider calls, collection retries, repairs, retests, paid collection, new queue work or changes to monitoring allowances.
- No rewriting historical observations, aggregate snapshots, published reports or current monitoring totals. The cohort read is derived at request time from retained rows.
- No new migration unless an implementation-time performance review proves an existing table cannot serve the bounded read efficiently; any index change would require separate review and rollout. The normal implementation uses existing tables and the read-only `pulse_usable_answers` view.
- No arbitrary date-range picker, CSV export, cross-account benchmark or combining multiple creation weeks into one headline percentage.

## Constraints

- Node 24.x, Next.js 16 App Router, React 19, TypeScript, next-intl, Neon Postgres, Vitest, PGlite and Playwright/axe. No new runtime dependencies. Use `proxy.ts`, never `middleware.ts`.
- Use `db()` from `@/lib/db` with tagged-template SQL only. Every query and join binds the selected `account_id` and client ownership. Capture one `observedAt` per request and use it for both the read and the response.
- Add server flag `admin_activation_cohorts` mapped to `FEATURE_ADMIN_ACTIVATION_COHORTS`, default off, exact literal `1` only. It depends on existing `admin_activation_health`; without that flag it is off. Never read a feature flag in a browser component.
- Preserve the existing 2E-1 Activation endpoint, parser, `ActivationPage` allowlist, current-week row behavior and `FEATURE_ADMIN_ACTIVATION_HEALTH` rollout. The cohort endpoint and disclosure are additive.
- Keep `en` and `zh-HK` copy in `messages/en.json` and `messages/zh-HK.json`. No hardcoded UI strings. Controls are keyboard operable, have visible focus and at least 44 × 44 px targets; status and error feedback use semantic roles.
- Treat unknown, unavailable, no start, still maturing, all absent and measured zero as different states. Do not turn a missing read or a malformed row into zero, a percentage or a success.
- Never return raw answers, questions, brand names from rows, email addresses, scan URLs, provider payloads, error codes, billing identifiers or arbitrary client rows from the cohort endpoint. The payload contains only aggregate week counts, the observation timestamp and the response discriminant.
- Phase 2E-2 does not reopen the inherited exact RLS inventory failure on PR #357. That owning-stack release gate must be green before either stacked phase is enabled in production.

## Approaches considered

| Approach | What changes | Trade-off | Decision |
| --- | --- | --- | --- |
| **A · Separate account-scoped cohort endpoint and Activation disclosure** | Add one account-wide read and `GET /api/admin/activation-cohorts`, gated by its own server flag. The Activation page fetches its rows as today and fetches cohorts only on page 1 with no search; the response is decoded independently and shown in a disclosure. | One extra request and a small amount of client state, but keeps the 2E-1 row contract and row latency intact, lets a cohort failure leave rows readable, and makes the historical read independently rolloutable. | **Selected.** |
| B · Optional `cohorts` field in the existing `/api/admin/directory` Activation response | Return cohort data alongside the paginated row page. | Fewer requests, but changes the strict `ActivationPage` response envelope and decoder, delays row rendering behind an account-wide calculation and couples row failure handling to a different denominator. This contradicts the page/cohort separation established in 2E-1. | Reject for this phase. |
| C · Extend `readActivation` or funnel diagnostics | Reuse lifetime milestone queries or the existing fire-and-forget funnel events. | `readActivation` has no creation-week cohorts, and funnel events are redacted diagnostic attempts rather than durable evidence denominators. Using either would produce easy-to-misread success numbers. | Reject. |

## Current behaviour that this builds on

- `lib/telemetry/activation.ts` reads lifetime first milestones for an account in one statement. Its `firstResults` dates are useful for a lifetime overview but do not answer “of brands created in week W, how many got a useful answer within seven days?” and do not measure first-run completion maturity.
- `lib/admin/activation-health-model.ts` defines the 2E-1 account-scoped current-week row vocabulary and a strict allowlist decoder. `ActivationPage` intentionally validates only `view`, `rows`, `page` and `hasMore`; 2E-2 should not broaden that wire contract.
- `lib/admin/activation-health.ts` already demonstrates the admin-account read pattern: one scoped SQL statement, page-first expansion, tenant-bound joins, `coverageFromCounts` for canonical runs and shared truthfulness rules. Reuse its conventions, not its row query.
- `pulse_usable_answers` (migration 123) is the read-only evidence view for a usable answer. It includes a classified nonempty canonical answer with a definite brand verdict, including a negative verdict, and excludes conflicts, declined/no-overview observations and noncanonical retest/outreach/recheck evidence.
- `pulse_runs`, `pulse_run_items`, `pulse_item_attempts`, canonical manifests and `coverageFromCounts` provide the durable first-run ledger. A run is not complete merely because a status column says so; validate its manifest and item counts.
- The Activation page is reached only after `requireAdmin()` on the page and `requireApiAdmin()` on API requests. The existing page has a server-computed `activationEnabled` prop and the existing API has a `no-store`, metadata-only error path.
- Phase 2D and 2E-1 are currently stacked drafts: PR #357 is Phase 2D and PR #358 is Phase 2E-1. The inherited integration RLS inventory check remains a separately owned release gate. Phase 2E-2 adds no migration or policy.

## Cohort definitions

### Observation and eligible creation weeks

Let `observedAt` be one captured request time, represented in UTC. Let `currentWeek = currentScanWeek(observedAt)`, the Monday UTC date of the week containing `observedAt`.

The eligible creation-week interval is:

```text
[currentWeek − 63 days, currentWeek − 7 days)
```

This is eight consecutive Monday UTC week starts. The start is inclusive and the end is exclusive. For an observation at `2026-12-14T00:00:00.000Z`, `currentWeek` is `2026-12-14`, the eligible weeks start on `2026-10-12`, `2026-10-19`, `2026-10-26`, `2026-11-02`, `2026-11-09`, `2026-11-16`, `2026-11-23` and `2026-11-30`; a brand created in the newer `2026-12-07` week is outside this window and is not counted.

This window is fully mature for the seven-day useful-answer question: every brand in an eligible week was created no later than the end of that week, which is at least seven days before `currentWeek`. A brand created in a newer incomplete week is excluded from the cohort, not treated as a failure.

Week membership is determined solely by `clients.created_at` and the account-owned client row:

- Use the Monday UTC date of `created_at` as the cohort `week`.
- Include every retained row in `clients` for the selected account, regardless of current client status. Do not filter to active clients.
- Do not infer a brand from scans, runs, prompts or answers that has no retained client row.
- Exclude every other account, even when its client IDs or dates collide.
- Rows are ordered newest creation week first. Only weeks with at least one retained brand are returned; a known account with no eligible brands returns an empty `rows` array, not zeros or a fabricated week row.

### First useful answer and median time

Use `pulse_usable_answers` for the selected account and client. For each client, take the earliest `recorded_at` value that satisfies the exact half-open useful window:

```text
created_at ≤ firstUsefulAt < created_at + 168 hours
and firstUsefulAt ≤ observedAt
```

A negative brand verdict is a usable answer. A retest, outreach run, recheck, declined observation, no-overview item, unresolved conflict, blank answer or unclassified answer is not. A brand with no usable answer in that window contributes to the denominator but not the numerator.

`usefulWithin7d` counts brands whose earliest usable answer is inside the window. The `firstUseful` rate is `usefulWithin7d / brands` when `brands > 0`, otherwise null. An answer at exactly `created_at + 168 hours` is outside the window. `medianHours` is the arithmetic median of elapsed hours from `created_at` to `firstUsefulAt` among timely successes, rounded to one decimal place; it is null when there are no timely successes. Never show `0%` for a missing denominator.

### First monitoring run and maturity

Consider canonical `pulse_runs` for the same account and client with `created_at <= observedAt`, ordered by `(created_at, id)`. Ignore retests, outreach and rechecks; those never become a first canonical start.

For each brand:

1. Skip canonical runs whose manifest has a valid empty `items` array.
2. The first remaining run is the **first candidate**. Do not skip a malformed candidate in favour of a later, more favourable run.
3. If there is no candidate, the brand contributes to `noStart` and is not in `matureRuns` or `maturingRuns`.
4. A candidate is eligible for outcomes only when `candidate.created_at <= observedAt − 168 hours` (seven full days of observation since the run was created). A candidate created less than 168 hours before `observedAt` contributes to `maturingRuns`; it does not enter `matureRuns`, `noStart` or completion outcomes.
5. Every candidate with at least 168 hours of observation enters `matureRuns`. Validate its manifest `items` as a non-empty array whose length equals the run-item count, collect item statuses and accepted-attempt classification using the existing canonical run rules, and call `coverageFromCounts`. A malformed manifest, missing/inconsistent item counts, missing accepted evidence or invalid coverage contributes to `unknown`; never skip it for a later run.

Counts reconcile:

```text
brands = noStart + matureRuns + maturingRuns
completed + pending + partial + failed + blocked + unknown = matureRuns
allAbsent ≤ completed
```

`completed` means a validated mature first run whose coverage status is `completed`. **`allAbsent` is a subset of `completed`**: it counts completed runs with zero successful answers and at least one `absent`/no-overview item. Show `allAbsent` separately as a subset, not as a category added to the status total. `pending` covers `queued` and `running` coverage; `partial`, `failed` and `blocked` map from the validated coverage status. A run with invalid or unresolvable evidence is `unknown`.

### Rates and truthfulness

For a returned cohort row:

- `firstUseful = usefulWithin7d / brands` when `brands > 0`, otherwise null.
- `noStart = noStart / brands` when `brands > 0`, otherwise null.
- `completion = completed / matureRuns` only when `matureRuns > 0` and `unknown === 0`; otherwise null. If any mature run is unknown, show the raw counts and a localized “rate unavailable while unknown runs exist” explanation rather than a misleading percentage.
- `medianHours` is null when there are no timely successes.

The UI shows dates, fractions before percentages, and denominators. Raw counts remain inspectable when a rate is suppressed. A zero is a measured zero only when its denominator exists and validation succeeded.

### Worked truth examples

At `observedAt = 2026-12-14T00:00:00.000Z`, four brands created in the eligible week starting `2026-11-30` receive first usable answers at +1 hour, +3 hours, exactly +168 hours and never. The only useful answers inside the half-open window are +1 hour and +3 hours:

```text
brands = 4, usefulWithin7d = 2, medianHours = 2
```

The +168-hour answer is not a success.

A brand in the newer `2026-12-07` week is outside the eligible window. An inactive or deferred brand in an eligible week is included in `brands`; a deferred brand is not silently removed from the denominator.

Given one mature first run that completed with no successful answers (two absent items), one mature first run that is partial, and a later retest:

```text
matureRuns = 2, completed = 1, allAbsent = 1, partial = 1
```

The completed all-absent run is included in `completed` and also shown in `allAbsent`. The later retest never changes the first-run outcome.

Given a malformed mature candidate and a valid partial mature candidate, counts are `matureRuns = 2, unknown = 1, partial = 1` and the completion rate is null. Given a brand with only a valid empty manifest, the brand is `noStart`; given a brand with a first nonempty run created less than 168 hours ago, the brand is `maturingRuns`, not a success or no-start.

## Data contract and reader

### Browser-safe model

Create browser-safe `lib/admin/activation-cohorts-model.ts` with no server-only, database, auth, crypto or network imports. It owns the types, strict response decoder and pure rate helper:

```ts
export type ActivationCohort = {
  week: string
  brands: number
  usefulWithin7d: number
  medianHours: number | null
  noStart: number
  matureRuns: number
  maturingRuns: number
  completed: number
  allAbsent: number
  pending: number
  partial: number
  failed: number
  blocked: number
  unknown: number
}

export type ActivationCohortsResponse = {
  view: 'activation-cohorts'
  observedAt: string
  rows: ActivationCohort[]
}

export type ActivationCohortRates = {
  firstUseful: number | null
  noStart: number | null
  completion: number | null
}

export function cohortRates(row: ActivationCohort): ActivationCohortRates
export function decodeActivationCohorts(input: unknown): ActivationCohortsResponse | null
```

The decoder accepts exactly the top-level keys `view`, `observedAt` and `rows`. `view` must be `activation-cohorts`; `observedAt` must be a valid UTC ISO instant with millisecond precision; `rows` must be an array of at most eight exact-key rows, strictly newest-week-first, with Monday `YYYY-MM-DD` weeks and no duplicate weeks. Counts are nonnegative safe integers; `usefulWithin7d <= brands`, `noStart <= brands`, `completed + pending + partial + failed + blocked + unknown === matureRuns`, `brands === noStart + matureRuns + maturingRuns`, `allAbsent <= completed`, and `medianHours` is null or a finite number in `[0, 168)`. Unknown keys, foreign/private fields, non-array rows and inconsistent counts fail closed with `null`.

### Server read

Create server-only `lib/telemetry/activation-cohorts.ts`:

```ts
import 'server-only'

export async function readActivationCohorts(
  accountId: string,
  observedAt: Date,
): Promise<ActivationCohort[] | null>
```

`null` means the account does not exist; an empty array means the account exists but has no retained brands in the eight eligible mature weeks. The reader validates the UUID and observation date, captures the eligible Monday UTC range from `currentScanWeek(observedAt)`, and executes one scoped `db()` tagged-template statement. It binds `account_id` throughout, joins client ownership on every client-scoped table, includes every retained account client in the week range regardless of current status, and aggregates every returned week before it leaves SQL. No per-brand I/O, mutation, provider call or new event row is allowed.

The query uses the existing read-only `pulse_usable_answers`, canonical `pulse_runs`/`pulse_run_items`/`pulse_item_attempts` relationships and the shared coverage rules. It returns only the aggregate week counts for the selected account. Malformed first-run manifests/evidence are counted as `unknown` inside the account result rather than causing unrelated valid cohorts to disappear; a database/query failure throws so the API can return unavailable rather than zeros. A known account with no eligible brands returns no rows and never a fabricated all-zero week.

The implementation must be set-based and bounded by the selected account and eight-week window; it must not loop over every brand with a separate database call. A representative PGlite `EXPLAIN`/statement-count test must demonstrate one statement and account-scoped aggregation. If a real query plan requires a new index, stop and record that separately; do not add an unreviewed migration to this phase.

## API contract

Add `GET /api/admin/activation-cohorts?accountId=<uuid>` as an additive read-only route. It does not replace or change `/api/admin/directory`.

The query parser (`parseActivationCohortsQuery` in `lib/admin/directory-schema.ts`) requires one nonempty valid account UUID, normalizes it to lowercase and rejects duplicate or malformed `accountId` values. It has no page, search or arbitrary query fields; search text and row pagination never affect the cohort result.

The route captures one `new Date()` as `observedAt`, calls `readActivationCohorts(accountId, observedAt)`, returns the captured instant in the response and never asks the browser for an observation time. The response is:

```json
{
  "view": "activation-cohorts",
  "observedAt": "2026-12-18T01:30:00.000Z",
  "rows": []
}
```

Every response, including guard and error responses, uses `Cache-Control: no-store`. Access is evaluated in this order:

| Condition | Status | Body | Database reads |
| --- | --- | --- | --- |
| Anonymous or signed-in non-admin | 401 / 403 | Existing guard error | None |
| Session/admin guard lookup throws | 503 | `DIRECTORY_UNAVAILABLE` | None |
| Cohort flag disabled (including dependency health flag off) | 404 | `NOT_FOUND` | None |
| Missing, duplicate or malformed `accountId` | 400 | `INVALID_DIRECTORY_QUERY` | None |
| Unknown account | 404 | `NOT_FOUND` | None |
| Shared cohort read/query failure | 503 | `DIRECTORY_UNAVAILABLE` | None after failed read |
| Known account, including no eligible brands | 200 | `view`, `observedAt`, `rows` | One scoped read |

The route logs only metadata: actor ID, view `activation-cohorts`, selected account ID and row count on success; view only on failure. Never log counts by week, observed timestamps, brand names, cohort labels, answers, contacts, billing fields, raw driver errors or search terms. Logs are not an alternative measurement store.

## Page and client integration

Add `admin_activation_cohorts` to the server feature flags and `FEATURE_ADMIN_ACTIVATION_COHORTS=0` to `.env.example`. The flag is exact `1` only and is false unless `admin_activation_health` is enabled. `app/admin/page.tsx` evaluates both flags on the server and passes `cohortsEnabled` to `AdminDirectory`. The client never reads environment variables.

`AdminDirectory` keeps its existing `activationEnabled` behavior. Add `cohortsEnabled?: boolean` defaulting to false and render the cohort disclosure only when all of these are true:

- `view === 'activation'`, the selected account is valid and Activation is enabled;
- `cohortsEnabled` is true;
- the request is the first unfiltered Activation page (`page === 1` and `q === ''`).

The cohort request starts only after the Activation row request succeeds, so a failed/unknown account does not trigger a second tenant read. The disclosure appears on a successful page-1 unfiltered result even when the current active-brand rows are empty: historical cohorts may contain inactive or deferred brands. Page 2, a search result, another view, a disabled flag or a failed row request shows no cohort disclosure and sends no cohort request.

The client holds cohort loading/ready/unavailable state separately from row state. Its state key includes the row request identity, selected account, page, search, locale, both relevant server flags and any cohort retry revision. On any scope, search, page, flag or retry change, discard the old disclosure immediately, abort the old request and ignore late responses. A 401/403/404/5xx, malformed JSON or failed `decodeActivationCohorts` sets only the disclosure to unavailable with a read-only Retry control; it must never clear, replace or hide the current row cards/empty state. A successful known-account response with `rows: []` shows the localized empty state. The client never automatically retries and never falls back to another account or unscoped query.

## UI design

Add `components/admin/ActivationCohorts.tsx` with:

```ts
export type ActivationCohortsState =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'ready'; result: ActivationCohortsResponse }

export function ActivationCohorts({
  state,
  onRetry,
}: {
  state: ActivationCohortsState
  onRetry: () => void
})
```

The disclosure uses a native `<details>`/`<summary>` control and shows a compact, responsive table or labelled week cards. The first unfiltered Activation page shows it below the page summary and before/alongside the current-week cards; on small screens the same fields stack in labelled rows rather than creating horizontal page overflow. Keep one responsive semantic structure; do not duplicate content only for assistive technology.

Each ready row represents one creation week and shows, in the selected locale:

- the Monday UTC week date as a semantic `<time dateTime="YYYY-MM-DD">` and the observed-at timestamp in full UTC form;
- `Brands` and the `First useful ≤7 days` fraction/rate plus `Median time` (or a missing-value em dash when null);
- `No start` fraction/rate, `Mature first runs`, `Still maturing` and the validated status counts;
- `Completed` with its fraction/rate when available, `All-absent` as an explicitly labelled subset of completed, and `Unknown`; when `Unknown > 0` or `Mature first runs = 0`, show raw counts and the localized “rate unavailable” message instead of a percentage;
- `Pending`, `Partial`, `Failed` and `Blocked` counts;
- a concise limitation note that these are observed stored outcomes, not a controlled experiment, and that a saved answer is not proof of customer return.

Show fractions before percentages, for example `2 / 4 (50%)`; never show `0%` when the denominator is absent. Use em dashes with accessible `No recorded value` text for missing facts. The disclosure’s loading status uses `role="status"`, failures use `role="alert"`, and the Retry button is a native button with a minimum 44 × 44 px target. The summary has a visible focus ring and Enter/Space toggles natively. The component must pass `en` and `zh-HK` copy, light/dark contrast, 320/390/768/1440 px widths, keyboard-only operation, no horizontal overflow and zero serious/critical axe findings.

### Copy contract

Add keys under `adminDirectory.activation.cohorts` in both catalogues. English / Traditional Chinese required labels:

| Meaning | English | 繁體中文 |
| --- | --- | --- |
| Disclosure/title | Activation cohorts | 啟動世代 |
| Range | Last eight mature creation weeks | 最近八個完整建立週 |
| Observed timestamp | Observed at {time} UTC | 觀察時間：{time} UTC |
| Loading | Loading activation cohorts… | 正在讀取啟動世代… |
| Unavailable | Activation cohorts could not be read. Current Activation data is still available. | 暫時無法讀取啟動世代，目前啟動資料仍可使用。 |
| Retry | Retry | 重試 |
| Empty | No brands were created in the last eight mature weeks. | 最近八個完整週內沒有建立品牌。 |
| Brands | Brands | 品牌 |
| First useful | First useful ≤7 days | 7 日內首次可用答案 |
| No start | No start | 未開始 |
| Median | Median time to first useful answer | 首次可用答案中位時間 |
| Mature runs | Mature first runs | 成熟首次執行 |
| Still maturing | Still maturing | 仍在成熟期 |
| Completed | Completed | 已完成 |
| All absent | All-absent | 全部無 AI 摘要 |
| Pending | Pending | 待完成 |
| Partial | Partial | 部分完成 |
| Failed | Failed | 失敗 |
| Blocked | Blocked | 受阻 |
| Unknown | Unknown | 未能確定 |
| Unknown-rate note | Rate unavailable while unknown runs exist | 存在未能確定的執行，暫不顯示比率 |
| Missing value | No recorded value | 沒有記錄值 |
| Limitation | Observed stored outcomes, not a controlled experiment. A saved answer is not proof of customer return. | 只顯示已記錄結果，並非對照實驗；已保存答案不代表客戶再次到訪。 |

No cohort component renders raw account IDs, brand names, answers, provider text, arbitrary JSON or error messages.

## Privacy, tenancy, security and performance

- The platform-admin guard runs before the flag, query parse, observation timestamp and SQL. A selected account only narrows an authorized platform-admin read; no caller-supplied account bypass, role escalation or customer entry link is introduced.
- Every query uses the selected `account_id`, joins owned clients and never reads another tenant's brands or evidence. No response contains a client ID, brand name, raw answer, question, email, scan URL, token, billing field or provider data.
- The cohort endpoint accepts no browser-supplied `observedAt`; the server clock is the single observation instant. The decoder rejects extra/private fields, foreign/duplicate weeks, impossible counts and malformed rates.
- The response is read-only and `no-store`, with no writes, provider calls or new telemetry. Error logging is metadata-only.
- The read covers only eight Monday UTC weeks and one account; it aggregates before returning at most eight rows. No per-brand query loop is permitted. A measurement query plan/statement test must cover representative data; any future index is a separately reviewed migration, not an implicit addition here.
- The inherited RLS inventory check on PR #357 remains a separate prerequisite for production rollout. This phase does not weaken tests, alter policies or assume that a local PGlite result proves hosted `aeo_app` access.

## Release and rollback

1. Deploy with both `FEATURE_ADMIN_ACTIVATION_HEALTH=0` and `FEATURE_ADMIN_ACTIVATION_COHORTS=0`. Existing directory views retain their responses and no Activation or cohort query runs.
2. On a controlled preview, enable `FEATURE_ADMIN_ACTIVATION_HEALTH=1` and verify the existing 2E-1 Activation rows. Then enable `FEATURE_ADMIN_ACTIVATION_COHORTS=1` only after confirming the deployed migration-123 view, `aeo_app` read access and a representative hosted read plan.
3. Disable the cohort flag to hide the disclosure and return 404 from the cohort endpoint after authorization; 2E-1 Activation rows continue to work. Disable the Health flag to hide both Activation and cohort behavior. Both are server flags; no browser flag read or browser fallback exists.
4. No cohort records are written, so rollback requires no data cleanup or historical rewrite. Preserve existing evidence and customer flags. Do not claim hosted access, adoption, retention or customer impact from PGlite/browser fixtures.
5. Keep the inherited exact RLS inventory failure green on its owning PR #357 before enabling either draft in production. This phase adds no migration or policy.

## Acceptance criteria

1. **Week boundaries and membership.** For `observedAt = 2026-12-14T00:00:00.000Z`, the eligible starts are `2026-10-12` through `2026-11-30`; a brand in the newer `2026-12-07` week is excluded. Inactive, deferred and blocked retained brands in an eligible week are included; a second account is excluded.
2. **Useful answer and median.** Four brands in one eligible week with first usable answers at +1h, +3h, exactly +168h and never produce `usefulWithin7d = 2`, `brands = 4`, `medianHours = 2`. A negative but classified nonempty answer is usable; retests, outreach, rechecks, declined/no-overview, conflicts, blank and unclassified evidence do not count. A timestamp at exactly 168 hours is outside the half-open window.
3. **First-run truth.** A completed all-absent first run, one partial first run and a later retest produce `matureRuns = 2`, `completed = 1`, `allAbsent = 1`, `partial = 1`; `allAbsent` remains a subset of `completed`. A malformed mature candidate is `unknown` and does not get skipped for a later favorable run. A valid empty manifest-only brand is `noStart`; a first run younger than 168 hours is `maturingRuns`. Counts reconcile exactly.
4. **Rate honesty.** `brands = 0`/missing denominator never produces a percentage; `matureRuns = 0` or `unknown > 0` suppresses the completion percentage while retaining raw counts; missing `medianHours` renders an accessible em dash. Fractions precede percentages.
5. **Read isolation and failure.** The cohort read is one account-scoped statement, independent of directory search/page and with no per-brand loop. The endpoint is GET-only, auth-first, flag-gated, no-store and metadata-logged. Its status table and malformed/duplicate/foreign payload tests pass. A failed cohort request leaves current Activation rows visible and the disclosure unavailable; a known empty account returns a valid empty page.
6. **Client and disclosure.** Only page 1 with no search on a valid account with both flags enabled fetches cohorts; page 2, search, other views, disabled flags and failed row requests do not. Changing account, page, search, locale, flags or retry clears old disclosure state, aborts/discards late responses and never automatically retries. The disclosure appears even when active row cards are empty, when row state is successful.
7. **Accessibility, bilingual and release.** Both `en` and `zh-HK` render correct copy at 320/390/768/1440 px in light/dark with native keyboard disclosure, visible focus, 44px controls, semantics roles, no duplicate responsive content, no horizontal page overflow and zero serious/critical axe findings. Flag-off fixtures prove no cohort request or disclosure; flag-on→off restores the 2E-1 view. Local SQL/browser proof is not a substitute for hosted integration, app-role read-plan, inherited RLS inventory, real-admin comprehension or live preview rollback evidence.

## Deferred choices and builder freedom

- Seven-day human return, usability observations, retention cohorts and participant sampling remain an opt-in follow-up study with separate records; do not infer them from scheduled jobs or saved work.
- Causal attribution, propensity models, significance testing, cross-account comparisons, arbitrary week ranges, CSV exports and blending multiple weeks into one headline rate are out of this increment.
- Customer-facing cohort views, automated recovery, alerts and provider-spend changes are out of this increment.
- The implementation may choose internal SQL/CTE layout, helper decomposition, exact responsive table/card treatment and localized sentence wording. Changes to the cohort rules, denominators, rate suppression, security/tenancy, flag dependency, endpoint contract or response allowlist require a design revision.
