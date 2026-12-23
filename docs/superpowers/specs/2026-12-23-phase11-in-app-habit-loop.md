# AISO Phase 11 — In-app habit loop

**Design for implementation · 23 December 2026**

Related: [Phase 10 specification](2026-12-23-phase10-habit-lifecycle.md) ·
[Phase 10 plan](../plans/2026-12-23-phase10-habit-lifecycle.md) ·
[Phase 10 runbook](../../runbooks/phase10-lifecycle.md) ·
[Guided Operating Loop rollout](../../runbooks/guided-operating-loop-rollout.md)

Baseline: `main` at `efba8ba6901fc8767dfde94392c5f694a438bdf7` (PR #391,
Phase 10.0). Production receipt VERIFIED: deployment
`dpl_3231x65degknGKLuwhV6QHwEMUFU` READY on `aiso-kappa.vercel.app`, all 125
shipped migrations recorded (migration 127 latest), Worker schedules
`0 9 * * *`, `17 16 * * *`, `47 7 * * 1` unchanged and **Pulse collection
paused**. Hosted acceptance remains **0/6 observed** with five unmet
prerequisites. Production lifecycle email remains **disabled**.

The product owner approved **Direction 1 — In-app habit loop, email-ready**:
write the Phase 11 spec and phased plan, then proceed with **11.0 only** while
keeping Pulse paused and production email disabled.

## 1. Why this phase exists

Phase 10.0 established the lifecycle vocabulary, cadence buckets and channel
inventory, but users still have no reminder mechanism. The email route needs a
separate migration, a sender, bounce/unsubscribe handling and an isolated test
mailbox before it can be exercised safely.

The Guided Operating Loop already projects one next action for each brand's
Home. It does not yet provide one account-level weekly focus across brands.
Adding a second surface without a deterministic selector would risk duplicate
CTA, brand-order drift and cross-brand weekly spam.

**11.0 proves the selector as a pure, read-only dry run first.** It does not add
preferences, a ledger, UI, notifications, email or a schedule.

## 2. Goals and non-goals

**Goals (11.0 only)**

- Define a separate, default-off in-app lifecycle capability and preference
  model; email consent is never reused as in-app consent.
- Select at most one weekly next move per recipient and UTC ISO week from
  existing Home actions, with explicit state exclusions and deterministic
  account-level brand ordering.
- Reuse the Phase 10 weekly cadence scope/dedupe key, so a reserved or sent
  week cannot be bypassed by changing brand.
- Expose a pure, read-only weekly dry-run command over an explicit JSON
  snapshot, with stable output and inspectable skip/exclusion reasons.
- Prove the contract with unit, CLI and source-boundary tests.

**Non-goals**

- No preference table, reminder ledger, migration, settings UI or notification
  row.
- No in-app digest rendering, badge, Home card, schedule, background job or
  sent notification.
- No lifecycle email sender or email activation. `FEATURE_LIFECYCLE_EMAIL`
  stays default off; existing transactional, alert, trial and enterprise
  senders are unchanged.
- No Pulse start, collection, schedule or configuration change;
  `PULSE_COLLECTION_PAUSED=1` remains the runtime stop.
- No hosted evidence attempt or register edit; hosted status stays `0/6`.
- No production database read. The dry-run command takes an explicit local
  snapshot and only reads that file.

## 3. In-app contract

### 3.1 Channel separation

- Future in-app writes are gated separately by
  `FEATURE_LIFECYCLE_INAPP === '1'`; any other value is off.
- 11.0 implements the exact gate helper and reports
  `inAppDeliveryImplemented: false`; no code path writes a notification.
- `LifecycleInAppPreferences` carries `inAppEnabled`, the four touchpoint
  booleans and `locale`. Defaults are all false with `locale: null`.
- `lifecycleInAppDecision` fails closed with reasons:
  `recipient_inactive`, `preference_missing`, `inapp_disabled`,
  `touchpoint_disabled`, `locale_unsupported`, `suppressed`, or `allowed`.
- Eligibility requires `active === true`, an explicit preference record,
  `inAppEnabled === true`, the touchpoint flag true, `en` or `zh-HK`, and
  explicit `suppressed === false`. Missing or unknown suppression is rejected.

In-app reminders are visible only when the user opens the product, so the email
HKT quiet-hours window does not apply. The weekly period remains the UTC ISO
week defined by the Phase 10 cadence contract.

### 3.2 Weekly selection

**Source of truth:** an existing Home `PrimaryNextStep` produced by
`projectPrimaryNextStep`. The selector never re-ranks failures, calls a model,
invents a score or rewrites the destination.

**Allowed action kinds:** the six closed kinds from Phase 10:
`resume_questions`, `confirm_prompts`, `review_run`, `review_results`,
`review_opportunity`, `review_work`.

`start_run`, `monitoring_status` and `create_brand` are excluded. Actions whose
href is outside the allowed internal route contract are also excluded (for
example a plan-gated `confirm_prompts` handoff to pricing).

**Account-level priority:** there is one digest per recipient per
`user_iso_week`, not one per brand. Each brand snapshot carries its
`portfolioOrder` from the existing account brand list, which is loaded in
`created_at, id` order. Eligible brands are considered in ascending
`portfolioOrder`; a duplicate order is broken by lower brand UUID. This adds no
new urgency score. Within a brand, the existing Home projection already chose
the single action.

**Cadence:** the Phase 10 key remains authoritative:

`weekly_next_move:<accountId>:<recipientProfileId>:user_iso_week:<YYYY-Www>`

The key excludes brand. If that scope is already in
`reservedScopeKeys`, the recipient is skipped as `already_reserved`; a second
brand cannot produce another digest in the same week. The occurrence key for a
candidate is the weekly occurrence `1`.

**State cancellation:** every selection is derived from the current snapshot.
If the prior action is resolved, missing, now `monitoring_status`, or invalid,
it disappears from the eligible set. Persistent reservation and dismissal
remain 11.1/11.2 work.

### 3.3 Action links and labels

- The base href passes the Phase 10 internal dashboard/onboarding validation:
  same locale, no external/protocol-relative URL, no percent encoding,
  traversal, whitespace/control characters, hashes or sensitive query keys.
- In-app actions may retain one simple in-page anchor because existing Home
  routes legitimately use anchors such as `#run-status` and
  `#first-monitoring`. The anchor must match
  `#[A-Za-z][A-Za-z0-9_-]{0,63}`; the base before `#` must still pass
  the Phase 10 validator.
- Brand names reuse the Phase 10 bounded display-label validation (trimmed,
  single line, no URL/link scheme, max 120 characters). Invalid labels exclude
  that brand rather than rendering unsafe content.

## 4. 11.0 dry-run contract

Command:

```powershell
npm run lifecycle:weekly-dry-run -- --input <snapshot.json> [--json] [--now <ISO-8601>]
```

The input is an explicit local JSON snapshot:

- top-level `now` (ISO date) and `recipients[]`;
- each recipient has `accountId`, `recipientProfileId`, `active`, `suppressed`,
  optional `preferences`, optional `reservedScopeKeys[]`, and `brands[]`;
- each brand has `brandId`, `brandName`, `portfolioOrder`, and `nextStep`
  (`kind`, `href`) or null.

Output is deterministic and sorted by `accountId`, then `recipientProfileId`.
Each result contains the period and cadence keys, a closed status/reason, the
selected candidate (brand, action kind/href) or null, and every brand's
evaluation. The snapshot explicitly reports `readOnly: true`,
`writesEnabled: false`, `inAppDeliveryImplemented: false` and
`emailSenderImplemented: false`.

Exit codes: `0` for a produced report (even with skipped recipients), `1` for
invalid arguments, unreadable/invalid JSON or invalid selection input. The
command never contacts a database, network, Resend, Pulse or a notification
table and never writes a file.

## 5. Phased delivery

| PR | Scope | Depends on | Exit evidence |
| --- | --- | --- | --- |
| **11.0 Selection and dry run** (this) | Spec/plan/runbook; in-app contract + safe action anchors; pure weekly selection; read-only CLI; synthetic snapshot fixture; tests | Phase 10.0 | deterministic selection/skip coverage; CLI `writesEnabled:false`; no migration/UI/write/sender; full gates and verified receipt |
| **11.1 Preferences and ledger** (future) | Separate approved migration for per-channel preferences and reminder ledger; atomic weekly scope/occurrence reservation; audit/suppression | 11.0 + explicit migration approval | PGlite/Neon tests for isolation, idempotency and concurrency; 11.0 selector wired only behind default-off gate |
| **11.2 Weekly in-app digest** (future) | Preference settings UI; compact Home "This week" card and reminder history in the existing notification surface; action/dismiss tracking | 11.1 + UI approval | bilingual Chromium/mobile tests, 44 px/320 px, one primary action; default-off master flag; no email |
| **11.3 Monthly-close and Work nudges** (future) | Extend same preferences/ledger to monthly-close and version-bound approval/delivery reminders; state-aware cancellation | 11.2 | capped/state-cancelled fixture and hosted test-identity evidence |
| **11.4 Measurement and email gate** (future) | Candidate-to-action/dismiss/opt-out measurement; operator go/no-go receipt for any separate email phase | 11.1–11.3 | dated metrics receipt with hold/widen/stop; email not auto-enabled |

No migration is added in 11.0. Any future migration requires explicit approval.

## 6. Guardrails

1. **Pulse remains paused.** `start_run` and `monitoring_status` are never
   candidates.
2. **Production lifecycle email remains disabled.** No email sender, Resend
   import or send path is added; existing email programs are unchanged.
3. **Read-only.** No database client, network call, notification write,
   preference persistence or repository write in selection/CLI code.
4. **One primary action.** One candidate per recipient per UTC ISO week; the
   candidate is an existing Home action; alternate brands cannot expand it.
5. **Fail closed.** Inactive, missing preference, disabled touchpoint,
   unsupported locale, non-false suppression, invalid identifier, unsafe link
   or invalid label yields no candidate (or invalid input for malformed
   snapshots).
6. **No new rank model.** Across brands order comes only from the existing
   portfolio order with a brand-ID tie-break.
7. **No hosted claims.** Hosted register remains `0/6`; dry-run fixtures never
   upgrade evidence.

## 7. 11.0 acceptance

- `npm run lifecycle:weekly-dry-run -- --input tests/fixtures/phase11-weekly-dry-run.json --json`
  returns one selected recipient and one skipped reserved recipient, with
  `readOnly: true`, `writesEnabled: false`, `inAppDeliveryImplemented: false`,
  `emailSenderImplemented: false`.
- Tests cover every eligibility reason, allowed/excluded action kinds, hash
  anchor validation, locale/href mismatch, brand label failure, portfolio-order
  precedence and tie-break, duplicate brand/recipient rejection, state
  cancellation, reserved-scope bypass prevention and UTC ISO-week boundaries.
- Source-boundary tests prove no database/network/sender/notification write
  imports in the new modules or CLI.
- Full gates pass: typecheck, lint (no new warnings), text audit, unit suite,
  production fixture build, all PR checks green, production receipt VERIFIED
  with 125 migrations and unchanged Worker schedules.
- Hosted register remains `0/6`; Pulse remains paused; lifecycle email remains
  disabled.
