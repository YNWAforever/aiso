# Phase 12 Implementation Plan — Lifecycle proof and go/no-go

**Goal:** Turn the existing in-app reminder ledger into a dated, read-only
receipt with fixed thresholds and a fail-closed `hold / widen / retire`
decision, without activating any feature or adding a migration.

**Architecture:** `lib/lifecycle/proof.ts` is a pure closed-vocabulary
evaluator and formatter. `lib/lifecycle/proof-db.ts` is a SELECT-only aggregate
loader over `lifecycle_reminders`, `lifecycle_preferences` and `profiles`.
`scripts/lifecycle/receipt.ts` is the operator CLI. No runtime route or UI
imports the receipt.

**Tech stack:** Node 24, TypeScript, Neon serverless SQL, PGlite, Vitest.

**Spec:** [Phase 12 spec](../specs/2026-12-24-phase12-lifecycle-proof.md)

## Global constraints

- `FEATURE_LIFECYCLE_INAPP` and `FEATURE_LIFECYCLE_EMAIL` stay off in
  production; Pulse stays paused; hosted acceptance stays `0/6`.
- 12.0 only: no cohort gate/activation (12.1), no scheduled receipt, no
  migration, no write to lifecycle tables, no email/sender/schedule change.
- Thresholds and precedence are fixed by the spec (`2026-12-24.v1`), not env
  or arguments.
- Output contains aggregates and caller-supplied scope only; never print a
  connection string, SQL text, raw database error, prompt text or row.

## Review focus

- Exact boundary arithmetic: 19 delivered → hold; 20 delivered with 30%
  dismissed / 20% disabled / 20% actioned → widen; 30%+1 dismissal or 20%+1
  currently disabled → retire; small sample never retires.
- Window `[since, until)`, open window (`until > now`) and account scope
  boundaries; malformed facts or broken count invariants fail closed.
- `cadenceViolations` uses all-time rows in scopes touched by the window
  (weekly 1, monthly 4, work nudge 2) and never counts scopes outside it.
- Every loader statement is SELECT-only; medians, distinct reached recipients
  and current eligibility are computed in SQL against real queries.
- Missing `DATABASE_URL`/query failure produce a hold receipt, exit 0 and no
  secret leakage; usage errors exit 1.

## 12.0a — Pure receipt contract

- [ ] Add `lib/lifecycle/proof.ts`: schema/rule constants, fixed threshold
  constants, snapshot/count/reason types, `emptyLifecycleProofCounts`,
  `evaluateLifecycleProof` and `formatLifecycleProof`.
- [ ] Validate every count/median and the invariants in spec §4; any invalid
  facts become `facts_unavailable`/`invalid_facts` hold.
- [ ] Implement spec §5 precedence, per-touchpoint and aggregate outcomes,
  sorted reason sets and closed `nextActions`.
- [ ] Add `__tests__/lifecycle/proof.test.ts` covering all thresholds and
  boundaries (strict `>`/`<`), small-sample non-retirement, integrity guard,
  window open/invalid, unavailable/invalid facts, aggregate precedence and
  deterministic formatter output.

## 12.0b — Read-only ledger loader

- [ ] Add `lib/lifecycle/proof-db.ts` with injected SQL function type and
  `loadLifecycleProofFacts(sql, { since, until, nowMs, accountIds })`.
- [ ] Per-touchpoint count/median query over window rows; reached/current
  eligibility join over `lifecycle_preferences`/`profiles`; cadence scope query
  joining all rows for scopes present in the window and comparing to
  `LIFECYCLE_CADENCE.maxPerPeriod`.
- [ ] Always return all four touchpoints (zeros when absent); validate every
  returned aggregate; no row-level data returned.
- [ ] Add `__tests__/lifecycle/proof-db.test.ts` with PGlite schema, window
  inclusion/exclusion, state counts, medians, distinct recipients, disabled
  eligibility variants, account scope, boundary-spanning cadence violations,
  and a query-text assertion that every statement is SELECT/WITH only.

## 12.0c — Operator CLI and docs

- [ ] Add `scripts/lifecycle/receipt.ts` and package script
  `lifecycle:receipt` (`node --env-file-if-exists=.env.local
  scripts/lifecycle/receipt.ts`): parse `--since`, `--until`,
  repeatable `--account`, `--json`, `--out`; validate timestamps/UUID/180-day
  window; call loader with `DATABASE_URL` via `neon`; map missing URL/query
  failure to `database_url_missing`/`query_failed` hold receipts; exit 0/1 as
  specified.
- [ ] Add `__tests__/scripts/lifecycle-receipt-cli.test.ts`: help, usage errors
  (missing/reversed/oversized window, bad UUID, unknown arg), missing-DB hold
  snapshot, open-window hold, `--json`/`--out` behavior and no secret echo.
- [ ] Add runbook `docs/runbooks/phase12-lifecycle-proof.md`, Phase 12 section
  in `docs/runbooks/guided-operating-loop-rollout.md`, and PR body notes.

## 12.0d — Verification and release

- [ ] Add disposable-Neon integration
  `__tests__/integration/lifecycle-proof.test.ts` seeding an isolated account
  and asserting loader counts/medians against `TEST_DATABASE_URL`.
- [ ] Run focused lifecycle/CLI tests, `npm run typecheck`, `npm run lint`,
  `npm run audit:text`, full unit suite, production-mode build and any
  affected Playwright suites (no UI change expected).
- [ ] Commit intended files only, push branch, open draft PR through the
  GitHub connector, wait for all 13 checks and aggregate gate green.
- [ ] Merge at tested head; verify release receipt VERIFIED with 128 shipped
  migrations and unchanged Worker schedules; confirm production
  `lifecycle:receipt` returns `hold` with zero facts, all lifecycle routes
  remain 404, lifecycle email disabled and Phase 9 paused `0/6`.
