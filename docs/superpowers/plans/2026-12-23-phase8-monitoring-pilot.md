# Phase 8.0 implementation plan — bounded monitoring pilot guard

Spec: [Phase 8 specification](../specs/2026-12-23-phase8-monitoring-pilot.md)
· Baseline: `main` at `426b6d34` (PR #388, Phase 7.0)

> **Execution status (23 December 2026).** The product owner approved
> Direction 1 with **two internal test brands, 8 questions, Gemini Flash only
> and a $25 total budget over four weeks**. This plan covers **8.0 only**:
> contract, default-off fail-closed guard, hard budget, stop path, preflight
> and tests. Pulse stays paused; no collection starts, no Worker schedule
> changes, no migration and no provider spend happen in 8.0.

## Constraints (apply to every PR)

- No new destination, UI, presentation flag, analytics event, migration or
  dependency. Migration 127 remains latest.
- Pulse scheduled collection stays paused: no Worker deploy or cron edit, no
  `/api/cron/pulse` trigger, no real provider request in tests.
- No production customer data writes; no guessed internal brand UUIDs; the
  exact two IDs arrive only through operator configuration.
- Existing behavior with no pilot variables and pause unset must remain
  byte-for-byte equivalent; all new restrictions live behind the gate.
- Each PR: draft, all required checks green, merge, then verify the production
  release receipt (READY alias, recorded migrations, unchanged Worker
  schedules).

## Sequence

| Step | Scope | Depends on | Exit evidence |
| --- | --- | --- | --- |
| 8.0 | This spec + plan; contract/gate; provider guard; attempt-ledger hard budget; entry-point enforcement; preflight; runbook; tests | — | all gates green; receipt VERIFIED; Pulse paused; preflight NOT READY in prod; no spend |
| 8.1 | One controlled canonical week using supplied brand IDs/start/key | 8.0 merged + config supplied + preflight READY | dated coverage/cost/failure/summary report ≤ $25 |
| 8.2 | Bounded cohort-only schedule for the fixed remaining window | 8.1 evidence + scheduling approval | weekly reports; automatic window end |
| 8.3 | Evaluate and close | 8.2 completed/stopped | dated recommendation and cleanup proof |

## 8.0 — Guard, hard budget, stop path and readiness

**Files:**
- Add: `docs/superpowers/specs/2026-12-23-phase8-monitoring-pilot.md`
- Add: `docs/superpowers/plans/2026-12-23-phase8-monitoring-pilot.md`
- Add: `lib/pulse/pilot/contract.ts` (constants, config parsing, manifest shape)
- Add: `lib/pulse/pilot/gate.ts` (execution gate, provider decision, analysis model)
- Add: `lib/pulse/pilot/math.ts` (pure integer micro-USD budget arithmetic)
- Add: `lib/pulse/pilot/budget.ts` (read-only budget position for due/preflight/tests)
- Add: `lib/pulse/pilot/readiness.ts` (pure readiness evaluator)
- Add: `scripts/pulse/pilot-preflight.ts` (read-only CLI, `--json`)
- Add: `docs/runbooks/pulse-monitoring-pilot.md`
- Add: `__tests__/api/pulse-pilot-routes.test.ts`
- Add: `__tests__/lib/pulse-pilot-gate.test.ts`
- Add: `__tests__/lib/pulse-pilot-runtime.test.ts`
- Add: `__tests__/pulse/pilot-budget.test.ts` (PGlite, real tables/SQL)
- Add: `__tests__/scripts/pulse-pilot-preflight.test.ts`
- Add: `__tests__/integration/pulse-pilot-budget.test.ts` (disposable Neon
  concurrency proof, skipped outside the integration harness)
- Modify: `lib/openrouter.ts` (pulse-label provider decision, dedicated key)
- Modify: `lib/pulse/analysis.ts` (pilot classifier model)
- Modify: `lib/pulse/runs/store.ts` (run creation gate + pilot claim query)
- Modify: `lib/pulse/runs/classification.ts` (pilot classification claim)
- Modify: `lib/pulse/runs/worker.ts` (blocked short-circuit, pilot init/refresh)
- Modify: `lib/pulse/runs/service.ts` (pilot item/chunk scope, no web/AIO/outreach)
- Modify: `lib/pulse/runs/queue.ts` (cohort filters, due-ness under pilot)
- Modify: `lib/pulse/schedule.ts` (optional cohort + max-question filter)
- Modify: `lib/pulse/runs/cron.ts` (no repair sweep/cursor leak under pilot)
- Modify: `lib/pulse/runs/continuation.ts` (gate/cohort/purpose checks)
- Modify: `lib/pulse/runs/user-dispatch.ts` (gate, pilot variants)
- Modify: `lib/pulse/recheck/service.ts` (block recheck creation under gate)
- Modify: `app/api/cron/pulse/route.ts` (blocked response, active ledger only)
- Modify: `app/api/pulse/run/route.ts` (blocked response, cohort, no legacy producer)
- Modify: `lib/pulse/runs/user-access.ts` and work operations route status maps
- Modify: `.env.example` (document pause as hard stop and pilot variables)

### Interfaces

- `pulseExecutionGate(env?, now?)`:
  `{state:'unrestricted'} | {state:'pilot'; clientIds:[string,string];
  startAt:string; endAt:string; startMs:number; endMs:number} |
  {state:'blocked'; code:'PULSE_COLLECTION_PAUSED'|'PULSE_PILOT_CONFIG_INVALID'|
  'PULSE_PILOT_LEDGER_REQUIRED'|'PULSE_PILOT_NOT_STARTED'|'PULSE_PILOT_ENDED'}`.
- `pulseProviderDecision(label, model, webSearch, env?)`:
  non-pulse labels unaffected; blocked pulse labels deny before `fetch`;
  pilot pulse labels allow only `PILOT_MODEL` + `webSearch=false` + dedicated
  key.
- Budget constants: `$25`, collection ceiling `$0.30`, classification ceiling
  `$0.05`, 2 brands, 8 questions, 28 days, max question snapshot 4000 chars.
  Committed USD uses positive reported cost else the relevant ceiling.
- `readPilotBudget(sql, pilot)` returns integer micro-USD totals, committed
  USD, remaining USD and collection/classification slots for read-only use.
- Pilot claim SQL: transaction `[pg_advisory_xact_lock(...), run lock,
  interrupted cleanup, claim CTE with budget slots]` for collection and
  classification respectively; no schema/migration change.
- `evaluatePilotReadiness({gate, flag, env, cohort, budget, now})` returns
  `{ready, blockers[], notes[], budget}` with closed blocker codes.

### Steps

- [x] **Step 1: Contract and gate.** Implement strict env parsing
  (`contract.ts`) and the gate/precedence table (`gate.ts`). Cover every
  state, boundary instant, invalid shape, partial config, pause precedence,
  key distinctness and ledger flag. Keep modules free of `@/` imports so the
  Node CLI can import them.
- [x] **Step 2: Provider boundary.** Add the pulse-label provider decision to
  `lib/openrouter.ts` and pilot classifier model/key to
  `lib/pulse/analysis.ts`. Ensure blocked pulse labels throw before `fetch`;
  pilot calls reject non-Gemini models or `webSearch`; non-pulse labels are
  untouched. Unit-test fetch denial and the dedicated Authorization header.
- [x] **Step 3: Attempt-ledger budget.** Implement the pilot collection claim
  in `store.ts`, pilot classification claim in `classification.ts`, and the
  read-only position helper. Add PGlite schema covering the real ledger tables
  and prove: cohort/purpose/model/manifest/question limits; slot admission
  before egress; unknown/zero cost holds; positive cost settlement; retries
  and classification share $25; boundary admission; exhaustion stops claims;
  pause blocks. Add the disposable-Neon concurrency test asserting committed
  ceilings never exceed $25 across simultaneous claims for both brands.
- [x] **Step 4: Entry points.** Enforce the gate at cron, producer, worker,
  run creation, queue/continuation, user dispatch, visibility and recheck
  creation. Under pilot, filter candidate/inventory queries to the cohort and
  canonical purpose, pin the pilot manifest, skip outreach page-check sweeps,
  and make `hasDueItems` false when the budget has no slot. Map new guard
  errors to truthful HTTP statuses (503 for pause/config, 403 for out-of-scope
  cohort, 400 for bad config input).
- [x] **Step 5: Preflight, CLI, docs.** Implement the pure readiness evaluator,
  read-only CLI and `package.json` script `pulse:pilot:preflight`. Document
  the approved terms, configuration, activation prerequisites, budget
  accounting and stop path in the new runbook and `.env.example`. Update the
  rollout runbook/Pulse pause wording to state that pause is now a hard stop.
- [ ] **Step 6: Verification and release.** Run focused tests, `npm run
  typecheck`, `npm run lint`, `npm run audit:text`, full unit suite,
  production-mode `npm run build` with fixture env, PGlite tests and CI
  (including the integration job). Commit only intended files (exclude
  `debug.log`), push `codex/phase8-pilot-guard`, open draft PR, wait for every
  required check to pass, merge, then verify the production receipt with the
  merge SHA and PR number. Confirm Worker schedules still exclude Pulse and
  production preflight reports NOT READY with no pilot config.

## 8.1–8.3 — Not executed in 8.0

- **8.1:** After explicit configuration and deployment of the two internal
  brand UUIDs, 28-day start and dedicated key with provider cap, preflight
  must report READY. Exercise one canonical week for both brands, then report
  coverage, per-attempt cost/held cost, failure reasons, and weekly summary
  truthfulness from read-only queries. Never raise the budget or widen the
  cohort inside 8.1.
- **8.2:** Only after 8.1 evidence supports it and a separate scheduling
  approval, enable a cohort-scoped schedule for the fixed window; collect
  weekly read-only reports; stop automatically at `endAt`.
- **8.3:** Compare results against the approved terms, recommend widen or
  pause, confirm no schedule or config remains that could resume normal
  collection, and record the dated closeout.

## Verification commands

```powershell
npm run typecheck
npm run lint
npm run audit:text
npm run test:unit -- --maxWorkers=3
npm run build
```

CI runs the disposable-Neon integration job. Production verification uses:

```powershell
node scripts/release/receipt.mjs --app-sha <merge-sha> --pr <number> --scope ynwaforevers-projects
```
