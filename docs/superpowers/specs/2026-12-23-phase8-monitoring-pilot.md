# AISO Phase 8 — Bounded internal monitoring pilot

**Design for implementation · 23 December 2026**

Related: [Phase 7 specification](2026-12-22-phase7-hosted-readiness.md) ·
[Phase 7 plan](../plans/2026-12-22-phase7-hosted-readiness.md) ·
[Phase 6 closeout](../../ux/phase6-closeout.md) ·
[hosted acceptance register](../../ux/phase6-hosted-acceptance.md) ·
[hosted acceptance runbook](../../runbooks/hosted-acceptance.md) ·
[guided operating loop rollout runbook](../../runbooks/guided-operating-loop-rollout.md)

Baseline: `main` at `426b6d34a4e64b0f80ee36bdf72228f65b8e798c` (PR #388,
Phase 7 hosted readiness). The Phase 7.0 release receipt is VERIFIED:
deployment READY on `aiso-kappa.vercel.app`, 125 shipped migrations recorded
(migration 127 latest), Worker schedules `0 9 * * *`, `17 16 * * *` and
`47 7 * * 1` unchanged, and the Pulse trigger `17 4 * * *` removed. Hosted
acceptance remains **0/6 observed** with the five named prerequisites unmet.

## 1. Why this phase exists

Pulse is paused, but the pause is not yet a runtime control:

1. `PULSE_COLLECTION_PAUSED` is read only by the Home/Monitor presentation.
   `/api/cron/pulse`, `/api/pulse/run`, the run ledger worker, continuation
   callbacks, user dispatch and the recheck path can still reach collectors
   and classifiers if invoked.
2. There is no bounded pilot contract. Nothing requires an exact cohort of two
   brands, eight monitoring questions per brand, Gemini Flash only, canonical
   runs only, or a fixed four-week window.
3. Provider spend is recorded after each call (`pulse_item_attempts.cost_usd`,
   `pulse_classification_attempts.usage`) but is not reserved before dispatch.
   Concurrent claims, retries, unknown outcomes or a missing cost report can
   overshoot any total cap derived only from recorded spend.

The product owner approved **Direction 1**: a bounded internal monitoring
pilot using **two internal test brands, 8 questions, Gemini Flash only and a
$25 total budget over four weeks**. Phase 8.0 builds the guard, budget and
stop path only. It does **not** start collection or deploy a schedule.

## 2. Approved pilot terms

| Term | Contract value |
| --- | --- |
| Cohort | Exactly **two distinct brand `client_id` UUIDs** supplied by configuration. No default-all fallback and no guessed IDs. |
| Questions | **Eight active monitoring questions per brand** for activation readiness; runtime admits between 1 and 8. A ninth question blocks the brand; a question added or deactivated is never silently truncated. |
| Provider and model | **Gemini Flash only**: runtime platform `gemini-flash`, model `google/gemini-3.8-flash`, for both answer collection and answer classification. No other model, no Google AI Overviews/SerpApi, no requested web search or native search platform. |
| Runs | **Canonical monitoring runs only.** Outreach runs, retests, answer rechecks and user-triggered repair dispatch are outside the pilot and blocked while the pilot is configured. |
| Budget | **$25.00 total** over the window, covering collection, classification, retries and unknown-outcome holds. |
| Window | Fixed **28 days** from `PULSE_PILOT_START_AT`, half-open `[start, start + 28 days)`. Outside the window collection is blocked. |
| Provider key | Dedicated `PULSE_PILOT_OPENROUTER_API_KEY`, distinct from `OPENROUTER_API_KEY`, with a provider-side $25 spend limit configured by the operator before activation. The guard enforces distinctness and presence; it cannot read the provider dashboard limit. |

## 3. Goals and non-goals (8.0)

**Goals (8.0)**

- A pure, tested pilot contract and default-off execution gate.
- Turn `PULSE_COLLECTION_PAUSED=1` into a real hard stop for Pulse provider
  egress (collection and classification), without changing the display text.
- Fail closed on partial/invalid pilot configuration, missing ledger flag,
  missing/distinct provider key, missing pause/flag state, or outside-window
  invocation.
- Enforce the two-brand cohort, Gemini Flash model, canonical-only scope and
  1–8 question limit at run creation, claim, worker and provider boundaries.
- Enforce the $25 hard budget **before dispatch** with durable reservations
  using the existing attempt tables (no new migration, no schema change):
  atomic admission across both brands and both call kinds; actual reported
  cost settles a hold; unknown/missing/zero cost holds the conservative
  per-call ceiling; retries and classification attempts count.
- Provide a read-only preflight command that verifies configuration, cohort,
  question counts, flags and the budget position without spending or writing.
- Prove all of the above with unit and real-PostgreSQL (PGlite) tests, plus
  one disposable-Neon concurrency proof in CI.

**Non-goals (8.0)**

- **Do not start Pulse.** Pulse scheduled collection stays paused; no Worker
  deploy, no cron schedule change, no `/api/cron/pulse` trigger.
- **No provider spend**, no live OpenRouter/SerpApi call, no real customer
  data write, no real brand configured, no migration.
- **No activation in 8.0.** 8.1 (one controlled run) begins only after the
  operator supplies the two exact internal brand UUIDs, start timestamp,
  dedicated provider key with the provider-side cap, and the pilot environment
  is deployed and preflight reads `READY` while inside the window.
- No new UI, destination, presentation flag, analytics event or trial/coupon
  change. Existing non-pilot behavior remains unchanged when pilot
  configuration and pause are absent.
- Hosted acceptance rows remain `0/6 observed`; fixture or local evidence
  never upgrades them.

## 4. Shared contracts

### 4.1 Execution gate state machine

Pure function `pulseExecutionGate(env = process.env, now = Date.now())`:

| State | Condition | Effect on Pulse |
| --- | --- | --- |
| `blocked` | `PULSE_COLLECTION_PAUSED === '1'` (checked first) | All Pulse collection/classification egress, run creation, claims and continuations stop. Code `PULSE_COLLECTION_PAUSED`. |
| `blocked` | Any pilot variable is non-empty but `PULSE_PILOT_ENABLED !== '1'` | Config invalid / fail closed. Code `PULSE_PILOT_CONFIG_INVALID`. This makes lowering `PULSE_PILOT_ENABLED` a safe stop while other pilot variables remain. |
| `unrestricted` | No pilot variable has a non-empty value and `PULSE_COLLECTION_PAUSED !== '1'` | Existing pre-Phase-8 behavior is unchanged. |
| `blocked` | Pilot enabled and any of: not exactly two distinct UUIDs; malformed/absent start; invalid key; key equal to `OPENROUTER_API_KEY`; ledger flag not `'1'` | Fail closed with `PULSE_PILOT_CONFIG_INVALID` or `PULSE_PILOT_LEDGER_REQUIRED`. |
| `blocked` | Valid pilot config, `now < startAt` | `PULSE_PILOT_NOT_STARTED`; no fallback to all-customer collection. |
| `blocked` | Valid pilot config, `now >= startAt + 28 days` | `PULSE_PILOT_ENDED`; no fallback to all-customer collection. |
| `pilot` | Valid configuration, `FEATURE_PULSE_ATTEMPTS === '1'`, pause off, `startAt <= now < startAt + 28 days` | Only the exact two client IDs, canonical monitoring runs, Gemini Flash collection/classification, 1–8 questions per brand, within the $25 budget. |

Gate output (`pilot` state) carries the normalized `clientIds` pair, `startAt`
ISO timestamp, `endAt` ISO timestamp (start + 28 days), and the validated
pilot key. The key is never logged, returned to browsers, or written to
evidence.

### 4.2 Configuration contract

| Variable | Contract |
| --- | --- |
| `PULSE_COLLECTION_PAUSED` | Existing non-secret server setting. Exact `'1'` is now also the hard stop; UI continues to read the same value. |
| `PULSE_PILOT_ENABLED` | Exact `'1'` enables pilot mode with the full config below. `0`/absent with no other pilot values is not configured. Any other non-empty value or partial configuration is `PULSE_PILOT_CONFIG_INVALID`. |
| `PULSE_PILOT_CLIENT_IDS` | Comma-separated list of exactly two distinct UUIDs. Trim surrounding whitespace, normalize to lowercase. Three IDs, duplicates, empty entries, non-UUIDs or a single ID fail closed. |
| `PULSE_PILOT_START_AT` | UTC ISO-8601 timestamp matching `YYYY-MM-DDTHH:MM:SSZ` (optional fractional seconds accepted and normalized). Parsed as an absolute instant; `endAt = startAt + 28 * 24 * 60 * 60 * 1000` strictly. |
| `PULSE_PILOT_OPENROUTER_API_KEY` | Non-empty dedicated OpenRouter key used only by pilot Pulse calls; must differ from `OPENROUTER_API_KEY`. |
| `FEATURE_PULSE_ATTEMPTS` | Existing ledger flag; must be exact `'1'` for the pilot state. Legacy producer paths are rejected while pilot config is present. |

### 4.3 Hard budget accounting

The existing attempt tables are the durable reservation ledger; no migration
is added in 8.0:

- Collection reservation: `pulse_item_attempts` row created by the claim
  transaction before any provider call.
- Classification reservation: `pulse_classification_attempts` row created by
  the classification claim transaction before any classifier call.
- Committed USD for the window is computed over both brands and both tables
  from attempts with `started_at >= startAt`:
  - collection: `cost_usd` when it is a positive number; otherwise the
    `$0.30` collection ceiling (unknown, zero, null or negative cost holds the
    ceiling);
  - classification: `usage.costUsd` when `usage.costUsd` is a positive JSON
    number; otherwise the `$0.05` classification ceiling.
- The ceiling constants are conservative upper bounds for one call at the
  pilot output limits (collection max 4000 tokens, classification max 300
  tokens, question snapshot capped at 4000 characters) and the pilot forbids
  web search. They are intentionally far above expected Gemini Flash cost.
- Admission: in one database transaction, take a transaction-scoped advisory
  lock shared by both claim kinds, compute committed USD, compute
  `slots = floor(($25 - committed) / callCeiling)`, then claim/insert at most
  `slots` attempts. If `slots <= 0`, claim nothing and leave items untouched.
  Because an attempt row exists before egress with at least its ceiling
  committed and is serialized, concurrent claims cannot overshoot.
- Settlement: on commit, the attempt row stores the provider-reported actual
  `cost_usd` (or `usage.costUsd`). Positive reported costs replace the hold;
  an unknown outcome leaves the ceiling held forever for that row.
- Worked worst case: `2 brands × 8 questions × 4 weeks = 64` canonical
  collection units plus 64 classification units. If every cost report were
  unknown, `64 × $0.30 + 64 × $0.05 = $22.40 < $25`, leaving `$2.60` for
  retries. Additional retries are admitted only while a ceiling-sized slot
  remains; spend cannot pass `$25`.
- Budget exhaustion is truthful: unclaimed items stay pending, coverage stays
  partial, and `hasDueItems` reports no due work so schedulers stop rather
  than spin.

### 4.4 Enforcement points

| Boundary | Behavior when `blocked` | Behavior when `pilot` |
| --- | --- | --- |
| `GET /api/cron/pulse` | Return 200 `{skipped, outcome:'blocked', done:false}` before cron ledger writes or collection. | Require ledger flag; forward only guarded ledger cron. |
| `POST /api/pulse/run` | 503 before lookups or provider work. | Require cohort client; reject legacy flag-off producer; ledger chunk is guarded. |
| `createOrResumeRun` | Throw the gate code before SQL writes. | Verify client in pair, target active/entitled to `gemini-flash`, canonical only, exact pilot manifest, 1–8 active monitor questions; reject historical non-compliant candidate runs. |
| `claimDueItems` | Return `[]`. | Pilot claim query: advisory lock, budget slots, cohort/canonical/Gemini/manifest/question limits; creates attempt before return. |
| `claimClassificationRows` / `classifySavedAnswers` | Return no claims / `0`. | Pilot classification claim with budget slot, cohort/canonical/Gemini constraints; classifier uses pilot model/key. |
| `processLeasedItem` | Commit blocked (no provider call). | Re-check cohort, canonical, Gemini model, no outreach/recheck/AIO/web search; use pilot key only. |
| `consumeDuePulseWork` / worker ports | Short-circuit blocked. | Initialize/refresh only cohort canonical runs with pilot manifest; do not sweep outreach page checks; skip non-compliant runs. |
| `selectPendingClientPage` / `listPendingRunPage` / `hasDueItems` | Worker returns blocked; no due work. | Filter cohort, 1–8 questions, canonical purpose, Gemini manifest; due-ness false when budget has no slot. |
| `advanceAcceptedPulse`, `wakeAcceptedPulse`, `wakeUserPulse` | No-op. | Only cohort canonical runs continue; chunks stay guarded. |
| `startOrResumeUserPulse`, visibility worker, recheck creation | Reject with gate code; no run created. | Cohort canonical only (no retest/repair dispatch); recheck/recheck wake blocked. |
| `callOpenRouterWithEvidence` / `callOpenRouterWithEvidenceStream` for `pulse.platform` and `pulse.answer_analysis` | Throw before `fetch`; no provider egress. | Only `google/gemini-3.8-flash`, `webSearch` false, pilot API key. |
| `lib/pulse/analysis.ts` classifier | Refuse provider call and fall back. | Use `google/gemini-3.8-flash`; never `openai/gpt-4o-mini`. |

`PULSE_COLLECTION_PAUSED=1` takes precedence over every other state. Pilot
active never means "all customers"; a blocked state never falls back to
unrestricted collection.

### 4.5 Stop path

1. **Immediate runtime stop:** set `PULSE_COLLECTION_PAUSED=1` (takes effect
   on the next invocation; in-flight guards re-check at dispatch). The
   existing Worker still has no Pulse trigger.
2. **Configuration stop:** clear or set `PULSE_PILOT_ENABLED` to anything but
   `1` while any other pilot variable remains non-empty → `blocked`
   (`PULSE_PILOT_CONFIG_INVALID`), not unrestricted.
3. **Automatic stops:** `now >= startAt + 28 days` → `PULSE_PILOT_ENDED`;
   budget slots reaching zero stop new claims; provider-side key cap is the
   independent backstop.
4. Recovery requires an explicit environment change and deploy; nothing
   auto-resumes all-customer Pulse or restores the Pulse schedule.

### 4.6 Preflight command

`node --env-file-if-exists=.env.local scripts/pulse/pilot-preflight.ts` (npm
script `pulse:pilot:preflight`) is read-only and prints JSON with `--json`.

- Exit `0` `READY`: pilot config valid, inside the window, not paused, ledger
  flag on, dedicated key present/distinct, both configured brands exist,
  active, Gemini-entitled, each has exactly 8 active monitor questions, and
  a budget slot remains for collection and classification.
- Exit `2` `NOT READY`: named blockers (including `pilot_not_configured`,
  `collection_paused`, `outside_window`, `no_budget`), without writing.
- Exit `1`: invalid usage/unreadable database.
- The output contains only closed status fields and UUIDs; never key values,
  prompt text or customer data. Provider-side key cap remains an
  operator-attested prerequisite (`provider_key_cap_unverified` is reported
  as a non-blocking attestation note, never as verified).

## 5. Phased delivery

| PR | Scope | Depends on | Exit evidence |
| --- | --- | --- | --- |
| **8.0 Guard and readiness (this)** | Spec + plan; contract/gate; provider policy; claim-level hard budget using existing attempt ledgers; entry-point enforcement; preflight; runbook; unit + PGlite + disposable-Neon concurrency test | — | all gates green; production receipt VERIFIED; Worker schedules unchanged; Pulse paused (hard stop when `PULSE_COLLECTION_PAUSED=1`); preflight `NOT READY` in production with no pilot config; no provider spend |
| **8.1 One controlled run** | Configure the two supplied internal brand UUIDs, 28-day start, dedicated key with $25 provider cap; preflight READY; run one canonical week for the cohort; inspect coverage, cost, failures, summaries; then decide whether the fixed window can start | 8.0 merged + exact brand IDs/start/key supplied and deployed | dated read-only report of coverage, every attempt/held cost, failures and summary; total ≤ $25; no outreach/recheck/retest |
| **8.2 Bounded scheduled pilot** | After 8.1 evidence supports it, enable only a cohort-scoped pilot scheduler for the fixed remaining 28-day window (never all-customer Pulse); weekly read of budget, coverage, failures and summaries | 8.1 evidence + separate scheduling approval | dated weekly reports inside window; budget never exceeded; automatic end at window close |
| **8.3 Evaluate and close** | Compare coverage, actual cost vs estimate, failure classes, summary truthfulness; recommend widen or pause; verify cleanup before any normal collection | 8.2 window completed or stopped | dated evaluation doc; recommendation; no schedule left enabled by default |

Each PR uses a draft PR, all required checks green, merge and a verified
production release receipt. 8.1, 8.2 and 8.3 are **not authorised** by 8.0.

## 6. Verification and evidence

- Pure gate/contract unit tests cover every state, every invalid config shape,
  boundary instants (`startAt - 1 ms`, `startAt`, `endAt - 1 ms`, `endAt`),
  pause precedence, partial config, ledger flag, key distinctness and stop
  behavior.
- Provider-policy/analysis unit tests prove blocked pulse calls never touch
  `fetch`, pilot calls only use `google/gemini-3.8-flash` + the dedicated key
  with no web search, and non-pulse labels are not affected by the Pulse gate.
- PGlite real-PostgreSQL tests prove: pilot claims only cohort canonical
  Gemini items; question/manifest limits block historical/non-compliant runs;
  collection and classification each consume a slot before egress; unknown
  and zero costs hold ceilings; positive actual costs settle; retries and
  classification attempts count toward the same $25; exactly-at-boundary
  admission and no-overshoot at exhaustion; pause blocks claims.
- A disposable-Neon integration test (CI integration job) runs concurrent
  claims from both brands and both call kinds, asserting committed ceilings
  never exceed $25 and total attempt rows stay within budget.
- `npm run typecheck`, `npm run lint` (no new warnings), `npm run audit:text`,
  full unit suite, production `npm run build` and CI checks pass.
- Production receipt after merge: deployment READY on the canonical alias,
  all 125 shipped migrations recorded (no migration added), Worker schedules
  unchanged (`0 9 * * *`, `17 16 * * *`, `47 7 * * 1`), Pulse trigger
  absent, and pause state recorded. No hosted acceptance row is upgraded.

## 7. Acceptance and exit criteria (8.0)

- Spec and plan exist and are merged with the guard implementation.
- With no pilot variables and `PULSE_COLLECTION_PAUSED` unset, existing
  non-pilot behavior and tests are unchanged.
- `PULSE_COLLECTION_PAUSED=1` blocks Pulse collection and classification at
  route, claim, worker and provider boundaries with no provider call.
- Any invalid/partial pilot configuration, missing/distinct key, ledger flag
  off, before-start or after-end state fails closed with no fallback to
  all-customer collection.
- An active pilot can only claim/collect/classify the exact two configured
  brands, canonical runs, `gemini-flash` / `google/gemini-3.8-flash`, 1–8
  active monitoring questions, no outreach/recheck/retest/AIO/web search.
- Committed spend (positive reported cost, otherwise the per-call ceiling)
  cannot pass `$25` under concurrent claims, retries or unknown outcomes.
- Preflight returns `NOT READY` in production in 8.0 (no pilot config),
  writes nothing and exposes no secrets.
- The merged release receipt is VERIFIED, Pulse remains paused, no Worker
  change is deployed, and hosted acceptance remains `0/6 observed`.
