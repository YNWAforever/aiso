# Activation cohorts acceptance

December 18, 2026 · Task 5 · `codex/activation-health`

The verified Task 5 review-fix evidence is `a85b63037ec7f2d184968b65e339e6f22785986c` on `codex/activation-health`. That commit discards leftover ready cohort state and adds exclusive held-flight browser proof. The original Task 5 browser suite is `71b7046a1bc3ca43be41f1c32c3bd8a4cae66778`. The lint-only effect cleanup `f38065521ce334da68b9e074cc1b6a15556a5c2b` is **not** equivalent discard: it stopped `react-hooks/set-state-in-effect`, but same-instance hide then show could still paint cached ready weeks. Base is Task 4 `b1787d68` plus inherited type-fix `a11e15fa`. The [design](../superpowers/specs/2026-12-18-activation-cohorts-design.md) and [implementation plan](../superpowers/plans/2026-12-18-activation-cohorts.md) define the release scope.

Checks ran locally on Windows in Singapore on 18 December 2026 with Node `v24.24.0` (Codex runtime WindowsApps binary; `package.json` engines ask for `24.x`). Next.js `16.3.8`, Vitest `4.1.11`, Playwright `1.60.0`, and axe via `@axe-core/playwright` `4.12.1`. Playwright retries are `0`. Browsers came from `PLAYWRIGHT_BROWSERS_PATH=C:\\Users\\laich\\AppData\\Local\\ms-playwright`. The browser API is mocked in memory; no live service, provider, database, or hosted environment was contacted.

This document makes **no retention, causal, attribution, or customer-return claim**. Observed stored outcomes in the fixture are not a controlled experiment. A saved answer is not proof of customer return.

## Controls

| Server setting | Expected behavior |
| --- | --- |
| `FEATURE_ADMIN_ACTIVATION_HEALTH` absent, empty, or any value other than exact `1` | Nine existing directory datasets. No Activation link. Cohort flag is off. Direct `view=activation` is an unknown selection with no Activation or cohort read. |
| `FEATURE_ADMIN_ACTIVATION_HEALTH=1` and `FEATURE_ADMIN_ACTIVATION_COHORTS` not exact `1` | Scoped Activation rows work. No cohort disclosure and no `/api/admin/activation-cohorts` request. |
| Both flags exact `1` | First unfiltered Activation page for a valid account fetches cohorts after the row request succeeds. Page 2, search, other views, failed rows, and missing account send no cohort request. |

Only the literal value `1` enables either flag. The cohort flag is false unless Health is enabled. The browser fixture never reads the env var. The test bundle exposes `window.aisoAdminCohorts(enabled)` so the in-memory server prop can change without a production toggle. `window.aisoAdminQuery`, `window.aisoAdminHealth`, `window.aisoAdminActivation`, and `window.aisoAdminLang` stay available. Default fixture state is off for both Activation and cohorts.

## Local evidence

Each PowerShell block used Node 24 first on `PATH`:

```powershell
$node24 = "C:\\Program Files\\WindowsApps\\OpenAI.CodexPrimaryRuntime.v26-1214-906-0_26.1214.906.0_x64__3k8sg7r9htsxt\\dependencies\\node\\bin"
$env:PATH = "$node24;" + $env:PATH
```

| Check | Result |
| --- | --- |
| TDD red, pre-toggle AISO_ADMIN bundle | 40 failed / 0 passed / 0 skipped. Failure: `aisoAdminCohorts is missing`. Node `v24.24.0`. Log: `.superpowers/sdd/2026-12-18-activation-cohorts/task-5-red-e2e.log`. |
| Focused green `--grep "activation cohorts"` after fixture toggle | 40 passed (1.1m), chromium + mobile, `--workers=2`, retries 0. Node `v24.24.0`. |
| Full `tests/e2e/admin-directory.spec.ts` after fixture toggle | 144 passed (2.7m), chromium + mobile, `--workers=2`, retries 0. Node `v24.24.0`. Legacy directory, 2E-1 Activation, and 40 cohort cases all ran. |
| `npm run typecheck` after the effect cleanup | exit 0. Node `v24.24.0`. |
| `npm run lint` after the effect cleanup | exit 0. Two existing warnings in `__tests__/components/admin-directory.test.tsx` (`nodes` unused, `init` unused). The Task 4 `react-hooks/set-state-in-effect` error is gone. |
| `npm run audit:text` | `text audit: clean`. |
| `CI=1 npm run test:unit -- --maxWorkers=4` after the effect cleanup | 12,117 passed, 19 skipped, 0 failed. 809 files passed, 2 skipped (811 files). Duration 555.42s. Node `v24.24.0`. |
| Focused AdminDirectory / cohort unit | 19 passed / 0 failed. Suites: `__tests__/components/admin-directory.test.tsx`, `__tests__/components/activation-cohorts.test.tsx`, `__tests__/lib/activation-cohorts-model.test.ts`, `__tests__/lib/activation-cohorts.test.ts`. |
| `npm run build` after the effect cleanup | exit 0. Next.js 16.3.8 Turbopack. Schema gate skipped (not a Vercel build). Route list includes `/api/admin/activation-cohorts`. |
| `node scripts/ci/prepare-component-fixtures.mjs` after that build | 31 files / 422 tests. Regenerated AISO_ADMIN from the real `AdminDirectory` plus production CSS. Fixture exposes `aisoAdminQuery`, `aisoAdminHealth`, `aisoAdminActivation`, and `aisoAdminCohorts`. |
| Focused `--grep "activation cohorts"` after prepare | 40 tests, exit 0, chromium + mobile, `--workers=2`, retries 0. Node `v24.24.0`. Ran immediately before the full suite below. |
| Full `tests/e2e/admin-directory.spec.ts` after prepare | 144 passed (6.8m), chromium + mobile, `--workers=2`, retries 0. Node `v24.24.0`. |
| `git diff --check 3b7e4e5f...HEAD` after the EOF cleanup commit | clean once `f3806552` is on HEAD. The extra blank line at EOF in `__tests__/lib/activation-cohorts-model.test.ts` was inherited from Task 1 and removed there. |

### Review-fix evidence (`a85b6303`)

Covering checks again used Node `v24.24.0` first on `PATH`. The fixture surface does not remount `AdminDirectory`; production `app/admin/page.tsx` remounts on params/flags/lang, so hosted navigation can hide leftover ready state that the fixture still shows.

| Check | Result |
| --- | --- |
| Focused AdminDirectory / cohort unit after leftover-state discard | 19 passed / 0 failed. Exclusive loading asserts: flag off→on, page 2→1 reuse, and empty-row re-entry show loading and never contain `2026-11-30` until the new fetch settles. |
| `npm run typecheck` | exit 0. Node `v24.24.0`. |
| `npm run lint` | exit 0. Same two existing unused-var warnings in `__tests__/components/admin-directory.test.tsx`. No `react-hooks/set-state-in-effect`. The hide path resets leftover ready state during render, not inside an effect. |
| `npm run audit:text` | `text audit: clean`. |
| `npm run build` | exit 0. Next.js 16.3.8. `/api/admin/activation-cohorts` present. `ƒ Proxy` (no `middleware.ts`). |
| `node scripts/ci/prepare-component-fixtures.mjs` | 31 files / 422 tests. Regenerated AISO_ADMIN from the real `AdminDirectory` plus production CSS. Fixture also exposes `aisoAdminLang`. |
| Focused `--grep "activation cohorts"` after prepare | 40 passed (1.3m), chromium + mobile, `--workers=2`, retries 0. Node `v24.24.0`. |
| Full `tests/e2e/admin-directory.spec.ts` after prepare | 144 passed (2.2m), chromium + mobile, `--workers=2`, retries 0. Node `v24.24.0`. |
| `CI=1 npm run test:unit -- --maxWorkers=4` | 12,117 passed, 19 skipped, 0 failed. 809 files passed, 2 skipped (811 files). Duration 226.06s. Node `v24.24.0`. |
| `git diff --check 3b7e4e5f...HEAD` after `a85b6303` | clean. Diff-check base remains `3b7e4e5f`. |

Unit skips (19), unchanged from prior Windows runs:

- 4 opt-in Studio buyer-section browser tests in `__tests__/conversation-studio/buyer-section-browser.test.tsx`
- 15 POSIX-only n8n deployment tests in `__tests__/scripts/n8n-deployment.test.ts`

## Browser matrix

Command after the production-built AISO_ADMIN fixture is present:

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = "C:\\Users\\laich\\AppData\\Local\\ms-playwright"
$env:AISO_ADMIN_HTML_DIR = (Resolve-Path -LiteralPath ".next\\component-fixtures\\AISO_ADMIN").Path
$env:E2E_FIXTURE_MODE = "1"
node node_modules/@playwright/test/cli.js test tests/e2e/admin-directory.spec.ts --project=chromium --project=mobile --workers=2 --reporter=line --grep "activation cohorts"
```

| Surface | Coverage |
| --- | --- |
| Locales | `en`, `zh-HK` |
| Widths | 320, 390, 768, 1440 |
| Themes | light, dark |
| Projects | chromium, mobile (Pixel 5) |
| Interactive targets | visible `a[href]`, `button`, `summary`, `input`, `select`, `textarea` at least 44 × 44 px, including cohort Retry after an unavailable response |
| Keyboard | Tab reaches the cohort summary; visible focus; Enter opens and Space closes native `<details>`; Tab also reaches Retry |
| Status | loading uses `role="status"`; failures use `role="alert"`; Retry is a visible native button |
| Overflow | `documentElement.scrollWidth <= clientWidth` |
| Axe | zero serious or critical findings |
| Network | `/api/admin/directory` and `/api/admin/activation-cohorts` intercepted; zero non-GET; zero unexpected requests; zero page errors |

## Fixture weeks and dates

Browser payloads pass `decodeActivationPage` and `decodeActivationCohorts`. Extra keys fail closed.

- Observed at: `2026-12-18T01:30:00.000Z`
- Account A weeks, newest first: `2026-11-30` (`2 / 4 (50%)` first useful, `1 / 2 (50%)` completed, all-absent 1), `2026-11-23` (unknown 1 suppresses `3 / 4 (75%)`), `2026-11-16` (measured `0 / 4 (0%)`, missing median em dash), `2026-11-09` (pending 1, partial 1, failed 1, blocked 1)
- Account B: successful empty `rows: []` still shows the disclosure and empty copy
- Activation row markers remain Acme (`UNIQUE-A-MARKER`), Harbour, Orchid, Northstar (`UNIQUE-B-MARKER`), and page-2 `UNIQUE-A-PAGE2`

Fractions precede percentages. Unknown completion rates keep raw counts and the localized rate-unavailable note. Missing median uses an accessible em dash. All-absent is labelled as a subset of completed. Truthful-row tests assert the `2026-11-30` all-absent subset count and the `2026-11-09` status counts.

## Scope, recovery and flag rollback in the fixture

- Health on, cohorts off: Activation rows, no cohort disclosure, zero cohort requests.
- Cohorts on: disclosure appears on the first unfiltered Activation success. GET-only.
- Delayed account A switched to B never paints A weeks under B. Successful empty B rows still show the disclosure.
- Page 2, Harbour search, Brands view, and a failed Activation row send no further cohort request and hide the disclosure.
- Successful empty Activation rows still disclose cohorts.
- Hide then show with the same account and unfiltered page discards leftover ready state. While the new request is held, the disclosure is loading, Harbour or empty-row copy remains, and `time[dateTime="2026-11-30"]` count is 0. This is proven for flag off→on, page 2 then page 1 reuse, and empty-row re-entry. Production remounting is not the fixture proof.
- Cohort 401/403/404/503, malformed JSON, and extra-field payloads are held in flight after hide then show. During the hold, prior `2026-11-30` weeks do not appear and Harbour remains. After release the disclosure is unavailable with Retry, current rows remain, and the week still does not render. These failure checks are exclusive, not only eventual.
- In-place locale switch through `window.aisoAdminLang` discards the old locale disclosure while a held request is in flight, then renders the other locale. `page.goto` remains a second locale path, not the only one.
- Locale switch and clearing scope to Accounts discard the old disclosure.
- Cohorts on→off restores the 2E-1 Activation view with no extra cohort read. Health off hides both Activation and cohorts; enabling cohorts while Health is off does not fetch.
- Non-GET requests remain `[]`.

## Statement counts (Task 2, not re-hosted here)

Task 2 `b6399ceb` recorded `statementCount() === 1` per account cohort read. The captured `db()` statement is parameterized `account_id`, includes owned clients, and has no `INSERT`/`UPDATE`/`DELETE`. A PGlite `EXPLAIN (ANALYZE, FORMAT JSON)` of that statement returned a non-empty plan with at least one node whose `Actual Rows` was greater than 0. This Task 5 browser fixture does not execute SQL. PGlite EXPLAIN is not a hosted `aeo_app` plan.

## Owning-component cache behavior

`npm run lint` failed on Task 4 `components/admin/AdminDirectory.tsx` (`react-hooks/set-state-in-effect`) because the cohort effect called `setCohortState` synchronously when hidden and again to mark loading. `f3806552` removed those two synchronous updates so lint is clean. Derived `cohortsView` already renders `null` when `!showCohorts` and loading when `cohortState.key !== cohortRequestKey`. That is **not** leftover-state discard. After `f3806552`, hide then early-return left `cohortState` ready; flag off→on, empty-row re-entry, and same unfiltered page reuse reused the last ready key and could flash prior weeks on the fixture, which does not remount.

`a85b6303` resets leftover ready state during render when `!showCohorts && cohortState.key !== ''`. Hide then show with the same key/account shows loading and never paints `2026-11-30` while the new request is held. Success and failure still set state asynchronously after fetch. Lint stays clean without `react-hooks/set-state-in-effect`. No production fixture toggle was added.

## Unverified hosted and human gates

No authorized disposable Neon target, approved preview, or administrator was supplied. The following remain **unverified**. Fixture and PGlite results are not substitutes.

1. Hosted integration: `npm run test:integration` was not run. No matching CI result was verified for these SHAs.
2. Migration 123 app-role access and a representative cohort read plan as `aeo_app` on a hosted database: not run.
3. Inherited exact RLS inventory failure from PR #357 on the relevant hosted base: **unavailable**. No disposable target was present. The local static migration scan `__tests__/migrations/rls-policy-freeze.test.mjs` is part of the unit suite and passed there; that is not the hosted inventory rerun.
4. Real administrator comprehension exercise: **unobserved**. No administrator participated. Browser assertions do not stand in for this result.
5. Approved-preview rollback with live accounts: **unverified**. Flag off/on/off was proven only in the in-memory fixture. Direct authorized API 404 after a real admin session was not observed. Commercial, worker, and customer flags were not changed.

**Stop rollout** if a foreign account is readable, a failed or unknown row becomes a measured zero or a percentage without a denominator, raw answers/provider text appear, a non-GET is issued, keyboard or contrast regresses, or database access remains unverified.

## Hosted release gates (still required)

1. On an authorized disposable database, run `npm run test:integration` per `docs/development.md`, or record the matching CI result for these SHAs.
2. Confirm migration 123 is present. Inspect app-role grants and a representative Activation cohort read plan.
3. Rerun the inherited PR #357 RLS inventory on that base without weakening the test or changing policies.
4. With both flags absent, check both accounts: nine datasets, no Activation or cohort link or read, authorized API 404 for the cohort endpoint.
5. Enable `FEATURE_ADMIN_ACTIVATION_HEALTH=1`, confirm 2E-1 rows, then enable `FEATURE_ADMIN_ACTIVATION_COHORTS=1`. Check both accounts, GET-only traffic, failure and empty states, then disable cohorts and reload, then disable Health.
6. Ask an administrator, unaided, to read one mature week, one unknown-suppressed week, and one measured-zero week from the spec samples.
