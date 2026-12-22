# AISO Phase 7 — Hosted readiness and operating proof

**Design for implementation · 22 December 2026**

Related: [Phase 6 closeout](../../ux/phase6-closeout.md) ·
[Phase 6 specification](2026-12-22-phase6-prove-and-operate-the-loop.md) ·
[Phase 6 plan](../plans/2026-12-22-phase6-prove-and-operate-the-loop.md) ·
[Phase 6.3/6.4 specification](2026-12-22-phase6-closeout-competitor-identity.md) ·
[Phase 5 baseline](../../ux/phase5-baseline.md) ·
[step-friction baseline](../../ux/phase6-friction-baseline.md) ·
[hosted acceptance register](../../ux/phase6-hosted-acceptance.md) ·
[hosted acceptance runbook](../../runbooks/hosted-acceptance.md) ·
[second account member runbook](../../runbooks/add-a-second-account-member.md) ·
[guided operating loop rollout runbook](../../runbooks/guided-operating-loop-rollout.md)

Baseline: `main` at `07c2dc1bc92a57c06a001783bd7917c5c1d4e6eb` (PR #387, Phase 6
closeout). Production receipt VERIFIED: 13 CI checks, deployment
`dpl_Codubk4q7bvMFR7oGZ1jXss9rd9v` READY on `aiso-kappa.vercel.app`, all 125
shipped migrations recorded (migration 127 latest), Worker schedules
`0 9 * * *`, `17 16 * * *`, `47 7 * * 1` unchanged, and **Pulse scheduled
collection paused**.

## 1. Why this phase exists

The Phase 6 closeout leaves one blocking evidence gap and two unverified links:

1. **Hosted acceptance is 0 of 6.** Every row is `blocked` by the same five
   prerequisites: isolated test owner, distinct approver, designated mailbox,
   confirmed Stripe test mode and controlled scan target. No fixture or
   read-only check can upgrade a hosted row.
2. **The aggregate write path has not been proven against real Postgres through
   the real route and app role.** Migration 127 is recorded and production
   schema/grants were checked read-only; unit tests mock the store and PGlite
   runs as a superuser. No disposable-branch test exercises accepted
   `/api/funnel-events` beacons through `aeo_app` into
   `funnel_daily_aggregates`, then reads them through the helper and CLI.
3. **Readiness is prose, not an executable gate.** The hosted kit validates
   register shape and reports status, but nothing refuses a hosted attempt or
   claim while prerequisites are unmet or while an observed row contradicts
   them.

Phase 7 therefore starts with **7.0 — hosted readiness and measurement proof**:
make the measurement path real and make the hosted prerequisite gate
executable, without touching production customer data or starting Pulse.

## 2. Goals and non-goals

**Goals (7.0)**

- Add a real disposable-Neon-branch integration proof of the complete aggregate
  path as `aeo_app`: accepted `POST /api/funnel-events` request → rate limit →
  redaction/log → atomic upsert → `funnel_daily_aggregates` → read helper and
  read-only CLI; rejected input writes nothing; no identifier column or value.
- Add `hosted-kit preflight` and a tested preflight contract that returns
  `NOT READY` while any prerequisite is missing, refuses an observed claim
  recorded while prerequisites are unmet, and returns `READY` only when all
  five prerequisites are `met`.
- Turn the hosted prerequisite list into a concrete provisioning checklist
  (owner, distinct approver, designated mailbox, Stripe test mode, controlled
  scan target) tied to the supported product flows and private evidence.
- Keep the committed register unchanged at `0/6` observed, all rows `blocked`.

**Non-goals**

- **7.1 is not executed in 7.0.** Do not run hosted journeys, sign in to test
  identities, read a mailbox, confirm Stripe test mode or scan a target until
  the prerequisites are actually supplied and recorded as `met`.
- **Pulse remains paused.** No Worker schedule/config change, no provider
  spend, no collection restart, no 6.2 monitoring pilot.
- No new destination, module, presentation flag, analytics vendor, event
  vocabulary or migration. No application runtime change beyond what the
  existing routes and tests already cover.
- No production customer-data writes, no customer-account competitor merge,
  no live charge, no copied session tokens or magic links, no unrelated
  mailbox access.
- No hosted row may be upgraded by fixture, local, or read-only evidence.

## 3. Journeys and done states

| Journey | Path | Done when |
| --- | --- | --- |
| Measurement proof | disposable Neon branch with every migration → real `POST /api/funnel-events` as `aeo_app` → aggregate table → read helper + CLI | accepted core/guided events aggregate with closed variants and exact hits; invalid body writes nothing; CLI returns the same counts; schema has no identifier columns; role has select/insert/update and no delete |
| Hosted preflight | committed register → `node scripts/acceptance/hosted-kit.mjs preflight` | exits 2 with `NOT READY` and the five named blockers; a synthetic observed row while blocked is refused; all-`met` synthetic register exits 0 `READY`; never mutates the register |
| Provisioning readiness | operator reads the checklist and records each prerequisite privately before 7.1 | five prerequisites have an owner-facing procedure and a `met` condition; missing prerequisites keep the affected row blocked |
| Phase 7.0 exit | spec, plan, integration test, kit preflight, runbook checklist merged | checks green, release receipt verified, production remains on the 125-migration schema, register still 0/6 blocked, Pulse paused |

## 4. Shared contracts

### 4.1 Disposable-branch aggregate proof

- Test file: `__tests__/integration/funnel-aggregates.test.ts`, run by the
  default integration suite against the harness-provisioned disposable Neon
  branch with all migrations including 127.
- The harness's existing `ALLOW_DISPOSABLE_ROLE_PASSWORD` authorization is
  required before setting a per-run `aeo_app` login password on the
  disposable branch (same guard as `least-privilege-role.test.ts`).
- Derive a per-run app connection URL from `TEST_DATABASE_URL` only on the
  harness branch; point `DATABASE_URL` at that app URL and arm the db-binding
  guard with the branch identity and role `aeo_app` for the duration of the
  file. Restore the environment afterwards; never read a production URL.
- Use the real route handler `POST(req)` with the real durable rate limiter,
  validation, redaction and store. The harness may clear only its own
  `funnel_daily_aggregates` and `scan_rate_limits` rows before each test.
- Accepted assertions:
  - two core events with the same closed provider/error-code variant produce
    one aggregate row with `hits = 2`;
  - a guided event with `durationBucket` and closed enum fields produces its
    own canonical variant;
  - `readFunnelDailyAggregates` and the CLI (`--json`, app `DATABASE_URL`)
    return the same rows ordered by day/name/locale/variant;
  - aggregate rows contain only `day`, `name`, `locale`, `variant`, `hits`, and
    no `attemptId`, `scanHash`, `scanId`, URL, email or prompt value;
  - malformed/PII/extra-key events return 400 and write no row;
  - catalog queries show `aeo_app` has `select`, `insert`, `update` and not
    `delete` on the aggregate table, with RLS enabled and no policies.
- The test is a real-database proof, not hosted acceptance evidence.

### 4.2 Hosted preflight contract

- Export `preflightRegister(register)` from `scripts/acceptance/hosted-kit.mjs`.
  It first runs the existing register validator and returns:
  `{ valid, ok, ready, errors, blockers, prematureRows }`.
  - `valid`: `validateRegister(register).ok`.
  - `blockers`: prerequisite entries whose `state !== 'met'`, with only
    `{ id, state, note }`.
  - `prematureRows`: ids of rows with status `observed-*` when `blockers` is
    non-empty; `[]` otherwise.
  - `ok`: `valid && prematureRows.length === 0`.
  - `ready`: `ok && blockers.length === 0`.
- CLI: `node scripts/acceptance/hosted-kit.mjs preflight [--file <path>] [--json]`.
  - exit `0`: `ready` true (`READY`);
  - exit `2`: valid register but `NOT READY` (blockers remain) or `REFUSED`
    (observed rows contradict unmet prerequisites);
  - exit `1`: invalid register (existing validation errors) or unreadable file;
  - parse/usage errors exit `2`; output never includes register contents beyond
    closed ids/states/notes.
- Preflight is read-only: it never edits the register, does not clear blockers
  and never upgrades an attempt. The committed register must still report
  `0/6` observed and all five blockers after preflight.
- `status` and `validate` keep their current behavior. `status --json` and
  coverage reporting remain unchanged.

### 4.3 Hosted workspace provisioning checklist

- Document in `docs/runbooks/hosted-acceptance.md` (7.0 section) the concrete
  steps and acceptable private evidence for each prerequisite:
  1. `isolated_test_owner`: dedicated test owner account/session, never the
     shared account holding real brands; sign in through the supported flow
     with the designated mailbox; record only the private account label.
  2. `distinct_approver`: second identity with a never-used address; invite
     through **Settings → Members**; sign in through the supported flow; grant
     approval access only on that isolated workspace through the operator
     `account_approver` route (per `add-a-second-account-member.md`); verify
     Settings → Members reads “Can approve work”; never grant platform admin
     as a shortcut.
  3. `designated_mailbox`: mailbox reserved for the test owner/approver and
     delivery receipt; confirm sender and link origin; never read unrelated
     messages and never paste links/tokens into the register or repo.
  4. `stripe_test_mode`: operator confirms test-mode keys/dashboard before any
     checkout; use test cards/test prices; record a private mode confirmation
     only.
  5. `controlled_scan_target`: approved controlled test domain/fixture target
     owned for this exercise; never a customer property or hostile target.
- After a prerequisite is genuinely satisfied, update only the matching
  `prerequisites[].state` to `met` and its private note in
  `docs/ux/phase6-hosted-acceptance.json` (and readable twin), then run
  `hosted-kit preflight`. Rows stay `blocked` until a real dated
  `hosted-test` attempt is completed under 7.1. If any prerequisite is missing,
  keep the corresponding row `blocked` with its exact blocker.
- Pulse collection stays paused throughout; no Worker schedule change.

## 5. Measurement and evidence

| Measure | Source | 7.0 target |
| --- | --- | --- |
| Aggregate write/read proof | `__tests__/integration/funnel-aggregates.test.ts` on disposable Neon branch | 100% pass in integration CI; real `aeo_app` path; no identifiers; CLI parity |
| Hosted preflight | `hosted-kit preflight` + unit tests | committed register exits 2 `NOT READY` with 5 blockers; synthetic unmet observed attempt refused; all-met synthetic register exits 0 `READY`; `0/6` unchanged |
| Provisioning readiness | `docs/runbooks/hosted-acceptance.md` and register state | five prerequisites have explicit procedure and evidence; none falsely marked `met` |
| Step friction | `funnel_daily_aggregates` | unchanged at closeout value (0 rows until traffic); no new event vocabulary |
| Hosted acceptance | `docs/ux/phase6-hosted-acceptance.json/.md` | unchanged 0/6 observed; all blockers named |

Evidence classes from Phase 5/6 remain: `production-observation`, `hosted-test`,
`fixture`, `unobserved`. The aggregate integration test is `fixture`/CI proof
on a disposable branch, not hosted execution on production.

## 6. Phased delivery

| PR | Scope | Depends on | Exit evidence | Rollback |
| --- | --- | --- | --- | --- |
| **7.0 Hosted readiness and measurement proof** (this) | This spec and plan; disposable-branch funnel aggregate integration test; `hosted-kit preflight` + tests; provisioning checklist in hosted runbook | — | integration test green on CI disposable branch; preflight tests green; committed register still 0/6 blocked; full gates; release receipt VERIFIED; Pulse paused | revert test/tooling/docs; no runtime or migration change |
| **7.1 Six hosted journeys** | Execute the six rows on the isolated workspace in both locales and desktop/mobile; record only dated `hosted-test` attempts | 7.0 merged + all five prerequisites `met` + `preflight` ready | six rows observed with evidence or named failure; release receipt verified | revert attempt entries / revert any later fix |
| **7.2 Measurement window** | Re-read `funnel_daily_aggregates`, first useful answer cohort, activation milestones and monthly close after real traffic | 7.1 traffic / time window | dated directional reads; no claims from immature windows | docs only |
| **7.3 Evidence-backed fixes** | Fix observed hosted failures or named friction; confirm bilingual merge on isolated workspace | 7.1/7.2 evidence | failing test RED→GREEN; before/after measured | deploy revert |
| **7.4 Close Phase 7** | Dated comparison, hosted register update, dead-end rerun, next recommendation | 7.0–7.3 | closeout doc; all receipts verified; Pulse state recorded | docs only |

No migration is proposed in 7.0; migration 127 stays the latest applied
migration. Each PR uses a draft PR, all required checks green, merge, and a
production release receipt verified (tested merge tree, 13 checks, READY alias,
recorded migrations, unchanged Worker schedules). 6.2 remains not authorised
and Pulse remains paused.

## 7. Acceptance and exit criteria

- `npm run typecheck`, `npm run lint` (no new warnings), `npm run audit:text`,
  full unit suite, production-mode `npm run build` and CI integration suite
  pass.
- The integration test runs under `vitest.integration.config.ts` against a
  disposable Neon branch with all migrations (including 127) and proves the
  real route → aggregate table → helper → CLI path as `aeo_app`, with invalid
  input writing nothing and no identifier fields.
- `hosted-kit preflight` exits 2 `NOT READY` on the committed register, refuses
  a synthetic observed attempt while prerequisites are unmet, exits 0 `READY`
  when a synthetic register marks all five prerequisites `met`, and never
  mutates a register.
- Hosted runbook contains the provisioning checklist for all five
  prerequisites; the committed register remains `0/6` observed, all rows
  `blocked`; the kit `status` output stays unchanged for real state.
- Final Phase 7.0 release receipt is VERIFIED with 125 shipped migrations,
  unchanged Worker schedules, and Pulse paused. 7.1 is not started until the
  prerequisites are supplied and `preflight` is `READY`.
