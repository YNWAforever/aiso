# Phase 11.0 implementation plan — in-app weekly selection and dry run

Spec: [Phase 11 specification](../specs/2026-12-23-phase11-in-app-habit-loop.md)
· Baseline: `main` at `efba8ba6` (PR #391, Phase 10.0)

> **Execution status (23 December 2026).** Direction 1 is approved: in-app
> habit loop, email-ready. This PR implements **11.0 only**; Pulse remains
> paused and production email remains disabled. 11.1–11.4 are future work
> requiring separate approval.

## Constraints

- No migration, preference store, reminder ledger, UI, notification write,
  schedule, sender or email.
- No Pulse change; no hosted-test attempt; committed hosted register stays
  `0/6`.
- 11.0 selection/CLI is pure/read-only: no DB, network or file writes.
- Each PR: draft → all checks green → merge → production receipt VERIFIED.

## Sequence

| Step | Scope | Exit evidence |
| --- | --- | --- |
| 11.0 | Spec/plan/runbook; separate in-app eligibility contract; pure weekly selector; read-only dry-run CLI + synthetic fixture; tests | deterministic candidates/skips; no-write/no-sender source proof; full gates and receipt |
| 11.1 | Preference + ledger migration and atomic reservation | explicit migration approval; PGlite/Neon concurrency and tenant tests |
| 11.2 | Settings preferences + weekly in-app digest UI | bilingual responsive tests; default-off flag; no email |
| 11.3 | Monthly-close + approval/delivery in-app nudges | shared ledger/preferences; state suppression tests |
| 11.4 | Lifecycle measurement and email go/no-go receipt | dated metrics; no auto email |

## 11.0 — files

- Add: `docs/superpowers/specs/2026-12-23-phase11-in-app-habit-loop.md`
- Add: `docs/superpowers/plans/2026-12-23-phase11-in-app-habit-loop.md`
- Add: `docs/runbooks/phase11-in-app-digest.md`
- Add: `lib/lifecycle/in-app.ts`
- Add: `lib/lifecycle/weekly-selection.ts`
- Add: `lib/lifecycle/weekly-dry-run.ts`
- Add: `scripts/lifecycle/phase11-weekly-dry-run.ts`
- Add: `__tests__/lifecycle/weekly-selection.test.ts`
- Add: `__tests__/lifecycle/weekly-dry-run.test.ts`
- Add: `__tests__/scripts/phase11-weekly-dry-run-cli.test.ts`
- Add: `tests/fixtures/phase11-weekly-dry-run.json`
- Modify: `lib/lifecycle/contract.ts` (export UTC week key; accept shared
  touchpoint-preference shape)
- Modify: `lib/lifecycle/copy.ts` (export existing display-label validator for
  reuse)
- Modify: `package.json` (`lifecycle:weekly-dry-run`)
- Modify: `.env.example` (`FEATURE_LIFECYCLE_INAPP=0`, separate from email)
- Modify: `docs/runbooks/guided-operating-loop-rollout.md` (Phase 11.0 section)

## Interfaces

- `LIFECYCLE_IN_APP_FLAG = 'FEATURE_LIFECYCLE_INAPP'`;
  `isLifecycleInAppMasterEnabled(env)` true only for exact `'1'`.
- `DEFAULT_LIFECYCLE_IN_APP_PREFERENCES`: `inAppEnabled` and all four
  touchpoints false, `locale: null`.
- `lifecycleInAppDecision({touchpoint, recipient})` → `{allowed, reason}` with
  closed reasons (`allowed`, `recipient_inactive`, `preference_missing`,
  `inapp_disabled`, `touchpoint_disabled`, `locale_unsupported`, `suppressed`).
- `isAllowedLifecycleInAppHref(href, locale)` validates the Phase 10 base route
  and at most one simple `#[A-Za-z][A-Za-z0-9_-]{0,63}` anchor.
- `lifecycleUtcWeekKey(nowMs)` → validated UTC ISO week (`YYYY-Www`).
- `selectWeeklyNextMove({recipient, brands, nowMs, alreadyReservedScopeKeys})`
  → deterministic status/reason, candidate or null, brand assessments.
- `runWeeklyDryRun(input, {now?})` → deterministic JSON snapshot;
  `formatWeeklyDryRun(snapshot)` → readable text.
- CLI: `node scripts/lifecycle/phase11-weekly-dry-run.ts --input <file>
  [--json] [--now <ISO>]`, read-only, exit 0 report / 1 invalid input.

## Steps

- [x] **Step 1: Spec, plan and runbook.** Record Direction 1 boundaries,
  account-vs-brand rule, existing Home source of truth, cadence scope,
  state cancellation, in-app anchors, phase table and no-write guardrails.
- [x] **Step 2: In-app contract.** Add separate default-off flag/preferences,
  fail-closed recipient decision, in-app href validator and reusable UTC ISO
  week key.
- [x] **Step 3: Weekly selector.** Implement portfolio-order selection,
  deterministic brand tie-break, closed eligibility/action exclusions,
  reserved-scope check, normalized outputs and full brand assessments.
- [x] **Step 4: Dry-run CLI and fixture.** Implement read-only parser/runner,
  JSON/text formatter, explicit fixture snapshot, package script, env note and
  operator runbook.
- [x] **Step 5: Tests.** Cover eligibility matrix, action kinds, label/href
  safety, locale/href match, portfolio order/tie-break, state cancellation,
  duplicate/invalid inputs, week boundaries, reserved-scope anti-bypass,
  deterministic dry-run output, CLI output/errors and source boundaries.
- [ ] **Step 6: Verification and release.** Run focused tests, typecheck, lint,
  text audit, full unit suite, production fixture build; commit/push/open
  draft PR; wait checks green; merge; verify production receipt (125
  migrations, unchanged Worker schedules), hosted register `0/6`, Pulse paused.

## Verification commands

```powershell
npx vitest run __tests__/lifecycle __tests__/scripts/phase11-weekly-dry-run-cli.test.ts
npm run typecheck
npm run lint
npm run audit:text
npm run test:unit -- --maxWorkers=3
npm run build
npm run lifecycle:weekly-dry-run -- --input tests/fixtures/phase11-weekly-dry-run.json --json
```
