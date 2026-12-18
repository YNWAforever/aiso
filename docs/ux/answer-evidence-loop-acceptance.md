# Answer-evidence recheck acceptance record

## Candidate and scope

The verified implementation is `901768e3` on `codex/answer-evidence-loop`, based on Phase 2C at `1e2d6ae5`. The 352-case browser run used `b5fcb5d5`. The final production build regenerated the browser inputs from `901768e3`, and all 82 inputs matched the full browser run byte for byte. The final smoke reran both browser projects and both locales.

Checks ran locally on Windows in Singapore on 17 December 2026 with Node `v24.24.0`, Next.js `16.3.8`, Vitest `4.1.11`, Playwright `1.60.0` and axe via `@axe-core/playwright`. The API is mocked in the browser fixture; no live service, provider, database or hosted environment was contacted.

The runtime checks use a fixture-only database and auth configuration. The browser suites intercept API responses in memory. PGlite exercises the real SQL statements with local fixture rows.

## Migration 126 PGlite evidence

Task 3 (`f7012a62`) added `supabase/migrations/126_answer_evidence_rechecks.sql` as the single additive migration after `125_delivery_verification.sql`; migrations 001-125 remain unchanged. Its committed local PGlite proof recorded:

- `__tests__/migrations/answer-recheck-migration.test.ts` and `__tests__/lib/flags.test.ts`: 2 files, 137 tests passed (98 migration, 39 flags).
- `__tests__/migrations/` and `__tests__/lib/flags.test.ts --maxWorkers=2`: 13 files, 332 tests passed.
- The migration replay applies 043, 057, 058, 065, 089, 091, 121 and 125 before 126, exercises writes and reads with `SET LOCAL ROLE aeo_app` and `BYPASSRLS`, asserts SQLSTATE `42501` for update/delete on both new tables, inspects grants and no-policy RLS as owner, and compares runs, indexes, grants, delivery events, live checks and metric count before and after 126.

The hosted migration, deployed permissions and real provider spend remain outside this local proof.

## Browser fixture and closed network

`__tests__/components/c9e-fixtures.ts` adds:

```ts
smeAnswerRecheck: { ...smeWebsiteProps, answerRecheckEnabled: true }
```

It preserves the existing `smeWebsiteProps` version and approved edit spec. `__tests__/components/delivery-render.test.tsx` covers the variant in both locales and generates the C9E fixture through the shared `writeC9cFixture` writer. The generated C9E outputs are:

- `en-smeAnswerRecheck.html`
- `zh-HK-smeAnswerRecheck.html`
- `en-smeAnswerRecheck-data.json`
- `zh-HK-smeAnswerRecheck-data.json`
- `fixture.js` (the hydrated real `VersionWorkspace` / `AnswerRecheck` bundle)

The browser spec serves every request in memory:

- `page.route('**/*', route => route.abort())` closes the network before any test action.
- `https://delivery.fixture/{lang}` is fulfilled with the generated C9E HTML, the real locale catalogue and inline built CSS.
- `**/api/clients/**` serves only `GET` delivery, handoff and outcomes reads plus `GET`/`POST .../answer-recheck`; every other API method or path is recorded and rejected.
- GET answer-recheck payloads are validated with `decodeAnswerRecheckView` and served as `{ answerRecheck: view }`.
- The confirmation POST is served as `{ answerRecheck: queuedView }`; the captured body must be exactly `{ contentHash, liveCheckId, planFingerprint, requestId }`.

The first focused browser run used the prior phase's production stylesheet. The combined 352-case run regenerated the CSS and C9E fixtures from a local Phase 2D production build.

## Browser matrix and assertions

The matrix is 32 cases: 2 locales (`en`, `zh-HK`) x 4 widths (`320`, `390`, `768`, `1440`) x 2 themes (`light`, `dark`) x 2 browser projects (`chromium`, `mobile`).

Each case renders 15 scannable states and runs axe on every one:

1. loading (first GET held open)
2. initial error (`503 ANSWER_RECHECK_UNAVAILABLE`)
3. blocked `not_live_confirmed`
4. blocked `no_pulse_baseline`
5. ready preview (2 saved answers; sorted platforms `gemini-flash`, `gpt-4o`)
6. confirmation open (workload count, platforms, provider-allowance notice)
7. starting/busy (POST held open; `Starting answer recheck...`)
8. queued
9. running
10. completed with one matched and one changed subject
11. incomplete with `collection_failed`, `no_overview` and `classification_unknown`
12. not comparable with `actual_model_changed`
13. error on refresh while retaining the known view
14. flag-off `legacyWebsite`
15. flag-off `smeWebsite`

That is 15 x 32 = 480 axe analyses with zero serious or critical findings. Each case also verifies:

- Blocked `not_live_confirmed` and `no_pulse_baseline` show the exact localized block copy, keep Start disabled and Refresh enabled, make no confirmation/POST and make no `/delivery/verification` request.
- Ready preview shows the expected count and platform list. Opening or showing the panel, pressing Refresh, opening Cancel, cancelling with Enter or Escape and re-rendering never POSTs. Only explicit confirm sends one POST.
- The POST has exactly the four allowed keys. `contentHash`, `liveCheckId` and `planFingerprint` match the decoded view; `requestId` is a UUID. No GET occurs on POST.
- Confirmation focus moves to the group; Tab reaches Confirm then Cancel with visible focus; Cancel via Enter and Escape both close the confirmation and restore focus to Start; Confirm submits via Tab + Enter.
- Busy state shows the localized starting status, disables Start, Refresh, Confirm and Cancel, and keeps all controls at least 44 px.
- Queued/running show the exact run status, counts and awaiting subjects. Completed shows exact matched/changed states and localized summary. Incomplete shows the three localized reasons and never a matched/changed subject. Not comparable shows `actual_model_changed` and never a verdict. Start stays disabled in every persisted state and Refresh is the only action.
- Subject lists use real question/platform/state/reason text, semantic `<time dateTime>` values with exact preserved baseline/follow-up timestamps, and never show another state's label as exact text.
- Error states use `role="alert"` with the localized unavailable copy. Loading, queued/running/completed and block states use `role="status"`.
- Every panel button passes a 44 x 44 px bounding-box check. No rendered state has horizontal overflow, page errors, unexpected API requests or blocked network requests. The only write in the whole case is `POST .../answer-recheck`.
- The browser renders the bounded view returned by its fixture. Decoder and API regressions cover malformed shapes and unintended fields, including raw answers and provider data.
- Flag-off `legacyWebsite` and `smeWebsite` render no Answer recheck region, heading, Start, Confirm or Cancel controls, make zero `/answer-recheck` and `/delivery/verification` requests, and still perform the existing delivery, handoff and outcome reads.

## Flag-off and rollback evidence

- Browser: both flag-off fixtures omit `answerRecheckEnabled` and prove no Answer recheck markup and zero answer-recheck requests or writes.
- Flag resolver (`__tests__/lib/flags.test.ts`, part of Task 3's 39 flag tests): `pulse_answer_recheck` requires exact literal `FEATURE_PULSE_ANSWER_RECHECK=1` and remains off unless `FEATURE_PULSE_ATTEMPTS=1`; blank, padded or other values stay off. No browser flag read is used.
- Both real API handlers were exercised on loopback with a local anonymous-auth stub. Unset, padded, disabled and dependency-off settings returned `404` with zero auth calls. Exact opt-in with the dependency enabled returned `401`. All ten responses used `Cache-Control: no-store`.
- The fixture proves that existing delivery, handoff and outcome reads continue while the hidden panel makes no request. Migration, store and worker tests cover persistence and retained history during rollback. A valid in-flight lease can settle without provider egress. The existing per-item attempt cap still applies.

### Deployment overlap and rollback guidance

- Apply migration 126 first, before deploying any code that can create or process `recheck` runs.
- Deploy all app and queue/cron consumers of durable Pulse runs with `FEATURE_PULSE_ANSWER_RECHECK` off: the app routes, the durable worker, `/api/queues/pulse-run`, `/api/pulse/run` and `/api/cron/pulse`. Switch and verify the schedule and signed continuations are all running the new build before enabling the flag; a pre-2D worker is unaware of the `recheck` purpose and must not receive such rows.
- While any recheck rows exist, roll back only via a Phase 2D-aware build with the flags off, keeping migration 126 in place. Never roll back to a base/pre-2D worker or app build unaware of `recheck`. Turning the flag off stops new recheck claims/continuation without deleting or rewriting recorded recheck evidence.

## Commands and results

All Node commands used the Node 24 binary selected first:

```powershell
$node = (Get-Command node -All | Where-Object { $_.Version -like '24.*' } | Select-Object -First 1).Source
```

### RED before the fixture variant

Using the sibling `delivery-verification/Aiso` C9E fixture directory, where `smeAnswerRecheck` did not exist:

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = 'C:\Users\laich\AppData\Local\ms-playwright'
$env:E2E_FIXTURE_MODE = '1'
$env:C9E_HTML_DIR = 'C:\Users\laich\.codex\worktrees\delivery-verification\Aiso\.next\component-fixtures\C9E'
$env:C9E_CSS_PATH = 'C:\Users\laich\.codex\worktrees\delivery-verification\Aiso\.next\component-fixtures\build.css'
Remove-Item Env:CI -ErrorAction SilentlyContinue
& $node node_modules/@playwright/test/cli.js test --project=chromium --project=mobile --workers=2 --timeout=90000 --reporter=line --grep "en 1440 light|zh-HK 390 dark" tests/e2e/answer-recheck.spec.ts
```

Result: 4 failed (4 total). Every case failed with `ENOENT` for `en-smeAnswerRecheck-data.json` or `zh-HK-smeAnswerRecheck-data.json`, confirming the missing fixture rather than a production change.

### Fixture generation and render coverage

```powershell
$env:C9E_HTML_DIR = '.next/component-fixtures/C9E'
& $node node_modules/vitest/vitest.mjs run __tests__/components/delivery-render.test.tsx --maxWorkers=1
```

Result: 1 file passed, 54 tests passed (54). Fixture generation built `fixture.js` and wrote both locale HTML/data files including `smeAnswerRecheck`.

### Focused GREEN smoke

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = 'C:\Users\laich\AppData\Local\ms-playwright'
$env:E2E_FIXTURE_MODE = '1'
$env:C9E_HTML_DIR = '.next/component-fixtures/C9E'
$env:C9E_CSS_PATH = 'C:\Users\laich\.codex\worktrees\delivery-verification\Aiso\.next\component-fixtures\build.css'
Remove-Item Env:CI -ErrorAction SilentlyContinue
& $node node_modules/@playwright/test/cli.js test --project=chromium --project=mobile --workers=2 --timeout=90000 --reporter=line --grep "en 320 light|zh-HK 390 dark" tests/e2e/answer-recheck.spec.ts
```

Result: 4 passed (1.1m). Both locales and both browser projects were covered at 320/390 px in light/dark.

### Full answer-recheck browser matrix

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = 'C:\Users\laich\AppData\Local\ms-playwright'
$env:E2E_FIXTURE_MODE = '1'
$env:C9E_HTML_DIR = '.next/component-fixtures/C9E'
$env:C9E_CSS_PATH = 'C:\Users\laich\.codex\worktrees\delivery-verification\Aiso\.next\component-fixtures\build.css'
Remove-Item Env:CI -ErrorAction SilentlyContinue
& $node node_modules/@playwright/test/cli.js test --project=chromium --project=mobile --workers=3 --timeout=90000 --reporter=line tests/e2e/answer-recheck.spec.ts
```

Result: 32 passed (5.8m).

### Focused unit regressions

```powershell
& $node node_modules/vitest/vitest.mjs run __tests__/components/delivery-render.test.tsx __tests__/components/answer-recheck.test.tsx __tests__/components/answer-recheck-interaction.test.tsx __tests__/components/answer-recheck-render.test.tsx __tests__/components/change-set-pages.test.tsx __tests__/lib/message-catalogue-parity.test.ts --maxWorkers=2
```

Result: 6 files passed, 221 tests passed. Breakdown: delivery-render 54, answer-recheck 96, answer-recheck-interaction 18, answer-recheck-render 8, change-set-pages 36, message-catalogue-parity 9.

### Scoped static checks

```powershell
& $node node_modules/eslint/bin/eslint.js __tests__/components/c9e-fixtures.ts __tests__/components/delivery-render.test.tsx tests/e2e/answer-recheck.spec.ts
& $node scripts/text-audit.mjs
git diff --check -- __tests__/components/c9e-fixtures.ts __tests__/components/delivery-render.test.tsx tests/e2e/answer-recheck.spec.ts
```

Result: ESLint exit 0 with no diagnostics; `text audit: clean`; whitespace check clean. A scoped TypeScript compiler API check over the three changed TypeScript files reported `scoped tsc: 0 diagnostics in 3 root files`.

### Integrated checks

| Check | Result |
| --- | --- |
| `npm run build` | Passed with all 22 static pages generated |
| `node scripts/ci/prepare-component-fixtures.mjs` | 414 tests passed in 31 files |
| Combined recheck, verification and legacy delivery browser suites | 352 passed in 9.2 minutes, including 480 recheck axe scans with zero serious or critical findings |
| Regenerated browser inputs and focused smoke | 82 of 82 hashes identical. Four smoke cases passed across Chromium and mobile in 49.4 seconds |
| Full local unit project with `CI=1` and `STUDIO_BROWSER_CHECK=1` | 12,083 passed, zero failures and 15 POSIX-only n8n tests skipped. 803 files passed and one skipped |
| `npm run typecheck`, `npm run lint`, `npm run audit:text` and `git diff --check 1e2d6ae5 HEAD` | All passed |

The final unit run includes 39 store SQL tests, 98 migration tests, 48 API tests, 23 classification tests and 15 worker-ledger tests for the new journey.

Run the integrated checks with Node 24 and the local Playwright browser cache. Use the fixture database and auth environment from [the development guide](../development.md).

```powershell
npm run build
node scripts/ci/prepare-component-fixtures.mjs
$env:C9E_HTML_DIR = '.next/component-fixtures/C9E'
$env:C9E_CSS_PATH = '.next/component-fixtures/build.css'
npm run e2e -- --project=chromium --project=mobile --workers=3 --timeout=90000 --reporter=line tests/e2e/answer-recheck.spec.ts tests/e2e/delivery-verification.spec.ts tests/e2e/c9e-delivery.spec.ts
npm run typecheck
npm run lint
npm run audit:text
$env:CI = '1'
$env:STUDIO_BROWSER_CHECK = '1'
npm run test:unit -- --exclude=__tests__/integration/** --maxWorkers=3 --reporter=dot --reporter=json --silent=passed-only
git diff --check 1e2d6ae5 HEAD
```

The local logs are under `artifacts/answer-recheck/`. The unit JSON report is `artifacts/unit-contract/vitest.json`.

## Local-only limits

- No hosted Neon migration, hosted grants/RLS inspection, production provider call, real provider spend or dashboard spend confirmation was observed.
- The browser uses in-memory API responses. Local SQL tests cover store, lease and retry behavior. Live sign-in, real vendor collection and contention between separate hosted connections remain unverified.
- No production deployment, push, customer data change, funnel event or business-impact claim is made.

Apply migration 126 after migration 125 on an approved preview before deployment. Verify the deployed app role, the durable classification history, a real concurrent start and replay, and the recovery sweep on the preview before enabling the two flags there.

## Stop conditions

Do not roll forward to customers if any release check shows any of the following:

- any cross-account read or write, or a recheck created from a foreign/stale live check, unapproved version or exceeded quota
- any provider call on GET, a blocked state, flag-off or a browser action that did not explicitly confirm
- any recheck row or attempt in canonical metrics, weekly summaries, competitor/SOV numbers, reports, outcomes or regular monitoring budgets
- any automatic POST on mount, refresh, locale/version change, Cancel or Escape
- any false `matched` or `changed` verdict on missing, failed, unclassified, model-mismatched or otherwise non-comparable evidence
- any duplicate recheck run for one version or replay that wakes new provider work
- any missing locale copy, keyboard/focus failure, under-44px control, horizontal overflow or serious/critical axe finding
- any deletion or rewriting of recorded recheck evidence when the flag is turned off
