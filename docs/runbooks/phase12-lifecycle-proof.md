# Phase 12 lifecycle proof runbook

Spec: [Phase 12](../superpowers/specs/2026-12-24-phase12-lifecycle-proof.md) ·
Plan: [Phase 12 plan](../superpowers/plans/2026-12-24-phase12-lifecycle-proof.md)

## What 12.0 ships

A read-only operator receipt for the in-app reminder ledger:

- pure `lib/lifecycle/proof.ts` — fixed thresholds `2026-12-24.v1`, per-touchpoint
  `hold / widen / retire`, aggregate outcome, fail-closed validation;
- `lib/lifecycle/proof-db.ts` — SELECT-only aggregate loader over
  `lifecycle_reminders`, `lifecycle_preferences` and `profiles`;
- `npm run lifecycle:receipt -- --since <time> --until <time> [--account <uuid>]...
  [--json] [--out <path>]`.

Nothing is activated: `FEATURE_LIFECYCLE_INAPP` and `FEATURE_LIFECYCLE_EMAIL`
stay off, Pulse stays paused, no migration/sender/schedule/UI changes.

## Running the receipt

Use an explicit closed UTC half-open window:

```bash
npm run lifecycle:receipt -- --since 2026-12-01 --until 2026-12-22 --json
npm run lifecycle:receipt -- --since 2026-12-01T00:00:00Z --until 2026-12-22T00:00:00Z \
  --account <uuid> --account <uuid> --out .release-receipts/lifecycle-proof.json
```

- Missing `DATABASE_URL` or a failed read returns a `hold` snapshot (exit 0)
  with `evidence.reason` `database_url_missing` / `query_failed`.
- An open window (`until > now`) is always `hold` with `window_open`.
- Invalid arguments (missing time, reversed window, >180 days, bad UUID) exit 1.
- Output never contains a connection string, SQL, raw error or row data.

## Reading the decision

Thresholds (fixed in the spec): 20 delivered minimum per touchpoint; dismissals
must stay at or below 30% of delivered; currently disabled reached recipients
at or below 20%; actioned must be at least 20% of delivered; zero cadence
violations. Exact boundaries pass; ceilings are strict `>` and the floor is
strict `<`.

- `hold` — insufficient evidence (or open/invalid facts), cadence violation,
  or actioned below floor. Keep reminders off; collect more evidence or
  investigate.
- `widen` — all gates cleared for that touchpoint; a recommendation only, not
  an activation. Aggregate `widen` requires all four touchpoints.
- `retire` — dismissal or currently-disabled rate above ceiling with sufficient
  sample; recommend retiring that touchpoint (flag stays off).

`staleReserved` and `expired` are context only (a 24h unviewed reservation is
normal when the recipient does not return). `currentlyDisabledRecipients` is
the current preference state, not a historical opt-out event rate.

## Release verification

- Release receipt VERIFIED at the merged SHA: deployment READY on
  `aiso-kappa.vercel.app`, all 128 shipped migrations recorded, Worker
  schedules `0 9 * * *`, `17 16 * * *`, `47 7 * * 1`.
- `GET /api/account/nudges`, `/api/account/weekly-focus` and
  `/api/account/lifecycle-preferences` still return 404.
- `npm run lifecycle:inventory -- --json` still reports email disabled/no
  sender; `npm run phase9:status -- --json` remains paused, hosted `0/6`.
- A production read-only receipt over an empty recent window returns `hold`
  with zero facts and `insufficient_evidence` — no lifecycle rows exist.

## Rollback

12.0 is read-only: no data, flags, schedules or schema changed. If the command
must be withdrawn, revert the application commit. Never activate or edit
lifecycle tables from this runbook. Any widening, cohort enablement or email
phase requires separate approval.
