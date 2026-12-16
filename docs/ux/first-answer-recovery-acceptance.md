# First answer and recovery acceptance

December 16, 2026 · Phase 2B-1 · `codex/phase-2b1-first-answer`

The candidate application revision is `cada10ca`, built on Phase 2A `50d16440`. The subsequent acceptance commit adds browser tests and this record. The [design](../superpowers/specs/2026-12-16-first-answer-recovery-design.md) and [implementation plan](../superpowers/plans/2026-12-16-first-answer-recovery.md) define the release scope.

## Controls

| Server setting | Expected behavior |
| --- | --- |
| `FEATURE_PULSE_FIRST_ANSWER=0` or unset | No first-answer reads, no `guidance` field and the Phase 2A action order. The additive view may remain installed. |
| `FEATURE_PULSE_FIRST_ANSWER=1` | Authorized monitoring options include validated guidance. A failed enrichment explicitly reports unavailable and suppresses writes. |
| `FEATURE_SME_COPILOT_UI=1` with first answer enabled | Single-brand account Today, brand Today and guided monitoring use the new actions. The legacy workspace skips activation reads. |

Only the literal value `1` enables each flag. The existing collection switch, entitlement, ownership, budget and explicit confirmation checks still apply.

## Local evidence

Tests use Node 24.24.0, the repository lockfile, generated Next.js types, a local production build, PGlite and network-isolated browser fixtures.

| Check | Result |
| --- | --- |
| `npm run build`, `npm run typecheck`, `npm run lint`, `npm run audit:text` | Passed. Turbopack required a local dependency directory. The Phase 2A and candidate lockfiles matched before the dependencies were copied. |
| `CI=1 npm run test:unit -- --maxWorkers=4 --silent` | 11,026 passed across 780 files, zero failures. The opt-in Studio browser suite skipped four tests and the POSIX-only n8n deployment suite skipped 15 on Windows. |
| `node scripts/ci/prepare-component-fixtures.mjs` | 395 tests passed across 31 files. |
| Desktop and mobile Playwright | 140 passed. No serious or critical axe findings in the scanned states. |

- **Evidence.** Applied migration `123_pulse_usable_answers.sql` in PGlite after the Pulse ledger and conflict migrations. The 15-check fixture produced 12 usable answers, including six confirmed non-mentions. Three checks without an overview were excluded. Separate fixtures cover a superseding conflict, a newer retest or outreach run on the same question, a null historical timestamp, missing brands and foreign accounts.
- **Privileges.** PGlite catalog queries confirmed `security_invoker=true`, `SELECT` alone for `aeo_app`, no public grant and the exact nine reference columns. The view exposes no answer or question text.
- **Journey.** The real page and component tests cover the first 168 hours with onboarding progress, the cutoff, exact observation and filtered run links, saved work order, trusted zero versus unresolved evidence, and availability failures. The options route tests exercise 401, 403, 404, 503 and the authorized no-store response.
- **Rollback.** Flag-off tests assert no enrichment reads or API property, no extra Today fields and preservation of the legacy action order. The original guided fixtures exercise confirmation, cancellation, lost replies, pinned records and saved classification repair without the new field.

## Display decisions

- A brand gets first-week priority only with a saved onboarding record and a creation time less than 168 hours ago. A previously failed run with a known recovery destination remains ahead of a generic new start for an established brand.
- Missing classification evidence can invalidate a current headline even when a historical summary exists. The enabled SME Monitor checks the current week's answer reference before displaying that rate. A failed check renders unavailable. No saved verdict, rate, rollup or competitor count is rewritten.
- Today links to monitoring status for a blocker. Inside that status panel the primary control refreshes availability. This lets a customer recover without navigating back to the same URL. A successful refresh still requires separate confirmation to start work.
- Confirmed run counts appear alongside the action. An all-absent run explains that Google returned no AI Overview. Unknown evidence supplies no invented answer count or onboarding completion.

## Browser matrix

Run `npm run build` and `node scripts/ci/prepare-component-fixtures.mjs` before the following PowerShell command. The generated HTML uses the actual server component and both message catalogues. Guided monitoring uses the client bundle with controlled GET and POST responses.

```powershell
$env:C8A_HTML_DIR = '.next/component-fixtures/C8A'
$env:C8A_CSS_PATH = '.next/component-fixtures/build.css'
$env:AISO_FIRST_PULSE_HTML_DIR = '.next/component-fixtures/AISO_FIRST_PULSE'
$env:E2E_FIXTURE_MODE = '1'
npm run e2e -- --project=chromium --project=mobile --workers=3 --timeout=90000 tests/e2e/first-answer-recovery.spec.ts tests/e2e/guided-monitoring.spec.ts
```

| Surface | Coverage |
| --- | --- |
| Today | Saved answer, progress, failed checks, no overview, quota, outage, answer plus work, and a competing site fix |
| Guided monitoring | Current answer ahead of a newer retest, pinned retest, prior answer, lost guidance during confirmation, quota refresh and existing recovery paths |
| Layout and accessibility | English and Hong Kong Traditional Chinese, light and dark, 320/390/768/1440 px, desktop Chromium and mobile emulation. Check primary destination, keyboard order, visible focus, 44 px targets, reflow and serious or critical axe findings. |

The browser run produces two local screenshots in `artifacts/ux`. The English desktop example shows two saved answers and a 50% mention rate. The dark mobile example shows monitoring in progress with separate links to an earlier answer and pending work. These are controlled examples.

## Hosted release gates

No approved disposable Neon target or authenticated preview was supplied for this run. Hosted migration, ledger, grants, preview smoke checks and production rollout remain unverified. The local build skips the Vercel production schema gate. No live monitoring, deployment, customer-data change or conversion lift is claimed.

1. Confirm Phase 2A is present and migration number 123 is free on the release base. Apply the migration to the approved disposable database and run `npm run migrate -- --verify`. Check for exactly one `schema_migrations.filename` entry named `123_pulse_usable_answers.sql`. Inspect `pg_class.reloptions` and `information_schema.table_privileges` for the same invoker and grant results as the local fixture.
2. With first answer off, check `/{lang}/dashboard`, `/{lang}/dashboard/{clientId}` and `?step=monitor#first-monitoring`. Verify the options GET omits `guidance` and the legacy actions remain available.
3. Enable both flags for a controlled account. Open a confirmed positive and a confirmed negative from Today, check the observation, week and optional run against the owned rows, then open failed, unclassified and no-overview filters. Compare the guided action with Today. Refresh a blocked run, interrupt a confirmation and check that navigation or retrying a read never issues a write.
4. Disable `FEATURE_PULSE_FIRST_ANSWER` and refresh the server configuration. Repeat step 2. Leave the view and all historical data intact.

**Stop rollout** if a foreign record is reachable, a failed read or unresolved verdict becomes a measured zero, a retest displaces the current run, a navigation writes, a duplicate collection starts, or competitor counts, reports, historical observations or published versions change.
