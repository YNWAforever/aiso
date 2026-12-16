# Delivery verification acceptance record

## Candidate and scope

The verified Task 7 candidate is on `codex/delivery-verification` at base revision `a0c6e221` with the Task 7 fixture, render, browser-proof and acceptance files applied. The checks ran locally on 17 December 2026 in Singapore, on Windows, using Node `v24.24.0`, Next.js `16.3.8`, Vitest `4.1.11` and Playwright `1.60.0`. Each PowerShell block below starts in a fresh shell with Node 24 selected and prepended to `PATH`:

```powershell
$node24 = (Get-Command node -All | Where-Object { $_.Version -like '24.*' } | Select-Object -First 1).Source
$env:PATH = (Split-Path -Parent $node24) + ';' + $env:PATH
```

Task 7 adds no production code, runtime dependency or environment variable. It consumes the real `VersionWorkspace`, `DeliveryVerification`, `HandoffPanel`, `DeliveryWorkspace` and `OutcomeWorkspace` components through the existing C9E hydrated-component fixture, with a closed offline Playwright route set.

## Migration 125, response safety and hosted limits

`supabase/migrations/125_delivery_verification.sql` remains the single additive migration. Migrations 001–124 were not changed. The migration generalized live checks, preserves legacy job-check identity through the insert trigger, constrains a `verified_live` delivery to exactly one job-or-check link, and keeps both ledgers append-only.

The controller's independent offline verification at `0df9a4e1` and this candidate's full unit run both passed 168 tests across the six delivery-verification evidence files:

```powershell
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run test:unit -- __tests__/migrations/delivery-verification-migration.test.ts __tests__/api/delivery-verification.test.ts __tests__/lib/delivery-verification.test.ts __tests__/site-edit/live-check-response.test.ts __tests__/components/delivery-verification-interaction.test.tsx __tests__/components/delivery-export-interaction.test.tsx --maxWorkers=2 --reporter=default --silent=passed-only
```

- All 8 PGlite migration tests in `__tests__/migrations/delivery-verification-migration.test.ts` passed, along with the other 160 tests in the six files.
- The migration tests cover old job-check backfill without rewriting values or links, trigger `EXECUTE` revocation, old-style app-role job inserts, authoritative job identity, required direct-check identity, exactly-one verified link uniqueness, and insert-only grants with RLS and no policies on both ledgers.
- The opt-in response checks reject 204/205/206, unexpected `Content-Range`, blank or whitespace bodies, redirects and unanchored media types as `fetch_failed`, while keeping legitimate `XHTML`/`llms.txt` and confirmed absence checks. Existing flag-off redirect budget, transport limits, 206 behavior and loose media-type handling remain covered by the same 21-test file.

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

### Controller baseline and RED

The controller prepared the baseline at `a0c6e221` with the isolated fixture environment below: `npm run build` passed with 22/22 static pages and `node scripts/ci/prepare-component-fixtures.mjs` passed 408 tests in 31 files. Those prepared `.next/component-fixtures/C9E` artifacts were used for the focused RED run before the `smeVerification` variant existed:

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = 'C:/Users/laich/AppData/Local/ms-playwright'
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
$env:PLAYWRIGHT_BROWSERS_PATH = 'C:/Users/laich/AppData/Local/ms-playwright'
$env:E2E_FIXTURE_MODE = '1'
$env:C9E_HTML_DIR = '.next/component-fixtures/C9E'
$env:C9E_CSS_PATH = '.next/component-fixtures/build.css'
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run e2e -- --project=chromium --project=mobile --workers=3 --timeout=90000 --reporter=line tests/e2e/delivery-verification.spec.ts tests/e2e/c9e-delivery.spec.ts
```

Result: exit 0 — 320 passed in 6.2 minutes. The 32 verification cases and all 288 existing flag-off delivery/handoff cases passed under both browser projects. The log is saved at `artifacts/task7/combined-e2e.log`.

### Rollback and compatibility

The flag-off `legacyWebsite`/`smeWebsite` fixture assertions passed with zero verification reads or writes, and the existing `c9e-delivery.spec.ts` handoff behavior passed in full (288 cases across both projects). The controller's comparison also confirmed 30/30 default-off C9E rendered roots matched the previous Phase 2B-2 checkout, and the task-label layout spot check passed in offline Chromium. Turning the server flag off therefore continues to hide the verification panel and returns the legacy response/UI behavior without rewriting checks or delivery history.

### Static checks

```powershell
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run typecheck
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run lint
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run audit:text
```

Typecheck exited 0 with `Types generated successfully` and no `tsc` diagnostics. Lint exited 0 with no findings. The text audit printed `text audit: clean`.

### Full unit suite and known out-of-scope defect

```powershell
$env:CI = '1'
$env:STUDIO_BROWSER_CHECK = '1'
$env:PLAYWRIGHT_BROWSERS_PATH = 'C:/Users/laich/AppData/Local/ms-playwright'
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run test:unit -- --exclude=__tests__/integration/** --maxWorkers=4 --reporter=dot --reporter=json --silent=passed-only
```

Result: exit 1 — 792 test files passed, 1 failed and 1 skipped (794 total); 11,373 tests passed, 22 failed and 15 skipped (11,410 total). All 22 failures are in the pre-existing out-of-scope `__tests__/components/change-set-pages.test.tsx`: its line 20 mock replaces `@/lib/flags` with only `{ isSmeCopilotUiEnabled: ... }`, while `app/[lang]/dashboard/[clientId]/work-items/[workItemId]/versions/page.tsx` now calls `isFeatureEnabled('delivery_verification')`. The failing assertion message is:

`Error: [vitest] No "isFeatureEnabled" export is defined on the "@/lib/flags" mock. Did you forget to return it from "vi.mock"?`

The six delivery-verification/PGlite files still passed 168/168 inside that same run; the only skipped file is the POSIX-gated n8n deployment suite (15 tests). No production or out-of-scope test file was modified during Task 7. A follow-up owner should update that test mock (or include `importOriginal`/`isFeatureEnabled`) before treating the full unit gate as green.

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
