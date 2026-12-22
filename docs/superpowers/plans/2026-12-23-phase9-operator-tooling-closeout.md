# Phase 9.0–9.2 implementation plan — operator tooling, guardrails and automatic closeout

Spec: [Phase 9 specification](../specs/2026-12-23-phase9-operator-tooling-closeout.md)
· Baseline: `main` at `c98a1842` (PR #389, Phase 8.0)

> **Execution status (23 December 2026).** The product owner approved Direction 1
> with the hosted evidence pass deferred and the pilot kept paused. This plan
> delivers **9.0 operator tooling**, **9.1 guardrails/decision policy** and the
> **automatic 9.2 evidence window and closeout runner**. No hosted-test attempt,
> pilot activation, provider spend, schedule change or migration occurs.

## Constraints

- No hosted register edit; committed register stays `0/6`, all rows `blocked`.
- No pilot config, provider key, collection, Worker/Vercel cron or schedule
  change; `PULSE_COLLECTION_PAUSED=1` remains the runtime stop.
- No migration, new product UI, feature flag, analytics event or customer
  data write.
- All operator output is read-only and secret-free; missing evidence never
  satisfies a widen requirement.
- Each PR: draft → all checks green → merge → production release receipt
  VERIFIED.

## Sequence

| Step | Scope | Exit evidence |
| --- | --- | --- |
| 9.0 | Operator snapshot/CLI + pure evaluator + read-only facts loader | unit/PGlite/CLI tests green; production snapshot `paused`/`pilot_not_configured` |
| 9.1 | Fixed closeout policy, stop precedence, no-auto-activation, DML-free and secret-free guardrails | full rule matrix and guard tests; runbook; review |
| 9.2 | Automatic daily GitHub Actions runner + optional read-only inputs | workflow-pinning tests; local no-input receipt; post-merge scheduled/manual run evidence |
| 9.3+ | Evidence-backed fixes / acting on `widen` | **not authorised in this PR** |

## 9.0 — Operator evidence console

**Files:**
- Modify: `lib/pulse/pilot/contract.ts` (extract `parsePilotWindow`; config parser reuses it)
- Add: `lib/operator/phase9.ts` (window derivation, pure evaluator, formatter, rule version)
- Add: `lib/operator/phase9-db.ts` (read-only aggregate fact loader)
- Add: `scripts/operator/phase9-operator.ts` (`status`/`closeout` CLI)
- Modify: `package.json` (`phase9:status`, `phase9:closeout`)

**Interfaces:**
- `parsePilotWindow(env)` → `{ok:true, window:{clientIds,startAt,startMs,endMs}}` or
  `{ok:false,reasons}`; requires only IDs + start, no provider key or enable flag.
- `deriveEvidenceWindow(env, now)` → `{state, startAt, endAt, closeoutDueAt,
  configReasons}`; `not_configured | scheduled | open | settling | closed`
  over 28 days + 24h grace.
- `evaluatePhase9({env, now, hosted, facts, friction, factsUnavailableReason})`
  → read-only snapshot with closed `outcome` (`paused|pending|widen|hold|stop`),
  requirement/stop/reason/action keys, window, hosted, pilot and friction summaries.
- `loadPhase9Facts(sql, window)` → SELECT-only aggregates: per-brand completed
  and summarized canonical run counts; collection/classification attempt and
  micro-USD cost totals; guard counters; friction hit/row totals.
- CLI: `node scripts/operator/phase9-operator.ts status|closeout [--json]
  [--hosted <path>] [--out <path>]`; exit 0 except closeout `stop` = 10 and
  usage = 1.

### Steps

- [x] **Step 1: Window parser and pure model.** Refactor `contract.ts` to
  export `parsePilotWindow` with the same id/start validators and error reason
  names; keep `parsePilotConfig` behaviour unchanged. Add `phase9.ts` constants
  (`ruleVersion`, 28-day window, 24h grace, 4 completed runs/brand, $25 cap),
  window state derivation, decision precedence, requirements and formatter.
- [x] **Step 2: Read-only facts loader.** Add `phase9-db.ts` using parameterized
  SELECTs only: runs/summaries per configured brand, attempt/cost/ceiling
  totals scoped to the two brands and window, six guard counters, friction
  aggregate. Account-bind every tenant query; return closed numeric facts and
  never throw raw DB details to output.
- [x] **Step 3: Operator CLI.** Add `scripts/operator/phase9-operator.ts` with
  `status` and `closeout`, hosted register validation/preflight via existing
  `hosted-kit.mjs`, optional read-only `DATABASE_URL`, deterministic JSON/text
  output, `--out` receipt writing, safe exit codes, and no database contact
  when no window is configured.

## 9.1 — Guardrails and decision policy

**Files:**
- Modify: `lib/operator/phase9.ts` (precedence + fail-closed rules if not
  already in 9.0)
- Add: `__tests__/operator/phase9.test.ts` (pure rule matrix)
- Add: `__tests__/operator/phase9-db.test.ts` (PGlite facts and read-only audit)
- Add: `__tests__/scripts/phase9-operator-cli.test.ts`

### Steps

- [x] **Step 4: Implement guardrails.** Pin rule version; verify stop
  precedence (`budget_exceeded`, all `guard_violation` families,
  `hosted_register_invalid`, `hosted_row_failed`) over pending/hold/widen;
  require every §3.3 requirement for `widen`; make missing facts/unknown cost
  fail to `hold`/`pending`; ensure no activation/widening side effects.
- [x] **Step 5: Prove the policy and privacy.** Test every window boundary
  millisecond, every outcome, each missing requirement, each stop reason,
  deterministic/secret-free output, and PGlite seeded facts for runs,
  summaries, costs, holds, guard counters and friction. Record all executed SQL
  and assert SELECT-only; confirm no write calls in the operator modules.

## 9.2 — Automatic evidence window and closeout runner

**Files:**
- Add: `.github/workflows/phase9-closeout.yml`
- Add: `__tests__/ci/phase9-closeout-workflow.test.ts`
- Add: `docs/runbooks/phase9-operator-closeout.md`
- Modify: `docs/runbooks/guided-operating-loop-rollout.md` (Phase 9 section)

### Steps

- [x] **Step 6: Scheduled read-only workflow.** Add daily `43 3 * * *` +
  `workflow_dispatch` workflow with `contents: read`, optional repo vars
  `PULSE_PILOT_START_AT` / `PULSE_PILOT_CLIENT_IDS` and optional secret
  `PHASE9_READ_DATABASE_URL`, running `closeout --out ...`, publishing job
  summary and uploading `phase9-closeout` artifact with `if: always()`.
  No push, deploy, PR, DB write or provider access.
- [x] **Step 7: Runbook and rollout record.** Document commands, snapshot/exit
  codes, exact widen requirements, stop reasons, fail-closed behavior, current
  production paused state, how the automatic workflow is configured later and
  that `widen` still requires separate approval; update rollout notes.
- [ ] **Step 8: Verification and release.** Run focused tests, `npm run
  typecheck`, `npm run lint`, `npm run audit:text`, full unit suite,
  production-mode fixture build, commit/push/open draft PR, wait all checks
  green, merge, verify production receipt (125 migrations, unchanged Worker
  schedules) and record the no-config automatic closeout decision.

## Verification commands

```powershell
npm run typecheck
npm run lint
npm run audit:text
npm run test:unit -- --maxWorkers=3
npm run build
npm run phase9:status -- --json
npm run phase9:closeout -- --json
node scripts/acceptance/hosted-kit.mjs preflight --json
```

The committed register must remain `0/6`; no pilot or hosted configuration is
supplied by this PR.
