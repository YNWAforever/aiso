# AISO Phase 12 — Lifecycle proof and go/no-go

**Design for implementation · 24 December 2026**

Related: [Phase 11.3 spec](2026-12-24-phase11.3-monthly-work-nudges.md) ·
[Phase 11 in-app habit loop](2026-12-23-phase11-in-app-habit-loop.md) ·
[Phase 9 operator tooling](2026-12-23-phase9-operator-tooling-closeout.md) ·
[Guided Operating Loop rollout](../../runbooks/guided-operating-loop-rollout.md)

Baseline: `main` at `30617910e98ff7c36187f64a63773cc40b5333c1` (PR #395,
Phase 11.3). Production receipt VERIFIED: deployment
`dpl_4Y9ggdvnRxmTPb69b9YLsZ87CvFr` READY on `aiso-kappa.vercel.app`, all 128
shipped migrations recorded (latest 130), Worker schedules `0 9 * * *`,
`17 16 * * *`, `47 7 * * 1` unchanged and **Pulse collection paused**.
`FEATURE_LIFECYCLE_INAPP` is off (all three lifecycle routes return 404),
production lifecycle email remains disabled, and hosted acceptance remains
`0/6 observed` with five unmet prerequisites.

The product owner approved **Direction 1 — lifecycle proof and go/no-go** and
instructed: write the Phase 12 spec and phased plan, then implement **12.0
only**. Nothing is activated by this phase.

## 1. Why this phase exists

Phase 11 built a durable in-app habit loop: four touchpoints, reservation
ledger, cadence and opt-out cancellation, unified history and quiet contextual
prompts. None of it has ever served a real user, because
`FEATURE_LIFECYCLE_INAPP` is default off. The Phase 11 plan reserved **11.4 —
lifecycle measurement and email go/no-go** as the unbuilt step of the arc.

Without a receipt, "should we widen?" would be anecdote and an email phase
would be built blind. 12.0 turns the existing ledger into a dated, read-only
measurement and a pre-committed decision, so a later internal rollout has a
defined way to hold, widen or retire. It adds no runtime behaviour, no tables
or views, no sender, and no activation path.

## 2. Goals and non-goals (12.0)

**Goals**

- Pure, closed-vocabulary receipt evaluation over per-touchpoint counts from
  `lifecycle_reminders`, with residual preference state from
  `lifecycle_preferences`.
- A read-only `npm run lifecycle:receipt` operator command with an explicit
  `[since, until)` UTC window and optional account scope.
- Fixed thresholds and precedence declared in this spec before any observation:
  per-touchpoint `hold / widen / retire` and an aggregate outcome.
- Fail-closed behaviour for missing or malformed facts, an invalid window and
  an open window. A `widen` is a recommendation only and never activates a flag.
- Unit, PGlite (real SQL), CLI and disposable-Neon proof; bilingual copy is
  not involved because no user surface changes.

**Non-goals**

- No change to `FEATURE_LIFECYCLE_INAPP`, `FEATURE_LIFECYCLE_EMAIL`,
  `PULSE_COLLECTION_PAUSED`, Vercel or Worker environment, or any schedule.
- No cohort allowlist or activation gate (12.1, requires separate approval).
- No migration, view, materialized aggregate, backfill or index. The receipt
  only SELECTs existing tables from migrations 128–130.
- No write to `lifecycle_reminders` or `lifecycle_preferences`; no rejection of
  stale rows. 12.0 never changes reminder state.
- No lifecycle email sender, Resend call, notification write or hosted
  acceptance upgrade (`0/6` stays).
- No prompt text, brand name, email, profile identity or per-user row in output;
  only counts, medians and caller-supplied scope identifiers.

## 3. Window and scope

- `--since <time>` and `--until <time>` are required. Accept `YYYY-MM-DD`
  (interpreted as UTC midnight) or full ISO-8601 timestamps with `Z` or an
  explicit offset. Output timestamps are normalized to UTC ISO strings.
- The evidence window is half-open **`[since, until)`** over `reserved_at`.
  A reminder belongs to the window in which it was reserved; its later state
  transitions are reflected in the counts as they stand when the receipt runs.
- Valid window: `since < until` and duration at most **180 days**. Missing,
  malformed, reversed or oversized windows are CLI usage errors (exit 1), not
  decisions.
- An open window (`until > now`) cannot produce a decision: every touchpoint
  is `hold` with `window_open`. Counts may be printed and are marked by the
  `window.state: "open"` field; they are partial and never widen or retire.
- Optional repeatable `--account <uuid>` restricts all aggregates to those
  accounts (lowercased, deduplicated, sorted); omitted means all accounts.
  This is for the later internal cohort and does not grant access or change
  consent. Invalid UUIDs are usage errors.

## 4. Ledger facts per touchpoint

All rows are `lifecycle_reminders` with `channel = 'in_app'` and
`reserved_at >= since and reserved_at < until` (plus the optional account
filter). Counts are non-negative integers.

| Field | Definition |
|---|---|
| `reserved` | all reminder rows reserved in the window |
| `delivered` | rows with `delivered_at is not null` (shown at least once) |
| `actioned` | current state `actioned` |
| `dismissed` | current state `dismissed` |
| `cancelled` | current state `cancelled` |
| `expired` | current state `expired` |
| `active` | current state `reserved` or `delivered` |
| `staleReserved` | state `reserved` and `expires_at <= now` (past the 24h TTL, not yet swept) |
| `cadenceViolations` | count of cadence scopes present in the window whose **all-time** row count exceeds that touchpoint's `LIFECYCLE_CADENCE.maxPerPeriod` (weekly 1, monthly 4, each Work nudge 2) |
| `reachedRecipients` | distinct `(account_id, recipient_profile_id)` with a delivered row in the window |
| `currentlyDisabledRecipients` | reached recipients who, at read time, are not eligible for this touchpoint: missing/inactive profile, missing preference row, `in_app_enabled` off, touchpoint flag off, missing/unsupported locale, or `suppressed` true |
| `medianSecondsToDelivery` | median of `delivered_at - reserved_at` over delivered rows in the window; `null` when none |
| `medianSecondsToSettle` | median of `settled_at - delivered_at` over `actioned`/`dismissed` rows in the window; `null` when none |

`cadenceViolations` counts all rows in the scope, not only window rows, so a
window edge cannot hide an overrun. `staleReserved` and `expired` are reported
context; a 24h reservation that lapses unviewed is a normal outcome when a
recipient does not return, so they are not a decision gate. `currentlyDisabled`
is a current-state signal (preferences store no history), not an event rate.

**Fact validity (fail closed).** Every count must be a non-negative safe
integer and every median a finite non-negative number or `null`. The loader's
facts must satisfy: `reserved = active + actioned + dismissed + cancelled +
expired`, `delivered <= reserved`, `actioned + dismissed <= delivered`,
`active <= reserved`, `staleReserved <= active`, `reachedRecipients <=
delivered`, `currentlyDisabledRecipients <= reachedRecipients`. Any broken
invariant or missing touchpoint makes the evidence unavailable with
`invalid_facts`; the receipt is `hold`.

## 5. Fixed decision contract

Rule version `2026-12-24.v1`. Thresholds are part of this spec, not
configuration, and are disclosed in every snapshot:

| Threshold | Value |
|---|---|
| `minDelivered` | 20 delivered reminders per touchpoint |
| `maxDismissedPercent` | 30% of delivered (`dismissed * 100 > delivered * 30` retires) |
| `maxCurrentlyDisabledPercent` | 20% of reached recipients (`currentlyDisabledRecipients * 100 > reachedRecipients * 20` retires; skipped when zero reached) |
| `minActionedPercent` | 20% of delivered (`actioned * 100 < delivered * 20` holds) |

Ceilings are strict `>` and the floor is strict `<`; exact boundaries do not
trigger. Percent comparisons are integer cross-multiplications, not floating
point.

Per-touchpoint decision procedure:

1. Window invalid → `hold` with `window_invalid`.
2. Window open (`until > now`) → `hold` with `window_open`.
3. Facts missing or malformed → `hold` with `facts_unavailable`.
4. Closed window with valid facts — collect applicable `hold` signals:
   `cadence_violation` when `cadenceViolations > 0`; `insufficient_evidence`
   when `delivered < minDelivered`; and, only when `delivered >= minDelivered`,
   `actioned_below_threshold` when `actioned * 100 < delivered * 20`.
5. If `delivered < minDelivered`, the decision is `hold` with the applicable
   hold signals; harm ceilings are not evaluated, so a small sample can never
   retire a touchpoint.
6. With `delivered >= minDelivered`, collect harm signals:
   `dismissal_above_threshold` when `dismissed * 100 > delivered * 30`, and
   `currently_disabled_above_threshold` when `reachedRecipients > 0` and
   `currentlyDisabledRecipients * 100 > reachedRecipients * 20`. If any harm
   signal applies, the decision is `retire` with the sorted union of every
   applicable signal (including any cadence violation or action-floor miss).
7. Otherwise, if any hold signal applies, the decision is `hold` with those
   sorted signals; otherwise the decision is `widen` with `thresholds_met`.

Reasons are a sorted set of every applicable signal. `widen` therefore
requires a closed window, valid facts, zero cadence violations, sufficient
sample, both harm ceilings respected and the action floor met.

Aggregate: `outcome` is `retire` if any touchpoint is `retire`; `widen` only
if all four touchpoints are `widen`; otherwise `hold`. Top-level `reasons` is
the sorted union of touchpoint reasons.

`widen` is an operator recommendation only. `hold` is the fail-closed default.
`retire` recommends retiring that touchpoint; it never changes a flag. Every
snapshot carries `readOnly: true` and an action list that always includes
`keep_lifecycle_inapp_disabled` (plus `restore_database_access`,
`await_window_close`, `fix_receipt_window`, `investigate_integrity`,
`collect_more_evidence`, `review_touchpoint_retirement`,
`review_manual_widening` as applicable).

## 6. Operator command

`npm run lifecycle:receipt -- --since <time> --until <time> [--account <uuid>]...
[--json] [--out <path>]`

- Exit 0 whenever a snapshot is produced, including `hold` with unavailable
  facts. Exit 1 only for usage/argument errors or an unreadable output path.
- Reads `DATABASE_URL`. Missing URL → `evidence.reason: "database_url_missing"`;
  a failed query → `"query_failed"`; never prints the URL, connection string,
  raw error, SQL or row data.
- Every statement is a read-only `SELECT` (CTEs allowed) over
  `lifecycle_reminders`, `lifecycle_preferences` and `profiles`. The loader
  returns aggregates only.
- `--out <path>` writes the JSON snapshot and stdout prints the human summary;
  without `--out`, stdout prints the summary or `--json` snapshot.

Snapshot shape:

```json
{
  "schemaVersion": 1,
  "phase": 12,
  "stage": "12.0",
  "ruleVersion": "2026-12-24.v1",
  "generatedAt": "2026-12-24T00:00:00.000Z",
  "readOnly": true,
  "outcome": "hold",
  "window": { "state": "closed", "since": "...", "until": "..." },
  "scope": { "accounts": null },
  "evidence": { "available": false, "reason": "database_url_missing" },
  "thresholds": {
    "minDelivered": 20, "maxDismissedPercent": 30,
    "maxCurrentlyDisabledPercent": 20, "minActionedPercent": 20
  },
  "touchpoints": [
    {
      "touchpoint": "weekly_next_move", "decision": "hold",
      "reasons": ["facts_unavailable"],
      "counts": {
        "reserved": 0, "delivered": 0, "actioned": 0, "dismissed": 0,
        "cancelled": 0, "expired": 0, "active": 0, "staleReserved": 0,
        "cadenceViolations": 0, "reachedRecipients": 0,
        "currentlyDisabledRecipients": 0,
        "medianSecondsToDelivery": null, "medianSecondsToSettle": null
      }
    }
  ],
  "reasons": ["facts_unavailable"],
  "nextActions": ["keep_lifecycle_inapp_disabled", "restore_database_access"]
}
```

`touchpoints` is always ordered `weekly_next_move, monthly_close,
approval_nudge, delivery_nudge`.

## 7. Phased delivery

| Step | Scope | Exit evidence |
|---|---|---|
| **12.0** (this phase) | Pure receipt evaluator and formatter; SELECT-only loader; `lifecycle:receipt` CLI; fixed thresholds; runbook | Unit boundary matrix, PGlite SQL aggregates/medians/scopes/disabled joins, CLI usage/failure tests, disposable-Neon proof; production verified read-only `hold`, flags still off |
| **12.1** (future) | Internal-cohort allowlist layered over `FEATURE_LIFECYCLE_INAPP`; fail-closed default no accounts; per-recipient opt-in retained; immediate kill switch | Separate approval; named internal accounts only; browser proof non-cohort accounts see no routes/UI |
| **12.2** (future) | Bounded internal run for a fixed window with pre-committed stop conditions; weekly receipts; no customer accounts | Owner supplies accounts and approves activation; receipt closes cleanly or stops |
| **12.3** (future) | Dated closeout receipt decides hold/widen/retire per touchpoint; records — never auto-enables — an email go/no-go | Signed/dated receipt; any email phase still needs its own spec and approval |

12.1–12.3 are not implemented in this change and remain default-off.

## 8. Guardrails and acceptance

- No flag, schedule, environment or production data is changed by 12.0.
  Pulse stays paused; production lifecycle email and in-app reminders stay
  disabled; all lifecycle API routes stay 404.
- No migration is added; migrations 128–130 remain as shipped; lifecycle
  tables stay empty in production unless a later approved run populates them.
- Hosted acceptance remains `0/6`; fixture, PGlite and disposable-Neon tests
  are proof of the receipt, never hosted journey evidence.
- Acceptance for 12.0: exact threshold boundaries and precedence; malformed
  facts/window/open window fail closed; account scope and window edges are
  exact; medians and disabled joins are real SQL; cadence overrun across a
  window edge is detected; every loader statement is SELECT-only; CLI prints
  no secret or raw row; release receipt VERIFIED with 128 shipped migrations,
  unchanged Worker schedules and production `lifecycle:receipt` reporting
  `hold` with zero facts.
