# Delivery verification acceptance record

## Candidate and scope

The verified release candidate is `c23b7939` on `codex/delivery-verification` (base `054b43f9`). Checks ran locally on Windows in Singapore on 17 December 2026 using Node `v24.24.0`, Next.js `16.3.8`, Vitest `4.1.11` and Playwright `1.60.0`. This docs-only update does not change code.

Phase 2C verifies an approved website change on the live page after manual, export or developer delivery. The feature is server-flagged by `FEATURE_DELIVERY_VERIFICATION=1` (exact literal `1`, default off) and remains independent of the other product flags.

Each PowerShell block below starts from a fresh shell with Node 24 selected:

```powershell
$node24 = (Get-Command node -All | Where-Object { $_.Version -like '24.*' } | Select-Object -First 1).Source
$env:PATH = (Split-Path -Parent $node24) + ';' + $env:PATH
```

## Data, safety and access

- `supabase/migrations/125_delivery_verification.sql` remains the single additive migration; migrations 001–124 are unchanged. Both live-check and delivery-event ledgers remain insert-only for `aeo_app`.
- **Deploy order:** migration 125 MUST be applied before this application is deployed, even with the feature flag disabled; the handoff store references columns introduced by 125. The flag-off Tasks/queue query remains independent of migration-125 objects.
- The opt-in live-page reader performs one guarded GET with the 2 MiB cap. It rejects non-identity `Content-Encoding`, unsupported or conflicting charsets, invalid UTF-8, UTF-16/binary content and NUL bytes as `fetch_failed` with a null hash, so encoded or binary responses can never verify removal. Flag-off transport behavior is unchanged.
- A built real-handler loopback check with a local anonymous auth stub confirmed both GET and POST return `Cache-Control: no-store`. With `FEATURE_DELIVERY_VERIFICATION` set to `''` or `'1 '`, both verbs returned 404 with zero auth-stub calls; exact `'1'` returned 401 with one stub call per verb; after rollback to `'0'`, both returned 404 with zero auth-stub calls. No external requests were made.
- Direct verification writes require `decided_at <= checkedAt <= database clock` before either insert and store recording times from the same database clock. A jobless handoff read omits the shared check from its wire view while retaining it for the verification panel.
- The cross-brand queue counts a standing verified event linked either to the job or, only with the flag on, to a matching direct live check for the same account, client, work item, version and content hash. Flag-off Tasks/queue SQL does not reference migration-125 columns or tables.
- With the flag on, claim and receipt serialization uses the shared owned work-item lock. `claimHandoff` uses the lock already taken by `versionLocks`; `recordReceipt` takes that item lock with `FOR UPDATE OF d` and then inserts in a fresh Read Committed statement. The legacy flag-off job-row lock is preserved.
- The flag-off legacy `site_edit_jobs ... FOR UPDATE` role limitation was reproduced on PGlite: because jobs are insert-only, the lock can fail with `42501` for `aeo_app`. The opt-in path avoids it. Approved-preview rollout checks must cover the approved flag-off/legacy role behavior and real multi-session claim/receipt contention before enabling the feature.
- Concurrency is bounded, not single-flight: two requests that both pass eligibility before either records may each perform one guarded GET, but the shared version/item lock and write-time cooldown allow at most one new check within 60 seconds; the other request receives `429`. No real multi-session contention proof has been run locally.

## Browser fixture and matrix

The C9E fixture adds `smeVerification` through the existing hydrated-component writer. The browser spec runs with all network requests blocked and only the fixture document and `/api/clients/**` responses intercepted in memory. Responses are validated by the shared verification and handoff decoders.

The matrix is 32 verification cases: two locales (`en`, `zh-HK`) × four widths (`320`, `390`, `768`, `1440`) × two themes (`light`, `dark`) × two browser projects (`chromium`, `mobile`). Combined with the 288 existing flag-off `c9e-delivery.spec.ts` cases, the final run passed 320/320 in 7.3 minutes.

Each verification case checks the visible rendering of 12 states with the actual axe engine: no route, ready/exported, checking, confirmed, manual self-reported, fetch failure, non-match, unknown handoff, completed handoff, domain lost, superseded and terminal cooldown. This is 384 axe checks with zero serious or critical findings. Together the cases also verify:

- the progress list, shared check control, status announcements, refresh flows and expected delivery/live copy;
- that a failed fetch displays the unavailable copy without a confirmed or not-matched label, and that manual delivery stays `self_reported`;
- that the harder `unknownHandoff` shape (`canSend: true`, `block: null`) shows no resend control and triggers no write;
- semantic delivery `<time dateTime>` values preserving precision and staying separate from a different check time, with no time element when absent;
- keyboard Tab/Enter operation, visible focus, 44px targets, no horizontal overflow and no page errors;
- flag-off `legacyWebsite`/`smeWebsite` fixtures render no verification panel and make no verification request.

The 30/30 legacy fixture rendered roots remain identical to the prior checkout. Updated screenshots are in `artifacts/ux/delivery-verification-en-1440-light.png` and `artifacts/ux/delivery-verification-zh-HK-390-dark.png`.

## Unit and SQL coverage

Actual matching and removal proof lives in the unit and SQL suites, not the browser rendering matrix. `__tests__/site-edit/live-check-response.test.ts` uses real byte bodies with the approved JSON-LD present and verifies that gzip, Brotli, unsupported or conflicting charsets, invalid UTF-8, UTF-16, NUL and control bytes are `fetch_failed` with a null hash, so removal never verifies them; valid UTF-8/BOM matching and valid absence on an ordinary page remain covered. Verification SQL, queue and panel suites cover timestamp bounds, direct/job links, withdrawal, tenant scope, bilingual status rendering and the handoff wire contract.

## Commands and results

Isolated build and fixture environment:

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

Production build: 22/22 static pages. Component fixtures: 31 files, 411 tests passed.

Full browser matrix:

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = (Join-Path $HOME 'AppData/Local/ms-playwright')
$env:E2E_FIXTURE_MODE = '1'
$env:C9E_HTML_DIR = '.next/component-fixtures/C9E'
$env:C9E_CSS_PATH = '.next/component-fixtures/build.css'
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run e2e -- --project=chromium --project=mobile --workers=3 --timeout=90000 --reporter=line tests/e2e/delivery-verification.spec.ts tests/e2e/c9e-delivery.spec.ts
```

Result: 320 passed in 7.3 minutes.

Static checks, including full lint:

```powershell
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run typecheck
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run lint
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run audit:text
git diff --check 054b43f9 HEAD
```

All passed. Full lint reported zero errors and zero warnings; `audit:text` reported `text audit: clean`.

Focused change-set-page test (35 tests):

```powershell
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run test:unit -- __tests__/components/change-set-pages.test.tsx
```

Result: 35 passed (35).

Full unit suite:

```powershell
$env:CI = '1'
$env:STUDIO_BROWSER_CHECK = '1'
$env:PLAYWRIGHT_BROWSERS_PATH = (Join-Path $HOME 'AppData/Local/ms-playwright')
& $node24 'C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js' run test:unit -- --exclude=__tests__/integration/** --maxWorkers=4 --reporter=dot --reporter=json --silent=passed-only
```

Result: 793 files passed and 1 skipped (794 total); 11,425 tests passed and 15 skipped (11,440 total); 178.07s. The skipped file is the POSIX-gated n8n deployment suite.

The six delivery-verification evidence suites total 179 tests: 8 migration, 48 API, 82 library, 32 live-check-response, 4 verification interaction and 5 export interaction. Separate focused counts are: verification SQL 54, queue 12, bilingual panel 30 and change-set page suite 35.

Local logs: `artifacts/task7/final-build.log`, `final-fixtures.log`, `final-browser.log`, `final-typecheck.log`, `final-lint.log`, `final-audit-text.log`, `final-unit.log` and `artifacts/unit-contract/vitest.json`.

## Rollback and compatibility

Turning the server flag off hides the verification panel and returns the legacy UI and 404 responses without fetching the page or rewriting checks, delivery events or monthly records. The flag-off queue query does not require migration-125 objects, and the 288 existing flag-off delivery/handoff cases plus the 30/30 rendered-root comparison passed.

## Pre-rollout checks and local limits

Local PGlite and offline browser fixtures do not establish hosted migration, hosted grants/RLS posture, real multi-session contention, live persistence, real sign-in, scheduled behavior, production adoption or business impact. No hosted Neon migration, ledger entry, production fetch, deployment or customer contact was performed for this acceptance.

Before enabling on an approved preview, apply migration 125 there, verify schema/ledger privileges and old job-check reads, exercise opt-in claim/receipt/replay as `aeo_app`, check the intended flag-off legacy role behavior, and run real concurrent claim/receipt and verification requests.

## Stop conditions

Do not roll forward to customers if any release check shows any of the following:

- any cross-account read or write
- any page fetch on GET, a blocked request or a flag-off path
- any false `verified_live` delivery, including removal confirmed from an encoded, binary or invalid response
- any duplicate active delivery
- any rewritten delivery or check history, or a delivery predating approval
- any false confirmation on a fetch failure
- any missing locale, keyboard/focus, target-size, overflow or accessibility behavior
- any changed outcome, report snapshot, monthly record or historical delivery/check data
- any migration-125 dependency in the flag-off Tasks/queue SQL, or any app-role lock failure on an opt-in claim or receipt
