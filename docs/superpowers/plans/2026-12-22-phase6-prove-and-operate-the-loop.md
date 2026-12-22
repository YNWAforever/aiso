# Phase 6 implementation plan — Prove and operate the loop

Spec: [Phase 6 specification](../specs/2026-12-22-phase6-prove-and-operate-the-loop.md)
· Baseline: `main` at `3244d9ff` (Phase 5.4 closeout)

> **Execution status (22 December 2026).** The user approved Direction 1 and
> instructed: write the Phase 6 spec and phased plan, then proceed with **6.0**
> and **6.1**, keeping **Pulse paused**. **6.2 is not authorised** and is not
> started. 6.3/6.4 follow only after 6.0–6.1 evidence exists.

## Constraints (apply to every PR)

- No new destination, module, presentation flag, analytics vendor or sixth
  surface. Existing `FUNNEL_EVENTS` / `GUIDED_EVENT_SPECS` vocabulary only.
- Pulse scheduled collection stays paused: no Worker schedule/deploy change, no
  provider spend. `PULSE_COLLECTION_PAUSED` stays truthful.
- Never store `attemptId`, `scanHash`, URLs, emails, prompts, answers, report
  contents, IPs, cookies or raw identifiers in the aggregates.
- Migrations are additive, ledger-recorded and applied under explicit approval
  before the production build depends on them.
- Every code PR: draft PR, all required checks green, release receipt verified
  after merge. Fixture or read-only evidence never upgrades a hosted row.
- Same verification bar as Phase 5: `npm run typecheck`, `npm run lint` (no new
  warnings), `npm run audit:text`, full unit suite, production build,
  `node scripts/ci/prepare-component-fixtures.mjs`, affected Playwright suites
  in Chromium + mobile, `en` + `zh-HK`.

## Sequence

| Step | Scope | Depends on | Exit evidence |
| --- | --- | --- | --- |
| 6.0a | This spec + plan | — | docs merged with green checks |
| 6.0b | Hosted acceptance kit (runbook, six-row register, kit CLI, tests) | 6.0a | register validates; status shows 0/6 observed with named blockers; blocker audit dated |
| 6.1 | Sealed funnel aggregates (migration 127, bucket mapping, store, route, CLI, tests, first read) | 6.0b (merged) | migration recorded and schema gate green; redaction/store/route tests; dated first read |
| 6.2 | Monitoring pilot | **not authorised** | — |
| 6.3 | Evidence-backed fixes (competitor identity first) | 6.0b/6.1 evidence | failing test then green; before/after |
| 6.4 | Phase 6 close | all authorised steps | dated comparison, dead-end rerun, recommendation |

## 6.0a — Spec and phased plan

**Files:** this plan, the Phase 6 spec.

- [x] Spec records the evidence from Phase 5 closeout, goals/non-goals,
  contracts for hosted register and aggregates, measurement, phases, hosted
  conditions and exit criteria.
- [x] Plan records the authorised scope (6.0, 6.1), Pulse paused and the 6.2
  gate.
- [x] Verify docs only: link targets exist, `npm run audit:text`, CI.

## 6.0b — Hosted acceptance kit

**Files:**
- Add: `docs/runbooks/hosted-acceptance.md`
- Add: `docs/ux/phase6-hosted-acceptance.json` (machine-readable register)
- Add: `docs/ux/phase6-hosted-acceptance.md` (human register at the same date)
- Add: `scripts/acceptance/hosted-kit.mjs`
- Add: `__tests__/scripts/hosted-acceptance-kit.test.ts`

**Interfaces:**
- Register JSON:
  `{ schemaVersion: 1, phase: 6, baselineBuild, cutoff, prerequisites: [{ id, state: 'met' | 'missing' | 'unconfirmed', note }], rows: [{ id, title, status: 'unobserved' | 'blocked' | 'observed-pass' | 'observed-fail', blocker: string | null, attempts: [{ row, utc, buildSha, locale: 'en' | 'zh-HK', viewport: 'desktop' | 'mobile', actor: 'owner' | 'approver' | 'client', result: 'pass' | 'fail', evidenceRef: string }] }] }`
- Row ids are the six Phase 5 hosted rows: `scan_creation`,
  `onboarding_to_home`, `independent_approval`, `delivery_and_outcome`,
  `email_delivery`, `payment_test_mode`.
- `node scripts/acceptance/hosted-kit.mjs validate [--file <path>]` exits 0 only
  for a valid register; `status [--file <path>] [--json]` prints per-row status
  and blockers, an `observed/total` summary and per-row locale × viewport
  coverage (latest attempt per cell; complete = 4/4 passing cells).

- [x] **Step 1: Write failing kit tests.** Cover: valid register passes; a
  missing row, unknown row id, wrong status vocabulary, an observed row with no
  attempt, an unobserved/blocked row without blocker, an attempt missing
  `buildSha`/`utc`/`locale`/`viewport`/`actor`/`result`, an unknown field, and a
  secret-looking field (`token`, `password`, `cookie`, `magicLink`,
  `email`) all fail validation. `status` on the real register reports 6 rows,
  0 observed and names the missing prerequisites.
- [x] **Step 2: Implement the kit CLI** with no dependencies: read JSON, validate
  shape and vocabulary strictly, print status. `--file` optional; default is
  the committed register. Non-zero exit on validation failure with a clear
  message (no data echoed beyond the offending path).
- [x] **Step 3: Write the register** at the 22 December 2026 cutoff on build
  `3244d9ff`: all six rows `blocked`, each with its exact blocker
  (isolated test owner; second approver identity; designated test mailbox;
  confirmed Stripe test mode; controlled scan target), zero attempts. The
  prerequisites list records what is missing and what is unconfirmed.
- [x] **Step 4: Write the runbook** `docs/runbooks/hosted-acceptance.md`: the
  prerequisites, the release-receipt build check, per-row steps for the six
  journeys in both locales and desktop/mobile, the privacy rules and how to
  record an attempt and rerun the kit.
- [x] **Step 5: Verify.** Run the kit tests, `validate` and `status` on the
  register; `npm run audit:text`; full CI.

**Exit:** the kit validates the register and reports `0/6` observed with named
blockers; the runbook makes the six rows repeatable without storing secrets.

## 6.1 — Sealed funnel aggregates

**Files:**
- Add: `supabase/migrations/127_funnel_daily_aggregates.sql`
- Add: `lib/observability/funnel-aggregate.ts` (pure bucket mapping)
- Add: `lib/observability/funnel-store.ts` (`server-only` upsert + read)
- Modify: `app/api/funnel-events/route.ts` (best-effort aggregate write)
- Add: `scripts/observability/friction-report.mjs` (operator read)
- Add: `docs/ux/phase6-friction-baseline.md` (dated first read + limits)
- Modify: `docs/runbooks/guided-operating-loop-rollout.md` (Phase 6 section)
- Add: `__tests__/lib/funnel-aggregate.test.ts`
- Add: `__tests__/lib/funnel-store.test.ts` (PGlite)
- Add: `__tests__/scripts/friction-report.test.ts`
- Modify: `__tests__/api/funnel-events.test.ts`

**Interfaces:**
- `funnelAggregateBucket(redacted: Record<string, string>, now: Date): { day: string; name: string; locale: string; variant: string } | null`
  - `day` is `now` in UTC (`YYYY-MM-DD`).
  - `name` must be in `FUNNEL_EVENTS`, `locale` in `FUNNEL_LOCALES`.
  - `variant` = sorted `key=value` pairs joined by `&`, including only closed
    enum fields for a guided event (`GUIDED_EVENT_SPECS[name]` + optional
    `durationBucket`) or `provider`/`errorCode` for a core event. `attemptId`
    and `scanHash` are never included. Empty variant = `''`.
- Table `public.funnel_daily_aggregates`:
  `day date not null, name text not null, locale text not null, variant text not null default '', hits integer not null default 1, primary key (day, name, locale, variant)`.
  Checks: `name ~ '^[a-z][a-z0-9_]{0,63}$'`, `locale in ('en','zh-HK')`,
  canonical `key=value&…` variant with `char_length(variant) <= 240`, `hits > 0`.
  RLS enabled, no policies; `public`,
  `anon`, `authenticated`, `service_role` revoked; `aeo_app` select/insert/update.
- `recordFunnelAggregate(redacted, now?)` upserts with
  `insert … on conflict (day, name, locale, variant) do update set hits = funnel_daily_aggregates.hits + 1`.
- `readFunnelDailyAggregates({ from, to })` returns rows ordered by
  `day, name, locale, variant` with numeric `hits`.
- Route: after validation + rate limit + `logRedactedFunnelEvent`, awaits the
  aggregate write inside try/catch; failure logs `[funnel] aggregate-failed`
  only and still returns `200 { ok: true }`. If the limiter itself throws, the
  log line still fails open but the aggregate write is skipped. Aggregate
  coverage is accepted `/api/funnel-events` beacons; server-emitted
  `guided_legacy_redirect` log lines are not aggregated in 6.1.

- [x] **Step 1: Cover the aggregate contract with tests.** Pure mapping tests (guided variant
  ordering/duration, core provider/errorCode, excluded `attemptId`/`scanHash`,
  UTC day boundary, unknown name/locale → null); PGlite test applying migration
  127 (create `aeo_app` role and check grants; two upserts → `hits = 2`; a new
  variant is a separate row; read range/filter/order; table has no identifier
  column; rejected values fail checks); route tests (aggregate called once for
  an accepted event, never for invalid/rate-limited, exception still returns
  200 with safe error marker).
- [x] **Step 2: Write migration 127** following project conventions: RLS
  enabled, guarded `do $acl$` role revokes/grants (`findUnguardedRoleStatements`
  clean), no policies, comment explaining the deliberately tenant-less
  aggregate and limits.
- [x] **Step 3: Implement the pure mapping and store.**
- [x] **Step 4: Wire the route** as best-effort; update route tests to mock the
  store module explicitly (no real DB in unit tests).
- [x] **Step 5: Operator CLI** `node scripts/observability/friction-report.mjs
  --from YYYY-MM-DD --to YYYY-MM-DD [--json]`, reading `DATABASE_URL` read-only,
  printing counts by day/event/locale/variant; no new dependency.
- [x] **Step 6: Apply migration 127 to production** under the normal migration
  approval (`npm run migrate -- --dry-run`, then `npm run migrate`), then verify
  with `--verify`, and read-only checks of the table, constraints and
  `aeo_app` grants. Record the ledger count.
- [x] **Step 7: Merge and verify** the PR through green CI and the release
  receipt; run a dated first friction read and record it in
  `docs/ux/phase6-friction-baseline.md` (0 rows or observed counts at that
  cutoff, with the explicit limit that beacons are directional only).

Completed 22 December 2026 under explicit approval: migration 127 applied and
recorded (125 shipped migrations; 126 ledger rows including the historical
`000_baseline_2026-08-31.sql`); PR #384 merged at `d4273af7` with all 13 checks
green and receipt VERIFIED (deployment `dpl_CAtHPCi9PGCec89Cw55C7kyTXJPu` READY,
Worker schedules unchanged); first dated read at `2026-12-22T12:33:10.472Z`
recorded as 0 rows for `2026-12-22`.

**Exit:** aggregates persist with no identifiers, the beacon response is
unchanged, the operator query returns counts/duration buckets by event, locale
and day, and a dated first read exists.

## 6.2 — Monitoring pilot (NOT AUTHORISED)

No work starts here. Requires an explicit user decision, a provider budget cap,
a bounded cohort, coverage/failure metrics and a verified stop path. The Worker
configuration and `PULSE_COLLECTION_PAUSED` stay untouched until then.

## 6.3 — Evidence-backed fixes (after 6.0/6.1)

- Competitor identity alias model (EN/ZH canonical competitor) is the first
  candidate because it is already observed in the 16 December audit.
- Then only the highest-impact friction or dead end measured in 6.0/6.1, each
  starting with a failing test and recording before/after evidence.
- Do not reopen retired presentation flags or add an unrelated module.

## 6.4 — Close Phase 6

- Append the dated comparison against the Phase 5 targets, update the hosted
  register, re-run the dead-end audit and write the next-scope recommendation.
- Verify every merged Phase 6 receipt; confirm Worker schedules and the paused
  Pulse state; stop before any 6.2 work pending approval.

## Verification commands

```bash
npm run typecheck
npm run lint
npm run audit:text
npm run test:unit -- --maxWorkers=2
npm run build
node scripts/ci/prepare-component-fixtures.mjs
node scripts/acceptance/hosted-kit.mjs status
npx vitest run __tests__/scripts/hosted-acceptance-kit.test.ts __tests__/lib/funnel-aggregate.test.ts __tests__/lib/funnel-store.test.ts __tests__/api/funnel-events.test.ts
node scripts/release/receipt.mjs --app-sha <merge-sha> --pr <number> --scope ynwaforevers-projects
```
