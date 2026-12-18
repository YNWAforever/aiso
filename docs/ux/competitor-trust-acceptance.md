# Competitor trust acceptance record

## Candidate and scope

The verified code revision on `codex/phase-2b2-trustworthy-numbers` is `e1db4d08064e9c7ed53254b1e5d3cee95e49f24c`. The local checks ran on 17 December 2026 in Singapore using Node `v24.24.0`, Next.js `16.3.8`, Vitest `4.1.11` and Playwright `1.60.0` on Windows. Run each PowerShell block in a fresh shell with Node 24 on `PATH`.

## Migration, ledger and grants

`supabase/migrations/124_pulse_competitor_evidence.sql` is the single additive migration. It creates two `security_invoker = true` views, `public.pulse_competitor_forms` and `public.pulse_answer_competitors`. It revokes `PUBLIC` and `aeo_app`, then grants only `SELECT` to `aeo_app` when that role exists. No table, backfill, base-table grant, raw evidence, report snapshot or migration 123 change was introduced.

PGlite applied migrations 119, 123 and 124 locally. The scoped reader and metadata tests passed with two tenants, run-backed attempts and legacy observations.

```powershell
node --version
npm run test:unit -- __tests__/lib/competitor-evidence-sql.test.ts __tests__/lib/flags.test.ts __tests__/lib/answer-evidence-sql.test.ts __tests__/security/tenancy-inventory.test.ts __tests__/lib/local-trust-competitor-pressure.test.ts --maxWorkers=2 --silent
```

All 61 tests in five files passed. The metadata assertions started with broad default grants and checked the exact view columns, invoker settings, absence of `PUBLIC` grants and one `SELECT` grant per view for `aeo_app`. The tenancy inventory now checks the weekly writer and both new views.

### Rollback checks

Before applying 124 to the local fixture, the benchmark and weekly writer both ran with `FEATURE_PULSE_COMPETITOR_TRUST` set to `0` and then to `true`. Only the exact string `1` enables the new views.

After applying 124, a PGlite check under the fixture's `aeo_app` role used one week and three eligible answers. The first answer contained `Morgan Stanley`, `摩根士丹利` and `MORGAN STANLEY`, the second contained the Chinese alias, and the third contained an alias shared with HSBC. The third answer stayed in the denominator and credited neither competitor.

| Check | Observed result |
| --- | --- |
| Monitor, benchmark data, CSV and combined report | One Morgan Stanley entry with 2 of 3 eligible answers (66.7%) |
| Weekly recomputation with `0` | Separate raw spelling counts |
| Weekly recomputation with `1` | The saved map contained only `{"Morgan Stanley":2}` |
| Weekly recomputation with `0` again | The entire original spelling map returned |

Switching the flag alone leaves the saved map untouched. The last row required an explicit recomputation in the fixture. Rollback does not need a backfill.

### Concurrent edits and query scope

An archive between separate configuration and answer reads originally gave one name two rows in the same export, one configured with zero mentions and one unlisted with a mention. The corrected reader takes one SQL snapshot. With 1,450 unrelated answers across 29 other brands, an archive at the statement boundary left the in-flight export at one Morgan Stanley row with 2 mentions in 3 answers. The next read treated the two distinct spellings as unlisted names. The captured PGlite query plan had at most four input rows at any window step.

The independent weekly rollup regression uses 30 brands with 50 answers each. `EXPLAIN ANALYZE` showed that the largest window input fell from 1,500 rows to 50 after pushing the client and account predicates into the competitor tally.

### Local Trust and ROI

Local Trust previously based competitor pressure on the most frequent raw spelling. Merging two one-hit spellings would otherwise change that input from one to two. The scoring path reads the original maximum for the same account, brand and aggregate week, with the saved generation time as its cutoff. The display can merge aliases while the score and ROI stay stable across flag changes.

Five database tests cover score and ROI parity, an ambiguity-only week, the stored cutoff, a historical aggregate without matching raw rows, and a failed pressure read. The last case verifies that failure prevents a snapshot write.

### Hosted verification

No approved disposable Neon target was available. No hosted migration was applied, no hosted `schema_migrations` ledger row was written and no hosted grant check ran. Local PGlite evidence does not establish a hosted migration.

## Browser proof

The `competitor-trust` fixture state renders the real `MonitorSignals` and `ShareOfVoiceBenchmark` components with the real English and Traditional Chinese catalogues. Both views consume the same three eligible answers in one week, `2026-10-12`, through the actual `buildCompetitorComparison` and `buildCanonicalShareOfVoice` builders.

- Morgan Stanley has 2 of 3 eligible answers and 66.7%.
- HSBC is a configured zero-hit row in the benchmark at 0% and 0 of 3, and is absent from Monitor's positive-hit bars.
- Citi is an unlisted `other` subject at 1 of 3 with the shared `shareOfVoice.other` marker.
- The ambiguous alias answer remains in the denominator, with the shared `shareOfVoice.ambiguous` note and the 44px review link to `/{lang}/dashboard/client-a/competitors`.
- The three answers use three distinct real platforms, `gpt-4o`, `gemini-flash` and `claude-haiku`, for the same week and question. This avoids collapse under migration 123 observation uniqueness, and the Monitor platform series matches those answers.
- The flag-off `monitor` fixture keeps the legacy caption and omits ambiguity, other, manage-link and canonical review UI.

### Fixture tests

```powershell
npm run test:unit -- __tests__/components/app-shell-fixture.test.tsx
```

Before the fixture existed, the command exited 1 with 2 failed tests, 2 passing tests and `TypeError: STATES.competitor-trust is not a function`. After implementation it exited 0 with 8 passing tests. The tests also cover a separate multi-week Monitor caption from `2026-09-21` to `2026-10-12` without equating its total to a single latest-week benchmark cell, and assert the three named keyboard-focusable table scrollers.

### Build and fixture generation

```powershell
$env:E2E_FIXTURE_MODE = '1'
$env:NEXT_TELEMETRY_DISABLED = '1'
$env:NEXT_PUBLIC_APP_URL = 'http://127.0.0.1:3000'
$env:NEON_AUTH_BASE_URL = 'https://fixture.invalid'
$env:NEON_AUTH_COOKIE_SECRET = [guid]::NewGuid().ToString('N')
$env:DATABASE_URL = 'postgresql://fixture:fixture@127.0.0.1:5432/fixture'
npm run build
node scripts/ci/prepare-component-fixtures.mjs
```

The build ran in the CI fixture environment with `E2E_FIXTURE_MODE=1`, an unreachable local fixture database URL and fixture auth and URL placeholders. It exited 0, TypeScript passed and 22 of 22 static pages generated.

Fixture generation exited 0 with 31 files and 401 tests passing. It wrote `.next/component-fixtures/AISO_SHELL/en-competitor-trust.html` and `.next/component-fixtures/AISO_SHELL/zh-HK-competitor-trust.html` and copied the rebuilt `.next/component-fixtures/build.css`.

### Defect found and corrected

The first matrix run passed only the 8 desktop-width cases and failed 24 cases at 320, 390 and 768 pixels. Axe reported only serious `scrollable-region-focusable` findings on the three `overflow-x-auto` wrappers in `components/pulse/ShareOfVoiceBenchmark.tsx`. No assertion or axe rule was weakened.

Each table now has a keyboard-focusable scrolling region named after its caption. The Playwright suite tabs to each region, checks for a visible focus outline and presses `ArrowRight` when the table overflows. It waits for the table to scroll and verifies that the page itself still fits the viewport.

### Playwright matrix

```powershell
$env:AISO_SHELL_HTML_DIR = '.next/component-fixtures/AISO_SHELL'
$env:AISO_SHELL_CSS_PATH = '.next/component-fixtures/build.css'
$env:E2E_FIXTURE_MODE = '1'
$env:PLAYWRIGHT_BROWSERS_PATH = "$env:LOCALAPPDATA\ms-playwright"
npm run e2e -- --project=chromium --project=mobile --workers=3 --timeout=90000 --reporter=line --output=artifacts/phase2b2-final tests/e2e/competitor-trust.spec.ts tests/e2e/app-shell.spec.ts
```

All 48 browser tests passed. The competitor matrix accounted for 32 cases across two locales, four widths, two themes and two Chromium projects. The other 16 cases covered the existing application shell.

- English at 320, 390, 768 and 1440 pixels in light and dark themes passed all 16 cases.
- Traditional Chinese at 320, 390, 768 and 1440 pixels in light and dark themes passed all 16 cases.

Each competitor case checks headings and landmarks, one merged Morgan Stanley label per comparison, the measured HSBC zero in the benchmark, and the absence of a zero-hit bar in Monitor. It also checks the unlisted marker, date range, ambiguity copy and legacy rollback state. Both editor links have the localized destination, a target of at least 44 by 44 pixels and visible keyboard focus. No document overflow, page errors or serious or critical axe findings occurred. The checks blocked network requests.

## Final checks

```powershell
npm run typecheck
npm run lint
npm run audit:text
git diff --check d3eb5be5 HEAD
```

On the final tree, `npm run typecheck` exited 0 with no TypeScript diagnostics, `npm run lint` exited 0 with no ESLint findings, `npm run audit:text` exited 0 with `text audit: clean`, and `git diff --check` exited 0.

### Full unit suite

The Windows run included the optional Chromium buyer journey and explicitly excluded hosted integration tests.

```powershell
$env:CI = '1'
$env:STUDIO_BROWSER_CHECK = '1'
$env:PLAYWRIGHT_BROWSERS_PATH = "$env:LOCALAPPDATA\ms-playwright"
npm run test:unit -- --exclude=__tests__/integration/** --maxWorkers=4 --reporter=dot --reporter=json --silent=passed-only
```

The full unit project passed 11,109 tests in 785 files with zero failures. All 15 skips came from `__tests__/scripts/n8n-deployment.test.ts`, which requires a POSIX host.

## Limits

- Local PGlite and offline browser fixtures do not establish production adoption, conversion lift or a hosted migration.
- No hosted Neon migration, ledger entry or grant verification was performed and no approved disposable Neon target was available.
- Offline `setContent` rendering proves presentation, focus, keyboard scrolling, reflow and axe behavior. It does not prove real sign-in, persistence or live server navigation.
- This is a correctness release that adds no funnel events and makes no conversion-lift claim.

## Stop conditions

Do not roll forward to customers if any release check shows any of the following.

- a cross-tenant row in any view, reader, benchmark, report or rollup
- ambiguous attribution that assigns a shared alias to a competitor or drops its answer from the denominator
- a change to `total_queries`, `brand_mentions`, `sov_score`, `avg_sentiment_score`, monthly movement or Local Trust scoring between flag states on the same rows
- a retest, conflict, outreach, declined or incomplete attempt entering the eligible denominator
- a write caused by navigation or any rewritten raw evidence, report snapshot or published page
