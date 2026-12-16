# Delivery verification acceptance record

## Candidate and scope

The verified candidate revision is `e4bf5989` on `codex/delivery-verification`, plus the scoped flags-mock correction and this acceptance update. The checks ran locally on 17 December 2026 in Singapore, on Windows, using Node `v24.24.0`, Next.js `16.3.8`, Vitest `4.1.11` and Playwright `1.60.0`. Each PowerShell block below starts in a fresh shell with Node 24 selected and prepended to `PATH`:

```powershell
$node24 = (Get-Command node -All | Where-Object { $_.Version -like '24.*' } | Select-Object -First 1).Source
$env:PATH = (Split-Path -Parent $node24) + ';' + $env:PATH
```

This verification scope adds no production code, runtime dependency or environment variable. It consumes the real `VersionWorkspace`, `DeliveryVerification`, `HandoffPanel`, `DeliveryWorkspace` and `OutcomeWorkspace` components through the existing C9E hydrated-component fixture, with a closed offline Playwright route set.

## Migration 125, response safety and hosted limits

`supabase/migrations/125_delivery_verification.sql` remains the single additive migration. Migrations 001–124 were not changed. The migration generalized live checks, preserves legacy job-check identity through the insert trigger, constrains a `verified_live` delivery to exactly one job-or-check link, and keeps both ledgers append-only.

Independent offline verification at `0df9a4e1` and the current candidate's full unit run both passed 168 tests across the six delivery-verification evidence files:

```powershell
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run test:unit -- __tests__/migrations/delivery-verification-migration.test.ts __tests__/api/delivery-verification.test.ts __tests__/lib/delivery-verification.test.ts __tests__/site-edit/live-check-response.test.ts __tests__/components/delivery-verification-interaction.test.tsx __tests__/components/delivery-export-interaction.test.tsx --maxWorkers=2 --reporter=default --silent=passed-only
```

- All 8 PGlite migration tests in `__tests__/migrations/delivery-verification-migration.test.ts` passed, along with the other 160 tests in the six files.
- The migration tests cover old job-check backfill without rewriting values or links, trigger `EXECUTE` revocation, old-style app-role job inserts, authoritative job identity, required direct-check identity, exactly-one verified link uniqueness, and insert-only grants with RLS and no policies on both ledgers.
- The opt-in response checks reject 204/205/206, unexpected `Content-Range`, blank or whitespace bodies, redirects and unanchored media types as `fetch_failed`, while keeping legitimate `XHTML`/`llms.txt` and confirmed absence checks. Existing flag-off redirect budget, transport limits, 206 behavior and loose media-type handling remain covered by the same 21-test file.

A built API check on loopback with a local anonymous auth stub confirmed both GET and POST returned `Cache-Control: no-store`; before opt-in and after rollback both verbs returned 404 with no auth calls, while `FEATURE_DELIVERY_VERIFICATION` set to the exact string `1` returned 401. No external requests were made.

No hosted Neon migration was applied, no hosted `schema_migrations` ledger row was written, and no hosted grant check ran. No approved disposable Neon target was available. PGlite proves the local SQL behavior, not a hosted migration or production adoption. Cross-connection Neon lock contention remains unverified; in the accepted bounded race, two requests that both pass eligibility before either records may each perform one guarded GET, but the version lock and write-time cooldown allow at most one check write and at most one linked `verified_live` event, with the other request refused as `429`.

## Browser fixture and matrix

The C9E fixture extends `hydratedVariants` with `smeVerification: { ...smeWebsiteProps, deliveryVerificationEnabled: true }`. `writeC9cFixture` writes the English and Traditional Chinese data and HTML through the existing `prepare-component-fixtures.mjs` path. The browser spec loads `fixture.js` and the generated HTML with `page.route('**/*', route => route.abort())`, intercepts only `/api/clients/**` and the fixture document in memory, and validates responses with the shared `decodeDeliveryVerificationView`/`decodeDeliveryVerificationResult` and `decodeHandoff` decoders. All expected copy comes from `messages/en.json` and `messages/zh-HK.json`.

The focused matrix has 32 cases: two locales (`en`, `zh-HK`) × four widths (`320`, `390`, `768`, `1440`) × two themes (`light`, `dark`) × two browser projects (`chromium`, `mobile`). The combined run adds the 288 existing `tests/e2e/c9e-delivery.spec.ts` cases (flag-off), for 320 cases total.

Each `smeVerification` case proves:

- Initial `no_delivery`: the three-step progress list and `block.no_delivery` copy render; **Check live page** is disabled and no POST occurs.
- After an export route is offered: **Refresh** works by Tab/Enter, then **Check live page** works by Tab/Enter, sends exactly `{"contentHash":"…"}` as one POST, shows the busy label and status, then shows `checkState.confirmed` in a `role="status"` region. The delivery and outcome reads refresh, the new `verified_live` history contains one event, and re-rendering creates no duplicate POST.
- Manual `self_reported` with a confirmed check keeps the delivery label `self_reported`, shows the confirmed live status and keeps the history row self-reported rather than rewriting it as `verified_live`. A separate self-reported not-matched transition shows the exact not-matched copy, never a confirmed label, and remains refreshable.
- Handoff evidence renders the visible `handoff_sent` + fetch-failed state, `handoff_unknown` and `handoff_completed` states with the real handoff status/receipt copy. The handoff region has zero live-check buttons and one shared verification **Check live page** control; no `/handoff/live-check` POST occurs.
- `fetch_failed` shows the exact unavailable copy and never a confirmed or not-matched label. The page remains usable.
- `too_soon` disables the check button, shows the next-check time with the exact block copy, and produces no POST, including an attempted disabled click.
- Blocked `domain_unverified` and `superseded` states show their exact block copy, disable the check button and produce no POST.
- The check and refresh controls meet the 44px target, keyboard Tab reaches them with a visible focus outline, Enter operates them, and there is no horizontal overflow, page error, unexpected write or serious/critical axe finding at every locale/width/theme combination.
- The existing flag-off `legacyWebsite` and `smeWebsite` fixtures render no verification region (including hidden DOM) and make no `/delivery/verification` request.

Delivery-state assertions are scoped to the delivery progress step with containment checks, so a future adjacent UTC `<time>` element does not break the label assertion.

Representative local panel screenshots were saved under the gitignored `artifacts/ux/` directory:

- `artifacts/ux/delivery-verification-en-1440-light.png`
- `artifacts/ux/delivery-verification-zh-HK-390-dark.png`

## Commands and results

### Baseline fixture RED

The baseline fixture at `a0c6e221` was built with the isolated fixture environment below: `npm run build` passed with 22/22 static pages and `node scripts/ci/prepare-component-fixtures.mjs` passed 408 tests in 31 files. Those prepared `.next/component-fixtures/C9E` artifacts were used for the focused RED run before the `smeVerification` variant existed:

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = (Join-Path $HOME 'AppData/Local/ms-playwright')
$env:E2E_FIXTURE_MODE = '1'
$env:C9E_HTML_DIR = '.next/component-fixtures/C9E'
$env:C9E_CSS_PATH = '.next/component-fixtures/build.css'
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run e2e -- --project=chromium --project=mobile --workers=3 --timeout=90000 --reporter=line tests/e2e/delivery-verification.spec.ts
```

Result: exit 1 — 32 failed across `chromium` and `mobile`, each on the expected missing `en-smeVerification-data.json` or `zh-HK-smeVerification-data.json`. No production code was changed to make the fixture pass.

### Full fixture build and preparation

```powershell
$env:E2E_FIXTURE_MODE = '1'
$env:NEXT_TELEMETRY_DISABLED = '1'
$env:NEXT_PUBLIC_APP_URL = 'http://127.0.0.1:3000'
$env:NEON_AUTH_BASE_URL = 'https://fixture.invalid'
$env:NEON_AUTH_COOKIE_SECRET = [guid]::NewGuid().ToString('N')
$env:DATABASE_URL = 'postgresql://fixture:fixture@127.0.0.1:5432/fixture'
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run build
& $node24 scripts/ci/prepare-component-fixtures.mjs
```

The first build attempt caught a TypeScript narrowing error in the new spec (`event.deliveredAt` on the `DeliveryEvent` union); narrowing the fixture event to `Extract<DeliveryEvent, { kind: 'attest' }>` fixed it. The rerun passed with 22/22 static pages and TypeScript finished. Component preparation passed 31 files and 411 tests (the prior 408 plus the new `smeVerification` variant validation and two localized assertions).

### Full combined browser matrix

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = (Join-Path $HOME 'AppData/Local/ms-playwright')
$env:E2E_FIXTURE_MODE = '1'
$env:C9E_HTML_DIR = '.next/component-fixtures/C9E'
$env:C9E_CSS_PATH = '.next/component-fixtures/build.css'
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run e2e -- --project=chromium --project=mobile --workers=3 --timeout=90000 --reporter=line tests/e2e/delivery-verification.spec.ts tests/e2e/c9e-delivery.spec.ts
```

Result: exit 0 — 320 passed in 6.2 minutes. The 32 verification cases and all 288 existing flag-off delivery/handoff cases passed under both browser projects. The log is saved at `artifacts/task7/combined-e2e.log`.

### Rollback and compatibility

The flag-off `legacyWebsite`/`smeWebsite` fixture assertions passed with zero verification reads or writes, and the existing `c9e-delivery.spec.ts` handoff behavior passed in full (288 cases across both projects). A default-off comparison also confirmed 30/30 default-off C9E rendered roots matched the previous Phase 2B-2 checkout, and the task-label layout spot check passed in offline Chromium. Turning the server flag off therefore continues to hide the verification panel and returns the legacy response/UI behavior without rewriting checks or delivery history.

### Static checks

```powershell
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run typecheck
& $node24 'node_modules/eslint/bin/eslint.js' __tests__/components/change-set-pages.test.tsx
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run audit:text
git diff --check
```

Typecheck exited 0 with `Types generated successfully` and no `tsc` diagnostics. The scoped ESLint run exited 0 with no findings. The text audit printed `text audit: clean`, and `git diff --check` exited 0.

### Full unit suite

```powershell
$env:CI = '1'
$env:STUDIO_BROWSER_CHECK = '1'
$env:PLAYWRIGHT_BROWSERS_PATH = (Join-Path $HOME 'AppData/Local/ms-playwright')
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run test:unit -- --exclude=__tests__/integration/** --maxWorkers=4 --reporter=dot --reporter=json --silent=passed-only
```

Result: exit 0 — 793 test files passed and 1 skipped (794 total); 11,399 tests passed and 15 skipped (11,414 total); duration 306.10s. The only skipped file is the POSIX-gated n8n deployment suite (15 tests). The six delivery-verification/PGlite files passed 168/168 inside this run.

The scoped flags-mock correction in `__tests__/components/change-set-pages.test.tsx` uses `importOriginal` and delegates `isFeatureEnabled` to the real resolver while preserving the existing SME test stub. Four behavioral cases assert `deliveryVerificationEnabled` true/false independently of SME through `FEATURE_DELIVERY_VERIFICATION` values `1`/`0`. The focused file rerun passed 35/35 after a title-only correction that uses all three fields.

Historical pre-review failure: an earlier `e4bf5989` run failed 22 assertions in `__tests__/components/change-set-pages.test.tsx` because its partial `@/lib/flags` mock lacked `isFeatureEnabled`; that failure is resolved by the scoped correction above.

## Stop conditions

Do not roll forward to customers if any release check shows any of the following:

- any cross-account read or write
- any page fetch on GET, a blocked request or a flag-off path
- any false `verified_live` delivery
- any duplicate active delivery
- any rewritten delivery or check history
- any false confirmation on a fetch failure
- any missing locale, keyboard/focus, target-size or accessibility behavior
- any changed outcome, report snapshot, monthly record or historical delivery/check data

## Limits

Local PGlite and offline browser fixtures do not establish production adoption, hosted migration, live persistence, real sign-in, or business impact. No hosted Neon migration, hosted ledger entry, hosted grant verification, cross-connection lock-contention proof, deployment or customer contact was performed. The browser proof uses in-memory intercepted API responses and does not prove a live server round trip.
