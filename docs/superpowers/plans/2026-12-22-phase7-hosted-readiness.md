# Phase 7.0 implementation plan — hosted readiness and measurement proof

Spec: [Phase 7 specification](../specs/2026-12-22-phase7-hosted-readiness.md)
· Baseline: `main` at `07c2dc1b` (PR #387, Phase 6 closeout)

> **Execution status (22 December 2026).** The user approved Direction 1 and
> instructed: write the Phase 7 spec and phased plan, then proceed with **7.0**,
> keeping **Pulse paused**. 7.1 hosted runs begin only after the five
> prerequisites are supplied and `hosted-kit preflight` reports `READY`; 6.2
> remains not authorised. 7.0 implementation and local verification are
> complete; final CI and production receipt are verified on merge.

## Constraints (apply to every PR)

- No new destination, module, presentation flag, analytics vendor, event
  vocabulary or migration. Migration 127 remains the latest.
- Pulse scheduled collection stays paused: no Worker schedule/deploy change, no
  provider spend, no collection started.
- Never read unrelated mailboxes, use real customer accounts, submit live
  charges or copy session tokens/magic links into the repo or logs.
- Fixture, disposable-branch and read-only evidence never upgrades a hosted
  row. The committed register is not edited to claim readiness that does not
  exist.
- Every PR: draft, all required checks green, merge, production release receipt
  VERIFIED.

## Sequence

| Step | Scope | Depends on | Exit evidence |
| --- | --- | --- | --- |
| 7.0 | This spec + plan; real disposable-branch aggregate proof; hosted preflight gate; provisioning checklist | — | integration test green; preflight tests green; committed register still 0/6 blocked; final receipt VERIFIED |
| 7.1 | Six hosted journeys (not started in 7.0) | all five prerequisites `met` and preflight `READY` | dated `hosted-test` attempts or named failures |
| 7.2 | Measurement window | 7.1 traffic / time | directional aggregate and cohort reads |
| 7.3 | Evidence-backed fixes | 7.1/7.2 evidence | RED→GREEN test and before/after measure |
| 7.4 | Close Phase 7 | 7.0–7.3 | closeout doc |

## 7.0 — Hosted readiness and measurement proof

**Files:**
- Add: `docs/superpowers/specs/2026-12-22-phase7-hosted-readiness.md`
- Add: `docs/superpowers/plans/2026-12-22-phase7-hosted-readiness.md`
- Add: `__tests__/integration/funnel-aggregates.test.ts`
- Modify: `scripts/acceptance/hosted-kit.mjs` (`preflightRegister`, `preflight`)
- Modify: `__tests__/scripts/hosted-acceptance-kit.test.ts`
- Modify: `docs/runbooks/hosted-acceptance.md` (provisioning checklist, preflight gate, register update steps)
- Modify: `docs/runbooks/guided-operating-loop-rollout.md` (Phase 7 section/status)

**Interfaces:**
- `preflightRegister(register)` → `{ valid, ok, ready, errors, blockers, prematureRows }`
  as specified; committed register → `valid:true, ok:true, ready:false`,
  5 blockers, no premature rows.
- `hosted-kit.mjs preflight [--file] [--json]`: 0 ready; 2 not-ready/refused;
  1 invalid/unreadable; never writes.
- `__tests__/integration/funnel-aggregates.test.ts`: uses the harness branch's
  owner URL only to set up an isolated `aeo_app` login, derives the app URL
  from `TEST_DATABASE_URL`, arms the db guard, clears only its own aggregate
  and rate-limit rows, and calls the real route/store/read helper/CLI.

### Steps

- [x] **Step 1: Write the real-database aggregate proof.** In
  `__tests__/integration/funnel-aggregates.test.ts`, verify the disposable
  branch identity and `ALLOW_DISPOSABLE_ROLE_PASSWORD` authorization, create a
  per-run `aeo_app` login on the branch only, derive the app URL, set the
  db-binding expectations, and exercise the real route. Cover:
  - accepted core events with same provider/errorCode aggregate to `hits=2`;
  - accepted guided event with `durationBucket` gets its canonical variant;
  - helper + CLI `--json` return identical ordered rows;
  - malformed/PII/extra-key events return 400 and write no row;
  - `funnel_daily_aggregates` has only day/name/locale/variant/hits and no
    identifier values; `aeo_app` has select/insert/update, no delete; RLS
    enabled with zero policies.
- [x] **Step 2: Add the hosted preflight gate.** Implement
  `preflightRegister` and the `preflight` CLI command with exact exit codes
  and JSON shape; keep `validate`, `status`, and coverage behavior unchanged.
  Tests: committed register reports NOT READY with five blockers and exits 2;
  synthetic all-`met` register exits 0 `READY`; an observed row with an unmet
  prerequisite is REFUSED (exit 2, `prematureRows`); malformed register exits
  1; preflight never mutates the register.
- [x] **Step 3: Write the provisioning checklist and preflight usage** in
  `docs/runbooks/hosted-acceptance.md`, covering all five prerequisites with
  the supported owner/approver flows, private evidence, no-shortcut rules and
  the exact register fields to update only when truly satisfied. State that
  7.1 does not begin until preflight is `READY`.
- [x] **Step 4: Update Phase 7 rollout notes and verify.** Add the Phase 7
  section to the rollout runbook, run focused kit tests, typecheck, lint,
  text audit, build, full unit suite and CI (including the integration job that
  executes the disposable-branch test). Keep committed register at `0/6`;
  confirm `hosted-kit preflight` exits 2 and `status` still shows 0/6.
- [x] **Step 5: Merge and verify production.** Open the draft PR, wait for all
  required checks green and the integration test pass, merge, then verify the
  release receipt (READY alias, 125 shipped migrations, unchanged Worker
  schedules). Record the receipt. Do not start 7.1 or change Pulse state.

## 7.1 — Six hosted journeys (not started in 7.0)

Only after the user supplies the five prerequisites and updates the register
to `met`: run `hosted-kit preflight` (must be `READY`), exercise scan creation,
onboarding to Home, independent approval, delivery/outcome, designated-mailbox
receipt and confirmed test-mode payment; record dated `hosted-test` attempts
per row/locale/viewport or keep blocked with the exact missing prerequisite.
No live charge, customer data or unrelated mailbox access.

## 7.2–7.4 — Measurement, evidence-backed fixes and close

- 7.2: re-read `funnel_daily_aggregates`, activation cohort and monthly close
  after real traffic/time; label windows directional/incomparable where
  applicable.
- 7.3: fix only observed hosted failures or named friction; start from failing
  tests; confirm the reviewed bilingual merge on the isolated workspace.
- 7.4: dated comparison, hosted register, dead-end audit rerun, next
  recommendation; Pulse paused unless separately authorised.

## Verification commands

```bash
npx vitest run __tests__/scripts/hosted-acceptance-kit.test.ts
npm run typecheck
npm run lint
npm run audit:text
npm run test:unit -- --maxWorkers=3
npm run build
node scripts/acceptance/hosted-kit.mjs preflight
node scripts/acceptance/hosted-kit.mjs status
node scripts/release/receipt.mjs --app-sha <merge-sha> --pr <number> --scope ynwaforevers-projects
```

The integration test runs in the PR's `integration` job on its ephemeral Neon
branch (with 127 applied); a local `--config vitest.integration.config.ts` run
also needs `NEON_API_KEY`/the disposable-role authorization environment.
