# Competitor trust acceptance record

## Candidate and scope

This record covers the `codex/phase-2b2-trustworthy-numbers` branch at base `6e95621aee78275d9373a3bfbfd7c1e1e2206afe` plus the Task 5 browser proof and the narrow accessibility correction committed with this document. The checks ran on 2026-12-17 in `Asia/Singapore` with Node `v24.24.0`, Next.js `16.3.8`, Vitest `4.1.11` and Playwright `1.60`. No production route or workflow environment variable was added.

## Migration, ledger and grants

`supabase/migrations/124_pulse_competitor_evidence.sql` is the single additive migration. It creates two `security_invoker = true` views, `public.pulse_competitor_forms` and `public.pulse_answer_competitors`. It revokes `PUBLIC` and `aeo_app`, then grants only `SELECT` to `aeo_app` when that role exists. No table, backfill, base-table grant, raw evidence, report snapshot or migration 123 change was introduced.

PGlite applied migrations 119, 123 and 124 locally. The scoped reader and metadata tests passed with two tenants, run-backed attempts and legacy observations.

```powershell
$env:PATH = (Split-Path (Get-Command node -All)[1].Path) + [IO.Path]::PathSeparator + $env:PATH
$env:VITE_CONFIG_NATIVE_IGNORE_WARNING = 'true'
npm run test:unit -- __tests__/lib/competitor-evidence-sql.test.ts __tests__/lib/flags.test.ts __tests__/lib/answer-evidence-sql.test.ts __tests__/security/tenancy-inventory.test.ts --silent
```

The command exited 0 with 4 files and 45 tests passing. Its metadata assertions started with broad default grants and checked the exact view columns, invoker settings, absence of `PUBLIC` grants and one `SELECT` grant per view for `aeo_app`.

On the local PGlite answer set, Monitor, the benchmark, JSON, CSV and the combined report showed `Morgan Stanley` at 2 of 3 eligible answers and 66.7%. The persisted weekly map stores only `{ 'Morgan Stanley': 2 }`. Recomputing through flag transitions exercised `0 → 1 → 0` rollback behavior without an external database.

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
$env:PATH = (Split-Path (Get-Command node -All)[1].Path) + [IO.Path]::PathSeparator + $env:PATH
npm run test:unit -- __tests__/components/app-shell-fixture.test.tsx
```

Before the fixture existed, the command exited 1 with 2 failed tests, 2 passing tests and `TypeError: STATES.competitor-trust is not a function`. After implementation it exited 0 with 8 passing tests. The tests also cover a separate multi-week Monitor caption from `2026-09-21` to `2026-10-12` without equating its total to a single latest-week benchmark cell, and assert the three named keyboard-focusable table scrollers.

### Build and fixture generation

```powershell
$env:PATH = (Split-Path (Get-Command node -All)[1].Path) + [IO.Path]::PathSeparator + $env:PATH
npm run build
node scripts/ci/prepare-component-fixtures.mjs
```

The build ran in the CI fixture environment with `E2E_FIXTURE_MODE=1`, an unreachable local fixture database URL and fixture auth and URL placeholders. It exited 0, TypeScript passed and 22 of 22 static pages generated.

Fixture generation exited 0 with 31 files and 401 tests passing. It wrote `.next/component-fixtures/AISO_SHELL/en-competitor-trust.html` and `.next/component-fixtures/AISO_SHELL/zh-HK-competitor-trust.html` and copied the rebuilt `.next/component-fixtures/build.css`.

### Defect found and corrected

The first matrix run passed only the 8 desktop-width cases and failed 24 cases at 320, 390 and 768 pixels. Axe reported only serious `scrollable-region-focusable` findings on the three `overflow-x-auto` wrappers in `components/pulse/ShareOfVoiceBenchmark.tsx`. No assertion or axe rule was weakened.

The narrow Task 3 correction makes each real table scroller a named `role="region"` with `tabIndex={0}`, an accessible name from its existing caption or label and the existing visible focus-ring utilities. Layout, data and other controls are unchanged. The Playwright suite tabs to each scroller, checks a non-`none` focus outline and presses `ArrowRight` on overflowing narrow-width scrollers to assert that `scrollLeft` increases.

### Playwright matrix

```powershell
$env:PATH = (Split-Path (Get-Command node -All)[1].Path) + [IO.Path]::PathSeparator + $env:PATH
$env:AISO_SHELL_HTML_DIR = '.next/component-fixtures/AISO_SHELL'
$env:AISO_SHELL_CSS_PATH = '.next/component-fixtures/build.css'
$env:E2E_FIXTURE_MODE = '1'
$env:PLAYWRIGHT_BROWSERS_PATH = "$env:LOCALAPPDATA\ms-playwright"
npm run e2e -- --project=chromium --project=mobile --workers=3 --timeout=90000 --reporter=line tests/e2e/competitor-trust.spec.ts
```

The final matrix exited 0 with 32 tests passing in 46.1 seconds. It ran 2 locales, 4 widths, 2 themes and 2 Playwright projects for 32 cases in total.

- English at 320, 390, 768 and 1440 pixels in light and dark themes passed all 16 cases.
- Traditional Chinese at 320, 390, 768 and 1440 pixels in light and dark themes passed all 16 cases.

Each case asserts heading and landmark structure, one merged Morgan Stanley label per comparison, the HSBC zero-hit benchmark row and absence from Monitor bars, the other marker, scope and ambiguity copy, the review-link route and 44px target, keyboard focus and scroll behavior, no document overflow, no page errors, zero serious or critical axe findings and the visible flag-off rollback state. Network requests are blocked during every case.

## Final checks

```powershell
$env:PATH = (Split-Path (Get-Command node -All)[1].Path) + [IO.Path]::PathSeparator + $env:PATH
npm run typecheck
npm run lint
npm run audit:text
git diff --check
```

On the final tree, `npm run typecheck` exited 0 with no TypeScript diagnostics, `npm run lint` exited 0 with no ESLint findings, `npm run audit:text` exited 0 with `text audit: clean`, and `git diff --check` exited 0.

### Full unit suite

An earlier full unit run, before the accessibility adjustment, used Node `24.24.0` and the following command.

```powershell
$env:CI = '1'
$env:STUDIO_BROWSER_CHECK = '1'
$env:PLAYWRIGHT_BROWSERS_PATH = "$env:LOCALAPPDATA\ms-playwright"
npm run test:unit -- --exclude=__tests__/integration/** --maxWorkers=4 --reporter=dot --reporter=json --silent=passed-only
```

That pre-accessibility-adjustment run exited 0 with 784 files passed, 1 skipped, 11,091 tests passed, zero failures and 15 skipped. All 15 skipped tests were the POSIX-only cases in `__tests__/scripts/n8n-deployment.test.ts`. This run predates the `ShareOfVoiceBenchmark` scroller correction and does not cover the final tree. The final tree has focused unit, typecheck, lint, text audit, production build, fixture generation and browser matrix evidence recorded above.

## Limits

- Local PGlite and offline browser fixtures do not establish production adoption, conversion lift or a hosted migration.
- No hosted Neon migration, ledger entry or grant verification was performed and no approved disposable Neon target was available.
- Offline `setContent` rendering proves presentation, focus, keyboard scrolling, reflow and axe behavior. It does not prove real sign-in, persistence or live server navigation.
- The full unit run predates the accessibility adjustment and is not final-tree full-suite evidence.
- This is a correctness release that adds no funnel events and makes no conversion-lift claim.

## Stop conditions

Do not roll forward to customers if any release check shows any of the following.

- a cross-tenant row in any view, reader, benchmark, report or rollup
- ambiguous attribution that assigns a shared alias to a competitor or drops its answer from the denominator
- a changed brand KPI such as `total_queries`, `brand_mentions`, `sov_score`, `avg_sentiment_score` or monthly movement between flag states on the same rows
- a retest, conflict, outreach, declined or incomplete attempt entering the eligible denominator
- a write caused by navigation or any rewritten raw evidence, report snapshot or published page
