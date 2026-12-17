# Activation health acceptance

December 17, 2026 · Task 6 · `codex/answer-evidence-loop`

The verified Task 6 implementation is `97577f74b8d40d5dac0ab069d5a47bbbaef2bdd7` on `codex/answer-evidence-loop`, based on Task 5 `b617c9009b549efaca332528807ed0d9affc3a52`. Browser evidence landed in `2f5c708c0d88435047db5fead6fb25e46f31544d`; `97577f74` restores slate unknown cells on the light directory table. Final-review fix wave 1 landed in `6f2e94d92d64bd7326872519a3ff039e4c173caa` (page-bounded evidence expansion, fail-closed brand payload, Activation toolbar search and Account runs). The [design](../superpowers/specs/2026-12-17-activation-health-design.md) and [implementation plan](../superpowers/plans/2026-12-17-activation-health.md) define the release scope.

Checks ran locally on Windows in Singapore on 17 December 2026 with Node `v24.24.0` (Codex runtime WindowsApps binary; `package.json` engines ask for `24.x`). Next.js `16.3.8`, Vitest `4.1.11`, Playwright `1.60.0`, and axe via `@axe-core/playwright`. Playwright retries are `0`. Browsers came from `PLAYWRIGHT_BROWSERS_PATH=C:\\Users\\laich\\AppData\\Local\\ms-playwright`. The browser API is mocked in memory; no live service, provider, database, or hosted environment was contacted.

## Controls

| Server setting | Expected behavior |
| --- | --- |
| `FEATURE_ADMIN_ACTIVATION_HEALTH` absent, empty, or any value other than exact `1` | Nine existing directory datasets. No Activation link. Direct `view=activation` is an unknown selection with no retry and no Activation read. |
| `FEATURE_ADMIN_ACTIVATION_HEALTH=1` | Authorized administrators can open a scoped Activation view for one account. Reads are GET-only. Failure and empty states stay explicit. |

Only the literal value `1` enables the flag. The browser fixture never reads the env var. The test bundle exposes `window.aisoAdminActivation(enabled)` so the in-memory server prop can change without a production toggle. `window.aisoAdminQuery` and `window.aisoAdminHealth` stay available. Default fixture state is off.

## Local evidence

Each PowerShell block used Node 24 first on `PATH`:

```powershell
$node24 = "C:\\Program Files\\WindowsApps\\OpenAI.CodexPrimaryRuntime.v26-1214-906-0_26.1214.906.0_x64__3k8sg7r9htsxt\\dependencies\\node\\bin"
$env:PATH = "$node24;" + $env:PATH
```

| Check | Result |
| --- | --- |
| TDD red, pre-toggle AISO_ADMIN bundle | 44 failed / 0 passed / 0 skipped. Failure: `aisoAdminActivation is missing`. Node `v24.24.0`. Log: `.superpowers/sdd/2026-12-17-activation-health/task-6-red-e2e.log`. |
| Controller red on the same pre-toggle bundle | 2 failed (`stays in scope` en and zh-HK). Bundle SHA-256 `FC345EE38FA54CF6B2064ADFF305D88637846D44433B850E50846A7C1FCE771A`. Log: `.superpowers/sdd/2026-12-17-activation-health/controller-red-e2e.log`. |
| Focused green `--grep "activation health"` | 44 passed (1.6m), chromium + mobile, `--workers=2`, retries 0. Node `v24.24.0`. |
| Full `tests/e2e/admin-directory.spec.ts` | 104 passed (3.6m), chromium + mobile, `--workers=2`, retries 0. Node `v24.24.0`. Legacy directory cases and the 44 Activation cases all ran. |
| `npm run typecheck` | exit 0. Node `v24.24.0`. |
| `npm run lint` | exit 0. One existing warning in `__tests__/components/admin-directory.test.tsx` (`nodes` unused). Not introduced by Task 6. |
| `npm run audit:text` | `text audit: clean`. |
| `CI=1 npm run test:unit -- --maxWorkers=4` | 12,098 passed, 19 skipped, 0 failed. 805 files passed, 2 skipped (807 files). Duration 528.63s. Node `v24.24.0`. |
| `npm run build` | exit 0. Next.js 16.3.8 Turbopack. Schema gate skipped (not a Vercel build). |
| `git diff --check` | exit 0. |
| Final-review fix `6f2e94d` focused unit | 49 passed, 0 failed. Suites: `__tests__/lib/admin-activation-health.test.ts`, `__tests__/lib/activation-health-model.test.ts`, `__tests__/api/admin-directory.test.ts`, `__tests__/components/admin-directory.test.tsx`, `__tests__/lib/message-catalogue-parity.test.ts`. `--maxWorkers=2`. Node `v24.24.0`. |
| Final-review TDD red | Page-bounded EXPLAIN failed `expected 10000 to be less than or equal to 100`. Fail-closed mock payload resolved an empty success instead of `DIRECTORY_UNAVAILABLE`. Activation search copy and card-header Account runs assertions failed before the UI change. |
| Final-review `npm run typecheck` | exit 0. Node `v24.24.0`. |
| Final-review `npm run lint` | exit 0. Same existing warning in `__tests__/components/admin-directory.test.tsx` (`nodes` unused). |
| Final-review `npm run audit:text` | `text audit: clean`. |
| Final-review `npm run build` | exit 0. Next.js 16.3.8 Turbopack. Schema gate skipped (not a Vercel build). |
| Final-review AISO_ADMIN regen | `npx vitest run __tests__/components/admin-directory.test.tsx` with `AISO_ADMIN_HTML_DIR` after the production CSS copy. 11/11. |
| Final-review focused `--grep "activation health"` | 44 passed (1.4m), chromium + mobile, `--workers=2`, retries 0. Node `v24.24.0`. |

Unit skips (19), unchanged from prior Windows runs:

- 4 opt-in Studio buyer-section browser tests in `__tests__/conversation-studio/buyer-section-browser.test.tsx`
- 15 POSIX-only n8n deployment tests in `__tests__/scripts/n8n-deployment.test.ts`

The AISO_ADMIN fixture used for green browser runs was regenerated from the real `AdminDirectory` after the fixture toggle and contrast fix (`npx vitest run __tests__/components/admin-directory.test.tsx`, 9/9). `scripts/ci/prepare-component-fixtures.mjs` was not re-run for this Task 6 verification pass and is not claimed green.

## Browser matrix

Command after the production-built AISO_ADMIN fixture is present:

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = "C:\\Users\\laich\\AppData\\Local\\ms-playwright"
$env:AISO_ADMIN_HTML_DIR = (Resolve-Path -LiteralPath ".next/component-fixtures/AISO_ADMIN").Path
$env:E2E_FIXTURE_MODE = "1"
npm run e2e -- tests/e2e/admin-directory.spec.ts --project=chromium --project=mobile --workers=2 --grep "activation health"
```

| Surface | Coverage |
| --- | --- |
| Locales | `en`, `zh-HK` |
| Widths | 320, 390, 768, 1440 |
| Themes | light, dark |
| Projects | chromium, mobile (Pixel 5) |
| Interactive targets | visible `a[href]`, `button`, `summary`, `input` at least 44 × 44 px |
| Keyboard | Tab reaches disclosures and Account runs; visible focus; Enter opens and Space closes `<details>` |
| Links | Activation, Account runs, Next, language switch preserve `accountId`; All accounts clears it |
| Status | loading, page summary, alerts, and empty copy are announced |
| Overflow | `scrollWidth <= clientWidth` |
| Axe | zero serious or critical findings |
| Network | every `/api/admin/directory` request intercepted; zero non-GET; zero unexpected requests; zero page errors |

## Fixture brands and dates

Browser payloads pass `decodeActivationPage` (Task 2 strict allowlist). Extra keys fail closed.

| Brand | Account | State used in the fixture |
| --- | --- | --- |
| Acme (`UNIQUE-A-MARKER`) | `11111111-1111-4111-8111-111111111111` | configure, `active: 0` |
| Harbour | same account A | incomplete, 3/5 saved, 2 classified, 1 unresolved |
| Orchid | same account A | absent, expected 2, saved 0 |
| Northstar (`UNIQUE-B-MARKER`) | `22222222-2222-4222-8222-222222222222` | answer, 4/4 classified |
| `UNIQUE-A-PAGE2` | account A page 2 | ready |

- Week: `2026-12-14` (Monday, UTC)
- First useful: `2026-12-02T08:04:00.000Z`
- Latest useful: `2026-12-16T09:10:00.000Z`
- Answer at: `2026-12-15T08:35:00.000Z`

## Scope, recovery and flag rollback in the fixture

- Delay account A, switch to B, resolve B then A: unique A marker never appears under B.
- Previously expanded A row is gone after switching to B; no leftover open disclosure.
- Malformed extra key (`SECRET_ERROR`) is invalid, with Retry, no raw secret.
- 403 is denied, distinct from empty, Retry remains.
- 404 is unknown selection, no Retry, Back to accounts.
- 503 shows unavailable; the visible Retry control recovers the Harbour/Acme page.
- Confirmed empty page shows the empty copy, page summary count 0, and Account runs with the same account.
- Locale switch, Harbour search, page 2 (`UNIQUE-A-PAGE2`), and clearing scope to Accounts drop stale A/B detail.
- Flag off: nine `DIRECTORY_VIEWS`, no Activation link, `view=activation` is unknown, zero Activation reads, zero non-GET.
- Flag on: Activation link and scoped GET appear.
- Flag off again: nine views restore, Activation link and rows disappear, Activation read count does not increase.

## Statement counts (Task 3, not re-hosted here)

Task 3 recorded one parameterized `db()` statement per Activation read. The reader pages 26 active brand keys and returns the first 25 plus `hasMore`. Final-review fix `6f2e94d` keeps that one statement and materializes the 25-row page before correlated `CROSS JOIN LATERAL` first/latest/current lookups. A PGlite `EXPLAIN ANALYZE` of the production reader, with migration 032 indexes plus 119/123 and 100 brands × 100 usable answers, ranked `WindowAgg` 100 rows × 25 loops three times (first, latest, current). The pre-fix plan ranked 10,000 rows once. This Task 6 browser fixture does not execute SQL.

## Owning-component fix uncovered by the browser

Dark-theme axe `color-contrast` failed while Activation cards sat on `.dark` body background `#050510` with inherited `text-slate-900`. `AdminDirectory` uses `text-foreground` on the wrapper, muted intro/page summary, and `dark:text-blue-300` for the eyebrow. Light surfaces (`bg-white`, `bg-blue-50`, `bg-red-50`, search, table, empty, alerts) keep `text-slate-900`. Unknown cells on the white table keep `text-slate-500`, not `--muted-foreground` (`#88889a` on white is ~3.5:1 under `.dark`). Dataset chips apply current `bg-blue-50 text-blue-800` or inactive `bg-white text-slate-900` without combining both. Shared links remain `bg-white text-slate-900`. `ActivationHealth` cards and links match. No production fixture toggle was added.

## Unverified hosted and human gates

No authorized disposable Neon target, approved preview, or administrator was supplied. The following remain **unverified**. Fixture and PGlite results are not substitutes.

1. Hosted integration: `npm run test:integration` was not run. No matching CI result was verified for this SHA.
2. Migration 123 app-role access and a representative read plan as `aeo_app` on a hosted database: not run.
3. Inherited exact RLS inventory failure from PR #357 on the relevant hosted base: **unavailable**. No disposable target was present. The local static migration scan `__tests__/migrations/rls-policy-freeze.test.mjs` is part of the unit suite and passed there; that is not the hosted inventory rerun.
4. Real administrator comprehension exercise (expect Acme / Harbour / Orchid for setup needed, partial collection with usable evidence, and no overview): **unobserved**. No administrator participated. Browser assertions do not stand in for this result.
5. Approved-preview rollback with synthetic accounts: **unverified**. Flag off/on/off was proven only in the in-memory fixture. Direct authorized API 404 after a real admin session was not observed. Commercial, worker, and customer flags were not changed.

**Stop rollout** if a foreign account is readable, a failed or unresolved row becomes a measured zero, raw answers/provider text appear, a non-GET is issued, keyboard or contrast regresses, or database access remains unverified.

## Hosted release gates (still required)

1. On an authorized disposable database, run `npm run test:integration` per `docs/development.md`, or record the matching CI result for this SHA.
2. Confirm migration 123 is present. Inspect app-role grants and a representative Activation read plan.
3. Rerun the inherited PR #357 RLS inventory on that base without weakening the test or changing policies.
4. With the flag absent, check both synthetic accounts: nine datasets, no Activation link or read, authorized API 404 for `view=activation`.
5. Enable `FEATURE_ADMIN_ACTIVATION_HEALTH=1`. Check both accounts, GET-only traffic, failure and empty states, then disable and reload.
6. Ask an administrator, unaided, to identify Acme, Harbour, and Orchid from the spec samples.
