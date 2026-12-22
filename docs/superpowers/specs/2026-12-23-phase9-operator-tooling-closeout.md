# AISO Phase 9 — Operator tooling, guardrails and automatic closeout

**Design for implementation · 23 December 2026**

Related: [Phase 8 specification](2026-12-23-phase8-monitoring-pilot.md) ·
[Phase 8 plan](../plans/2026-12-23-phase8-monitoring-pilot.md) ·
[Phase 7 specification](2026-12-22-phase7-hosted-readiness.md) ·
[Phase 6 closeout](../../ux/phase6-closeout.md) ·
[hosted acceptance register](../../ux/phase6-hosted-acceptance.json) ·
[hosted acceptance runbook](../../runbooks/hosted-acceptance.md) ·
[pilot runbook](../../runbooks/pulse-monitoring-pilot.md) ·
[Phase 9 operator runbook](../../runbooks/phase9-operator-closeout.md)

Baseline: `main` at `c98a1842b27c2f15d8cbf89f4a2152408b82e147` (PR #389,
Phase 8.0). Production receipt VERIFIED: deployment
`dpl_6WvBEN4ajNR3qqBW7EPiQd4SM683` READY on `aiso-kappa.vercel.app`, all 125
shipped migrations recorded (migration 127 latest), Worker schedules
`0 9 * * *`, `17 16 * * *`, `47 7 * * 1` unchanged and **Pulse collection
paused**. Hosted acceptance remains **0/6 observed**, all rows blocked by the
same five unmet prerequisites. No hosted evidence pass was performed.

## 1. Why this phase exists

Phase 8.0 shipped the bounded pilot contract, default-off execution gate,
$25 budget reservation and stop path. Nothing outside that guard gives an
operator one truthful view of:

- the committed hosted acceptance register and its prerequisites;
- whether a pilot evidence window is configured, running, settling or closed;
- what the pilot consumed and produced, without reading customer content;
- whether a closeout decision should be **paused**, **pending**, **hold**,
  **stop** or **widen**, and why.

Without this tooling, the six hosted rows and 8.1–8.3 evidence would be
collected and interpreted by hand, and a closeout could drift into an ad hoc
judgement. The product owner approved Direction 1 with two explicit limits:

1. **Do not do the hosted evidence pass yet.** The register stays `0/6`; no
   test owner, approver, mailbox, Stripe test-mode or scan-target exercise is
   run in this phase.
2. **Keep the pilot paused.** No collection config, provider key, Worker
   schedule or spend is enabled.

The deliverable is therefore the operator layer and the automatic closeout
machinery, proven with fixtures and real database reads where possible while
remaining inert in production.

## 2. Goals and non-goals

**Goals (9.0–9.2)**

- A read-only **operator console** (`phase9:status`) that composes the hosted
  register, pilot evidence window, durable pilot/budget facts, friction
  aggregate totals and the closeout decision into one closed-vocabulary JSON
  or text report.
- A documented **decision contract** with fixed thresholds, precedence and
  fail-closed behaviour, implemented as a pure evaluator and covered by a full
  rule matrix.
- An **automatic evidence window and closeout runner**:
  - the 28-day pilot window plus a fixed 24-hour settlement grace are derived
    from the approved pilot start and brand IDs;
  - a scheduled read-only GitHub Actions workflow runs the evaluator daily,
    records the decision as a job summary and uploads a JSON receipt artifact;
  - the workflow never activates, widens or modifies anything.
- Guardrails: no writes to the database, register, environment, schedules or
  repository; no secrets in output; missing evidence can never pass as a
  requirement; a hard guard failure returns `stop` and fails the scheduled job
  for attention.

**Non-goals**

- **No hosted evidence pass, no hosted-test attempts and no register edits.**
  The committed register remains `0/6`, all rows `blocked`.
- **No pilot activation, collection, provider call, dashboard credentials or
  Worker/Vercel schedule change.** `PULSE_COLLECTION_PAUSED=1` and the Phase 8
  guard remain the runtime authority.
- **No automatic widening or start.** The closeout decision is an evidence
  verdict only; acting on `widen` requires a separate explicit approval and
  configuration change.
- No new customer-facing UI, destination, feature flag, analytics event,
  provider, or migration. Reuse the existing tables from Phase 8 and the
  committed register from Phase 6.
- No real customer data in outputs: aggregate counts, closed status codes,
  dates and prerequisite/row ids only. No prompt text, answers, emails,
  provider keys, connection strings or raw database errors.

## 3. Evidence window and automatic decision contract

### 3.1 Window derivation

The evidence window is defined only by the non-secret pilot configuration
`PULSE_PILOT_START_AT` and `PULSE_PILOT_CLIENT_IDS` (two distinct client
UUIDs, valid UTC start). It does **not** require the provider key and does not
enable anything. Invalid or one-sided configuration is reported as
`not_configured` with closed config reasons; it never becomes a window.

With `start` a valid UTC instant:

| Instant | Window state | Meaning |
| --- | --- | --- |
| `start` unknown/invalid | `not_configured` | No evidence window exists; pilot must remain paused. |
| `now < start` | `scheduled` | Approved 28-day window has not opened. |
| `start <= now < start + 28 days` | `open` | The only interval in which pilot collection is allowed by the Phase 8 gate. |
| `start + 28 days <= now < start + 28 days + 24 hours` | `settling` | Collection is already blocked (`PULSE_PILOT_ENDED`); 24-hour grace lets in-flight/committed attempts settle. |
| `now >= start + 28 days + 24 hours` | `closed` | Closeout is due; the automatic decision evaluates evidence. |

`closeoutDueAt = start + 28 days + 24 hours`. Constants are fixed in code and
part of a pinned `ruleVersion` (`2026-12-23.v1`). Changing a threshold or
policy requires a new rule version and updated tests.

### 3.2 Decision precedence and outcomes

The evaluator returns one closed outcome, applied in this order:

1. **`paused`** — no valid evidence window is configured. Reasons are
   `pilot_not_configured` or `pilot_window_invalid:<config-reason>`. No
   evidence requirements can pass.
2. **`stop`** — a configured window has a hard guard/evidence failure:
   - `budget_exceeded`: committed pilot USD is above the `$25` cap (25,000,000
     micro-USD);
   - `guard_violation`: any non-cohort attempt in the window, any attempt for a
     pilot brand outside a canonical run, any non-Gemini/non-`google/gemini-3.8-flash`
     item attempt, any attempt for a pilot brand during the post-window grace,
     any non-canonical pilot run created in the window, or any non-compliant
     manifest in a pilot canonical run created in the window;
   - `hosted_register_invalid`: the committed register is invalid or contains
     premature observed rows while prerequisites are unmet;
   - `hosted_row_failed`: any row is `observed-fail` or has a failing
     locale × viewport cell in its latest attempts.
   `stop` is reported as soon as facts are available, including while the
   window is still open or settling.
3. **`pending`** — a valid configured window is `scheduled`, `open` or
   `settling` and no hard stop applies. `closeoutDue: false`. No widening is
   possible yet.
4. **`widen`** — window is `closed`, facts are available and **every**
   requirement in §3.3 is true.
5. **`hold`** — window is `closed` and at least one requirement is unmet or
   evidence is unavailable. This is the fail-closed closeout decision: no
   widening, pilot remains paused, missing requirement keys are listed.

`closeoutDue` is true only when the window is `closed`. `stop` takes
precedence over `pending`, `hold` and `widen`.

### 3.3 Widen requirements (all required, closed keys)

| Key | Condition |
| --- | --- |
| `hosted_register_valid` | `validateRegister` passes for the committed register. |
| `hosted_prerequisites_met` | Hosted preflight is `valid`, `ok` and `ready` (all five prerequisites `met`, no premature rows). |
| `hosted_rows_observed_pass` | All 6 hosted rows are `observed-pass` with no failed rows. |
| `hosted_coverage_complete` | All 6 rows have all 4 locale × viewport cells (`en`/`zh-HK` × desktop/mobile) covered by latest passing attempts. |
| `pilot_runs_complete` | Both configured brands each have at least 4 `completed` canonical runs created inside `[start, end)`. |
| `pilot_summaries_complete` | Both brands have at least 4 canonical runs with a platform-null `pulse_weekly_summary` row, and summaries cover every completed canonical run. |
| `pilot_attempt_evidence` | At least one collection attempt and one classification attempt exist for the window. |
| `pilot_cost_evidence` | At least one positive collection-reported cost and one positive classification usage cost exist (proof provider cost accounting is active). |
| `pilot_no_guard_violations` | Every guard counter from §3.2 is zero. |
| `pilot_within_budget` | Committed micro-USD ≤ 25,000,000. |

### 3.4 Evidence facts (read-only aggregate queries)

All values are derived from existing tables for the configured two brands and
window only:

- **Runs per brand** (`pulse_runs` + `clients` + `pulse_weekly_summary`):
  completed canonical runs created in `[start, end)`, and summarized runs.
- **Attempts/budget** (`pulse_item_attempts`, `pulse_classification_attempts`):
  counts, positive reported cost rounded up to micro-USD, and ceiling holds for
  missing/zero costs (same calculation as Phase 8; committed =
  collection known/held + classification known/held).
- **Guard counters**:
  - `nonCohortAttempts`: collection/classification attempts in the window
    whose `client_id` is not one of the configured pair;
  - `nonCanonicalAttempts`: pilot-brand attempts in the window whose run
    purpose is not `canonical`;
  - `nonGeminiAttempts`: pilot-brand attempts in the window whose item is not
    `gemini-flash` / `google/gemini-3.8-flash`;
  - `postWindowAttempts`: pilot-brand attempts started in the 24-hour grace
    `[end, closeoutDue)`;
  - `nonCanonicalRuns`: pilot-brand runs created in the window with purpose
    other than `canonical`;
  - `manifestViolations`: pilot canonical runs created in the window whose
    manifest is not 1–8 valid Gemini Flash question items.
- **Friction observation** (`funnel_daily_aggregates`): total accepted hits and
  row count across UTC days overlapping the window. This is reported as
  observational context and is **not** a widen requirement.
- Pilot-brand aggregates are account-bound and parameterized; guard counters
  are aggregate counts across all clients in the window and return counts only.
  A failed facts query marks facts unavailable; it can never satisfy a
  requirement.

### 3.5 Hosted facts

The register is loaded from `docs/ux/phase6-hosted-acceptance.json` (or an
explicit `--hosted` path) using the existing hosted kit validation,
preflight and status functions. Facts contain only `valid`, `ready`,
`observed`, `total`, `fullyCovered`, `failedRows[]`, `blockers[]` (ids only)
and `prematureRows[]`. No register content is changed.

## 4. Operator console and CLI (9.0)

Library: `lib/operator/phase9.ts` (pure window/evaluator/formatter) and
`lib/operator/phase9-db.ts` (read-only aggregate fact loader). The CLI
`scripts/operator/phase9-operator.ts` is the operator surface:

```powershell
npm run phase9:status -- --json
npm run phase9:closeout -- --json
npm run phase9:closeout -- --out artifacts/phase9/closeout.json
```

Flags: `--json`, `--hosted <path>`, `--out <path>` (closeout/write only the
explicit file), `--help`. Default textual output is a short human summary of
the same snapshot. The snapshot contains:

- `schemaVersion`, `ruleVersion`, `generatedAt`, `readOnly: true`;
- `outcome`, `closeoutDue`, `reasons`, `stopReasons`, `missingRequirements`,
  `nextActions` (all closed vocabularies);
- `window` (`state`, start/end/closeoutDueAt, config reasons);
- `hosted` (the facts in §3.5);
- `pilot` (`available: false` with a closed `reason`, or
  counts/costs/brand run counts/guard counters/committed/budget);
- `friction` (`available`, `totalHits`, `rows` or unavailable reason).

Exit codes:

- `0` for any produced decision except `stop` (`paused`, `pending`, `hold`,
  `widen`) and for `status`;
- `10` for `closeout` when the decision is `stop` (scheduled job fails to
  attract attention while still uploading the receipt);
- `1` for invalid usage or an unexpected CLI failure.

The CLI never reads a mailbox, calls a provider, mutates the register, writes
the database or edits environment/schedule files. With no configured window
it does not contact the database at all.

## 5. Guardrails (9.1)

1. **No auto-activation:** neither the evaluator nor the workflow can enable
   the pilot, extend the window, alter budget terms or change a schedule.
   Acting on `widen` is a separate human-approved change.
2. **Fail closed:** missing facts, unknown cost, invalid register, missing
   prerequisites, incomplete coverage and missing brand/run evidence produce
   `hold` (or `paused` before a window); they never produce `widen`.
3. **Stop precedence:** guard violations, overspend and failed hosted evidence
   produce `stop` even if all other requirements would pass.
4. **Window expiry remains hard:** Phase 8 `pulseExecutionGate` already blocks
   collection at `start + 28 days` (`PULSE_PILOT_ENDED`); the decision layer
   adds no override and no top-up.
5. **Read-only and least privilege:** workflow permissions are
   `contents: read`; the optional database secret is a read-only operator
   connection (`PHASE9_READ_DATABASE_URL`); queries contain only `SELECT`.
   No write API, deployment CLI or Worker command is invoked.
6. **Secret-free output:** no provider key, connection string, raw
   error/body, prompt, answer, email or register continuation is emitted.
   Configuration reasons and blocker identifiers are closed codes only.
7. **Pilot paused:** `PULSE_COLLECTION_PAUSED=1` remains the deployed pause
   state; no hosted evidence pass is performed; committed register stays `0/6`.

## 6. Automatic evidence window and closeout (9.2)

`.github/workflows/phase9-closeout.yml` runs automatically:

- `schedule: cron '43 3 * * *'` (daily 03:43 UTC) and `workflow_dispatch`;
- `permissions: contents: read`, concurrency group `phase9-closeout`;
- optional inputs with no values required today:
  - repository variables `PULSE_PILOT_START_AT` and
    `PULSE_PILOT_CLIENT_IDS` (non-secret; unset until activation is approved);
  - secret `PHASE9_READ_DATABASE_URL` (read-only operator connection; unset
    until evidence exists).
- When inputs are unset, the workflow evaluates cleanly to `paused` with
  `pilot_not_configured`, writes the JSON receipt and job summary, and
  exits `0`. It does not fail, query a database or invent evidence.
- When the window variables and read-only connection are configured, each
  daily run evaluates the window automatically: `pending` through the window
  and settlement day, then `hold`/`widen`/`stop` at closeout. `stop` exits `10`
  so the workflow run fails visibly; artifact upload and summary run with
  `if: always()`.
- Artifact: `phase9-closeout` containing `closeout.json` and `closeout.log`;
  the JSON includes `ruleVersion`, `generatedAt`, `window`, `hosted`,
  `pilot`, `friction`, `outcome`, `missingRequirements`, `stopReasons`,
  `reasons` and `nextActions`.

The workflow only reads the repository, the committed register and optional
read-only DB aggregates. It cannot merge, deploy, comment, commit or change
the pilot.

## 7. Phased delivery

| PR | Scope | Depends on | Exit evidence |
| --- | --- | --- | --- |
| **9.0 Operator evidence console** (this) | `parsePilotWindow` refactor; pure `lib/operator/phase9.ts` window/evaluator/formatter; read-only `phase9-db.ts`; CLI `phase9:status`/`phase9:closeout` | — | unit/PGlite/CLI suites green; snapshot `outcome: paused`, `pilot_not_configured` in the current no-config state; hosted register unchanged `0/6` |
| **9.1 Guardrails & decision contract** (this) | Fixed thresholds/rule version; stop precedence; fail-closed missing-evidence behavior; no auto-activation; read-only/permission tests; runbook | 9.0 | full rule matrix including boundary times, every stop/missing reason, no-secret test, DML-free source/query audit, signed-off runbook |
| **9.2 Automatic window & closeout** (this) | Scheduled read-only `.github/workflows/phase9-closeout.yml`; receipt/summary artifact; optional repo vars/read-only DB secret; docs for activation-time setup | 9.1 | workflow file pinned by test; local CLI reproduces the no-input decision; scheduled/manual workflow run evidence after merge; production receipt VERIFIED with Pulse paused |
| **9.3 Evidence-backed fixes** (future, not authorised) | Fix only named hosted/pilot failures or friction; confirm with red→green tests | 9.2 + hosted prerequisites met + real evidence | dated fix comparison; no speculative UI work |
| **9.4 Act on widen / close** (future, not authorised) | Separate approval and configuration change only if automatic decision is `widen`; otherwise keep paused | 9.3 / evidence | explicit approval record; no automatic activation |

No migration is added. Production remains on migration 127 with 125 recorded
migrations and unchanged Worker schedules.

## 8. Acceptance criteria (this PR)

- Phase 9 spec, plan and runbook exist; the runbook states the current
  production state (`paused`, hosted `0/6`) and how to configure the automatic
  runner later.
- `phase9:status --json` and `phase9:closeout --json` produce a deterministic
  snapshot with `outcome: "paused"` and `reasons: ["pilot_not_configured"]`
  when no pilot window is configured; no database is contacted.
- `parsePilotWindow` accepts exactly two distinct client UUIDs and a valid UTC
  start without requiring the provider key; all window boundary instants
  (`start`, `end`, `closeoutDue`) map to the documented states.
- The pure evaluator passes a full matrix: paused/invalid config, pending
  states, closed with missing facts/requirements, all-pass `widen`, and every
  stop reason with precedence over pending/hold/widen.
- PGlite facts tests prove run/summary counts, cost/ceiling arithmetic, guard
  counters, friction totals, account-bound `SELECT`-only SQL, and no mutation.
- CLI tests prove JSON/text output, exit codes (`0`/`10`/`1`), `--out`
  writing, and absence of secret values or connection strings.
- Workflow test pins the daily schedule, read-only permissions, optional
  input wiring, `if: always()` artifact/summary and the absence of push,
  deploy, PR or write API commands.
- `npm run typecheck`, `npm run lint` (no new warnings), `npm run audit:text`,
  full unit suite, production-mode fixture build and CI all pass; committed
  hosted register stays `0/6`; Pulse remains paused; production receipt
  VERIFIED with 125 migrations and unchanged Worker schedules.
